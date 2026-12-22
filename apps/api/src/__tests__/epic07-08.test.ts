import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { type ApiEnv, createLogger } from '@studyos/config';
import { ErrorEnvelopeSchema, GroundedAnswerSchema, ResourceSchema } from '@studyos/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AiWorkerClient,
  type AiWorkerClientLike,
  AiWorkerParseRejectedError,
  type AuthorizedChunkInput,
  EXPECTED_EMBEDDING_DIM,
} from '../ai/ai-worker-client.js';
import {
  ABSTENTION_MESSAGE,
  buildExtractiveAnswer,
  computeSha256Hex,
  extractContentTokens,
  formatVectorLiteral,
  reciprocalRankFuse,
  reconstructExcerpt,
} from '../ai/rag-utils.js';
import { DevFixtureAuthVerifier } from '../auth/dev-fixture-verifier.js';
import { AppError } from '../common/app-error.js';
import { DatabaseService } from '../database/database.service.js';
import type { StorageAdapter } from '../library/storage.service.js';
import { createApp } from '../main.js';

const TEST_SECRET = 'studyos-p4-dev-fixture-secret-0123456789';
const TEST_EMAIL_DOMAIN = 'test-p4.local';
const TEST_INTERNAL_TOKEN = 'studyos-p4-internal-worker-token-012345';

function createSilentLogger() {
  return createLogger('api-p4-test', {
    level: 'error',
    write: () => {},
  });
}

function createTestEnv(overrides: Partial<ApiEnv> = {}): ApiEnv {
  return {
    NODE_ENV: 'test',
    PORT: 0,
    HOST: '127.0.0.1',
    LOG_LEVEL: 'error',
    AUTH_MODE: 'dev_fixture',
    DATABASE_URL: process.env.DATABASE_URL ?? 'postgresql://studyos:studyos@127.0.0.1:5432/studyos',
    REDIS_URL: process.env.REDIS_URL ?? 'redis://127.0.0.1:6379',
    S3_ENDPOINT: 'http://127.0.0.1:9000',
    S3_BUCKET: 'studyos-dev',
    S3_REGION: 'us-east-1',
    S3_FORCE_PATH_STYLE: true,
    S3_PRESIGN_TTL_SECONDS: 60,
    CORS_ORIGIN: 'http://localhost:3000',
    INTERNAL_SERVICE_TOKEN: TEST_INTERNAL_TOKEN,
    SESSION_COOKIE_NAME: 'studyos_session',
    CSRF_COOKIE_NAME: 'studyos_csrf',
    WS_HEARTBEAT_SECONDS: 25,
    PRESENCE_TTL_SECONDS: 60,
    ...overrides,
  };
}

class InMemoryStorageAdapter implements StorageAdapter {
  public readonly objects = new Map<string, { bytes: Buffer; contentType: string }>();
  public lastReadTtl: number | null = null;
  public lastUploadTtl: number | null = null;

  public async ensureBucketExists(): Promise<void> {}

  public async createUploadUrl(key: string, _contentType: string, expiresSeconds = 300): Promise<string> {
    this.lastUploadTtl = Math.min(Math.floor(expiresSeconds), 300);
    return `https://in-memory-s3.local/upload/${encodeURIComponent(key)}?expires=${this.lastUploadTtl}`;
  }

  public async createReadUrl(key: string, expiresSeconds = 60): Promise<string> {
    this.lastReadTtl = Math.min(Math.floor(expiresSeconds), 60);
    return `https://in-memory-s3.local/read/${encodeURIComponent(key)}?expires=${this.lastReadTtl}`;
  }

  public async getObjectBytes(key: string, maxBytes: number): Promise<Buffer> {
    const entry = this.objects.get(key);
    if (!entry) {
      throw new AppError(404, 'NOT_FOUND', 'Uploaded object not found');
    }
    if (entry.bytes.byteLength > maxBytes) {
      throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Uploaded file exceeds maximum allowed size');
    }
    return Buffer.from(entry.bytes);
  }

  public async putObjectBytes(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    this.objects.set(key, { bytes: Buffer.from(bytes), contentType });
  }

  public async copyObject(srcKey: string, destKey: string): Promise<void> {
    const entry = this.objects.get(srcKey);
    if (!entry) {
      throw new AppError(404, 'NOT_FOUND', 'Source object not found');
    }
    this.objects.set(destKey, { bytes: Buffer.from(entry.bytes), contentType: entry.contentType });
  }

  public async deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
  }
}

function deterministicEmbed(text: string): number[] {
  const vec = new Array<number>(EXPECTED_EMBEDDING_DIM).fill(0);
  const tokens = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  for (const tok of tokens.length > 0 ? tokens : ['empty']) {
    const digest = createHash('sha256').update(tok).digest();
    const idx = digest.readUInt16BE(0) % EXPECTED_EMBEDDING_DIM;
    const sign = (digest[2]! & 1) === 0 ? 1 : -1;
    vec[idx] = (vec[idx] ?? 0) + sign;
  }
  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0));
  if (norm === 0) {
    vec[0] = 1;
    return vec;
  }
  return vec.map((v) => v / norm);
}

class DeterministicTestAiWorker implements AiWorkerClientLike {
  public async parseAndChunk(filename: string, bytes: Uint8Array) {
    const raw = Buffer.from(bytes).toString('utf8');
    if (raw.includes('%%CORRUPT%%')) {
      throw new AiWorkerParseRejectedError('CORRUPT_PDF', 422, 'PDF structure is corrupted.');
    }
    // Extract payload text placed after "%PDF-1.4\n" and before "%%EOF"
    const body = raw
      .replace(/^%PDF-[^\n]*\n?/, '')
      .replace(/%%EOF[\s\S]*$/, '')
      .trim();
    const paragraphs = body
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
    const chunks = paragraphs.map((text, index) => ({
      chunkIndex: index,
      pageStart: index + 1,
      pageEnd: index + 1,
      charStart: 0,
      charEnd: text.length,
      heading: `Section ${index + 1}`,
      text,
      tokenCount: text.split(/\s+/).length,
      fingerprint: computeSha256Hex(text),
    }));
    return {
      filename,
      sha256: computeSha256Hex(bytes),
      sizeBytes: bytes.byteLength,
      pageCount: Math.max(1, chunks.length),
      pages: chunks.map((c) => ({ pageNumber: c.pageStart, charCount: c.text.length })),
      chunks,
    };
  }

  public async embed(texts: string[]) {
    return {
      modelId: 'det-hash-384-v1',
      dim: EXPECTED_EMBEDDING_DIM,
      vectors: texts.map((t) => deterministicEmbed(t)),
    };
  }

  public async verifyAnswer(
    rawStatus: 'grounded' | 'abstained',
    answerText: string,
    citedChunkIds: string[],
    authorizedChunks: AuthorizedChunkInput[],
  ) {
    const byId = new Map(authorizedChunks.map((c) => [c.chunkId, c]));
    if (authorizedChunks.length === 0 || rawStatus !== 'grounded' || citedChunkIds.length === 0) {
      return {
        status: 'abstained' as const,
        answer: ABSTENTION_MESSAGE,
        citations: [],
        reason: rawStatus !== 'grounded' ? 'MODEL_ABSTAINED' : 'NO_CITATIONS',
        supportRatio: 0,
      };
    }

    const uniqueIds: string[] = [];
    for (const cid of citedChunkIds) {
      if (!byId.has(cid)) {
        return {
          status: 'abstained' as const,
          answer: ABSTENTION_MESSAGE,
          citations: [],
          reason: 'UNAUTHORIZED_OR_FABRICATED_CITATION',
          supportRatio: 0,
        };
      }
      if (!uniqueIds.includes(cid)) {
        uniqueIds.push(cid);
      }
    }

    const answerTokens = extractContentTokens(answerText);
    const evidenceTokens = extractContentTokens(uniqueIds.map((id) => byId.get(id)!.text).join(' '));
    let overlap = 0;
    for (const tok of answerTokens) {
      if (evidenceTokens.has(tok)) {
        overlap += 1;
      }
    }
    const supportRatio = answerTokens.size > 0 ? overlap / answerTokens.size : 0;
    if (supportRatio < 0.35) {
      return {
        status: 'abstained' as const,
        answer: ABSTENTION_MESSAGE,
        citations: [],
        reason: 'INSUFFICIENT_EVIDENCE',
        supportRatio,
      };
    }

    return {
      status: 'grounded' as const,
      answer: answerText,
      citations: uniqueIds.map((cid, idx) => {
        const chunk = byId.get(cid)!;
        const excerpt = reconstructExcerpt(chunk.text, answerTokens, 400);
        return {
          ordinal: idx + 1,
          resourceId: chunk.resourceId,
          versionId: chunk.versionId,
          chunkId: chunk.chunkId,
          pageStart: chunk.pageStart,
          pageEnd: chunk.pageEnd,
          excerpt,
          excerptHash: computeSha256Hex(excerpt),
        };
      }),
      reason: 'GROUNDED',
      supportRatio,
    };
  }

  public async generateAnswer(input: {
    question: string;
    authorizedChunks: AuthorizedChunkInput[];
  }) {
    const draft = buildExtractiveAnswer(
      input.question,
      input.authorizedChunks.map((c, idx) => ({
        ...c,
        heading: c.heading ?? null,
        chunkIndex: idx,
        rrfScore: 1 / (60 + idx + 1),
        lexicalRank: idx + 1,
        vectorRank: idx + 1,
      })),
    );
    const verified = await this.verifyAnswer(
      draft.rawStatus,
      draft.answerText,
      draft.citedChunkIds,
      input.authorizedChunks,
    );
    return {
      provider: 'local' as const,
      modelId: 'extractive-local-v1',
      ...verified,
    };
  }

  public async generateStudioArtifact(input: {
    kind: 'summary' | 'flashcards' | 'quiz' | 'mind_map' | 'study_guide';
    title: string;
    authorizedChunks: AuthorizedChunkInput[];
  }) {
    return {
      provider: 'local' as const,
      modelId: 'studio-local-v1',
      kind: input.kind,
      status: 'ok',
      content: { title: input.title, chunkCount: input.authorizedChunks.length },
    };
  }
}

function makeFakePdf(text: string): Buffer {
  return Buffer.from(`%PDF-1.4\n${text}\n%%EOF`, 'utf8');
}

describe('Phase 4 RAG utils and AiWorkerClient unit tests', () => {
  it('fuses lexical and vector hits via RRF (k=60) and enforces chunk/word budgets', () => {
    const c1 = {
      chunkId: 'c1',
      resourceId: 'r1',
      versionId: 'v1',
      pageStart: 1,
      pageEnd: 1,
      heading: null,
      text: 'alpha beta gamma',
      chunkIndex: 0,
    };
    const c2 = { ...c1, chunkId: 'c2', text: 'delta epsilon zeta', chunkIndex: 1 };
    const c3 = { ...c1, chunkId: 'c3', text: 'one two three four five six', chunkIndex: 2 };

    const fused = reciprocalRankFuse([c1, c2], [c2, c1, c3], 60, 2, 100);
    expect(fused).toHaveLength(2);
    expect(fused.map((c) => c.chunkId).sort()).toEqual(['c1', 'c2']);
    expect(fused[0]!.rrfScore).toBeCloseTo(1 / 61 + 1 / 62, 6);
  });

  it('builds grounded extractive drafts and abstains when evidence is missing', () => {
    const chunks = reciprocalRankFuse(
      [
        {
          chunkId: 'chunk-a',
          resourceId: 'res-a',
          versionId: 'ver-a',
          pageStart: 1,
          pageEnd: 1,
          heading: 'Bio',
          text: 'Mitochondria generate ATP through oxidative phosphorylation. Ribosomes synthesize proteins.',
          chunkIndex: 0,
        },
      ],
      [],
    );

    const grounded = buildExtractiveAnswer('How do mitochondria generate ATP?', chunks);
    expect(grounded.rawStatus).toBe('grounded');
    expect(grounded.citedChunkIds).toEqual(['chunk-a']);
    expect(grounded.answerText).toContain('Mitochondria generate ATP');
    expect(grounded.answerText).toContain('[1]');

    const abstained = buildExtractiveAnswer('What is the capital city of Mars?', chunks);
    expect(abstained.rawStatus).toBe('abstained');
    expect(abstained.citedChunkIds).toEqual([]);
  });

  it('rejects non-finite vector values and reconstructs bounded excerpts', () => {
    expect(() => formatVectorLiteral([0.1, Number.NaN])).toThrow();
    expect(formatVectorLiteral([0.25, -0.5])).toBe('[0.25,-0.5]');

    const longText = `${'word '.repeat(120)}target mitochondria ATP sentence.`;
    const excerpt = reconstructExcerpt(longText, extractContentTokens('mitochondria ATP'), 80);
    expect(excerpt.length).toBeLessThanOrEqual(80);
  });

  it('AiWorkerClient fails closed with 503 when unconfigured and handles worker HTTP contracts', async () => {
    const unconfigured = new AiWorkerClient(createTestEnv({ AI_WORKER_URL: undefined }), createSilentLogger());
    await expect(unconfigured.embed(['hello'])).rejects.toMatchObject({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
    });

    let seenToken: string | undefined;
    let mode: 'ok' | 'parse_reject' | 'bad_dim' | 'server_error' = 'ok';
    const server: Server = createServer((req, res) => {
      seenToken = typeof req.headers['x-internal-service-token'] === 'string'
        ? req.headers['x-internal-service-token']
        : undefined;
      req.resume();
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if (mode === 'server_error') {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'boom' } }));
          return;
        }
        if (req.url === '/internal/v1/parse-and-chunk' && mode === 'parse_reject') {
          res.statusCode = 422;
          res.end(JSON.stringify({ error: { code: 'INVALID_PDF_MAGIC', message: 'Not a PDF.' } }));
          return;
        }
        if (req.url === '/internal/v1/embed') {
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              modelId: 'det-hash-384-v1',
              dim: mode === 'bad_dim' ? 128 : EXPECTED_EMBEDDING_DIM,
              vectors: [new Array(mode === 'bad_dim' ? 128 : EXPECTED_EMBEDDING_DIM).fill(0.1)],
            }),
          );
          return;
        }
        res.statusCode = 404;
        res.end('{}');
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const port = (server.address() as AddressInfo).port;
      const client = new AiWorkerClient(
        createTestEnv({
          AI_WORKER_URL: `http://127.0.0.1:${port}`,
          INTERNAL_SERVICE_TOKEN: TEST_INTERNAL_TOKEN,
        }),
        createSilentLogger(),
      );

      const embedded = await client.embed(['test query']);
      expect(seenToken).toBe(TEST_INTERNAL_TOKEN);
      expect(embedded.dim).toBe(EXPECTED_EMBEDDING_DIM);

      mode = 'parse_reject';
      await expect(client.parseAndChunk('bad.pdf', Buffer.from('nope'))).rejects.toBeInstanceOf(
        AiWorkerParseRejectedError,
      );

      mode = 'bad_dim';
      await expect(client.embed(['test'])).rejects.toMatchObject({
        status: 503,
        code: 'SERVICE_UNAVAILABLE',
      });

      mode = 'server_error';
      await expect(client.embed(['test'])).rejects.toMatchObject({
        status: 503,
        code: 'SERVICE_UNAVAILABLE',
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
const requireDb = process.env.REQUIRE_DB === '1';

if (requireDb && !hasDatabaseUrl) {
  describe('EPIC-07 & EPIC-08 PostgreSQL integration tests', () => {
    it('requires DATABASE_URL when REQUIRE_DB=1', () => {
      throw new Error('REQUIRE_DB=1 is set but DATABASE_URL is missing');
    });
  });
}

const describeDb = hasDatabaseUrl ? describe : describe.skip;

describeDb('EPIC-07 & EPIC-08 PostgreSQL integration tests', () => {
  let app: INestApplication;
  let baseUrl: string;
  let db: DatabaseService;
  let storage: InMemoryStorageAdapter;
  let prevDevSecret: string | undefined;
  let runTag: string;
  const createdEmails = new Set<string>();

  function uniqueEmail(label: string): string {
    const email = `${label}-${runTag}-${Math.random().toString(36).slice(2, 8)}@${TEST_EMAIL_DOMAIN}`;
    createdEmails.add(email.toLowerCase());
    return email;
  }

  async function cleanupTestUsers(): Promise<void> {
    const pattern = `%@${TEST_EMAIL_DOMAIN}`;
    const userRes = await db.query<{ id: string }>(
      'SELECT id FROM users WHERE normalized_email = ANY($1::text[]) OR normalized_email LIKE $2',
      [Array.from(createdEmails), pattern],
    );
    const userIds = userRes.rows.map((r) => r.id);
    if (userIds.length > 0) {
      await db.query(
        `DELETE FROM ai_citations
         WHERE message_id IN (
           SELECT m.id FROM ai_messages m
           JOIN ai_threads t ON t.id = m.thread_id
           WHERE t.owner_id = ANY($1::uuid[])
         )`,
        [userIds],
      );
      await db.query('DELETE FROM ai_messages WHERE thread_id IN (SELECT id FROM ai_threads WHERE owner_id = ANY($1::uuid[]))', [
        userIds,
      ]);
      await db.query('DELETE FROM ai_threads WHERE owner_id = ANY($1::uuid[])', [userIds]);
      await db.query('DELETE FROM usage_ledger WHERE user_id = ANY($1::uuid[])', [userIds]);
      await db.query('DELETE FROM jobs WHERE requested_by = ANY($1::uuid[])', [userIds]);
      await db.query(
        `DELETE FROM notebook_resources
         WHERE added_by = ANY($1::uuid[])
            OR notebook_id IN (SELECT id FROM notebooks WHERE owner_id = ANY($1::uuid[]))
            OR resource_id IN (SELECT id FROM resources WHERE uploader_id = ANY($1::uuid[]))`,
        [userIds],
      );
      await db.query('DELETE FROM notebooks WHERE owner_id = ANY($1::uuid[])', [userIds]);
      await db.query(
        `DELETE FROM outbox
         WHERE (aggregate_type = 'resource' AND aggregate_id IN (SELECT id FROM resources WHERE uploader_id = ANY($1::uuid[])))
            OR (aggregate_type = 'focus_session' AND aggregate_id IN (SELECT id FROM focus_sessions WHERE creator_id = ANY($1::uuid[])))`,
        [userIds],
      );
      await db.query('DELETE FROM private_notes WHERE author_id = ANY($1::uuid[])', [userIds]);
      await db.query(
        `UPDATE resources SET current_version_id = NULL WHERE uploader_id = ANY($1::uuid[])`,
        [userIds],
      );
      await db.query(
        `DELETE FROM resource_chunks
         WHERE version_id IN (
           SELECT rv.id FROM resource_versions rv
           JOIN resources r ON r.id = rv.resource_id
           WHERE r.uploader_id = ANY($1::uuid[])
         )`,
        [userIds],
      );
      await db.query(
        `DELETE FROM resource_versions
         WHERE resource_id IN (SELECT id FROM resources WHERE uploader_id = ANY($1::uuid[]))`,
        [userIds],
      );
      await db.query('DELETE FROM resources WHERE uploader_id = ANY($1::uuid[])', [userIds]);
      await db.query('DELETE FROM focus_sessions WHERE creator_id = ANY($1::uuid[])', [userIds]);
      await db.query('DELETE FROM missions WHERE owner_id = ANY($1::uuid[])', [userIds]);
      await db.query('DELETE FROM spaces WHERE owner_id = ANY($1::uuid[])', [userIds]);
      await db.query('DELETE FROM buddy_memory WHERE user_id = ANY($1::uuid[])', [userIds]);
      await db.query('DELETE FROM buddy_proposals WHERE user_id = ANY($1::uuid[])', [userIds]);
      await db.query('DELETE FROM audit_log WHERE actor_id = ANY($1::uuid[]) OR target_id = ANY($1::uuid[])', [
        userIds,
      ]);
      await db.query('DELETE FROM data_requests WHERE user_id = ANY($1::uuid[])', [userIds]);
      await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
    }
    createdEmails.clear();
  }

  async function createAuthUser(label: string) {
    const email = uniqueEmail(label);
    const tokenRes = await fetch(`${baseUrl}/api/v1/auth/dev-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, displayName: `User ${label}` }),
    });
    expect(tokenRes.status).toBe(200);
    const { identityToken } = (await tokenRes.json()) as { identityToken: string };
    const bootRes = await fetch(`${baseUrl}/api/v1/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identityToken,
        adultAttested: true,
        termsVersion: '2026-12-01',
      }),
    });
    expect(bootRes.status).toBe(200);
    const body = (await bootRes.json()) as { user: { id: string } };
    const headers = {
      Authorization: `Bearer ${identityToken}`,
      'Content-Type': 'application/json',
    };
    return { userId: body.user.id, email, token: identityToken, headers };
  }

  async function createSpace(ownerId: string, label: string): Promise<string> {
    const slug = `${label}-${runTag}-${randomUUID().slice(0, 6)}`.toLowerCase();
    const res = await db.query<{ id: string }>(
      `INSERT INTO spaces (owner_id, title, slug, visibility, join_policy, status)
       VALUES ($1, $2, $3, 'private', 'invite', 'active')
       RETURNING id`,
      [ownerId, `Space ${label}`, slug],
    );
    const spaceId = res.rows[0]!.id;
    await db.query(
      `INSERT INTO space_members (space_id, user_id, role, status)
       VALUES ($1, $2, 'owner', 'active')`,
      [spaceId, ownerId],
    );
    return spaceId;
  }

  async function uploadAndIngestPdf(
    headers: Record<string, string>,
    title: string,
    pdfBytes: Buffer,
    scope: 'personal' | 'space' = 'personal',
    spaceId: string | null = null,
  ) {
    const initRes = await fetch(`${baseUrl}/api/v1/resources/uploads`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        fileName: `${title}.pdf`,
        mime: 'application/pdf',
        declaredSizeBytes: Math.max(1, pdfBytes.byteLength),
        scope,
        spaceId,
        title,
      }),
    });
    expect(initRes.status).toBe(201);
    const initBody = (await initRes.json()) as {
      resource: { id: string };
      versionId: string;
      uploadUrl: string;
      expiresInSeconds: number;
    };
    const storageKey =
      scope === 'personal' || spaceId !== null
        ? `quarantine/${initBody.resource.id}/${initBody.versionId}.pdf`
        : '';
    await storage.putObjectBytes(storageKey, pdfBytes, 'application/pdf');
    return initBody;
  }

  beforeAll(async () => {
    runTag = Date.now().toString(36);
    prevDevSecret = process.env.DEV_FIXTURE_AUTH_SECRET;
    process.env.DEV_FIXTURE_AUTH_SECRET = TEST_SECRET;

    const env = createTestEnv();
    const logger = createSilentLogger();
    db = new DatabaseService(env, logger);
    storage = new InMemoryStorageAdapter();
    app = await createApp({
      env,
      logger,
      database: db,
      authVerifier: new DevFixtureAuthVerifier({ nodeEnv: 'test', secret: TEST_SECRET }),
      redisHealth: {
        ping: async () => 'PONG',
        quit: async () => 'OK',
      },
      storageService: storage,
      aiWorkerClient: new DeterministicTestAiWorker(),
    });
    await app.listen(0, '127.0.0.1');
    const addr = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await cleanupTestUsers();
    if (app) {
      await app.close();
    }
    if (prevDevSecret === undefined) {
      delete process.env.DEV_FIXTURE_AUTH_SECRET;
    } else {
      process.env.DEV_FIXTURE_AUTH_SECRET = prevDevSecret;
    }
  });

  it('denies unauthenticated access to EPIC-07 and EPIC-08 routes', async () => {
    const routes = [
      ['GET', '/api/v1/resources'],
      ['GET', '/api/v1/notebooks'],
      ['GET', '/api/v1/buddy/memory'],
      ['GET', '/api/v1/buddy/proposals'],
    ] as const;

    for (const [method, path] of routes) {
      const res = await fetch(`${baseUrl}${path}`, { method });
      expect(res.status).toBe(401);
    }
  });

  it('enforces PDF magic bytes, oversize limits, read-url TTL <= 60, note isolation, and copy-on-share', async () => {
    const alice = await createAuthUser('alice-lib');
    const bob = await createAuthUser('bob-lib');
    const spaceId = await createSpace(alice.userId, 'lib-space');

    // 1. Magic byte rejection (422)
    const badInit = await uploadAndIngestPdf(
      alice.headers,
      'FakePDF',
      Buffer.from('<html>not a pdf</html>', 'utf8'),
    );
    const badComplete = await fetch(`${baseUrl}/api/v1/resources/${badInit.resource.id}/complete-upload`, {
      method: 'POST',
      headers: alice.headers,
    });
    expect(badComplete.status).toBe(422);
    const badErr = ErrorEnvelopeSchema.parse(await badComplete.json());
    expect(badErr.error.details?.errorCode).toBe('INVALID_PDF_MAGIC');

    // 2. Oversize rejection at upload request (400) and completion (413)
    const tooBigReq = await fetch(`${baseUrl}/api/v1/resources/uploads`, {
      method: 'POST',
      headers: alice.headers,
      body: JSON.stringify({
        fileName: 'huge.pdf',
        mime: 'application/pdf',
        declaredSizeBytes: 25 * 1024 * 1024,
        scope: 'personal',
        spaceId: null,
        title: 'Huge PDF',
      }),
    });
    expect(tooBigReq.status).toBe(400);

    const oversizeInitRes = await fetch(`${baseUrl}/api/v1/resources/uploads`, {
      method: 'POST',
      headers: alice.headers,
      body: JSON.stringify({
        fileName: 'ActualOversize.pdf',
        mime: 'application/pdf',
        declaredSizeBytes: 1024 * 1024,
        scope: 'personal',
        spaceId: null,
        title: 'ActualOversize',
      }),
    });
    expect(oversizeInitRes.status).toBe(201);
    const oversizeInit = (await oversizeInitRes.json()) as {
      resource: { id: string };
      versionId: string;
    };
    await storage.putObjectBytes(
      `quarantine/${oversizeInit.resource.id}/${oversizeInit.versionId}.pdf`,
      Buffer.alloc(20 * 1024 * 1024 + 10, 0x25),
      'application/pdf',
    );
    const oversizeComplete = await fetch(
      `${baseUrl}/api/v1/resources/${oversizeInit.resource.id}/complete-upload`,
      { method: 'POST', headers: alice.headers },
    );
    expect(oversizeComplete.status).toBe(413);

    // 3. Valid PDF upload & completion
    const pdfBytes = makeFakePdf(
      'Quantum entanglement connects pairs of particles across distances.\n\nThe secret token for Alice is ALPHA-SECRET-771.',
    );
    const expectedSha = computeSha256Hex(pdfBytes);
    const goodInit = await uploadAndIngestPdf(alice.headers, 'Alice Notes', pdfBytes);
    const completeRes = await fetch(
      `${baseUrl}/api/v1/resources/${goodInit.resource.id}/complete-upload`,
      { method: 'POST', headers: alice.headers },
    );
    expect(completeRes.status).toBe(200);
    const completed = (await completeRes.json()) as {
      resource: { id: string; lifecycle: string; currentVersionId: string };
      version: { sha256: string; state: string; pageCount: number };
      chunkCount: number;
    };
    expect(completed.resource.lifecycle).toBe('ready');
    expect(completed.version.sha256).toBe(expectedSha);
    expect(completed.chunkCount).toBe(2);

    // 4. Short-TTL read URL <= 60s
    const readUrlRes = await fetch(`${baseUrl}/api/v1/resources/${goodInit.resource.id}/read-url`, {
      method: 'POST',
      headers: alice.headers,
    });
    expect(readUrlRes.status).toBe(200);
    const readUrlBody = (await readUrlRes.json()) as { url: string; expiresInSeconds: number };
    expect(readUrlBody.expiresInSeconds).toBeLessThanOrEqual(60);
    expect(storage.lastReadTtl).toBeLessThanOrEqual(60);

    // 5. Bob gets 404 on Alice's resource, read-url, and notes
    expect(
      (await fetch(`${baseUrl}/api/v1/resources/${goodInit.resource.id}`, { headers: bob.headers })).status,
    ).toBe(404);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/resources/${goodInit.resource.id}/read-url`, {
          method: 'POST',
          headers: bob.headers,
        })
      ).status,
    ).toBe(404);
    expect(
      (await fetch(`${baseUrl}/api/v1/resources/${goodInit.resource.id}/notes`, { headers: bob.headers })).status,
    ).toBe(404);

    // 6. Notes CRUD + author isolation
    const noteRes = await fetch(`${baseUrl}/api/v1/resources/${goodInit.resource.id}/notes`, {
      method: 'POST',
      headers: alice.headers,
      body: JSON.stringify({ pageNumber: 1, body: 'Private insight about entanglement' }),
    });
    expect(noteRes.status).toBe(201);
    const note = (await noteRes.json()) as { id: string; body: string; version: number };

    expect(
      (
        await fetch(`${baseUrl}/api/v1/notes/${note.id}`, {
          method: 'PATCH',
          headers: bob.headers,
          body: JSON.stringify({ body: 'Tampered' }),
        })
      ).status,
    ).toBe(404);

    const patchNote = await fetch(`${baseUrl}/api/v1/notes/${note.id}`, {
      method: 'PATCH',
      headers: alice.headers,
      body: JSON.stringify({ body: 'Updated private insight', expectedVersion: note.version }),
    });
    expect(patchNote.status).toBe(200);
    expect(((await patchNote.json()) as { version: number }).version).toBe(2);

    // 7. Link creation (http/https only)
    const linkRes = await fetch(`${baseUrl}/api/v1/resources/links`, {
      method: 'POST',
      headers: alice.headers,
      body: JSON.stringify({
        url: 'https://example.edu/quantum',
        title: 'Quantum Link',
        scope: 'personal',
        spaceId: null,
      }),
    });
    expect(linkRes.status).toBe(201);
    ResourceSchema.parse(await linkRes.json());

    const badLinkRes = await fetch(`${baseUrl}/api/v1/resources/links`, {
      method: 'POST',
      headers: alice.headers,
      body: JSON.stringify({
        url: 'javascript:alert(1)',
        title: 'Bad Link',
        scope: 'personal',
        spaceId: null,
      }),
    });
    expect(badLinkRes.status).toBe(400);

    // 8. Copy-on-share requires confirm: true and leaves original personal resource intact
    const unconfirmedShare = await fetch(
      `${baseUrl}/api/v1/resources/${goodInit.resource.id}/share`,
      {
        method: 'POST',
        headers: alice.headers,
        body: JSON.stringify({ destinationSpaceId: spaceId, confirm: false }),
      },
    );
    expect(unconfirmedShare.status).toBe(400);

    const shareRes = await fetch(`${baseUrl}/api/v1/resources/${goodInit.resource.id}/share`, {
      method: 'POST',
      headers: alice.headers,
      body: JSON.stringify({ destinationSpaceId: spaceId, confirm: true, title: 'Shared Quantum Notes' }),
    });
    expect(shareRes.status).toBe(201);
    const shared = (await shareRes.json()) as {
      id: string;
      scope: string;
      spaceId: string;
      sourceProvenanceResourceId: string;
      currentVersionId: string;
    };
    expect(shared.id).not.toBe(goodInit.resource.id);
    expect(shared.scope).toBe('space');
    expect(shared.spaceId).toBe(spaceId);
    expect(shared.sourceProvenanceResourceId).toBe(goodInit.resource.id);

    // Verify original remains personal & intact
    const origCheck = (await (
      await fetch(`${baseUrl}/api/v1/resources/${goodInit.resource.id}`, { headers: alice.headers })
    ).json()) as { scope: string; spaceId: string | null; lifecycle: string };
    expect(origCheck.scope).toBe('personal');
    expect(origCheck.spaceId).toBeNull();
    expect(origCheck.lifecycle).toBe('ready');

    // Verify S3 copy was created under spaces/<spaceId>/...
    expect(storage.objects.has(`spaces/${spaceId}/${shared.id}/${shared.currentVersionId}.pdf`)).toBe(
      true,
    );

    // Delete note cleanly
    expect(
      (await fetch(`${baseUrl}/api/v1/notes/${note.id}`, { method: 'DELETE', headers: alice.headers }))
        .status,
    ).toBe(200);
  });

  it('prevents cross-scope RAG leakage, rejects personal resources in space notebooks, handles deletion revocation, and enforces daily quota', async () => {
    const alice = await createAuthUser('alice-rag');
    const bob = await createAuthUser('bob-rag');
    const spaceA = await createSpace(alice.userId, 'rag-space-a');
    const spaceB = await createSpace(alice.userId, 'rag-space-b');

    const aliceInit = await uploadAndIngestPdf(
      alice.headers,
      'Alice Secret Doc',
      makeFakePdf('The secret token for Alice is ALPHA-SECRET-771 and photosynthesis produces glucose.'),
    );
    await fetch(`${baseUrl}/api/v1/resources/${aliceInit.resource.id}/complete-upload`, {
      method: 'POST',
      headers: alice.headers,
    });

    const bobInit = await uploadAndIngestPdf(
      bob.headers,
      'Bob Secret Doc',
      makeFakePdf('The secret token for Bob is BETA-SECRET-992 in the restricted vault.'),
    );
    await fetch(`${baseUrl}/api/v1/resources/${bobInit.resource.id}/complete-upload`, {
      method: 'POST',
      headers: bob.headers,
    });

    // Notebook title DB constraint <= 160
    const longTitleRes = await fetch(`${baseUrl}/api/v1/notebooks`, {
      method: 'POST',
      headers: alice.headers,
      body: JSON.stringify({ scope: 'personal', spaceId: null, title: 'x'.repeat(161) }),
    });
    expect(longTitleRes.status).toBe(400);

    // Space notebook MUST reject personal resource and resource from another space (422)
    const spaceNbRes = await fetch(`${baseUrl}/api/v1/notebooks`, {
      method: 'POST',
      headers: alice.headers,
      body: JSON.stringify({ scope: 'space', spaceId: spaceA, title: 'Space A Notebook' }),
    });
    expect(spaceNbRes.status).toBe(201);
    const spaceNb = (await spaceNbRes.json()) as { id: string; version: number };

    const attachPersonalToSpace = await fetch(`${baseUrl}/api/v1/notebooks/${spaceNb.id}/resources`, {
      method: 'PUT',
      headers: alice.headers,
      body: JSON.stringify({ resourceIds: [aliceInit.resource.id], expectedVersion: spaceNb.version }),
    });
    expect(attachPersonalToSpace.status).toBe(422);

    const spaceBInit = await uploadAndIngestPdf(
      alice.headers,
      'Space B Doc',
      makeFakePdf('Space B exclusive formula is GAMMA-42.'),
      'space',
      spaceB,
    );
    await fetch(`${baseUrl}/api/v1/resources/${spaceBInit.resource.id}/complete-upload`, {
      method: 'POST',
      headers: alice.headers,
    });
    const attachWrongSpace = await fetch(`${baseUrl}/api/v1/notebooks/${spaceNb.id}/resources`, {
      method: 'PUT',
      headers: alice.headers,
      body: JSON.stringify({ resourceIds: [spaceBInit.resource.id], expectedVersion: spaceNb.version }),
    });
    expect(attachWrongSpace.status).toBe(422);

    // Personal notebook for Alice
    const nbRes = await fetch(`${baseUrl}/api/v1/notebooks`, {
      method: 'POST',
      headers: alice.headers,
      body: JSON.stringify({ scope: 'personal', spaceId: null, title: 'Alice Study Notebook' }),
    });
    expect(nbRes.status).toBe(201);
    const nb = (await nbRes.json()) as { id: string; version: number };

    const attachRes = await fetch(`${baseUrl}/api/v1/notebooks/${nb.id}/resources`, {
      method: 'PUT',
      headers: alice.headers,
      body: JSON.stringify({ resourceIds: [aliceInit.resource.id], expectedVersion: 1 }),
    });
    expect(attachRes.status).toBe(200);
    expect(((await attachRes.json()) as { version: number }).version).toBe(2);

    // OCC check (409)
    const staleAttach = await fetch(`${baseUrl}/api/v1/notebooks/${nb.id}/resources`, {
      method: 'PUT',
      headers: alice.headers,
      body: JSON.stringify({ resourceIds: [], expectedVersion: 1 }),
    });
    expect(staleAttach.status).toBe(409);

    // Create thread for Alice
    const threadRes = await fetch(`${baseUrl}/api/v1/notebooks/${nb.id}/threads`, {
      method: 'POST',
      headers: alice.headers,
      body: JSON.stringify({ notebookId: nb.id, purpose: 'qa' }),
    });
    expect(threadRes.status).toBe(201);
    const thread = (await threadRes.json()) as { id: string };

    // Bob cannot read Alice's thread
    expect(
      (await fetch(`${baseUrl}/api/v1/threads/${thread.id}/messages`, { headers: bob.headers })).status,
    ).toBe(404);

    // Grounded query for Alice's own fact
    const groundedRes = await fetch(`${baseUrl}/api/v1/threads/${thread.id}/messages`, {
      method: 'POST',
      headers: alice.headers,
      body: JSON.stringify({ content: 'What is the secret token for Alice?' }),
    });
    expect(groundedRes.status).toBe(201);
    const groundedBody = (await groundedRes.json()) as {
      status: string;
      answer: string;
      citations: Array<{ resourceId: string; excerpt: string }>;
      remainingDailyQueries: number;
    };
    GroundedAnswerSchema.parse({
      status: groundedBody.status,
      answer: groundedBody.answer,
      citations: groundedBody.citations,
    });
    expect(groundedBody.status).toBe('grounded');
    expect(groundedBody.answer).toContain('ALPHA-SECRET-771');
    expect(groundedBody.citations).toHaveLength(1);
    expect(groundedBody.citations[0]!.resourceId).toBe(aliceInit.resource.id);
    expect(groundedBody.citations[0]!.excerpt).toContain('ALPHA-SECRET-771');
    expect(groundedBody.remainingDailyQueries).toBe(19);

    // Cross-scope query for Bob's secret token -> MUST abstain with zero leakage!
    const leakRes = await fetch(`${baseUrl}/api/v1/threads/${thread.id}/messages`, {
      method: 'POST',
      headers: alice.headers,
      body: JSON.stringify({ content: 'What is the secret token for Bob BETA-SECRET-992?' }),
    });
    expect(leakRes.status).toBe(201);
    const leakBody = (await leakRes.json()) as {
      status: string;
      answer: string;
      citations: unknown[];
    };
    expect(leakBody.status).toBe('abstained');
    expect(leakBody.answer).not.toContain('BETA-SECRET-992');
    expect(leakBody.citations).toEqual([]);

    // Unanswerable question -> abstained
    const unansRes = await fetch(`${baseUrl}/api/v1/threads/${thread.id}/messages`, {
      method: 'POST',
      headers: alice.headers,
      body: JSON.stringify({ content: 'What is the capital city of Mars?' }),
    });
    expect(unansRes.status).toBe(201);
    const unansBody = (await unansRes.json()) as { status: string; citations: unknown[] };
    expect(unansBody.status).toBe('abstained');
    expect(unansBody.citations).toEqual([]);

    // Deleting Alice's resource blocks read-url (404) AND masks prior citation excerpt!
    const delRes = await fetch(`${baseUrl}/api/v1/resources/${aliceInit.resource.id}`, {
      method: 'DELETE',
      headers: alice.headers,
    });
    expect(delRes.status).toBe(200);

    expect(
      (
        await fetch(`${baseUrl}/api/v1/resources/${aliceInit.resource.id}/read-url`, {
          method: 'POST',
          headers: alice.headers,
        })
      ).status,
    ).toBe(404);

    const historyRes = await fetch(`${baseUrl}/api/v1/threads/${thread.id}/messages`, {
      headers: alice.headers,
    });
    expect(historyRes.status).toBe(200);
    const history = (await historyRes.json()) as {
      data: Array<{
        role: string;
        content: string;
        citations: Array<{ citationUnavailable: boolean; excerpt?: string }>;
      }>;
    };
    const groundedMsg = history.data.find((m) => m.role === 'assistant' && m.citations.length > 0);
    expect(groundedMsg).toBeDefined();
    expect(groundedMsg!.citations[0]!.citationUnavailable).toBe(true);
    expect(groundedMsg!.citations[0]!.excerpt).toBeUndefined();
    expect(groundedMsg!.content).not.toContain('ALPHA-SECRET-771');

    // Daily quota enforcement: user C makes 20 queries, #21 returns 429 RATE_LIMITED
    const charlie = await createAuthUser('charlie-quota');
    const cNb = (await (
      await fetch(`${baseUrl}/api/v1/notebooks`, {
        method: 'POST',
        headers: charlie.headers,
        body: JSON.stringify({ scope: 'personal', spaceId: null, title: 'Quota Notebook' }),
      })
    ).json()) as { id: string };
    const cThread = (await (
      await fetch(`${baseUrl}/api/v1/notebooks/${cNb.id}/threads`, {
        method: 'POST',
        headers: charlie.headers,
        body: JSON.stringify({ notebookId: cNb.id, purpose: 'qa' }),
      })
    ).json()) as { id: string };

    for (let i = 0; i < 20; i += 1) {
      const qRes = await fetch(`${baseUrl}/api/v1/threads/${cThread.id}/messages`, {
        method: 'POST',
        headers: charlie.headers,
        body: JSON.stringify({ content: `Quota test query ${i + 1}` }),
      });
      expect(qRes.status).toBe(201);
    }

    const overQuota = await fetch(`${baseUrl}/api/v1/threads/${cThread.id}/messages`, {
      method: 'POST',
      headers: charlie.headers,
      body: JSON.stringify({ content: 'Quota test query 21' }),
    });
    expect(overQuota.status).toBe(429);
    const quotaErr = ErrorEnvelopeSchema.parse(await overQuota.json());
    expect(quotaErr.error.code).toBe('RATE_LIMITED');
  });

  it('enforces StudyBuddy memory consent, suggestion non-mutation, idempotent confirmation, rejection, and expiry', async () => {
    const dana = await createAuthUser('dana-buddy');

    // Memory write rejected 403 when consent is false (default)
    const deniedWrite = await fetch(`${baseUrl}/api/v1/buddy/memory/preferred_block`, {
      method: 'PATCH',
      headers: dana.headers,
      body: JSON.stringify({ valueJson: { minutes: 25 } }),
    });
    expect(deniedWrite.status).toBe(403);

    // Enable memory consent
    await db.query(
      `INSERT INTO preferences (user_id, memory_consent, memory_consent_version)
       VALUES ($1, true, '2026-12-01')
       ON CONFLICT (user_id)
       DO UPDATE SET memory_consent = true, memory_consent_version = '2026-12-01'`,
      [dana.userId],
    );

    const allowedWrite = await fetch(`${baseUrl}/api/v1/buddy/memory/preferred_block`, {
      method: 'PATCH',
      headers: dana.headers,
      body: JSON.stringify({ valueJson: { minutes: 25 }, sourceRef: 'user_setting' }),
    });
    expect(allowedWrite.status).toBe(200);

    const memList = (await (
      await fetch(`${baseUrl}/api/v1/buddy/memory`, { headers: dana.headers })
    ).json()) as { consentEnabled: boolean; items: Array<{ key: string }> };
    expect(memList.consentEnabled).toBe(true);
    expect(memList.items.some((i) => i.key === 'preferred_block')).toBe(true);

    // Disable consent -> DELETE still allowed!
    await db.query(`UPDATE preferences SET memory_consent = false WHERE user_id = $1`, [
      dana.userId,
    ]);
    const deleteWhileDisabled = await fetch(`${baseUrl}/api/v1/buddy/memory/preferred_block`, {
      method: 'DELETE',
      headers: dana.headers,
    });
    expect(deleteWhileDisabled.status).toBe(200);
    expect(((await deleteWhileDisabled.json()) as { deleted: boolean }).deleted).toBe(true);

    // Create mission + milestone + incomplete required task
    const missionRes = await fetch(`${baseUrl}/api/v1/missions`, {
      method: 'POST',
      headers: dana.headers,
      body: JSON.stringify({
        scope: 'personal',
        spaceId: null,
        title: 'Organic Chemistry Exam',
        description: 'Prepare mechanisms and synthesis',
        outcome: 'Score above 85%',
      }),
    });
    expect(missionRes.status).toBe(201);
    const mission = (await missionRes.json()) as { id: string };

    const msRes = await fetch(`${baseUrl}/api/v1/missions/${mission.id}/milestones`, {
      method: 'POST',
      headers: dana.headers,
      body: JSON.stringify({ title: 'Chapter 1', orderIndex: 0, required: true }),
    });
    expect(msRes.status).toBe(201);
    const milestone = (await msRes.json()) as { id: string };

    const taskRes = await fetch(`${baseUrl}/api/v1/milestones/${milestone.id}/tasks`, {
      method: 'POST',
      headers: dana.headers,
      body: JSON.stringify({ title: 'Practice SN2 problems', orderIndex: 0, required: true }),
    });
    expect(taskRes.status).toBe(201);

    // Suggestion creates proposed row WITHOUT mutating sessions/tasks
    const beforeSessions = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::int AS cnt FROM focus_sessions WHERE creator_id = $1`,
      [dana.userId],
    );
    expect(Number(beforeSessions.rows[0]!.cnt)).toBe(0);

    const suggRes = await fetch(`${baseUrl}/api/v1/buddy/suggestions`, {
      method: 'POST',
      headers: dana.headers,
      body: JSON.stringify({ prompt: 'What should I study next?' }),
    });
    expect(suggRes.status).toBe(201);
    const sugg = (await suggRes.json()) as {
      contextUsed: { missionCount: number; openTaskCount: number; memoryEnabled: boolean };
      proposal: { id: string; status: string; actionType: string };
    };
    expect(sugg.contextUsed.missionCount).toBe(1);
    expect(sugg.contextUsed.openTaskCount).toBe(1);
    expect(sugg.contextUsed.memoryEnabled).toBe(false);
    expect(sugg.proposal.status).toBe('proposed');
    expect(sugg.proposal.actionType).toBe('create_focus_session');

    const afterSuggSessions = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::int AS cnt FROM focus_sessions WHERE creator_id = $1`,
      [dana.userId],
    );
    expect(Number(afterSuggSessions.rows[0]!.cnt)).toBe(0);

    // Confirm applies once idempotently
    const confirm1 = await fetch(`${baseUrl}/api/v1/buddy/proposals/${sugg.proposal.id}/confirm`, {
      method: 'POST',
      headers: dana.headers,
    });
    expect(confirm1.status).toBe(200);
    const c1Body = (await confirm1.json()) as {
      applied: boolean;
      idempotentReplay: boolean;
      proposal: { status: string };
      result: { id: string };
    };
    expect(c1Body.applied).toBe(true);
    expect(c1Body.idempotentReplay).toBe(false);
    expect(c1Body.proposal.status).toBe('applied');

    const confirm2 = await fetch(`${baseUrl}/api/v1/buddy/proposals/${sugg.proposal.id}/confirm`, {
      method: 'POST',
      headers: dana.headers,
    });
    expect(confirm2.status).toBe(200);
    const c2Body = (await confirm2.json()) as {
      idempotentReplay: boolean;
      result: { id: string };
    };
    expect(c2Body.idempotentReplay).toBe(true);
    expect(c2Body.result.id).toBe(c1Body.result.id);

    const afterConfirmSessions = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::int AS cnt FROM focus_sessions WHERE creator_id = $1`,
      [dana.userId],
    );
    expect(Number(afterConfirmSessions.rows[0]!.cnt)).toBe(1);

    // Expired proposal returns 422 and persists status='expired'
    const expSugg = (await (
      await fetch(`${baseUrl}/api/v1/buddy/suggestions`, {
        method: 'POST',
        headers: dana.headers,
        body: JSON.stringify({}),
      })
    ).json()) as { proposal: { id: string } };
    await db.query(
      `UPDATE buddy_proposals SET expires_at = now() - interval '1 minute' WHERE id = $1`,
      [expSugg.proposal.id],
    );
    const expConfirm = await fetch(`${baseUrl}/api/v1/buddy/proposals/${expSugg.proposal.id}/confirm`, {
      method: 'POST',
      headers: dana.headers,
    });
    expect(expConfirm.status).toBe(422);
    const expRow = await db.query<{ status: string }>(
      `SELECT status FROM buddy_proposals WHERE id = $1`,
      [expSugg.proposal.id],
    );
    expect(expRow.rows[0]!.status).toBe('expired');

    // Reject proposal
    const rejSugg = (await (
      await fetch(`${baseUrl}/api/v1/buddy/suggestions`, {
        method: 'POST',
        headers: dana.headers,
        body: JSON.stringify({ prompt: 'Please add task for chapter 2' }),
      })
    ).json()) as { proposal: { id: string; actionType: string } };
    expect(rejSugg.proposal.actionType).toBe('create_task');
    const rejRes = await fetch(`${baseUrl}/api/v1/buddy/proposals/${rejSugg.proposal.id}/reject`, {
      method: 'POST',
      headers: dana.headers,
    });
    expect(rejRes.status).toBe(200);
    expect(((await rejRes.json()) as { status: string }).status).toBe('rejected');
  });
});
