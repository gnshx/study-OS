import 'reflect-metadata';
import { createHash, generateKeyPairSync, randomUUID, sign as cryptoSign } from 'node:crypto';
import type { ApiEnv } from '@studyos/config';
import type { Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { AiService } from '../ai/ai.service.js';
import type { AiWorkerClientLike, AuthorizedChunkInput } from '../ai/ai-worker-client.js';
import { computeSha256Hex } from '../ai/rag-utils.js';
import { AuthService } from '../auth/auth.service.js';
import { OidcAuthVerifier } from '../auth/oidc-auth-verifier.js';
import type { DatabaseService } from '../database/database.service.js';
import type { TelemetryService } from '../safety/telemetry.service.js';

function createTestEnv(overrides: Partial<ApiEnv> = {}): ApiEnv {
  return {
    NODE_ENV: 'test',
    PORT: 0,
    HOST: '127.0.0.1',
    LOG_LEVEL: 'error',
    AUTH_MODE: 'oidc',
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

function signRsaJwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  privateKey: ReturnType<typeof generateKeyPairSync>['privateKey'],
): string {
  const h = Buffer.from(JSON.stringify(header), 'utf8').toString('base64url');
  const p = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = cryptoSign('RSA-SHA256', Buffer.from(`${h}.${p}`, 'ascii'), privateKey).toString('base64url');
  return `${h}.${p}.${sig}`;
}

function createFakeAiDb(ids: {
  threadId: string;
  notebookId: string;
  versionId: string;
  resourceId: string;
  chunkId: string;
}) {
  const insertedAssistantParams: unknown[] = [];
  const chunkText = 'Raft guarantees election safety across network partitions.';

  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    if (sql.includes('SELECT id FROM users')) {
      return { rows: [{ id: 'user-1' }] };
    }
    if (sql.includes('FROM ai_threads')) {
      return {
        rows: [
          {
            id: ids.threadId,
            owner_id: 'user-1',
            notebook_id: ids.notebookId,
            purpose: 'qa',
            created_at: new Date(),
            updated_at: new Date(),
          },
        ],
      };
    }
    if (sql.includes('FROM usage_ledger')) {
      return { rows: [{ used_count: 0 }] };
    }
    if (sql.includes('SELECT DISTINCT rv.id AS version_id')) {
      return { rows: [{ version_id: ids.versionId }] };
    }
    if (sql.includes('FROM resource_chunks rc')) {
      return {
        rows: [
          {
            chunk_id: ids.chunkId,
            resource_id: ids.resourceId,
            version_id: ids.versionId,
            page_start: 1,
            page_end: 1,
            heading: 'Safety',
            text: chunkText,
            chunk_index: 0,
          },
        ],
      };
    }
    if (sql.includes('INSERT INTO ai_messages') && sql.includes("'assistant'")) {
      insertedAssistantParams.push(...(params ?? []));
      return { rows: [{ id: randomUUID() }] };
    }
    return { rows: [] };
  });

  const db = {
    query,
    withTransaction: vi.fn(async (fn: (client: { query: typeof query }) => Promise<unknown>) =>
      fn({ query }),
    ),
  } as unknown as DatabaseService;

  return { db, insertedAssistantParams, chunkText };
}

describe('Phase 11 & 13 remediation tests', () => {
  it('calls aiWorkerClient.generateAnswer and persists dynamic worker modelId and promptVersion', async () => {
    const ids = {
      threadId: randomUUID(),
      notebookId: randomUUID(),
      versionId: randomUUID(),
      resourceId: randomUUID(),
      chunkId: randomUUID(),
    };
    const { db, insertedAssistantParams, chunkText } = createFakeAiDb(ids);
    const generateAnswer = vi.fn(async (input: { question: string; authorizedChunks: AuthorizedChunkInput[] }) => ({
      provider: 'openai_compat' as const,
      modelId: 'gpt-4o-mini-2026',
      status: 'grounded' as const,
      answer: 'Raft guarantees election safety across network partitions. [1]',
      citations: [
        {
          ordinal: 1,
          resourceId: ids.resourceId,
          versionId: ids.versionId,
          chunkId: ids.chunkId,
          pageStart: 1,
          pageEnd: 1,
          excerpt: chunkText,
          excerptHash: computeSha256Hex(chunkText),
        },
      ],
      reason: 'GROUNDED',
      supportRatio: 1,
    }));

    const worker: AiWorkerClientLike = {
      parseAndChunk: vi.fn(),
      embed: vi.fn(async () => ({
        modelId: 'det-hash-384-v1',
        dim: 384,
        vectors: [Array.from({ length: 384 }, (_, idx) => (idx === 0 ? 1 : 0))],
      })),
      verifyAnswer: vi.fn(),
      generateAnswer,
      generateStudioArtifact: vi.fn(),
    };

    const telemetry = {
      recordEvent: vi.fn(async () => ({ accepted: true })),
    } as unknown as TelemetryService;

    const service = new AiService(db, worker, telemetry);
    const result = await service.postThreadMessage('user-1', ids.threadId, {
      content: 'What does Raft guarantee?',
    });

    expect(generateAnswer).toHaveBeenCalledTimes(1);
    expect(worker.verifyAnswer).not.toHaveBeenCalled();
    expect(result.status).toBe('grounded');
    expect(result.modelId).toBe('gpt-4o-mini-2026');
    expect(result.citations).toHaveLength(1);
    // Persisted model_id and prompt_version match worker response
    expect(insertedAssistantParams[3]).toBe('gpt-4o-mini-2026');
    expect(insertedAssistantParams[4]).toBe('openai-compat-v1');
  });

  it('fails closed to abstention when aiWorkerClient.generateAnswer throws', async () => {
    const ids = {
      threadId: randomUUID(),
      notebookId: randomUUID(),
      versionId: randomUUID(),
      resourceId: randomUUID(),
      chunkId: randomUUID(),
    };
    const { db } = createFakeAiDb(ids);
    const worker: AiWorkerClientLike = {
      parseAndChunk: vi.fn(),
      embed: vi.fn(async () => ({
        modelId: 'det-hash-384-v1',
        dim: 384,
        vectors: [Array.from({ length: 384 }, (_, idx) => (idx === 0 ? 1 : 0))],
      })),
      verifyAnswer: vi.fn(),
      generateAnswer: vi.fn(async () => {
        throw new Error('Worker timeout');
      }),
      generateStudioArtifact: vi.fn(),
    };
    const telemetry = {
      recordEvent: vi.fn(async () => ({ accepted: true })),
    } as unknown as TelemetryService;

    const service = new AiService(db, worker, telemetry);
    const result = await service.postThreadMessage('user-1', ids.threadId, {
      content: 'What does Raft guarantee?',
    });

    expect(result.status).toBe('abstained');
    expect(result.citations).toEqual([]);
  });

  it('returns 501 OIDC_NOT_CONFIGURED when OIDC PKCE flow is unconfigured', async () => {
    const prevClientId = process.env.OIDC_CLIENT_ID;
    const prevRedirect = process.env.OIDC_REDIRECT_URI;
    delete process.env.OIDC_CLIENT_ID;
    delete process.env.OIDC_REDIRECT_URI;
    try {
      const authService = new AuthService(
        createTestEnv({ AUTH_MODE: 'oidc', OIDC_ISSUER: undefined }),
        { verify: vi.fn() },
        {} as DatabaseService,
        { recordEvent: vi.fn(async () => ({ accepted: true })) } as unknown as TelemetryService,
      );
      await expect(authService.startOidc('web')).rejects.toMatchObject({
        status: 501,
        details: { reason: 'OIDC_NOT_CONFIGURED' },
      });
    } finally {
      if (prevClientId !== undefined) process.env.OIDC_CLIENT_ID = prevClientId;
      if (prevRedirect !== undefined) process.env.OIDC_REDIRECT_URI = prevRedirect;
    }
  });

  it('performs PKCE S256 start -> exchange, sets cookies, and rejects replayed/invalid state', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'pkce-rsa-1', use: 'sig', alg: 'RS256' };
    const issuer = 'https://oidc.studyos.test';
    const audience = 'studyos-client';
    const nowSec = Math.floor(Date.now() / 1000);
    const idToken = signRsaJwt(
      { alg: 'RS256', kid: 'pkce-rsa-1', typ: 'JWT' },
      {
        iss: issuer,
        aud: audience,
        sub: 'oidc-sub-42',
        email: 'student@university.edu',
        email_verified: true,
        iat: nowSec - 5,
        exp: nowSec + 300,
      },
      privateKey,
    );

    const verifier = new OidcAuthVerifier({
      issuer,
      audience,
      jwksUri: `${issuer}/.well-known/jwks.json`,
      fetchFn: async () =>
        new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });

    const userId = randomUUID();
    const fakeQuery = vi.fn(async (sql: string) => {
      if (sql.includes('FROM users') && sql.includes('FOR UPDATE')) {
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO users') || sql.includes('UPDATE users')) {
        return {
          rows: [
            {
              id: userId,
              external_issuer: issuer,
              external_subject: 'oidc-sub-42',
              normalized_email: 'student@university.edu',
              email_verified: true,
              status: 'active',
              platform_role: 'user',
              adult_attested_at: new Date(),
              terms_version: '2026-12-22',
              terms_accepted_at: new Date(),
              created_at: new Date(),
            },
          ],
        };
      }
      if (sql.includes('FROM profiles p')) {
        return { rows: [{ display_name: 'Student', declared_level: null, topic_count: 0 }] };
      }
      return { rows: [] };
    });
    const fakeDb = {
      query: fakeQuery,
      withTransaction: vi.fn(async (fn: (client: { query: typeof fakeQuery }) => Promise<unknown>) =>
        fn({ query: fakeQuery }),
      ),
    } as unknown as DatabaseService;

    const prevClientId = process.env.OIDC_CLIENT_ID;
    const prevRedirect = process.env.OIDC_REDIRECT_URI;
    process.env.OIDC_CLIENT_ID = audience;
    process.env.OIDC_REDIRECT_URI = 'https://app.studyos.test/auth';

    let capturedCodeVerifier = '';
    const authService = new AuthService(
      createTestEnv({ AUTH_MODE: 'oidc', OIDC_ISSUER: issuer, OIDC_AUDIENCE: audience }),
      verifier,
      fakeDb,
      { recordEvent: vi.fn(async () => ({ accepted: true })) } as unknown as TelemetryService,
    );

    authService.configureOidcFetchForTest(async (url, init) => {
      const urlStr = String(url);
      if (urlStr.endsWith('/.well-known/openid-configuration')) {
        return new Response(
          JSON.stringify({
            authorization_endpoint: `${issuer}/authorize`,
            token_endpoint: `${issuer}/token`,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (urlStr === `${issuer}/token`) {
        const bodyParams = new URLSearchParams(String(init?.body ?? ''));
        capturedCodeVerifier = bodyParams.get('code_verifier') ?? '';
        expect(bodyParams.get('code')).toBe('auth-code-123');
        expect(bodyParams.get('grant_type')).toBe('authorization_code');
        return new Response(JSON.stringify({ id_token: idToken }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    });

    try {
      const started = await authService.startOidc('web');
      const authUrl = new URL(started.authorizationUrl);
      expect(authUrl.origin + authUrl.pathname).toBe(`${issuer}/authorize`);
      expect(started.codeChallengeMethod).toBe('S256');
      const challenge = authUrl.searchParams.get('code_challenge');
      expect(challenge).toBeTruthy();

      const cookieMock = vi.fn();
      const res = { cookie: cookieMock, clearCookie: vi.fn() } as unknown as Response;
      const exchanged = await authService.exchangeOidcCode(
        {
          code: 'auth-code-123',
          state: started.state,
          adultAttested: true,
          termsAccepted: true,
          termsVersion: '2026-12-22',
        },
        res,
      );

      const expectedChallenge = createHash('sha256')
        .update(capturedCodeVerifier, 'ascii')
        .digest('base64url');
      expect(expectedChallenge).toBe(challenge);
      expect(exchanged.user.id).toBe(userId);
      expect(cookieMock).toHaveBeenCalledTimes(2);

      // Replaying the same state must fail 401 (single-use)
      await expect(
        authService.exchangeOidcCode(
          {
            code: 'auth-code-123',
            state: started.state,
            adultAttested: true,
            termsAccepted: true,
            termsVersion: '2026-12-22',
          },
          res,
        ),
      ).rejects.toMatchObject({ status: 401 });
    } finally {
      if (prevClientId !== undefined) process.env.OIDC_CLIENT_ID = prevClientId;
      else delete process.env.OIDC_CLIENT_ID;
      if (prevRedirect !== undefined) process.env.OIDC_REDIRECT_URI = prevRedirect;
      else delete process.env.OIDC_REDIRECT_URI;
    }
  });
});
