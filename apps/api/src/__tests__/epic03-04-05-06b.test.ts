import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { type ApiEnv, createLogger } from '@studyos/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { DevFixtureAuthVerifier, signDevFixtureToken } from '../auth/dev-fixture-verifier.js';
import {
  computeExplainableMatch,
  computeWeeklyOverlapMinutes,
  MATCH_WEIGHTS,
  zonedWallTimeToUtcMs,
} from '../connections/matching.js';
import { DatabaseService } from '../database/database.service.js';
import { createApp } from '../main.js';
import { WsGatewayService } from '../realtime/ws-gateway.js';

const TEST_SECRET = 'studyos-p5-dev-fixture-secret-0123456789';
const TEST_EMAIL_DOMAIN = 'test-p5.local';

function createSilentLogger() {
  return createLogger('api-p5-test', {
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
    SESSION_COOKIE_NAME: 'studyos_session',
    CSRF_COOKIE_NAME: 'studyos_csrf',
    WS_HEARTBEAT_SECONDS: 25,
    PRESENCE_TTL_SECONDS: 60,
    ...overrides,
  };
}

describe('EPIC-03 matching unit tests', () => {
  it('excludes candidates with zero academic overlap', () => {
    const res = computeExplainableMatch(
      {
        userId: '11111111-1111-4111-8111-111111111111',
        topicIds: ['topic-a'],
        goalTypes: ['exam_prep'],
        studyStyle: 'quiet_focus',
        languages: ['en'],
        availabilityWindows: [
          { weekday: 1, localStart: '18:00', localEnd: '20:00', timezone: 'UTC' },
        ],
      },
      {
        userId: '22222222-2222-4222-8222-222222222222',
        topicIds: ['topic-b'],
        goalTypes: ['research'],
        studyStyle: 'quiet_focus',
        languages: ['en'],
        availabilityWindows: [
          { weekday: 1, localStart: '18:00', localEnd: '20:00', timezone: 'UTC' },
        ],
      },
    );
    expect(res).toBeNull();
  });

  it('renormalizes weights when optional signals are missing', () => {
    const res = computeExplainableMatch(
      {
        userId: '11111111-1111-4111-8111-111111111111',
        topicIds: ['t1', 't2'],
        topicLabels: { t1: 'Distributed Systems', t2: 'Algorithms' },
        goalTypes: ['research'],
        studyStyle: null,
        languages: [],
        availabilityWindows: [],
      },
      {
        userId: '22222222-2222-4222-8222-222222222222',
        topicIds: ['t1', 't2'],
        goalTypes: ['research'],
        studyStyle: null,
        languages: [],
        availabilityWindows: [],
      },
    );
    expect(res).not.toBeNull();
    const weightSum = Object.values(res!.appliedWeights).reduce((acc, w) => acc + (w ?? 0), 0);
    expect(weightSum).toBeCloseTo(1, 6);
    expect(res!.appliedWeights.topic).toBeCloseTo(
      MATCH_WEIGHTS.topic / (MATCH_WEIGHTS.topic + MATCH_WEIGHTS.goal),
      6,
    );
    expect(res!.internalScore).toBeCloseTo(1, 6);
    expect(res!.matchReasons.length).toBeGreaterThanOrEqual(1);
    expect(res!.matchReasons.length).toBeLessThanOrEqual(3);
  });

  it('computes DST-aware timezone overlap across America/New_York and Asia/Kolkata', () => {
    // 2026-07-06 (Monday) is summer DST: EDT = UTC-4, IST = UTC+5:30.
    // 09:00 EDT = 13:00 UTC; 18:30 IST = 13:00 UTC -> exact 120 min overlap!
    const nyMorningUtc = zonedWallTimeToUtcMs(2026, 7, 6, 9, 0, 'America/New_York');
    const istEveningUtc = zonedWallTimeToUtcMs(2026, 7, 6, 18, 30, 'Asia/Kolkata');
    expect(nyMorningUtc).toBe(istEveningUtc);

    const overlap = computeWeeklyOverlapMinutes(
      [{ weekday: 1, localStart: '09:00', localEnd: '11:00', timezone: 'America/New_York' }],
      [{ weekday: 1, localStart: '18:30', localEnd: '20:30', timezone: 'Asia/Kolkata' }],
      new Date('2026-07-06T00:00:00.000Z'),
    );
    expect(overlap).toBe(120);
  });
});

const hasDb = Boolean(process.env.DATABASE_URL);
const requireDb = process.env.REQUIRE_DB === '1';

if (!hasDb && requireDb) {
  throw new Error('DATABASE_URL is required when REQUIRE_DB=1');
}

interface TestUserSession {
  userId: string;
  email: string;
  cookieHeader: string;
  csrfToken: string;
  sessionToken: string;
}

describe.skipIf(!hasDb)('Phase 5 PostgreSQL HTTP + WebSocket integration tests', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let wsGateway: WsGatewayService;
  let baseUrl: string;
  let wsBaseUrl: string;
  let previousFixtureSecret: string | undefined;

  async function apiJson<T = Record<string, unknown>>(
    path: string,
    opts: {
      method?: string;
      body?: unknown;
      session?: TestUserSession;
    } = {},
  ): Promise<{ status: number; data: T; setCookies: string[] }> {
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
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    const data = (await res.json()) as T;
    return { status: res.status, data, setCookies };
  }

  async function createUser(localPart: string, displayName: string): Promise<TestUserSession> {
    const email = `${localPart}-${randomUUID().slice(0, 8)}@${TEST_EMAIL_DOMAIN}`;
    const devTok = await apiJson<{ identityToken: string }>('/auth/dev-token', {
      method: 'POST',
      body: { email, displayName },
    });
    expect([200, 201]).toContain(devTok.status);
    const token = devTok.data.identityToken;
    const boot = await apiJson<{
      user: { id: string };
      csrfToken: string;
    }>('/auth/bootstrap', {
      method: 'POST',
      body: {
        identityToken: token,
        adultAttested: true,
        termsVersion: '2026-12-19',
      },
    });
    expect([200, 201]).toContain(boot.status);
    const cookieHeader = boot.setCookies
      .map((line) => line.split(';')[0] ?? '')
      .filter(Boolean)
      .join('; ');
    const session: TestUserSession = {
      userId: boot.data.user.id,
      email,
      cookieHeader,
      csrfToken: boot.data.csrfToken,
      sessionToken: token,
    };
    await apiJson('/me/profile', {
      method: 'PATCH',
      session,
      body: { displayName, discoverable: true, style: 'quiet_focus', languages: ['en'] },
    });
    return session;
  }

  async function cleanupTestUsers(): Promise<void> {
    const usersRes = await db.query<{ id: string }>(
      `SELECT id FROM users WHERE normalized_email LIKE $1`,
      [`%@${TEST_EMAIL_DOMAIN}`],
    );
    const ids = usersRes.rows.map((r) => r.id);
    if (ids.length === 0) {
      return;
    }
    await db.query(`DELETE FROM outbox WHERE aggregate_type IN ('message','connection','focus_session','space') AND occurred_at IS NULL`).catch(() => {});
    await db.query(`DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM messages WHERE author_id = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM invites WHERE created_by = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM session_events WHERE actor_id = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM focus_sessions WHERE creator_id = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM spaces WHERE owner_id = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM connections WHERE user_low_id = ANY($1::uuid[]) OR user_high_id = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM blocks WHERE blocker_id = ANY($1::uuid[]) OR blocked_id = ANY($1::uuid[])`, [ids]);
    await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ids]);
  }

  beforeAll(async () => {
    previousFixtureSecret = process.env.DEV_FIXTURE_AUTH_SECRET;
    process.env.DEV_FIXTURE_AUTH_SECRET = TEST_SECRET;
    const env = createTestEnv();
    const logger = createSilentLogger();
    db = new DatabaseService(env, logger);
    const verifier = new DevFixtureAuthVerifier({ nodeEnv: 'test', secret: TEST_SECRET });
    app = await createApp({
      env,
      logger,
      database: db,
      authVerifier: verifier,
      redisHealth: {
        ping: async () => 'PONG',
      },
    });
    wsGateway = app.get(WsGatewayService);
    await app.listen(0, '127.0.0.1');
    const addr = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await cleanupTestUsers();
    await app?.close();
    if (previousFixtureSecret === undefined) {
      delete process.env.DEV_FIXTURE_AUTH_SECRET;
    } else {
      process.env.DEV_FIXTURE_AUTH_SECRET = previousFixtureSecret;
    }
  });

  it('enforces space privacy, hashed invites with maxUses, last-owner leave, ownership transfer, and ban', async () => {
    const alice = await createUser('space-alice', 'Alice Owner');
    const bob = await createUser('space-bob', 'Bob Member');
    const carol = await createUser('space-carol', 'Carol Outsider');
    const dave = await createUser('space-dave', 'Dave Extra');

    const created = await apiJson<{
      space: { id: string; slug: string; visibility: string };
      channels: Array<{ id: string; type: string; title: string }>;
    }>('/spaces', {
      method: 'POST',
      session: alice,
      body: {
        title: 'Private Distributed Lab',
        visibility: 'private',
        joinPolicy: 'invite',
        description: 'Consensus papers',
      },
    });
    expect(created.status).toBe(201);
    const spaceId = created.data.space.id;
    expect(created.data.channels.length).toBe(2);

    // Non-member gets 404 on private space.
    const outsiderGet = await apiJson(`/spaces/${spaceId}`, { session: carol });
    expect(outsiderGet.status).toBe(404);

    // Create hashed invite with maxUses=1.
    const inv = await apiJson<{ token: string; invite: { id: string; maxUses: number } }>(
      `/spaces/${spaceId}/invites`,
      {
        method: 'POST',
        session: alice,
        body: { expiresInHours: 24, maxUses: 1 },
      },
    );
    expect(inv.status).toBe(201);
    const rawToken = inv.data.token;
    const hashRow = await db.query<{ token_hash: string }>(
      `SELECT token_hash FROM invites WHERE id = $1`,
      [inv.data.invite.id],
    );
    expect(hashRow.rows[0]?.token_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hashRow.rows[0]?.token_hash).not.toBe(rawToken);
    expect(hashRow.rows[0]?.token_hash).toBe(
      createHash('sha256').update(rawToken).digest('hex'),
    );

    // Bob redeems invite; repeat redeem is idempotent without incrementing uses.
    const join1 = await apiJson(`/spaces/${spaceId}/join`, {
      method: 'POST',
      session: bob,
      body: { token: rawToken },
    });
    expect(join1.status).toBe(200);
    const join1Again = await apiJson(`/spaces/${spaceId}/join`, {
      method: 'POST',
      session: bob,
      body: { token: rawToken },
    });
    expect(join1Again.status).toBe(200);

    // Dave cannot redeem exhausted invite.
    const joinExhausted = await apiJson(`/spaces/${spaceId}/join`, {
      method: 'POST',
      session: dave,
      body: { token: rawToken },
    });
    expect(joinExhausted.status).toBe(409);

    // Last owner cannot leave.
    const lastOwnerLeave = await apiJson(`/spaces/${spaceId}/leave`, {
      method: 'POST',
      session: alice,
    });
    expect(lastOwnerLeave.status).toBe(422);

    // Ownership transfer atomically updates both spaces.owner_id and space_members.
    const transfer = await apiJson(`/spaces/${spaceId}/transfer`, {
      method: 'POST',
      session: alice,
      body: { newOwnerUserId: bob.userId },
    });
    expect(transfer.status).toBe(200);
    const ownerCheck = await db.query<{ owner_id: string }>(`SELECT owner_id FROM spaces WHERE id = $1`, [
      spaceId,
    ]);
    expect(ownerCheck.rows[0]?.owner_id).toBe(bob.userId);

    // New owner Bob bans Alice -> Alice loses access immediately (404 on private space).
    const ban = await apiJson(`/spaces/${spaceId}/members/${alice.userId}`, {
      method: 'PATCH',
      session: bob,
      body: { status: 'banned' },
    });
    expect(ban.status).toBe(200);
    const aliceAfterBan = await apiJson(`/spaces/${spaceId}`, { session: alice });
    expect(aliceAfterBan.status).toBe(404);
  });

  it('matches eligible partners, enforces bilateral blocks & DM revocation, chat idempotency, read acks, shared focus, and WS revocation', async () => {
    const u1 = await createUser('match-u1', 'Matcher One');
    const u2 = await createUser('match-u2', 'Matcher Two');
    const u3 = await createUser('match-u3', 'Outsider Three');

    const topicsRes = await apiJson<{ data: Array<{ id: string }> }>('/topics', { session: u1 });
    const topicId = topicsRes.data.data[0]!.id;

    await apiJson('/me/profile', {
      method: 'PATCH',
      session: u1,
      body: {
        topicIds: [topicId],
        availabilityWindows: [{ weekday: 2, localStart: '18:00', localEnd: '20:00', timezone: 'UTC' }],
      },
    });
    await apiJson('/me/profile', {
      method: 'PATCH',
      session: u2,
      body: {
        topicIds: [topicId],
        availabilityWindows: [{ weekday: 2, localStart: '19:00', localEnd: '21:00', timezone: 'UTC' }],
      },
    });

    const disc = await apiJson<{
      data: Array<{ userId: string; matchReasons?: string[]; hasScheduleOverlap?: boolean }>;
    }>(`/discover?topicId=${topicId}`, { session: u1 });
    expect(disc.status).toBe(200);
    const found = disc.data.data.find((p) => p.userId === u2.userId);
    expect(found).toBeDefined();
    expect(found?.hasScheduleOverlap).toBe(true);
    expect((found?.matchReasons ?? []).length).toBeGreaterThan(0);

    // Connect u1 -> u2; u2 accepts -> DM channel created.
    const reqConn = await apiJson<{ id: string; version: number }>('/connections', {
      method: 'POST',
      session: u1,
      body: { targetUserId: u2.userId, introMessage: 'Let us study distributed consensus' },
    });
    expect(reqConn.status).toBe(201);
    const accepted = await apiJson<{ id: string; dmChannelId: string; status: string }>(
      `/connections/${reqConn.data.id}/actions`,
      {
        method: 'POST',
        session: u2,
        body: { action: 'accept', expectedVersion: reqConn.data.version },
      },
    );
    expect(accepted.status).toBe(200);
    expect(accepted.data.dmChannelId).toBeTruthy();
    const dmChannelId = accepted.data.dmChannelId;

    // Create shared space + channel for WS + shared focus tests.
    const sp = await apiJson<{
      space: { id: string };
      channels: Array<{ id: string; type: string }>;
    }>('/spaces', {
      method: 'POST',
      session: u1,
      body: { title: 'WS Study Room', visibility: 'public', joinPolicy: 'open' },
    });
    const spaceId = sp.data.space.id;
    const generalChannelId = sp.data.channels.find((c) => c.type === 'discussion')!.id;
    await apiJson(`/spaces/${spaceId}/join`, { method: 'POST', session: u2, body: {} });

    // Query-string token on WS upgrade must be rejected.
    await expect(
      new Promise<void>((resolve, reject) => {
        const badWs = new WebSocket(`${wsBaseUrl}/ws/v1?token=${encodeURIComponent(u1.sessionToken)}`);
        badWs.on('open', () => {
          badWs.close();
          reject(new Error('Expected query-token WS upgrade to be rejected'));
        });
        badWs.on('unexpected-response', (_req, res) => {
          expect(res.statusCode).toBe(400);
          resolve();
        });
        badWs.on('error', () => resolve());
      }),
    ).resolves.toBeUndefined();

    // Real WS client for u2: unauthorized channel denied, authorized channel receives message.created, then revoked.
    const ws = new WebSocket(`${wsBaseUrl}/ws/v1`, {
      headers: { Cookie: u2.cookieHeader },
    });
    const received: Array<Record<string, unknown>> = [];
    ws.on('message', (raw) => {
      received.push(JSON.parse(raw.toString()) as Record<string, unknown>);
    });
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });

    const waitForFrame = async (pred: (m: Record<string, unknown>) => boolean) => {
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        const match = received.find(pred);
        if (match) return match;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error(`Timed out waiting for WS frame. Received: ${JSON.stringify(received)}`);
    };

    await waitForFrame((m) => m.type === 'auth.ok');

    // Outsider cannot subscribe (test u3)
    const ws3 = new WebSocket(`${wsBaseUrl}/ws/v1`, { headers: { Cookie: u3.cookieHeader } });
    const received3: Array<Record<string, unknown>> = [];
    ws3.on('message', (raw) => received3.push(JSON.parse(raw.toString()) as Record<string, unknown>));
    await new Promise<void>((resolve, reject) => {
      ws3.on('open', () => resolve());
      ws3.on('error', reject);
    });
    ws3.send(JSON.stringify({ type: 'subscribe', scope: { kind: 'channel', id: generalChannelId } }));
    await new Promise((r) => setTimeout(r, 150));
    expect(received3.some((m) => m.type === 'error' && m.code === 'FORBIDDEN')).toBe(true);
    ws3.close();

    // u2 subscribes to general channel.
    ws.send(JSON.stringify({ type: 'subscribe', scope: { kind: 'channel', id: generalChannelId } }));
    await waitForFrame((m) => m.type === 'subscribed');

    // Message send + idempotent replay + conflicting replay.
    const cmid = randomUUID();
    const msg1 = await apiJson<{ id: string; sequence: number; bodyText: string }>(
      `/channels/${generalChannelId}/messages`,
      {
        method: 'POST',
        session: u1,
        body: { clientMessageId: cmid, bodyText: 'Hello StudyOS room' },
      },
    );
    expect(msg1.status).toBe(201);
    expect(msg1.data.sequence).toBe(1);

    await waitForFrame((m) => m.type === 'message.created');

    const msgReplay = await apiJson<{ id: string; sequence: number }>(
      `/channels/${generalChannelId}/messages`,
      {
        method: 'POST',
        session: u1,
        body: { clientMessageId: cmid, bodyText: 'Hello StudyOS room' },
      },
    );
    expect(msgReplay.status).toBe(200);
    expect(msgReplay.data.id).toBe(msg1.data.id);

    const msgConflict = await apiJson(`/channels/${generalChannelId}/messages`, {
      method: 'POST',
      session: u1,
      body: { clientMessageId: cmid, bodyText: 'Tampered content' },
    });
    expect(msgConflict.status).toBe(409);

    // Monotonic read ack.
    const ack = await apiJson<{ lastReadSeq: number }>(`/channels/${generalChannelId}/read`, {
      method: 'PUT',
      session: u2,
      body: { lastReadSeq: 99 },
    });
    expect(ack.status).toBe(200);
    expect(ack.data.lastReadSeq).toBe(1);

    // Revoke u2 scope explicitly -> subscription.revoked received immediately.
    wsGateway.revokeUserScope(u2.userId, { kind: 'channel', id: generalChannelId });
    await waitForFrame((m) => m.type === 'subscription.revoked');
    ws.close();

    // Shared focus session: u1 creates & starts, u2 joins & leaves (session stays running), u2 cannot pause.
    const fs = await apiJson<{ id: string; version: number; state: string }>('/sessions', {
      method: 'POST',
      session: u1,
      body: {
        scope: 'space',
        spaceId,
        missionId: null,
        title: 'Shared Consensus Session',
        goal: 'Read section 3',
        durationSeconds: 1800,
      },
    });
    expect(fs.status).toBe(201);
    const started = await apiJson<{ version: number; state: string }>(
      `/sessions/${fs.data.id}/actions`,
      {
        method: 'POST',
        session: u1,
        body: { action: 'start', expectedVersion: fs.data.version },
      },
    );
    expect(started.data.state).toBe('running');

    const u2Join = await apiJson(`/sessions/${fs.data.id}/join`, { method: 'POST', session: u2 });
    expect(u2Join.status).toBe(200);
    const u2Pause = await apiJson(`/sessions/${fs.data.id}/actions`, {
      method: 'POST',
      session: u2,
      body: { action: 'pause', expectedVersion: started.data.version },
    });
    expect(u2Pause.status).toBe(403);
    const u2Leave = await apiJson(`/sessions/${fs.data.id}/leave`, { method: 'POST', session: u2 });
    expect(u2Leave.status).toBe(200);
    const stillRunning = await apiJson<{ state: string }>(`/sessions/${fs.data.id}`, { session: u1 });
    expect(stillRunning.data.state).toBe('running');

    // Bilateral block hides u1's messages in shared space AND denies DM + hides from discovery!
    const blk = await apiJson('/blocks', {
      method: 'POST',
      session: u2,
      body: { targetUserId: u1.userId },
    });
    expect(blk.status).toBe(200);

    const dmAfterBlock = await apiJson(`/channels/${dmChannelId}/messages`, { session: u2 });
    expect(dmAfterBlock.status).toBe(404);

    const spaceMsgsAfterBlock = await apiJson<{ data: Array<{ authorId: string }> }>(
      `/channels/${generalChannelId}/messages`,
      { session: u2 },
    );
    expect(spaceMsgsAfterBlock.status).toBe(200);
    expect(spaceMsgsAfterBlock.data.data.some((m) => m.authorId === u1.userId)).toBe(false);

    const discAfterBlock = await apiJson<{ data: Array<{ userId: string }> }>(
      `/discover?topicId=${topicId}`,
      { session: u1 },
    );
    expect(discAfterBlock.data.data.some((p) => p.userId === u2.userId)).toBe(false);
  });
});
