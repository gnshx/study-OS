import { describe, expect, it } from 'vitest';
import {
  EnvValidationError,
  parseApiEnv,
  parseJobRunnerEnv,
  parseWebEnv,
} from '../env.js';

const validApiBase = {
  NODE_ENV: 'development',
  AUTH_MODE: 'dev_fixture',
  DATABASE_URL: 'postgresql://studyos:studyos@localhost:5432/studyos',
  REDIS_URL: 'redis://localhost:6379',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_BUCKET: 'studyos-local',
  CORS_ORIGIN: 'http://localhost:3000',
};

describe('parseApiEnv', () => {
  it('parses valid development environment with defaults', () => {
    const env = parseApiEnv(validApiBase);
    expect(env.PORT).toBe(4000);
    expect(env.HOST).toBe('0.0.0.0');
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.AUTH_MODE).toBe('dev_fixture');
    expect(env.S3_FORCE_PATH_STYLE).toBe(true);
    expect(env.S3_PRESIGN_TTL_SECONDS).toBe(60);
    expect(env.WS_HEARTBEAT_SECONDS).toBe(25);
    expect(env.PRESENCE_TTL_SECONDS).toBe(60);
  });

  it('rejects missing required variables', () => {
    expect(() => parseApiEnv({ NODE_ENV: 'development' })).toThrow(EnvValidationError);
    try {
      parseApiEnv({ NODE_ENV: 'development' });
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      const envError = error as EnvValidationError;
      const paths = envError.issues.map((issue) => issue.path);
      expect(paths).toContain('DATABASE_URL');
      expect(paths).toContain('REDIS_URL');
      expect(paths).toContain('S3_ENDPOINT');
      expect(paths).toContain('S3_BUCKET');
      expect(paths).toContain('CORS_ORIGIN');
    }
  });

  it('rejects malformed URLs and invalid boolean strings', () => {
    expect(() =>
      parseApiEnv({
        ...validApiBase,
        DATABASE_URL: 'http://localhost:5432/studyos',
        REDIS_URL: 'not-a-url',
        S3_FORCE_PATH_STYLE: 'maybe',
      }),
    ).toThrow(EnvValidationError);
  });

  it('rejects AUTH_MODE=dev_fixture in staging and production', () => {
    for (const nodeEnv of ['staging', 'production'] as const) {
      expect(() =>
        parseApiEnv({
          ...validApiBase,
          NODE_ENV: nodeEnv,
          AUTH_MODE: 'dev_fixture',
          INTERNAL_SERVICE_TOKEN: 'a'.repeat(32),
        }),
      ).toThrow(/dev_fixture/);
    }
  });

  it('requires INTERNAL_SERVICE_TOKEN >= 24 chars in staging and production', () => {
    for (const nodeEnv of ['staging', 'production'] as const) {
      expect(() =>
        parseApiEnv({
          ...validApiBase,
          NODE_ENV: nodeEnv,
          AUTH_MODE: 'oidc',
          INTERNAL_SERVICE_TOKEN: 'too-short',
        }),
      ).toThrow(/INTERNAL_SERVICE_TOKEN/);

      const parsed = parseApiEnv({
        ...validApiBase,
        NODE_ENV: nodeEnv,
        AUTH_MODE: 'oidc',
        INTERNAL_SERVICE_TOKEN: 's'.repeat(24),
        CORS_ORIGIN: 'https://app.studyos.example, https://admin.studyos.example',
      });
      expect(parsed.INTERNAL_SERVICE_TOKEN).toHaveLength(24);
    }
  });

  it('defaults NODE_ENV to production and rejects whitespace-padded INTERNAL_SERVICE_TOKEN', () => {
    const { NODE_ENV: _ignored, ...withoutNodeEnv } = validApiBase;
    expect(() => parseApiEnv(withoutNodeEnv)).toThrow(/dev_fixture/);
    expect(() =>
      parseApiEnv({
        ...withoutNodeEnv,
        AUTH_MODE: 'oidc',
        INTERNAL_SERVICE_TOKEN: ` ${'x'.repeat(24)} `,
      }),
    ).toThrow(/whitespace/);

    expect(() =>
      parseJobRunnerEnv({
        ...withoutNodeEnv,
        AUTH_MODE: 'oidc',
      }),
    ).toThrow(/INTERNAL_SERVICE_TOKEN/);

    expect(() =>
      parseWebEnv({
        NEXT_PUBLIC_API_URL: 'https://api.studyos.example',
        NEXT_PUBLIC_AUTH_MODE: 'dev_fixture',
      }),
    ).toThrow(/dev_fixture/);
  });

  it('rejects wildcard CORS_ORIGIN in production', () => {
    expect(() =>
      parseApiEnv({
        ...validApiBase,
        NODE_ENV: 'production',
        AUTH_MODE: 'oidc',
        CORS_ORIGIN: '*',
        INTERNAL_SERVICE_TOKEN: 'x'.repeat(32),
      }),
    ).toThrow(/wildcard/);
  });
});

describe('parseJobRunnerEnv', () => {
  it('parses valid job runner config and enforces strict staging invariants', () => {
    const devEnv = parseJobRunnerEnv(validApiBase);
    expect(devEnv.WORKER_CONCURRENCY).toBe(2);
    expect(devEnv.JOB_MAX_ATTEMPTS).toBe(3);

    expect(() =>
      parseJobRunnerEnv({
        ...validApiBase,
        NODE_ENV: 'staging',
        AUTH_MODE: 'dev_fixture',
        INTERNAL_SERVICE_TOKEN: 't'.repeat(24),
      }),
    ).toThrow(EnvValidationError);

    expect(() =>
      parseJobRunnerEnv({
        ...validApiBase,
        NODE_ENV: 'production',
        AUTH_MODE: 'oidc',
      }),
    ).toThrow(/INTERNAL_SERVICE_TOKEN/);
  });
});

describe('parseWebEnv', () => {
  it('validates public web URLs and rejects dev_fixture in production', () => {
    const env = parseWebEnv({
      NODE_ENV: 'development',
      NEXT_PUBLIC_API_URL: 'http://localhost:4000',
      NEXT_PUBLIC_WS_URL: 'ws://localhost:4000/ws/v1',
      NEXT_PUBLIC_AUTH_MODE: 'dev_fixture',
    });
    expect(env.NEXT_PUBLIC_API_URL).toBe('http://localhost:4000');
    expect(env.NEXT_PUBLIC_AUTH_MODE).toBe('dev_fixture');

    expect(() =>
      parseWebEnv({
        NODE_ENV: 'production',
        NEXT_PUBLIC_API_URL: 'https://api.studyos.example',
        NEXT_PUBLIC_AUTH_MODE: 'dev_fixture',
      }),
    ).toThrow(/dev_fixture/);

    expect(() =>
      parseWebEnv({
        NODE_ENV: 'production',
        NEXT_PUBLIC_API_URL: 'ftp://api.studyos.example',
      }),
    ).toThrow(EnvValidationError);
  });
});
