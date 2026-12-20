import { createPublicKey, type JsonWebKey, type KeyObject, verify as cryptoVerify } from 'node:crypto';
import { AppError } from '../common/app-error.js';
import type { AuthVerifier } from './auth-verifier.interface.js';
import type { VerifiedIdentity } from './auth.types.js';

const DEFAULT_JWKS_CACHE_TTL_MS = 10 * 60 * 1000;
const JWKS_FETCH_TIMEOUT_MS = 5_000;
const ALLOWED_ALGORITHMS = new Set(['RS256', 'ES256']);

interface JwkEntry extends JsonWebKey {
  kid?: string;
  kty?: string;
  use?: string;
  alg?: string;
  crv?: string;
}

interface JwksPayload {
  keys?: JwkEntry[];
}

export interface OidcAuthVerifierOptions {
  issuer: string;
  audience: string;
  jwksUri: string;
  cacheTtlMs?: number;
  fetchFn?: typeof fetch;
  allowHttpForTest?: boolean;
  nowMs?: () => number;
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> {
  try {
    const raw = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Not a JSON object');
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new AppError(401, 'UNAUTHORIZED', 'Malformed authentication token');
  }
}

export class OidcAuthVerifier implements AuthVerifier {
  private readonly issuer: string;
  private readonly audience: string;
  private readonly jwksUri: string;
  private readonly cacheTtlMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly nowMs: () => number;

  private cachedKeys = new Map<string, { jwk: JwkEntry; keyObject: KeyObject }>();
  private cacheExpiresAt = 0;
  private inflightRefresh: Promise<void> | null = null;

  public constructor(options: OidcAuthVerifierOptions) {
    const parsedUri = new URL(options.jwksUri);
    if (parsedUri.username !== '' || parsedUri.password !== '') {
      throw new Error('OIDC_JWKS_URI must not contain credentials');
    }
    if (parsedUri.protocol !== 'https:' && options.allowHttpForTest !== true) {
      throw new Error('OIDC_JWKS_URI must use https://');
    }

    this.issuer = options.issuer;
    this.audience = options.audience;
    this.jwksUri = parsedUri.toString();
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_JWKS_CACHE_TTL_MS;
    this.fetchFn = options.fetchFn ?? fetch;
    this.nowMs = options.nowMs ?? (() => Date.now());
  }

  public async verify(token: string): Promise<VerifiedIdentity> {
    if (typeof token !== 'string' || token.length === 0 || token.length > 8192) {
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid authentication token');
    }

    const parts = token.split('.');
    if (parts.length !== 3) {
      throw new AppError(401, 'UNAUTHORIZED', 'Malformed authentication token');
    }
    const [headerSeg, payloadSeg, sigSeg] = parts as [string, string, string];
    if (!headerSeg || !payloadSeg || !sigSeg) {
      throw new AppError(401, 'UNAUTHORIZED', 'Malformed authentication token');
    }

    const header = decodeBase64UrlJson(headerSeg);
    const alg = header.alg;
    const kid = header.kid;
    if (typeof alg !== 'string' || !ALLOWED_ALGORITHMS.has(alg)) {
      throw new AppError(401, 'UNAUTHORIZED', 'Unsupported authentication token algorithm');
    }
    if (typeof kid !== 'string' || kid.trim().length === 0) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is missing key ID');
    }

    const keyEntry = await this.resolveSigningKey(kid, alg);
    if (!keyEntry) {
      throw new AppError(401, 'UNAUTHORIZED', 'Unknown authentication signing key');
    }

    const signingInput = Buffer.from(`${headerSeg}.${payloadSeg}`, 'ascii');
    let signature: Buffer;
    try {
      signature = Buffer.from(sigSeg, 'base64url');
    } catch {
      throw new AppError(401, 'UNAUTHORIZED', 'Malformed token signature');
    }

    const valid =
      alg === 'ES256'
        ? cryptoVerify('sha256', signingInput, { key: keyEntry.keyObject, dsaEncoding: 'ieee-p1363' }, signature)
        : cryptoVerify('sha256', signingInput, keyEntry.keyObject, signature);

    if (!valid) {
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid authentication token signature');
    }

    const claims = decodeBase64UrlJson(payloadSeg);
    const nowSeconds = Math.floor(this.nowMs() / 1000);

    if (claims.iss !== this.issuer) {
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid authentication token issuer');
    }

    const audClaim = claims.aud;
    const audMatches =
      audClaim === this.audience ||
      (Array.isArray(audClaim) && audClaim.some((item) => item === this.audience));
    if (!audMatches) {
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid authentication token audience');
    }

    if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || nowSeconds >= claims.exp) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token has expired');
    }

    if (claims.nbf !== undefined) {
      if (typeof claims.nbf !== 'number' || !Number.isFinite(claims.nbf) || nowSeconds < claims.nbf) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is not yet valid');
      }
    }

    if (typeof claims.sub !== 'string' || claims.sub.trim().length === 0) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is missing subject');
    }

    if (claims.email_verified !== true) {
      throw new AppError(403, 'FORBIDDEN', 'Verified email is required');
    }

    return {
      issuer: claims.iss,
      subject: claims.sub,
      email: typeof claims.email === 'string' && claims.email.trim().length > 0 ? claims.email.trim().toLowerCase() : null,
      emailVerified: true,
    };
  }

  private async resolveSigningKey(
    kid: string,
    alg: string,
  ): Promise<{ jwk: JwkEntry; keyObject: KeyObject } | null> {
    const now = this.nowMs();
    if (now >= this.cacheExpiresAt || this.cachedKeys.size === 0) {
      await this.refreshJwks();
    }

    let entry = this.cachedKeys.get(kid);
    if (!entry) {
      // Single refresh attempt on unknown kid to support key rotation.
      await this.refreshJwks();
      entry = this.cachedKeys.get(kid);
    }

    if (!entry) {
      return null;
    }

    if (entry.jwk.use !== undefined && entry.jwk.use !== 'sig') {
      return null;
    }
    if (alg === 'RS256' && entry.jwk.kty !== 'RSA') {
      return null;
    }
    if (alg === 'ES256' && (entry.jwk.kty !== 'EC' || entry.jwk.crv !== 'P-256')) {
      return null;
    }

    return entry;
  }

  private async refreshJwks(): Promise<void> {
    if (this.inflightRefresh !== null) {
      return this.inflightRefresh;
    }

    const promise = (async () => {
      let res: Response;
      try {
        res = await this.fetchFn(this.jwksUri, {
          method: 'GET',
          redirect: 'error',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(JWKS_FETCH_TIMEOUT_MS),
        });
      } catch {
        throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Authentication JWKS endpoint unavailable');
      }

      if (!res.ok) {
        throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Authentication JWKS endpoint unavailable');
      }

      let payload: JwksPayload;
      try {
        payload = (await res.json()) as JwksPayload;
      } catch {
        throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Authentication JWKS response is invalid');
      }

      if (!payload || !Array.isArray(payload.keys)) {
        throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Authentication JWKS response is invalid');
      }

      const nextMap = new Map<string, { jwk: JwkEntry; keyObject: KeyObject }>();
      for (const jwk of payload.keys) {
        if (!jwk || typeof jwk.kid !== 'string' || jwk.kid.length === 0) {
          continue;
        }
        if (jwk.use !== undefined && jwk.use !== 'sig') {
          continue;
        }
        try {
          const keyObject = createPublicKey({ key: jwk, format: 'jwk' });
          nextMap.set(jwk.kid, { jwk, keyObject });
        } catch {
          // Skip malformed individual JWK entries.
        }
      }

      this.cachedKeys = nextMap;
      this.cacheExpiresAt = this.nowMs() + this.cacheTtlMs;
    })().finally(() => {
      this.inflightRefresh = null;
    });

    this.inflightRefresh = promise;
    return promise;
  }
}
