import 'reflect-metadata';
import { type ArgumentsHost, type ExecutionContext, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type ApiEnv, createLogger } from '@studyos/config';
import { ErrorEnvelopeSchema, HealthResponseSchema, z } from '@studyos/contracts';
import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { AuthGuard, IS_PUBLIC_KEY } from '../auth/auth.guard.js';
import { assertValidCsrf, verifyCsrfDoubleSubmit } from '../auth/csrf.js';
import {
  DevFixtureAuthVerifier,
  signDevFixtureToken,
} from '../auth/dev-fixture-verifier.js';
import { AppError } from '../common/app-error.js';
import { HttpExceptionFilter } from '../common/http-exception.filter.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import type { DatabaseService } from '../database/database.service.js';
import { HealthController } from '../health/health.controller.js';

const TEST_SECRET = 'studyos-dev-fixture-secret-0123456789';

function createSilentLogger() {
  const lines: string[] = [];
  const logger = createLogger('api-test', {
    level: 'debug',
    write: (line) => {
      lines.push(line);
    },
  });
  return { logger, lines };
}

function createTestEnv(overrides: Partial<ApiEnv> = {}): ApiEnv {
  return {
    NODE_ENV: 'test',
    PORT: 4000,
    HOST: '127.0.0.1',
    LOG_LEVEL: 'info',
    AUTH_MODE: 'dev_fixture',
    DATABASE_URL: 'postgresql://studyos:studyos@127.0.0.1:5432/studyos',
    REDIS_URL: 'redis://127.0.0.1:6379',
    S3_ENDPOINT: 'http://127.0.0.1:9000',
    S3_BUCKET: 'studyos-dev',
    S3_REGION: 'us-east-1',
    S3_FORCE_PATH_STYLE: true,
    S3_PRESIGN_TTL_SECONDS: 60,
    CORS_ORIGIN: 'http://localhost:3000',
    SESSION_COOKIE_NAME: 'studyos_session',
    CSRF_COOKIE_NAME: 'studyos_csrf',
    WS_HEARTBEAT_SECONDS: 25,
    PRESENCE_TTL_SECONDS: 60,
    ...overrides,
  };
}

describe('DevFixtureAuthVerifier', () => {
  it('verifies a valid HS256 dev fixture token', async () => {
    const nowMs = 1_800_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);
    const verifier = new DevFixtureAuthVerifier({
      nodeEnv: 'test',
      secret: TEST_SECRET,
      now: () => nowMs,
    });

    const token = signDevFixtureToken(
      {
        sub: 'user-abc-123',
        email: 'Alice@Example.EDU',
        email_verified: true,
        iat: nowSec,
        exp: nowSec + 300,
      },
      TEST_SECRET,
    );

    const identity = await verifier.verify(token);
    expect(identity).toEqual({
      issuer: 'https://dev-fixture.studyos.local',
      subject: 'user-abc-123',
      email: 'alice@example.edu',
      emailVerified: true,
    });
  });

  it('rejects expired tokens', async () => {
    const nowMs = 1_800_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);
    const verifier = new DevFixtureAuthVerifier({
      nodeEnv: 'test',
      secret: TEST_SECRET,
      now: () => nowMs,
    });

    const token = signDevFixtureToken(
      {
        sub: 'user-expired',
        email_verified: true,
        iat: nowSec - 600,
        exp: nowSec - 1,
      },
      TEST_SECRET,
    );

    await expect(verifier.verify(token)).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });
  });

  it('rejects tampered payloads, wrong secrets, wrong issuer, and unverified emails', async () => {
    const nowMs = 1_800_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);
    const verifier = new DevFixtureAuthVerifier({
      nodeEnv: 'development',
      secret: TEST_SECRET,
      now: () => nowMs,
    });

    const validToken = signDevFixtureToken(
      {
        sub: 'user-1',
        email: 'user@example.edu',
        email_verified: true,
        iat: nowSec,
        exp: nowSec + 300,
      },
      TEST_SECRET,
    );

    const parts = validToken.split('.');
    const tamperedPayload = Buffer.from(
      JSON.stringify({
        iss: 'https://dev-fixture.studyos.local',
        sub: 'admin-override',
        email_verified: true,
        exp: nowSec + 300,
      }),
      'utf8',
    ).toString('base64url');
    const tampered = `${parts[0]}.${tamperedPayload}.${parts[2]}`;

    await expect(verifier.verify(tampered)).rejects.toMatchObject({ status: 401 });

    const wrongSecretToken = signDevFixtureToken(
      { sub: 'user-1', email_verified: true, exp: nowSec + 300 },
      'another-secret-value-0123456789',
    );
    await expect(verifier.verify(wrongSecretToken)).rejects.toMatchObject({ status: 401 });

    const wrongIssuerToken = signDevFixtureToken(
      {
        iss: 'https://evil.example.com',
        sub: 'user-1',
        email_verified: true,
        exp: nowSec + 300,
      },
      TEST_SECRET,
    );
    await expect(verifier.verify(wrongIssuerToken)).rejects.toMatchObject({ status: 401 });

    const unverifiedToken = signDevFixtureToken(
      {
        sub: 'user-1',
        email_verified: false,
        exp: nowSec + 300,
      },
      TEST_SECRET,
    );
    await expect(verifier.verify(unverifiedToken)).rejects.toMatchObject({ status: 401 });
  });

  it('refuses construction in staging, production, or with short secrets', () => {
    expect(
      () => new DevFixtureAuthVerifier({ nodeEnv: 'staging', secret: TEST_SECRET }),
    ).toThrow(/staging/);
    expect(
      () => new DevFixtureAuthVerifier({ nodeEnv: 'production', secret: TEST_SECRET }),
    ).toThrow(/production/);
    expect(
      () => new DevFixtureAuthVerifier({ nodeEnv: 'test', secret: 'too-short' }),
    ).toThrow(/16/);
  });
});

describe('CSRF double-submit helper', () => {
  it('validates matching tokens and rejects missing or mismatched tokens', () => {
    expect(verifyCsrfDoubleSubmit('csrf-abc-123456', 'csrf-abc-123456')).toBe(true);
    expect(verifyCsrfDoubleSubmit('csrf-abc-123456', 'csrf-xyz-999999')).toBe(false);
    expect(verifyCsrfDoubleSubmit(undefined, 'csrf-abc-123456')).toBe(false);
    expect(verifyCsrfDoubleSubmit('csrf-abc-123456', undefined)).toBe(false);
    expect(verifyCsrfDoubleSubmit('', '')).toBe(false);
    expect(verifyCsrfDoubleSubmit('abc', ['abc'])).toBe(false);
  });

  it('enforces CSRF only on mutating methods', () => {
    expect(() =>
      assertValidCsrf({ method: 'GET', cookies: {}, headers: {} }),
    ).not.toThrow();

    expect(() =>
      assertValidCsrf({ method: 'POST', cookies: { studyos_csrf: 'tok-1234' }, headers: {} }),
    ).toThrowError(AppError);

    expect(() =>
      assertValidCsrf({
        method: 'DELETE',
        cookies: { studyos_csrf: 'tok-1234' },
        headers: { 'x-csrf-token': 'tok-1234' },
      }),
    ).not.toThrow();
  });
});

describe('ZodValidationPipe', () => {
  const schema = z.object({
    email: z.string().email(),
    password: z.string().min(12),
  });

  it('returns parsed value when valid', () => {
    const pipe = new ZodValidationPipe(schema);
    expect(pipe.transform({ email: 'a@b.edu', password: 'super-secret-password' })).toEqual({
      email: 'a@b.edu',
      password: 'super-secret-password',
    });
  });

  it('throws AppError(400, VALIDATION_ERROR) with sanitized paths and no raw values', () => {
    const pipe = new ZodValidationPipe(schema);
    try {
      pipe.transform({ email: 'not-an-email', password: 'short' });
      expect.unreachable('Expected validation error');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      const appError = error as AppError;
      expect(appError.status).toBe(400);
      expect(appError.code).toBe('VALIDATION_ERROR');
      const serialized = JSON.stringify(appError.details);
      expect(serialized).toContain('email');
      expect(serialized).toContain('password');
      expect(serialized).not.toContain('not-an-email');
      expect(serialized).not.toContain('short');
    }
  });
});

describe('HttpExceptionFilter', () => {
  function invokeFilter(exception: unknown, requestId = 'req-test-123456') {
    const { logger } = createSilentLogger();
    const filter = new HttpExceptionFilter(logger);
    const setHeader = vi.fn();
    let capturedStatus = 0;
    let capturedBody: unknown;

    const req = { requestId, headers: {} } as unknown as Request;
    const res = {
      headersSent: false,
      setHeader,
      status: (code: number) => {
        capturedStatus = code;
        return res;
      },
      json: (payload: unknown) => {
        capturedBody = payload;
        return res;
      },
    } as unknown as Response;

    const host = {
      switchToHttp: () => ({
        getRequest: () => req,
        getResponse: () => res,
      }),
    } as unknown as ArgumentsHost;

    filter.catch(exception, host);
    return { status: capturedStatus, body: capturedBody, setHeader };
  }

  it('maps AppError including VALIDATION_ERROR into strict ErrorEnvelopeSchema JSON', () => {
    const result = invokeFilter(
      new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', {
        issues: [{ path: 'email', code: 'invalid_string', message: 'Invalid email' }],
      }),
    );

    expect(result.status).toBe(400);
    const parsed = ErrorEnvelopeSchema.parse(result.body);
    expect(parsed.error.code).toBe('BAD_REQUEST');
    expect(parsed.error.requestId).toBe('req-test-123456');
    expect(parsed.error.details?.validationCode).toBe('VALIDATION_ERROR');
  });

  it('maps HttpException into strict ErrorEnvelopeSchema JSON', () => {
    const result = invokeFilter(new HttpException('Forbidden resource', 403));
    expect(result.status).toBe(403);
    const parsed = ErrorEnvelopeSchema.parse(result.body);
    expect(parsed.error.code).toBe('FORBIDDEN');
    expect(parsed.error.message).toBe('Forbidden resource');
  });

  it('hides stack traces and raw DB error messages for unknown errors', () => {
    const dbError = new Error('password authentication failed for user "postgres" at 10.0.0.5');
    dbError.stack = 'Error: secret\n    at internal/pg/client.js:42:9';

    const result = invokeFilter(dbError);
    expect(result.status).toBe(500);
    const parsed = ErrorEnvelopeSchema.parse(result.body);
    expect(parsed.error.code).toBe('INTERNAL_ERROR');
    expect(parsed.error.message).toBe('Internal server error');
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain('postgres');
    expect(serialized).not.toContain('10.0.0.5');
    expect(serialized).not.toContain('client.js');
    expect(parsed.error.details).toBeUndefined();
  });
});

describe('HealthController', () => {
  function createMockResponse() {
    let statusCode = 200;
    const res = {
      status(code: number) {
        statusCode = code;
        return res;
      },
    } as unknown as Response;
    return {
      res,
      getStatus: () => statusCode,
    };
  }

  it('returns 200 ok when Postgres and Redis are healthy', async () => {
    const database = { healthCheck: vi.fn().mockResolvedValue('ok') } as unknown as DatabaseService;
    const redis = { ping: vi.fn().mockResolvedValue('PONG') };
    const controller = new HealthController(database, redis);
    const mockRes = createMockResponse();

    const body = await controller.getHealth(mockRes.res);
    expect(mockRes.getStatus()).toBe(200);
    const parsed = HealthResponseSchema.parse(body);
    expect(parsed.status).toBe('ok');
    expect(parsed.service).toBe('api');
    expect(parsed.checks).toEqual({ database: 'ok', redis: 'ok' });
  });

  it('returns 200 degraded when Redis fails while Postgres is up', async () => {
    const database = { healthCheck: vi.fn().mockResolvedValue('ok') } as unknown as DatabaseService;
    const redis = { ping: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')) };
    const controller = new HealthController(database, redis);
    const mockRes = createMockResponse();

    const body = await controller.getHealth(mockRes.res);
    expect(mockRes.getStatus()).toBe(200);
    const parsed = HealthResponseSchema.parse(body);
    expect(parsed.status).toBe('degraded');
    expect(parsed.checks).toEqual({ database: 'ok', redis: 'error' });
  });

  it('returns 503 degraded when Postgres is down', async () => {
    const database = {
      healthCheck: vi.fn().mockResolvedValue('error'),
    } as unknown as DatabaseService;
    const redis = { ping: vi.fn().mockResolvedValue('PONG') };
    const controller = new HealthController(database, redis);
    const mockRes = createMockResponse();

    const body = await controller.getHealth(mockRes.res);
    expect(mockRes.getStatus()).toBe(503);
    const parsed = HealthResponseSchema.parse(body);
    expect(parsed.status).toBe('degraded');
    expect(parsed.checks).toEqual({ database: 'error', redis: 'ok' });
  });
});

describe('AuthGuard', () => {
  function createContext(req: Partial<Request>, isPublic = false) {
    const reflector = {
      getAllAndOverride: vi.fn((key: string) => (key === IS_PUBLIC_KEY ? isPublic : undefined)),
    } as unknown as Reflector;
    const context = {
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext;
    return { reflector, context };
  }

  it('denies unauthenticated requests, enforces CSRF on cookie writes, and denies suspended users', async () => {
    const nowMs = 1_800_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);
    const verifier = new DevFixtureAuthVerifier({
      nodeEnv: 'test',
      secret: TEST_SECRET,
      now: () => nowMs,
    });
    const token = signDevFixtureToken(
      { sub: 'sub-1', email: 'a@b.edu', email_verified: true, iat: nowSec, exp: nowSec + 300 },
      TEST_SECRET,
    );

    const activeDb = {
      query: vi.fn().mockResolvedValue({
        rows: [
          {
            id: '00000000-0000-4000-8000-000000000001',
            external_issuer: 'https://dev-fixture.studyos.local',
            external_subject: 'sub-1',
            normalized_email: 'a@b.edu',
            status: 'active',
            platform_role: 'user',
          },
        ],
      }),
    } as unknown as DatabaseService;

    const env = createTestEnv();

    // Public route bypasses auth
    const pub = createContext({ method: 'GET', headers: {}, cookies: {} }, true);
    const pubGuard = new AuthGuard(pub.reflector, verifier, activeDb, env);
    await expect(pubGuard.canActivate(pub.context)).resolves.toBe(true);

    // Missing auth denied
    const missing = createContext({ method: 'GET', headers: {}, cookies: {} });
    const missingGuard = new AuthGuard(missing.reflector, verifier, activeDb, env);
    await expect(missingGuard.canActivate(missing.context)).rejects.toMatchObject({ status: 401 });

    // Cookie POST without CSRF denied
    const noCsrf = createContext({
      method: 'POST',
      headers: {},
      cookies: { studyos_session: token },
    });
    const csrfGuard = new AuthGuard(noCsrf.reflector, verifier, activeDb, env);
    await expect(csrfGuard.canActivate(noCsrf.context)).rejects.toMatchObject({
      status: 403,
      code: 'CSRF_INVALID',
    });

    // Valid Bearer attaches req.actor
    const validReq: Partial<Request> = {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      cookies: {},
    };
    const valid = createContext(validReq);
    const validGuard = new AuthGuard(valid.reflector, verifier, activeDb, env);
    await expect(validGuard.canActivate(valid.context)).resolves.toBe(true);
    expect(validReq.actor?.userId).toBe('00000000-0000-4000-8000-000000000001');

    // Suspended account denied
    const suspendedDb = {
      query: vi.fn().mockResolvedValue({
        rows: [
          {
            id: '00000000-0000-4000-8000-000000000002',
            external_issuer: 'https://dev-fixture.studyos.local',
            external_subject: 'sub-1',
            normalized_email: 'a@b.edu',
            status: 'suspended',
            platform_role: 'user',
          },
        ],
      }),
    } as unknown as DatabaseService;
    const susp = createContext({
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
      cookies: {},
    });
    const suspGuard = new AuthGuard(susp.reflector, verifier, suspendedDb, env);
    await expect(suspGuard.canActivate(susp.context)).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });
  });
});
