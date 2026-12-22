import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@studyos/config';
import {
  type AuthBootstrapRequest,
  type AuthBootstrapResponse,
  AuthBootstrapResponseSchema,
  type SessionUser,
  UserRoleSchema,
  UserStatusSchema,
  z,
} from '@studyos/contracts';
import type { Response } from 'express';
import { AppError } from '../common/app-error.js';
import {
  API_ENV,
  AUTH_VERIFIER,
  DATABASE_SERVICE,
  DEFAULT_DEV_FIXTURE_ISSUER,
} from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import {
  computeOnboardingComplete,
  DEFAULT_PROFILE_TIMEZONE,
  DEFAULT_STUDY_STYLE,
  deriveSafeDisplayName,
  DEV_TOKEN_TTL_SECONDS,
  type DevTokenRequest,
  fromDbDeclaredLevel,
  getPgErrorCode,
  isDevFixtureModeEnabled,
  isSecureCookieEnv,
  toDbStudyStyle,
  toIsoString,
} from '../me/profile-mappers.js';
import { TelemetryService } from '../safety/telemetry.service.js';
import type { AuthVerifier } from './auth-verifier.interface.js';
import type { VerifiedIdentity } from './auth.types.js';
import { signDevFixtureToken } from './dev-fixture-verifier.js';

const MIN_DEV_SECRET_LENGTH = 16;
const OIDC_STATE_TTL_MS = 10 * 60 * 1000;
const OIDC_MAX_PENDING_STATES = 10_000;
const OIDC_FETCH_TIMEOUT_MS = 5_000;

export const OidcExchangeRequestSchema = z
  .object({
    code: z.string().trim().min(1).max(2048),
    state: z.string().trim().min(16).max(256),
    adultAttested: z.boolean(),
    termsAccepted: z.boolean().optional().default(true),
    termsVersion: z.string().trim().min(1).max(64),
  })
  .strict();
export type OidcExchangeRequest = z.infer<typeof OidcExchangeRequestSchema>;

export interface OidcStartResponse {
  authorizationUrl: string;
  state: string;
  codeChallengeMethod: 'S256';
}

interface PendingOidcState {
  codeVerifier: string;
  redirectUri: string;
  tokenEndpoint: string;
  platform: 'web' | 'mobile';
  expiresAt: number;
}

interface OidcConfig {
  issuer: string;
  clientId: string;
  clientSecret: string | null;
  redirectUri: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
}

function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
  return { codeVerifier, codeChallenge };
}

function assertHttpsUrl(raw: string, label: string, allowHttpForTest: boolean): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new AppError(501, 'SERVICE_UNAVAILABLE', `OIDC_NOT_CONFIGURED: Invalid ${label}`, {
      reason: 'OIDC_NOT_CONFIGURED',
    });
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new AppError(501, 'SERVICE_UNAVAILABLE', `OIDC_NOT_CONFIGURED: Invalid ${label}`, {
      reason: 'OIDC_NOT_CONFIGURED',
    });
  }
  if (parsed.protocol !== 'https:' && !allowHttpForTest) {
    throw new AppError(501, 'SERVICE_UNAVAILABLE', `OIDC_NOT_CONFIGURED: ${label} must use https://`, {
      reason: 'OIDC_NOT_CONFIGURED',
    });
  }
  return parsed.toString();
}

interface UserRow {
  id: string;
  external_issuer: string;
  external_subject: string;
  normalized_email: string | null;
  email_verified: boolean;
  status: string;
  platform_role: string;
  adult_attested_at: Date | string | null;
  terms_version: string | null;
  terms_accepted_at: Date | string | null;
  created_at: Date | string;
}

interface ProfileOnboardingRow {
  display_name: string;
  declared_level: string | null;
  topic_count: string | number;
}

const SELECT_USER_FOR_UPDATE_SQL = `
  SELECT
    id,
    external_issuer,
    external_subject,
    normalized_email,
    email_verified,
    status,
    platform_role,
    adult_attested_at,
    terms_version,
    terms_accepted_at,
    created_at
  FROM users
  WHERE external_issuer = $1 AND external_subject = $2
  LIMIT 1
  FOR UPDATE
`;

const INSERT_USER_SQL = `
  INSERT INTO users (
    external_issuer,
    external_subject,
    normalized_email,
    email_verified,
    status,
    adult_attested_at,
    terms_version,
    terms_accepted_at
  )
  VALUES ($1, $2, $3, true, 'active', now(), $4, now())
  ON CONFLICT (external_issuer, external_subject) DO NOTHING
  RETURNING
    id,
    external_issuer,
    external_subject,
    normalized_email,
    email_verified,
    status,
    platform_role,
    adult_attested_at,
    terms_version,
    terms_accepted_at,
    created_at
`;

const UPDATE_ACTIVE_USER_SQL = `
  UPDATE users
  SET
    normalized_email = COALESCE($2, normalized_email),
    email_verified = true,
    adult_attested_at = COALESCE(adult_attested_at, now()),
    terms_version = $3,
    terms_accepted_at = CASE
      WHEN terms_version IS DISTINCT FROM $3 THEN now()
      ELSE COALESCE(terms_accepted_at, now())
    END
  WHERE id = $1
  RETURNING
    id,
    external_issuer,
    external_subject,
    normalized_email,
    email_verified,
    status,
    platform_role,
    adult_attested_at,
    terms_version,
    terms_accepted_at,
    created_at
`;

const ENSURE_PROFILE_SQL = `
  INSERT INTO profiles (user_id, display_name, timezone, style, discoverable)
  VALUES ($1, $2, $3, $4, false)
  ON CONFLICT (user_id) DO NOTHING
`;

const ENSURE_PREFERENCES_SQL = `
  INSERT INTO preferences (user_id, notification_json, quiet_hours_json, theme, memory_consent, timezone)
  VALUES ($1, '{}'::jsonb, '{}'::jsonb, 'system', false, $2)
  ON CONFLICT (user_id) DO NOTHING
`;

const SELECT_ONBOARDING_STATE_SQL = `
  SELECT
    p.display_name,
    p.declared_level,
    COUNT(pt.topic_id)::int AS topic_count
  FROM profiles p
  LEFT JOIN profile_topics pt ON pt.user_id = p.user_id
  WHERE p.user_id = $1
  GROUP BY p.user_id, p.display_name, p.declared_level
`;

export function clearAuthCookies(
  res: Response,
  env: Pick<ApiEnv, 'NODE_ENV' | 'SESSION_COOKIE_NAME' | 'CSRF_COOKIE_NAME'>,
): void {
  const secure = isSecureCookieEnv(env);
  res.clearCookie(env.SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
  });
  res.clearCookie(env.CSRF_COOKIE_NAME, {
    httpOnly: false,
    sameSite: 'lax',
    secure,
    path: '/',
  });
}

export function setAuthCookies(
  res: Response,
  env: Pick<ApiEnv, 'NODE_ENV' | 'SESSION_COOKIE_NAME' | 'CSRF_COOKIE_NAME'>,
  identityToken: string,
  csrfToken: string,
): void {
  const secure = isSecureCookieEnv(env);
  const maxAgeMs = DEV_TOKEN_TTL_SECONDS * 1000;
  res.cookie(env.SESSION_COOKIE_NAME, identityToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: maxAgeMs,
  });
  res.cookie(env.CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: maxAgeMs,
  });
}

@Injectable()
export class AuthService {
  private readonly pendingOidcStates = new Map<string, PendingOidcState>();
  private oidcFetchFn: typeof fetch = fetch;
  private allowHttpOidcForTest = false;
  private discoveryCache: {
    issuer: string;
    authorizationEndpoint: string;
    tokenEndpoint: string;
    expiresAt: number;
  } | null = null;

  public constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(AUTH_VERIFIER) private readonly verifier: AuthVerifier,
    @Inject(DATABASE_SERVICE) private readonly database: DatabaseService,
    @Inject(TelemetryService) private readonly telemetry: TelemetryService,
  ) {}

  public configureOidcFetchForTest(fetchFn: typeof fetch, allowHttp = false): void {
    this.oidcFetchFn = fetchFn;
    this.allowHttpOidcForTest = allowHttp;
    this.discoveryCache = null;
  }

  private prunePendingOidcStates(nowMs: number): void {
    for (const [key, entry] of this.pendingOidcStates) {
      if (entry.expiresAt <= nowMs) {
        this.pendingOidcStates.delete(key);
      }
    }
    while (this.pendingOidcStates.size >= OIDC_MAX_PENDING_STATES) {
      const oldestKey = this.pendingOidcStates.keys().next().value;
      if (typeof oldestKey !== 'string') {
        break;
      }
      this.pendingOidcStates.delete(oldestKey);
    }
  }

  private async resolveOidcConfig(platform: 'web' | 'mobile'): Promise<OidcConfig> {
    if (this.env.AUTH_MODE !== 'oidc') {
      throw new AppError(
        501,
        'SERVICE_UNAVAILABLE',
        'OIDC_NOT_CONFIGURED: AUTH_MODE is not set to oidc',
        { reason: 'OIDC_NOT_CONFIGURED' },
      );
    }

    const issuerRaw = this.env.OIDC_ISSUER?.trim() || process.env.OIDC_ISSUER?.trim() || '';
    const clientId = process.env.OIDC_CLIENT_ID?.trim() || '';
    const clientSecret = process.env.OIDC_CLIENT_SECRET?.trim() || null;
    const redirectUriRaw =
      platform === 'mobile'
        ? process.env.OIDC_MOBILE_REDIRECT_URI?.trim() || process.env.OIDC_REDIRECT_URI?.trim() || ''
        : process.env.OIDC_REDIRECT_URI?.trim() || '';

    if (!issuerRaw || !clientId || !redirectUriRaw) {
      throw new AppError(
        501,
        'SERVICE_UNAVAILABLE',
        'OIDC_NOT_CONFIGURED: OIDC issuer, client ID, or redirect URI is missing',
        { reason: 'OIDC_NOT_CONFIGURED' },
      );
    }

    const issuer = assertHttpsUrl(issuerRaw, 'OIDC_ISSUER', this.allowHttpOidcForTest).replace(/\/+$/, '');
    let redirectUri = redirectUriRaw;
    if (platform === 'web') {
      redirectUri = assertHttpsUrl(redirectUriRaw, 'OIDC_REDIRECT_URI', this.allowHttpOidcForTest);
    } else {
      let parsedMobile: URL;
      try {
        parsedMobile = new URL(redirectUriRaw);
      } catch {
        throw new AppError(501, 'SERVICE_UNAVAILABLE', 'OIDC_NOT_CONFIGURED: Invalid OIDC_MOBILE_REDIRECT_URI', {
          reason: 'OIDC_NOT_CONFIGURED',
        });
      }
      if (parsedMobile.username !== '' || parsedMobile.password !== '') {
        throw new AppError(501, 'SERVICE_UNAVAILABLE', 'OIDC_NOT_CONFIGURED: Invalid OIDC_MOBILE_REDIRECT_URI', {
          reason: 'OIDC_NOT_CONFIGURED',
        });
      }
      redirectUri = parsedMobile.toString();
    }

    const nowMs = Date.now();
    if (this.discoveryCache && this.discoveryCache.issuer === issuer && nowMs < this.discoveryCache.expiresAt) {
      return {
        issuer,
        clientId,
        clientSecret,
        redirectUri,
        authorizationEndpoint: this.discoveryCache.authorizationEndpoint,
        tokenEndpoint: this.discoveryCache.tokenEndpoint,
      };
    }

    let authorizationEndpoint = `${issuer}/protocol/openid-connect/auth`;
    let tokenEndpoint = `${issuer}/protocol/openid-connect/token`;
    try {
      const discoveryRes = await this.oidcFetchFn(`${issuer}/.well-known/openid-configuration`, {
        method: 'GET',
        redirect: 'error',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(OIDC_FETCH_TIMEOUT_MS),
      });
      if (discoveryRes.ok) {
        const doc = (await discoveryRes.json()) as {
          authorization_endpoint?: unknown;
          token_endpoint?: unknown;
        };
        if (typeof doc.authorization_endpoint === 'string' && typeof doc.token_endpoint === 'string') {
          authorizationEndpoint = assertHttpsUrl(
            doc.authorization_endpoint,
            'authorization_endpoint',
            this.allowHttpOidcForTest,
          );
          tokenEndpoint = assertHttpsUrl(
            doc.token_endpoint,
            'token_endpoint',
            this.allowHttpOidcForTest,
          );
        }
      }
    } catch {
      // Fallback to conventional endpoints when discovery is unreachable.
    }

    this.discoveryCache = {
      issuer,
      authorizationEndpoint,
      tokenEndpoint,
      expiresAt: nowMs + OIDC_STATE_TTL_MS,
    };

    return {
      issuer,
      clientId,
      clientSecret,
      redirectUri,
      authorizationEndpoint,
      tokenEndpoint,
    };
  }

  public async startOidc(platform: 'web' | 'mobile' = 'web'): Promise<OidcStartResponse> {
    const config = await this.resolveOidcConfig(platform);
    const { codeVerifier, codeChallenge } = generatePkcePair();
    const state = randomBytes(24).toString('base64url');
    const nowMs = Date.now();

    this.prunePendingOidcStates(nowMs);
    this.pendingOidcStates.set(state, {
      codeVerifier,
      redirectUri: config.redirectUri,
      tokenEndpoint: config.tokenEndpoint,
      platform,
      expiresAt: nowMs + OIDC_STATE_TTL_MS,
    });

    const authUrl = new URL(config.authorizationEndpoint);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', config.clientId);
    authUrl.searchParams.set('redirect_uri', config.redirectUri);
    authUrl.searchParams.set('scope', 'openid email profile');
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');

    return {
      authorizationUrl: authUrl.toString(),
      state,
      codeChallengeMethod: 'S256',
    };
  }

  public async exchangeOidcCode(
    input: OidcExchangeRequest,
    res: Response,
  ): Promise<AuthBootstrapResponse> {
    if (input.adultAttested !== true) {
      throw new AppError(400, 'BAD_REQUEST', 'Adult (18+) attestation is required');
    }
    if (input.termsAccepted !== true) {
      throw new AppError(400, 'BAD_REQUEST', 'Terms acceptance is required');
    }

    const pending = this.pendingOidcStates.get(input.state);
    this.pendingOidcStates.delete(input.state);
    if (!pending || pending.expiresAt <= Date.now()) {
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired OIDC state parameter');
    }

    const clientId = process.env.OIDC_CLIENT_ID?.trim() || '';
    const clientSecret = process.env.OIDC_CLIENT_SECRET?.trim() || '';
    if (!clientId) {
      throw new AppError(
        501,
        'SERVICE_UNAVAILABLE',
        'OIDC_NOT_CONFIGURED: OIDC_CLIENT_ID is missing',
        { reason: 'OIDC_NOT_CONFIGURED' },
      );
    }

    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: pending.redirectUri,
      client_id: clientId,
      code_verifier: pending.codeVerifier,
    });
    if (clientSecret) {
      form.set('client_secret', clientSecret);
    }

    let tokenRes: globalThis.Response;
    try {
      tokenRes = await this.oidcFetchFn(pending.tokenEndpoint, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(OIDC_FETCH_TIMEOUT_MS),
      });
    } catch {
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'OIDC token endpoint unavailable');
    }

    if (!tokenRes.ok) {
      throw new AppError(401, 'UNAUTHORIZED', 'OIDC authorization code exchange failed');
    }

    let tokenBody: { id_token?: unknown };
    try {
      tokenBody = (await tokenRes.json()) as { id_token?: unknown };
    } catch {
      throw new AppError(401, 'UNAUTHORIZED', 'OIDC token response was invalid');
    }

    const idToken = typeof tokenBody.id_token === 'string' ? tokenBody.id_token.trim() : '';
    if (!idToken) {
      throw new AppError(401, 'UNAUTHORIZED', 'OIDC token response did not include an id_token');
    }

    return this.bootstrap(
      idToken,
      {
        identityToken: idToken,
        adultAttested: input.adultAttested,
        termsVersion: input.termsVersion,
      },
      res,
    );
  }

  public getAuthMode(): { authMode: 'dev_fixture' | 'oidc' } {
    return {
      authMode: isDevFixtureModeEnabled(this.env) ? 'dev_fixture' : 'oidc',
    };
  }

  public issueDevToken(input: DevTokenRequest): {
    identityToken: string;
    expiresInSeconds: number;
  } {
    if (!isDevFixtureModeEnabled(this.env)) {
      throw new AppError(404, 'NOT_FOUND', 'Not found');
    }

    const secret = process.env.DEV_FIXTURE_AUTH_SECRET ?? '';
    if (secret.length < MIN_DEV_SECRET_LENGTH) {
      throw new AppError(
        503,
        'SERVICE_UNAVAILABLE',
        'Dev fixture authentication secret is not configured',
      );
    }

    const normalizedEmail = input.email.trim().toLowerCase();
    const subjectHash = createHash('sha256').update(normalizedEmail, 'utf8').digest('hex');
    const subject = `dev-${subjectHash.slice(0, 32)}`;
    const nowSeconds = Math.floor(Date.now() / 1000);

    const identityToken = signDevFixtureToken(
      {
        iss: DEFAULT_DEV_FIXTURE_ISSUER,
        sub: subject,
        email: normalizedEmail,
        email_verified: true,
        iat: nowSeconds,
        exp: nowSeconds + DEV_TOKEN_TTL_SECONDS,
      },
      secret,
    );

    return {
      identityToken,
      expiresInSeconds: DEV_TOKEN_TTL_SECONDS,
    };
  }

  public async bootstrap(
    identityToken: string,
    request: AuthBootstrapRequest,
    res: Response,
  ): Promise<AuthBootstrapResponse> {
    if (request.adultAttested !== true) {
      throw new AppError(400, 'BAD_REQUEST', 'Adult (18+) attestation is required');
    }
    const termsVersion = request.termsVersion.trim();
    if (termsVersion.length === 0) {
      throw new AppError(400, 'BAD_REQUEST', 'Terms version is required');
    }

    let identity: VerifiedIdentity;
    try {
      identity = await this.verifier.verify(identityToken);
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired authentication token');
    }

    if (identity.emailVerified !== true) {
      throw new AppError(403, 'FORBIDDEN', 'Verified email is required');
    }

    const normalizedEmail =
      identity.email !== null && identity.email.trim().length > 0
        ? identity.email.trim().toLowerCase()
        : null;

    let result: { user: SessionUser; onboardingRequired: boolean; isNewUser: boolean };
    try {
      result = await this.database.withTransaction(async (client) => {
        let isNewUser = false;
        let userRow = (
          await client.query<UserRow>(SELECT_USER_FOR_UPDATE_SQL, [
            identity.issuer,
            identity.subject,
          ])
        ).rows[0];

        if (userRow === undefined) {
          userRow = (
            await client.query<UserRow>(INSERT_USER_SQL, [
              identity.issuer,
              identity.subject,
              normalizedEmail,
              termsVersion,
            ])
          ).rows[0];

          if (userRow !== undefined) {
            isNewUser = true;
          } else {
            userRow = (
              await client.query<UserRow>(SELECT_USER_FOR_UPDATE_SQL, [
                identity.issuer,
                identity.subject,
              ])
            ).rows[0];
            if (userRow === undefined) {
              throw new AppError(500, 'INTERNAL_ERROR', 'Unable to bootstrap account');
            }
            if (userRow.status !== 'active') {
              throw new AppError(403, 'ACCOUNT_DISABLED', 'Account is not active');
            }
            userRow = (
              await client.query<UserRow>(UPDATE_ACTIVE_USER_SQL, [
                userRow.id,
                normalizedEmail,
                termsVersion,
              ])
            ).rows[0]!;
          }
        } else {
          if (userRow.status !== 'active') {
            throw new AppError(403, 'ACCOUNT_DISABLED', 'Account is not active');
          }
          userRow = (
            await client.query<UserRow>(UPDATE_ACTIVE_USER_SQL, [
              userRow.id,
              normalizedEmail,
              termsVersion,
            ])
          ).rows[0]!;
        }

        const parsedStatus = UserStatusSchema.safeParse(userRow.status);
        const parsedRole = UserRoleSchema.safeParse(userRow.platform_role);
        if (!parsedStatus.success || !parsedRole.success || parsedStatus.data !== 'active') {
          throw new AppError(403, 'ACCOUNT_DISABLED', 'Account is not active');
        }

        const defaultDisplayName = deriveSafeDisplayName(userRow.normalized_email);
        await client.query(ENSURE_PROFILE_SQL, [
          userRow.id,
          defaultDisplayName,
          DEFAULT_PROFILE_TIMEZONE,
          toDbStudyStyle(DEFAULT_STUDY_STYLE),
        ]);
        await client.query(ENSURE_PREFERENCES_SQL, [userRow.id, DEFAULT_PROFILE_TIMEZONE]);

        const onboardingRow = (
          await client.query<ProfileOnboardingRow>(SELECT_ONBOARDING_STATE_SQL, [userRow.id])
        ).rows[0];

        const topicCount = Number(onboardingRow?.topic_count ?? 0);
        const onboardingComplete = onboardingRow
          ? computeOnboardingComplete(
              onboardingRow.display_name,
              fromDbDeclaredLevel(onboardingRow.declared_level),
              topicCount,
            )
          : false;

        const sessionUser: SessionUser = {
          id: userRow.id,
          email: userRow.normalized_email,
          emailVerified: userRow.email_verified,
          status: parsedStatus.data,
          role: parsedRole.data,
          onboardingComplete,
          adultAttestedAt: toIsoString(userRow.adult_attested_at ?? userRow.created_at),
          termsVersion: userRow.terms_version ?? termsVersion,
          termsAcceptedAt: toIsoString(userRow.terms_accepted_at ?? userRow.created_at),
          createdAt: toIsoString(userRow.created_at),
        };

        return {
          user: sessionUser,
          onboardingRequired: !onboardingComplete,
          isNewUser,
        };
      });
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      if (getPgErrorCode(error) === '23505') {
        throw new AppError(409, 'CONFLICT', 'An account with this verified email already exists');
      }
      throw error;
    }

    if (result.isNewUser) {
      await this.telemetry.recordEvent(result.user.id, 'signup_completed').catch(() => {});
    }

    const csrfToken = randomBytes(32).toString('base64url');
    setAuthCookies(res, this.env, identityToken, csrfToken);

    return AuthBootstrapResponseSchema.parse({
      user: result.user,
      onboardingRequired: result.onboardingRequired,
      csrfToken,
    });
  }

  public logout(res: Response): { ok: true } {
    clearAuthCookies(res, this.env);
    return { ok: true };
  }
}
