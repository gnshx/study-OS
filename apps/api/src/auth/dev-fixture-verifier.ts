import { createHmac, timingSafeEqual } from 'node:crypto';
import type { NodeEnv } from '@studyos/config';
import { AppError } from '../common/app-error.js';
import { DEFAULT_DEV_FIXTURE_ISSUER } from '../config/tokens.js';
import type { AuthVerifier } from './auth-verifier.interface.js';
import type { VerifiedIdentity } from './auth.types.js';

const MIN_SECRET_LENGTH = 16;
const TOKEN_TYPE = 'STUDYOS-DEV';
const TOKEN_ALG = 'HS256';
const GENERIC_UNAUTHORIZED_MESSAGE = 'Invalid or expired authentication token';

export interface DevFixtureTokenClaims {
  iss?: string;
  sub: string;
  email?: string | null;
  email_verified: boolean;
  iat?: number;
  exp: number;
}

export interface DevFixtureAuthVerifierOptions {
  nodeEnv: NodeEnv;
  secret: string;
  expectedIssuer?: string;
  now?: () => number;
}

function encodeBase64Url(input: string | Buffer): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64url');
}

function decodeBase64Url(input: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) {
    return null;
  }
  const buf = Buffer.from(input, 'base64url');
  if (buf.length === 0 || buf.toString('base64url') !== input) {
    return null;
  }
  return buf;
}

function computeHmacSignature(signingInput: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(signingInput, 'utf8').digest();
}

function safeParseJsonObject(raw: Buffer): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw.toString('utf8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function signDevFixtureToken(claims: DevFixtureTokenClaims, secret: string): string {
  if (typeof secret !== 'string' || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`Dev fixture signing secret must be at least ${MIN_SECRET_LENGTH} characters`);
  }

  const header = { alg: TOKEN_ALG, typ: TOKEN_TYPE };
  const payload = {
    iss: claims.iss ?? DEFAULT_DEV_FIXTURE_ISSUER,
    sub: claims.sub,
    email: claims.email ?? null,
    email_verified: claims.email_verified,
    iat: claims.iat ?? Math.floor(Date.now() / 1000),
    exp: claims.exp,
  };

  const signingInput = `${encodeBase64Url(JSON.stringify(header))}.${encodeBase64Url(JSON.stringify(payload))}`;
  const signature = encodeBase64Url(computeHmacSignature(signingInput, secret));
  return `${signingInput}.${signature}`;
}

export class DevFixtureAuthVerifier implements AuthVerifier {
  private readonly secret: string;
  private readonly expectedIssuer: string;
  private readonly now: () => number;

  public constructor(options: DevFixtureAuthVerifierOptions) {
    if (options.nodeEnv === 'staging' || options.nodeEnv === 'production') {
      throw new Error(
        `DevFixtureAuthVerifier is forbidden when NODE_ENV=${options.nodeEnv}`,
      );
    }
    if (typeof options.secret !== 'string' || options.secret.length < MIN_SECRET_LENGTH) {
      throw new Error(
        `DevFixtureAuthVerifier secret must be at least ${MIN_SECRET_LENGTH} characters`,
      );
    }
    this.secret = options.secret;
    this.expectedIssuer = options.expectedIssuer ?? DEFAULT_DEV_FIXTURE_ISSUER;
    this.now = options.now ?? (() => Date.now());
  }

  public async verify(token: string): Promise<VerifiedIdentity> {
    if (typeof token !== 'string' || token.length === 0 || token.length > 4096) {
      throw new AppError(401, 'UNAUTHORIZED', GENERIC_UNAUTHORIZED_MESSAGE);
    }

    const parts = token.split('.');
    if (parts.length !== 3) {
      throw new AppError(401, 'UNAUTHORIZED', GENERIC_UNAUTHORIZED_MESSAGE);
    }
    const [headerB64, payloadB64, signatureB64] = parts;
    if (!headerB64 || !payloadB64 || !signatureB64) {
      throw new AppError(401, 'UNAUTHORIZED', GENERIC_UNAUTHORIZED_MESSAGE);
    }

    const providedSig = decodeBase64Url(signatureB64);
    if (providedSig === null) {
      throw new AppError(401, 'UNAUTHORIZED', GENERIC_UNAUTHORIZED_MESSAGE);
    }

    const signingInput = `${headerB64}.${payloadB64}`;
    const expectedSig = computeHmacSignature(signingInput, this.secret);
    if (providedSig.length !== expectedSig.length || !timingSafeEqual(providedSig, expectedSig)) {
      throw new AppError(401, 'UNAUTHORIZED', GENERIC_UNAUTHORIZED_MESSAGE);
    }

    const headerBytes = decodeBase64Url(headerB64);
    const payloadBytes = decodeBase64Url(payloadB64);
    if (headerBytes === null || payloadBytes === null) {
      throw new AppError(401, 'UNAUTHORIZED', GENERIC_UNAUTHORIZED_MESSAGE);
    }

    const header = safeParseJsonObject(headerBytes);
    const payload = safeParseJsonObject(payloadBytes);
    if (header === null || payload === null) {
      throw new AppError(401, 'UNAUTHORIZED', GENERIC_UNAUTHORIZED_MESSAGE);
    }

    if (header.alg !== TOKEN_ALG || header.typ !== TOKEN_TYPE) {
      throw new AppError(401, 'UNAUTHORIZED', GENERIC_UNAUTHORIZED_MESSAGE);
    }

    const issuer = typeof payload.iss === 'string' ? payload.iss.trim() : '';
    const subject = typeof payload.sub === 'string' ? payload.sub.trim() : '';
    const exp = payload.exp;
    const emailVerified = payload.email_verified;

    if (
      issuer.length === 0 ||
      issuer !== this.expectedIssuer ||
      subject.length === 0 ||
      typeof exp !== 'number' ||
      !Number.isFinite(exp) ||
      !Number.isInteger(exp) ||
      typeof emailVerified !== 'boolean' ||
      emailVerified !== true
    ) {
      throw new AppError(401, 'UNAUTHORIZED', GENERIC_UNAUTHORIZED_MESSAGE);
    }

    if (payload.iat !== undefined && (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat))) {
      throw new AppError(401, 'UNAUTHORIZED', GENERIC_UNAUTHORIZED_MESSAGE);
    }

    const nowSeconds = Math.floor(this.now() / 1000);
    if (exp <= nowSeconds) {
      throw new AppError(401, 'UNAUTHORIZED', GENERIC_UNAUTHORIZED_MESSAGE);
    }

    let email: string | null = null;
    if (payload.email !== undefined && payload.email !== null) {
      if (typeof payload.email !== 'string') {
        throw new AppError(401, 'UNAUTHORIZED', GENERIC_UNAUTHORIZED_MESSAGE);
      }
      const normalized = payload.email.trim().toLowerCase();
      email = normalized.length > 0 ? normalized : null;
    }

    return {
      issuer,
      subject,
      email,
      emailVerified,
    };
  }
}
