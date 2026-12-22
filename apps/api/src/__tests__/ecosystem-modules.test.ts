import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { type ApiEnv, createLogger } from '@studyos/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiWorkerClientLike, AuthorizedChunkInput, StudioKind } from '../ai/ai-worker-client.js';
import { DevFixtureAuthVerifier } from '../auth/dev-fixture-verifier.js';
import { DatabaseService } from '../database/database.service.js';
import { computeMasteryStatus } from '../learngraph/learngraph.service.js';
import type { StorageAdapter } from '../library/storage.service.js';
import { createApp } from '../main.js';
import { pseudonymizeSubject } from '../safety/telemetry.service.js';
import { computeSm2Next } from '../studio/studio.service.js';

const TEST_SECRET = 'studyos-ecosystem-dev-fixture-secret-0123456789';
const TEST_EMAIL_DOMAIN = 'test-ecosystem.local';

function createTestEnv(): ApiEnv {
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
    SESSION_COOKIE_NAME: 'studyos_session',
    CSRF_COOKIE_NAME: 'studyos_csrf',
    WS_HEARTBEAT_SECONDS: 25,
    PRESENCE_TTL_SECONDS: 60,
  };
}

class StubStorage implements StorageAdapter {
  public async ensureBucketExists(): Promise<void> {}
  public async createUploadUrl(key: string): Promise<string> {
    return `http://127.0.0.1:9000/studyos-dev/${key}?upload=1`;
  }
  public async createReadUrl(key: string): Promise<string> {
    return `http://127.0.0.1:9000/studyos-dev/${key}?read=1`;
  }
  public async getObjectBytes(): Promise<Buffer> {
    return Buffer.alloc(0);
  }
  public async putObjectBytes(): Promise<void> {}
  public async copyObject(): Promise<void> {}
  public async deleteObject(): Promise<void> {}
}

class StubStudioWorker implements AiWorkerClientLike {
  public lastStudioChunks: AuthorizedChunkInput[] = [];

  public async parseAndChunk(): Promise<never> {
    throw new Error('Not used');
  }
  public async embed(texts: string[]) {
    return {
      modelId: 'det-hash-384-v1',
      dim: 384,
      vectors: texts.map(() => Array.from({ length: 384 }, (_, i) => (i === 0 ? 1 : 0))),
    };
  }
  public async verifyAnswer(_rawStatus: 'grounded' | 'abstained', answerText: string) {
    return { status: 'abstained' as const, answer: answerText, citations: [], reason: 'no_sources', supportRatio: 0 };
  }
  public async generateAnswer() {
    return {
      provider: 'local' as const,
      modelId: 'extractive-local-v1',
      status: 'abstained' as const,
      answer: 'No sources',
      citations: [],
      reason: 'no_sources',
      supportRatio: 0,
    };
  }
  public async generateStudioArtifact(input: {
    kind: StudioKind;
    title: string;
    authorizedChunks: AuthorizedChunkInput[];
  }) {
    this.lastStudioChunks = input.authorizedChunks;
    if (input.kind === 'flashcards') {
      return {
        provider: 'local' as const,
        modelId: 'studio-local-v1',
        kind: input.kind,
        status: 'ok',
        content: {
          cards: [
            {
              front: 'What does Raft ensure?',
              back: 'Election safety across partitions.',
              chunkId: input.authorizedChunks[0]?.chunkId ?? 'none',
              pageStart: 1,
            },
          ],
        },
      };
    }
    return {
      provider: 'local' as const,
      modelId: 'studio-local-v1',
      kind: input.kind,
      status: 'ok',
      content: { overview: `Generated ${input.kind}`, bullets: [] },
    };
  }
}

describe('Ecosystem pure helper unit tests', () => {
  it('computes SM-2 intervals and enforces easeFactor >= 1.30', () => {
    const now = new Date('2026-12-22T00:00:00.000Z');
    const first = computeSm2Next({ easeFactor: 2.5, intervalDays: 0, repetitions: 0 }, 'good', now);
    expect(first.repetitions).toBe(1);
    expect(first.intervalDays).toBe(1);
    expect(first.easeFactor).toBeGreaterThanOrEqual(1.3);

    const second = computeSm2Next(first, 'good', now);
    expect(second.repetitions).toBe(2);
    expect(second.intervalDays).toBe(6);

    const lapsed = computeSm2Next(second, 'again', now);
    expect(lapsed.repetitions).toBe(0);
    expect(lapsed.intervalDays).toBe(1);

    const floored = computeSm2Next({ easeFactor: 1.3, intervalDays: 1, repetitions: 0 }, 'again', now);
    expect(floored.easeFactor).toBe(1.3);
  });

  it('computes LearnGraph mastery status thresholds accurately', () => {
    expect(computeMasteryStatus(0, 0)).toBe('not_assessed');
    expect(computeMasteryStatus(1, 1)).toBe('partial');
    expect(computeMasteryStatus(2, 2)).toBe('understood');
    expect(computeMasteryStatus(5, 4)).toBe('understood');
    expect(computeMasteryStatus(2, 1)).toBe('partial');
    expect(computeMasteryStatus(3, 1)).toBe('needs_practice');
  });
});

const hasDb = Boolean(process.env.DATABASE_URL);
const requireDb = process.env.REQUIRE_DB === '1';
if (!hasDb && requireDb) {
  throw new Error('DATABASE_URL is required when REQUIRE_DB=1');
}

interface Session {
  userId: string;
  cookieHeader: string;
  csrfToken: string;
}

describe.skipIf(!hasDb)('Stage 2 ecosystem integration tests', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let worker: StubStudioWorker;
  let baseUrl: string;
  let prevSecret: string | undefined;

  async function apiJson<T = Record<string, unknown>>(
    path: string,
    opts: { method?: string; body?: unknown; session?: Session } = {},
  ) {
    const headers: Record<string, string> = {};
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (opts.session) {
      headers.Cookie = opts.session.cookieHeader;
      if (opts.method && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(opts.method.toUpperCase())) {
        headers['X-CSRF-Token'] = opts.session.csrfToken;
      }
    }
    const res = await fetch(`${baseUrl}/api/v1${path}`, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    const data = text ? (JSON.parse(text) as T) : ({} as T);
    return { status: res.status, data };
  }

  async function createUser(prefix: string): Promise<Session> {
    const email = `${prefix}-${randomUUID().slice(0, 8)}@${TEST_EMAIL_DOMAIN}`;
    const devTok = await apiJson<{ identityToken: string }>('/auth/dev-token', {
      method: 'POST',
      body: { email, displayName: prefix },
    });
    const res = await fetch(`${baseUrl}/api/v1/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identityToken: devTok.data.identityToken,
        adultAttested: true,
        termsVersion: '2026-12-22',
      }),
    });
    const body = (await res.json()) as { user: { id: string }; csrfToken: string };
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    return {
      userId: body.user.id,
      cookieHeader: setCookies.map((c) => c.split(';')[0] ?? '').filter(Boolean).join('; '),
      csrfToken: body.csrfToken,
    };
  }

  beforeAll(async () => {
    prevSecret = process.env.DEV_FIXTURE_AUTH_SECRET;
    process.env.DEV_FIXTURE_AUTH_SECRET = TEST_SECRET;
    const env = createTestEnv();
    const logger = createLogger('api-ecosystem-test', { level: 'error', write: () => {} });
    db = new DatabaseService(env, logger);
    worker = new StubStudioWorker();
    app = await createApp({
      env,
      logger,
      database: db,
      authVerifier: new DevFixtureAuthVerifier({ nodeEnv: 'test', secret: TEST_SECRET }),
      redisHealth: { ping: async () => 'PONG' },
      storageService: new StubStorage(),
      aiWorkerClient: worker,
      disableRateLimit: true,
    });
    await app.listen(0, '127.0.0.1');
    const addr = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    const usersRes = await db.query<{ id: string }>(
      `SELECT id FROM users WHERE normalized_email LIKE $1`,
      [`%@${TEST_EMAIL_DOMAIN}`],
    );
    const ids = usersRes.rows.map((r) => r.id);
    if (ids.length > 0) {
      await db.query(`DELETE FROM research_projects WHERE owner_id = ANY($1::uuid[])`, [ids]);
      await db.query(`DELETE FROM study_artifacts WHERE owner_id = ANY($1::uuid[])`, [ids]);
      await db.query(`DELETE FROM notebooks WHERE owner_id = ANY($1::uuid[])`, [ids]);
      await db.query(`DELETE FROM spaces WHERE owner_id = ANY($1::uuid[])`, [ids]);
      await db.query(`DELETE FROM analytics_events WHERE subject_pseudonymous = ANY($1::text[])`, [
        ids.map((id) => pseudonymizeSubject(id)),
      ]);
      await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ids]);
    }
    await app?.close();
    if (prevSecret === undefined) {
      delete process.env.DEV_FIXTURE_AUTH_SECRET;
    } else {
      process.env.DEV_FIXTURE_AUTH_SECRET = prevSecret;
    }
  });

  it('supports Radar opt-in presence, expiry filtering, Skill Exchange upsert/delete, and block filtering', async () => {
    const a = await createUser('eco-radar-a');
    const b = await createUser('eco-radar-b');

    const beacon = await apiJson<{ userId: string; topicSlug: string }>('/radar/presence', {
      method: 'PUT',
      session: a,
      body: { topicLabel: 'Distributed Systems', mode: 'silent_cowork', durationMinutes: 60, note: 'Raft paper' },
    });
    expect(beacon.status).toBe(200);
    expect(beacon.data.topicSlug).toBe('distributed-systems');

    const listVisible = await apiJson<{ data: Array<{ userId: string }> }>('/radar', { session: b });
    expect(listVisible.status).toBe(200);
    expect(listVisible.data.data.some((r) => r.userId === a.userId)).toBe(true);

    // Skill exchange upsert/list/delete
    const skill = await apiJson<{ id: string; topicSlug: string; level: string }>('/skills', {
      method: 'POST',
      session: a,
      body: { kind: 'teach', topicLabel: 'Linear Algebra', level: 'advanced', note: 'Eigenvalues' },
    });
    expect(skill.status).toBe(201);
    expect(skill.data.topicSlug).toBe('linear-algebra');

    const skillsVisible = await apiJson<{ data: Array<{ id: string }> }>(
      '/skills?kind=teach&topicSlug=linear-algebra',
      { session: b },
    );
    expect(skillsVisible.status).toBe(200);
    expect(skillsVisible.data.data.some((s) => s.id === skill.data.id)).toBe(true);

    // Block hides both radar beacon and skill entry
    await apiJson('/blocks', { method: 'POST', session: b, body: { targetUserId: a.userId } });
    const listBlocked = await apiJson<{ data: Array<{ userId: string }> }>('/radar', { session: b });
    expect(listBlocked.data.data.some((r) => r.userId === a.userId)).toBe(false);
    const skillsBlocked = await apiJson<{ data: Array<{ id: string }> }>('/skills', { session: b });
    expect(skillsBlocked.data.data.some((s) => s.id === skill.data.id)).toBe(false);

    // Non-owner cannot delete skill
    expect((await apiJson(`/skills/${skill.data.id}`, { method: 'DELETE', session: b })).status).toBe(404);
    expect((await apiJson(`/skills/${skill.data.id}`, { method: 'DELETE', session: a })).status).toBe(200);

    // Clear radar beacon
    expect((await apiJson('/radar/presence', { method: 'DELETE', session: a })).status).toBe(200);
    const listCleared = await apiJson<{ data: Array<{ userId: string }> }>('/radar', { session: a });
    expect(listCleared.data.data.some((r) => r.userId === a.userId)).toBe(false);
  });

  it('generates Knowledge Studio artifacts, persists SM-2 reviews, and isolates non-owners', async () => {
    const owner = await createUser('eco-studio-owner');
    const other = await createUser('eco-studio-other');

    const nb = await apiJson<{ id: string }>('/notebooks', {
      method: 'POST',
      session: owner,
      body: { scope: 'personal', spaceId: null, title: 'Raft Notebook' },
    });
    expect(nb.status).toBe(201);

    const art = await apiJson<{ id: string; kind: string; modelId: string }>(
      `/notebooks/${nb.data.id}/artifacts`,
      {
        method: 'POST',
        session: owner,
        body: { kind: 'flashcards' },
      },
    );
    expect(art.status).toBe(201);
    expect(art.data.kind).toBe('flashcards');
    expect(art.data.modelId).toBe('studio-local-v1');

    // Non-owner denied
    expect((await apiJson(`/notebooks/${nb.data.id}/artifacts`, { session: other })).status).toBe(404);
    expect((await apiJson(`/artifacts/${art.data.id}`, { method: 'DELETE', session: other })).status).toBe(404);

    // SM-2 review progression
    const rev1 = await apiJson<{ repetitions: number; intervalDays: number; easeFactor: number }>(
      `/artifacts/${art.data.id}/reviews`,
      { method: 'POST', session: owner, body: { cardIndex: 0, rating: 'good' } },
    );
    expect(rev1.status).toBe(200);
    expect(rev1.data.repetitions).toBe(1);
    expect(rev1.data.intervalDays).toBe(1);

    const revList = await apiJson<{ data: Array<{ cardIndex: number }> }>(
      `/artifacts/${art.data.id}/reviews`,
      { session: owner },
    );
    expect(revList.data.data).toHaveLength(1);

    // Owner delete works
    expect((await apiJson(`/artifacts/${art.data.id}`, { method: 'DELETE', session: owner })).status).toBe(200);
  });

  it('supports ResearchHub CRUD with cross-user isolation and LearnGraph evidence mastery progression', async () => {
    const owner = await createUser('eco-res-owner');
    const outsider = await createUser('eco-res-outsider');

    const proj = await apiJson<{ id: string }>('/research/projects', {
      method: 'POST',
      session: owner,
      body: { title: 'Consensus Latency Study', summary: 'Benchmarking Raft vs Paxos' },
    });
    expect(proj.status).toBe(201);

    const paper = await apiJson<{ id: string }>(`/research/projects/${proj.data.id}/papers`, {
      method: 'POST',
      session: owner,
      body: { title: 'In Search of an Understandable Consensus Algorithm', authors: 'Ongaro & Ousterhout', year: 2014 },
    });
    expect(paper.status).toBe(201);

    const hyp = await apiJson<{ id: string; status: string }>(
      `/research/projects/${proj.data.id}/hypotheses`,
      { method: 'POST', session: owner, body: { statement: 'PreVote reduces unnecessary elections.' } },
    );
    expect(hyp.status).toBe(201);

    const hypUpdated = await apiJson<{ status: string }>(
      `/research/projects/${proj.data.id}/hypotheses/${hyp.data.id}`,
      { method: 'PATCH', session: owner, body: { status: 'supported', notes: 'Observed 40% fewer disruptions.' } },
    );
    expect(hypUpdated.status).toBe(200);
    expect(hypUpdated.data.status).toBe('supported');

    const exp = await apiJson<{ id: string }>(`/research/projects/${proj.data.id}/experiments`, {
      method: 'POST',
      session: owner,
      body: {
        hypothesisId: hyp.data.id,
        title: 'Partition Simulation',
        configJson: { nodes: 5 },
        metricsJson: { electionsPerMin: 0.4 },
        status: 'completed',
      },
    });
    expect(exp.status).toBe(201);

    // Outsider gets 404
    expect((await apiJson(`/research/projects/${proj.data.id}`, { session: outsider })).status).toBe(404);
    expect((await apiJson(`/research/projects/${proj.data.id}`, { method: 'DELETE', session: outsider })).status).toBe(404);

    // Detail returns all nested items
    const detail = await apiJson<{
      papers: unknown[];
      hypotheses: unknown[];
      experiments: unknown[];
    }>(`/research/projects/${proj.data.id}`, { session: owner });
    expect(detail.data.papers).toHaveLength(1);
    expect(detail.data.hypotheses).toHaveLength(1);
    expect(detail.data.experiments).toHaveLength(1);

    expect(
      (await apiJson(`/research/projects/${proj.data.id}/papers/${paper.data.id}`, { method: 'DELETE', session: owner }))
        .status,
    ).toBe(200);
    expect((await apiJson(`/research/projects/${proj.data.id}`, { method: 'DELETE', session: owner })).status).toBe(200);

    // LearnGraph evidence progression
    const e1 = await apiJson<{ id: string; status: string; evidenceCount: number; correctCount: number }>(
      '/learngraph/evidence',
      {
        method: 'POST',
        session: owner,
        body: { topicSlug: 'distributed-systems', conceptLabel: 'Leader Election', correct: true },
      },
    );
    expect(e1.status).toBe(200);
    expect(e1.data.status).toBe('partial');

    const e2 = await apiJson<{ status: string; evidenceCount: number; correctCount: number }>(
      '/learngraph/evidence',
      {
        method: 'POST',
        session: owner,
        body: { topicSlug: 'distributed-systems', conceptLabel: 'Leader Election', correct: true },
      },
    );
    expect(e2.status).toBe(200);
    expect(e2.data.status).toBe('understood');
    expect(e2.data.evidenceCount).toBe(2);
    expect(e2.data.correctCount).toBe(2);

    const lg = await apiJson<{ summary: { understood: number } }>('/learngraph', { session: owner });
    expect(lg.data.summary.understood).toBe(1);

    expect((await apiJson(`/learngraph/${e1.data.id}`, { method: 'DELETE', session: outsider })).status).toBe(404);
    expect((await apiJson(`/learngraph/${e1.data.id}`, { method: 'DELETE', session: owner })).status).toBe(200);
  });
});
