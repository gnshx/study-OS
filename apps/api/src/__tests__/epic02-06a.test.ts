import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { type ApiEnv, createLogger } from '@studyos/config';
import {
  ErrorEnvelopeSchema,
  FocusSessionSchema,
  MilestoneSchema,
  MissionSchema,
  TaskSchema,
} from '@studyos/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DevFixtureAuthVerifier } from '../auth/dev-fixture-verifier.js';
import { AppError } from '../common/app-error.js';
import { DatabaseService } from '../database/database.service.js';
import {
  applyFocusAction,
  computeElapsedSeconds,
  computeExpiredTransition,
  type FocusStateSnapshot,
  fromDbSelfReport,
  toDbSelfReport,
} from '../focus/focus-state.js';
import { createApp } from '../main.js';

const TEST_SECRET = 'studyos-p3-dev-fixture-secret-0123456789';
const TEST_EMAIL_DOMAIN = 'test-p3.local';

function createSilentLogger() {
  return createLogger('api-p3-test', {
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

describe('EPIC-06a focus state machine unit tests', () => {
  const baseMs = Date.parse('2026-12-19T10:00:00.000Z');

  function makeSnapshot(overrides: Partial<FocusStateSnapshot> = {}): FocusStateSnapshot {
    return {
      state: 'scheduled',
      durationSeconds: 1800,
      accumulatedSeconds: 0,
      startedAt: null,
      runningSince: null,
      finishedAt: null,
      version: 1,
      ...overrides,
    };
  }

  it('supports start -> pause -> resume -> finish lifecycle with exact elapsed clamping', () => {
    const s1 = makeSnapshot();
    const tStart = applyFocusAction(s1, 'start', baseMs);
    expect(tStart).toEqual({
      nextState: 'running',
      accumulatedSeconds: 0,
      startedAt: '2026-12-19T10:00:00.000Z',
      runningSince: '2026-12-19T10:00:00.000Z',
      finishedAt: null,
      version: 2,
      eventType: 'started',
    });

    const s2: FocusStateSnapshot = {
      ...s1,
      state: tStart.nextState,
      accumulatedSeconds: tStart.accumulatedSeconds,
      startedAt: tStart.startedAt,
      runningSince: tStart.runningSince,
      finishedAt: tStart.finishedAt,
      version: tStart.version,
    };
    const tPause = applyFocusAction(s2, 'pause', baseMs + 125_700);
    expect(tPause.nextState).toBe('paused');
    expect(tPause.accumulatedSeconds).toBe(125);
    expect(tPause.runningSince).toBeNull();
    expect(tPause.version).toBe(3);
    expect(tPause.eventType).toBe('paused');

    const s3: FocusStateSnapshot = {
      ...s2,
      state: tPause.nextState,
      accumulatedSeconds: tPause.accumulatedSeconds,
      runningSince: tPause.runningSince,
      version: tPause.version,
    };
    const tResume = applyFocusAction(s3, 'resume', baseMs + 200_000);
    expect(tResume.nextState).toBe('running');
    expect(tResume.accumulatedSeconds).toBe(125);
    expect(tResume.runningSince).toBe(new Date(baseMs + 200_000).toISOString());
    expect(tResume.startedAt).toBe('2026-12-19T10:00:00.000Z');
    expect(tResume.version).toBe(4);
    expect(tResume.eventType).toBe('resumed');

    const s4: FocusStateSnapshot = {
      ...s3,
      state: tResume.nextState,
      runningSince: tResume.runningSince,
      version: tResume.version,
    };
    // Elapsed beyond durationSeconds clamps to durationSeconds
    expect(computeElapsedSeconds(s4, baseMs + 10_000_000)).toBe(1800);
    const tFinish = applyFocusAction(s4, 'finish', baseMs + 260_000);
    expect(tFinish.nextState).toBe('completed');
    expect(tFinish.accumulatedSeconds).toBe(185);
    expect(tFinish.runningSince).toBeNull();
    expect(tFinish.finishedAt).toBe(new Date(baseMs + 260_000).toISOString());
    expect(tFinish.version).toBe(5);
    expect(tFinish.eventType).toBe('completed');
  });

  it('supports cancel from scheduled and finish from paused', () => {
    const cancelled = applyFocusAction(makeSnapshot(), 'cancel', baseMs);
    expect(cancelled.nextState).toBe('cancelled');
    expect(cancelled.finishedAt).toBe('2026-12-19T10:00:00.000Z');
    expect(cancelled.eventType).toBe('cancelled');

    const finishedFromPaused = applyFocusAction(
      makeSnapshot({ state: 'paused', accumulatedSeconds: 300, startedAt: '2026-12-19T09:50:00.000Z', version: 3 }),
      'finish',
      baseMs,
    );
    expect(finishedFromPaused.nextState).toBe('completed');
    expect(finishedFromPaused.accumulatedSeconds).toBe(300);
    expect(finishedFromPaused.version).toBe(4);
    expect(finishedFromPaused.eventType).toBe('completed');
  });

  it('rejects invalid transitions and all actions from terminal states with 422 INVALID_STATE', () => {
    for (const terminal of ['completed', 'cancelled'] as const) {
      for (const action of ['start', 'pause', 'resume', 'finish', 'cancel'] as const) {
        expect(() => applyFocusAction(makeSnapshot({ state: terminal }), action, baseMs)).toThrow(
          AppError,
        );
        try {
          applyFocusAction(makeSnapshot({ state: terminal }), action, baseMs);
        } catch (error) {
          expect(error).toMatchObject({ status: 422, code: 'INVALID_STATE' });
        }
      }
    }

    expect(() => applyFocusAction(makeSnapshot({ state: 'scheduled' }), 'pause', baseMs)).toThrow(
      expect.objectContaining({ status: 422, code: 'INVALID_STATE' }),
    );
    expect(() => applyFocusAction(makeSnapshot({ state: 'running', runningSince: new Date(baseMs).toISOString() }), 'cancel', baseMs)).toThrow(
      expect.objectContaining({ status: 422, code: 'INVALID_STATE' }),
    );
    expect(() => applyFocusAction(makeSnapshot({ state: 'paused' }), 'start', baseMs)).toThrow(
      expect.objectContaining({ status: 422, code: 'INVALID_STATE' }),
    );
  });

  it('computes lazy expiry with exact intended finishedAt timestamp', () => {
    const running = makeSnapshot({
      state: 'running',
      durationSeconds: 300,
      accumulatedSeconds: 60,
      startedAt: '2026-12-19T09:58:00.000Z',
      runningSince: '2026-12-19T10:00:00.000Z',
      version: 4,
    });
    // Remaining budget is 240s -> exact expiry is 10:04:00.000Z
    expect(computeExpiredTransition(running, Date.parse('2026-12-19T10:03:59.999Z'))).toBeNull();

    const expired = computeExpiredTransition(running, Date.parse('2026-12-19T12:30:00.000Z'));
    expect(expired).toEqual({
      nextState: 'completed',
      accumulatedSeconds: 300,
      startedAt: '2026-12-19T09:58:00.000Z',
      runningSince: null,
      finishedAt: '2026-12-19T10:04:00.000Z',
      version: 5,
      eventType: 'expired',
    });

    // Non-running states never lazily expire
    expect(
      computeExpiredTransition(
        makeSnapshot({ state: 'paused', accumulatedSeconds: 300 }),
        Date.parse('2026-12-19T12:30:00.000Z'),
      ),
    ).toBeNull();
  });

  it('maps selfReport bijectively between contract and DB values', () => {
    const pairs = [
      ['completed_goal', 'completed'],
      ['partial_progress', 'partial'],
      ['blocked', 'blocked'],
      ['ended_early', 'skipped'],
    ] as const;

    for (const [contractVal, dbVal] of pairs) {
      expect(toDbSelfReport(contractVal)).toBe(dbVal);
      expect(fromDbSelfReport(dbVal)).toBe(contractVal);
    }
    expect(() => fromDbSelfReport('unknown_value')).toThrow();
  });
});

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
const requireDb = process.env.REQUIRE_DB === '1';

if (requireDb && !hasDatabaseUrl) {
  describe('EPIC-02 & EPIC-06a PostgreSQL integration tests', () => {
    it('requires DATABASE_URL when REQUIRE_DB=1', () => {
      throw new Error('REQUIRE_DB=1 is set but DATABASE_URL is missing');
    });
  });
}

const describeDb = hasDatabaseUrl ? describe : describe.skip;

describeDb('EPIC-02 & EPIC-06a PostgreSQL integration tests', () => {
  let app: INestApplication;
  let baseUrl: string;
  let db: DatabaseService;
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
        `DELETE FROM outbox
         WHERE aggregate_type = 'focus_session'
           AND aggregate_id IN (SELECT id FROM focus_sessions WHERE creator_id = ANY($1::uuid[]))`,
        [userIds],
      );
      await db.query('DELETE FROM focus_sessions WHERE creator_id = ANY($1::uuid[])', [userIds]);
      await db.query('DELETE FROM missions WHERE owner_id = ANY($1::uuid[])', [userIds]);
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
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    expect(tokenRes.status).toBe(200);
    const { identityToken } = (await tokenRes.json()) as { identityToken: string };

    const bootRes = await fetch(`${baseUrl}/api/v1/auth/bootstrap`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identityToken,
        adultAttested: true,
        termsVersion: '2026-12-01',
      }),
    });
    expect(bootRes.status).toBe(200);
    const body = (await bootRes.json()) as { user: { id: string } };
    return {
      userId: body.user.id,
      email,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${identityToken}`,
      },
    };
  }

  beforeAll(async () => {
    runTag = Date.now().toString(36);
    prevDevSecret = process.env.DEV_FIXTURE_AUTH_SECRET;
    process.env.DEV_FIXTURE_AUTH_SECRET = TEST_SECRET;

    const env = createTestEnv();
    const logger = createSilentLogger();
    db = new DatabaseService(env, logger);
    const redisStub = {
      ping: async () => 'PONG',
      quit: async () => 'OK',
      disconnect: () => {},
    };
    const verifier = new DevFixtureAuthVerifier({
      nodeEnv: 'test',
      secret: TEST_SECRET,
    });

    app = await createApp({
      env,
      logger,
      database: db,
      redisHealth: redisStub,
      authVerifier: verifier,
    });
    await app.listen(0, '127.0.0.1');
    const addr = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await cleanupTestUsers();
  });

  afterAll(async () => {
    await cleanupTestUsers();
    if (app) {
      await app.close();
    }
    if (db) {
      await db.onModuleDestroy();
    }
    if (prevDevSecret === undefined) {
      delete process.env.DEV_FIXTURE_AUTH_SECRET;
    } else {
      process.env.DEV_FIXTURE_AUTH_SECRET = prevDevSecret;
    }
  });

  it('handles personal missions, milestones, tasks, progress OCC, completion guard, and cross-user 404 isolation', async () => {
    const userA = await createAuthUser('mission-a');
    const userB = await createAuthUser('mission-b');

    // Deny-by-default unauthenticated access
    expect((await fetch(`${baseUrl}/api/v1/missions`)).status).toBe(401);

    const startAt = '2026-12-19T08:00:00.000Z';
    const dueAt = '2026-12-25T18:00:00.000Z';

    const createMissionRes = await fetch(`${baseUrl}/api/v1/missions`, {
      method: 'POST',
      headers: userA.headers,
      body: JSON.stringify({
        scope: 'personal',
        spaceId: null,
        title: 'Master Raft Consensus',
        description: 'Read paper and implement state machine.',
        outcome: 'Pass unit tests for leader election.',
        startAt,
        dueAt,
      }),
    });
    expect(createMissionRes.status).toBe(201);
    const mission = MissionSchema.parse(await createMissionRes.json());
    expect(mission.status).toBe('active');
    expect(mission.version).toBe(1);

    // Completing mission with zero required tasks fails 422
    const completeEmpty = await fetch(`${baseUrl}/api/v1/missions/${mission.id}`, {
      method: 'PATCH',
      headers: userA.headers,
      body: JSON.stringify({ status: 'completed', expectedVersion: 1 }),
    });
    expect(completeEmpty.status).toBe(422);
    expect(ErrorEnvelopeSchema.parse(await completeEmpty.json()).error.code).toBe('INVALID_STATE');

    // Create milestone
    const msRes = await fetch(`${baseUrl}/api/v1/missions/${mission.id}/milestones`, {
      method: 'POST',
      headers: userA.headers,
      body: JSON.stringify({ title: 'Paper notes', orderIndex: 0, required: true }),
    });
    expect(msRes.status).toBe(201);
    const milestone = MilestoneSchema.parse(await msRes.json());

    // Duplicate milestone orderIndex -> 409
    const dupMsRes = await fetch(`${baseUrl}/api/v1/missions/${mission.id}/milestones`, {
      method: 'POST',
      headers: userA.headers,
      body: JSON.stringify({ title: 'Duplicate order', orderIndex: 0, required: true }),
    });
    expect(dupMsRes.status).toBe(409);

    // Create required task
    const taskRes = await fetch(`${baseUrl}/api/v1/milestones/${milestone.id}/tasks`, {
      method: 'POST',
      headers: userA.headers,
      body: JSON.stringify({
        title: 'Summarize Section 5',
        description: 'Focus on safety invariants.',
        orderIndex: 0,
        dueAt: '2026-12-20T12:00:00.000Z',
        required: true,
      }),
    });
    expect(taskRes.status).toBe(201);
    const task = TaskSchema.parse(await taskRes.json());

    // Duplicate task orderIndex -> 409
    const dupTaskRes = await fetch(`${baseUrl}/api/v1/milestones/${milestone.id}/tasks`, {
      method: 'POST',
      headers: userA.headers,
      body: JSON.stringify({
        title: 'Dup task',
        orderIndex: 0,
        required: false,
      }),
    });
    expect(dupTaskRes.status).toBe(409);

    // User B gets 404 across all mission/milestone/task endpoints (zero cross-user leakage)
    expect(
      (await fetch(`${baseUrl}/api/v1/missions/${mission.id}`, { headers: userB.headers })).status,
    ).toBe(404);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/missions/${mission.id}`, {
          method: 'PATCH',
          headers: userB.headers,
          body: JSON.stringify({ title: 'Hijack', expectedVersion: 1 }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/milestones/${milestone.id}/tasks`, {
          method: 'POST',
          headers: userB.headers,
          body: JSON.stringify({ title: 'Inject', orderIndex: 1, required: true }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/tasks/${task.id}/progress`, {
          method: 'PUT',
          headers: userB.headers,
          body: JSON.stringify({ state: 'done', expectedVersion: 0 }),
        })
      ).status,
    ).toBe(404);

    // User B's mission list does not include User A's personal mission
    const listB = (await (
      await fetch(`${baseUrl}/api/v1/missions`, { headers: userB.headers })
    ).json()) as { data: Array<{ id: string }> };
    expect(listB.data.some((m) => m.id === mission.id)).toBe(false);

    // Progress OCC: expectedVersion 0 -> version 1 (in_progress)
    const p1Res = await fetch(`${baseUrl}/api/v1/tasks/${task.id}/progress`, {
      method: 'PUT',
      headers: userA.headers,
      body: JSON.stringify({ state: 'in_progress', expectedVersion: 0 }),
    });
    expect(p1Res.status).toBe(200);
    const p1 = (await p1Res.json()) as { state: string; version: number; completedAt: string | null };
    expect(p1.state).toBe('in_progress');
    expect(p1.version).toBe(1);
    expect(p1.completedAt).toBeNull();

    // Duplicate expectedVersion 0 -> 409 VERSION_CONFLICT
    const dupP0 = await fetch(`${baseUrl}/api/v1/tasks/${task.id}/progress`, {
      method: 'PUT',
      headers: userA.headers,
      body: JSON.stringify({ state: 'done', expectedVersion: 0 }),
    });
    expect(dupP0.status).toBe(409);
    const dupErr = ErrorEnvelopeSchema.parse(await dupP0.json());
    expect(dupErr.error.code).toBe('VERSION_CONFLICT');
    expect(dupErr.error.details?.currentVersion).toBe(1);

    // Completing mission fails 422 while required task is still in_progress
    const incompletePatch = await fetch(`${baseUrl}/api/v1/missions/${mission.id}`, {
      method: 'PATCH',
      headers: userA.headers,
      body: JSON.stringify({ status: 'completed', expectedVersion: 1 }),
    });
    expect(incompletePatch.status).toBe(422);

    // Progress OCC: expectedVersion 1 -> version 2 (done)
    const p2Res = await fetch(`${baseUrl}/api/v1/tasks/${task.id}/progress`, {
      method: 'PUT',
      headers: userA.headers,
      body: JSON.stringify({ state: 'done', expectedVersion: 1 }),
    });
    expect(p2Res.status).toBe(200);
    const p2 = (await p2Res.json()) as { state: string; version: number; completedAt: string | null };
    expect(p2.state).toBe('done');
    expect(p2.version).toBe(2);
    expect(p2.completedAt).not.toBeNull();

    // Stale expectedVersion 1 -> 409 VERSION_CONFLICT
    const staleP = await fetch(`${baseUrl}/api/v1/tasks/${task.id}/progress`, {
      method: 'PUT',
      headers: userA.headers,
      body: JSON.stringify({ state: 'todo', expectedVersion: 1 }),
    });
    expect(staleP.status).toBe(409);
    expect(ErrorEnvelopeSchema.parse(await staleP.json()).error.details?.currentVersion).toBe(2);

    // GET /missions/:id reflects actor's own progress and counts
    const detail = (await (
      await fetch(`${baseUrl}/api/v1/missions/${mission.id}`, { headers: userA.headers })
    ).json()) as {
      totalRequiredTasks: number;
      completedRequiredTasks: number;
      milestones: Array<{ tasks: Array<{ progress: { state: string; version: number } }> }>;
    };
    expect(detail.totalRequiredTasks).toBe(1);
    expect(detail.completedRequiredTasks).toBe(1);
    expect(detail.milestones[0]?.tasks[0]?.progress.state).toBe('done');
    expect(detail.milestones[0]?.tasks[0]?.progress.version).toBe(2);

    // Completing mission now succeeds -> version 2
    const completeOk = await fetch(`${baseUrl}/api/v1/missions/${mission.id}`, {
      method: 'PATCH',
      headers: userA.headers,
      body: JSON.stringify({ status: 'completed', expectedVersion: 1 }),
    });
    expect(completeOk.status).toBe(200);
    const completedMission = MissionSchema.parse(await completeOk.json());
    expect(completedMission.status).toBe('completed');
    expect(completedMission.version).toBe(2);

    // Stale mission PATCH -> 409 VERSION_CONFLICT
    const staleMission = await fetch(`${baseUrl}/api/v1/missions/${mission.id}`, {
      method: 'PATCH',
      headers: userA.headers,
      body: JSON.stringify({ title: 'Stale edit', expectedVersion: 1 }),
    });
    expect(staleMission.status).toBe(409);
    expect(ErrorEnvelopeSchema.parse(await staleMission.json()).error.details?.currentVersion).toBe(2);
  });

  it('scopes planner results to actor and rejects invalid timezones with 400', async () => {
    const userA = await createAuthUser('planner-a');
    const userB = await createAuthUser('planner-b');

    const dueInRange = '2026-12-20T10:00:00.000Z';
    const sessionInRange = '2026-12-20T14:00:00.000Z';

    // User A mission + task
    const mA = MissionSchema.parse(
      await (
        await fetch(`${baseUrl}/api/v1/missions`, {
          method: 'POST',
          headers: userA.headers,
          body: JSON.stringify({
            scope: 'personal',
            spaceId: null,
            title: 'User A Mission',
            startAt: '2026-12-19T00:00:00.000Z',
          }),
        })
      ).json(),
    );
    const msA = MilestoneSchema.parse(
      await (
        await fetch(`${baseUrl}/api/v1/missions/${mA.id}/milestones`, {
          method: 'POST',
          headers: userA.headers,
          body: JSON.stringify({ title: 'MS A', orderIndex: 0 }),
        })
      ).json(),
    );
    const taskA = TaskSchema.parse(
      await (
        await fetch(`${baseUrl}/api/v1/milestones/${msA.id}/tasks`, {
          method: 'POST',
          headers: userA.headers,
          body: JSON.stringify({ title: 'Task A', orderIndex: 0, dueAt: dueInRange }),
        })
      ).json(),
    );

    // User B mission + task in same range
    const mB = MissionSchema.parse(
      await (
        await fetch(`${baseUrl}/api/v1/missions`, {
          method: 'POST',
          headers: userB.headers,
          body: JSON.stringify({
            scope: 'personal',
            spaceId: null,
            title: 'User B Mission',
            startAt: '2026-12-19T00:00:00.000Z',
          }),
        })
      ).json(),
    );
    const msB = MilestoneSchema.parse(
      await (
        await fetch(`${baseUrl}/api/v1/missions/${mB.id}/milestones`, {
          method: 'POST',
          headers: userB.headers,
          body: JSON.stringify({ title: 'MS B', orderIndex: 0 }),
        })
      ).json(),
    );
    await fetch(`${baseUrl}/api/v1/milestones/${msB.id}/tasks`, {
      method: 'POST',
      headers: userB.headers,
      body: JSON.stringify({ title: 'Task B', orderIndex: 0, dueAt: dueInRange }),
    });

    // User A & B focus sessions in same range
    const sessA = FocusSessionSchema.parse(
      await (
        await fetch(`${baseUrl}/api/v1/sessions`, {
          method: 'POST',
          headers: userA.headers,
          body: JSON.stringify({
            scope: 'mission',
            spaceId: null,
            missionId: mA.id,
            title: 'Session A',
            plannedStartAt: sessionInRange,
            durationSeconds: 1500,
          }),
        })
      ).json(),
    );
    await fetch(`${baseUrl}/api/v1/sessions`, {
      method: 'POST',
      headers: userB.headers,
      body: JSON.stringify({
        scope: 'personal',
        spaceId: null,
        missionId: null,
        title: 'Session B',
        plannedStartAt: sessionInRange,
        durationSeconds: 1500,
      }),
    });

    const params = new URLSearchParams({
      from: '2026-12-20T00:00:00.000Z',
      to: '2026-12-21T00:00:00.000Z',
      timezone: 'Asia/Kolkata',
    });
    const plannerRes = await fetch(`${baseUrl}/api/v1/planner?${params.toString()}`, {
      headers: userA.headers,
    });
    expect(plannerRes.status).toBe(200);
    const planner = (await plannerRes.json()) as {
      tasks: Array<{ id: string }>;
      sessions: Array<{ id: string }>;
    };
    expect(planner.tasks.map((t) => t.id)).toEqual([taskA.id]);
    expect(planner.sessions.map((s) => s.id)).toEqual([sessA.id]);

    // Invalid timezone -> 400
    const badTzParams = new URLSearchParams({
      from: '2026-12-20T00:00:00.000Z',
      to: '2026-12-21T00:00:00.000Z',
      timezone: 'Invalid/Zone',
    });
    const badTzRes = await fetch(`${baseUrl}/api/v1/planner?${badTzParams.toString()}`, {
      headers: userA.headers,
    });
    expect(badTzRes.status).toBe(400);
  });

  it('runs solo focus full lifecycle, private reflection isolation, outbox events, and exact lazy expiry', async () => {
    const userA = await createAuthUser('focus-a');
    const userB = await createAuthUser('focus-b');

    // Create scheduled v1
    const createRes = await fetch(`${baseUrl}/api/v1/sessions`, {
      method: 'POST',
      headers: userA.headers,
      body: JSON.stringify({
        scope: 'personal',
        spaceId: null,
        missionId: null,
        title: 'Deep work block',
        goal: 'Finish API tests',
        durationSeconds: 1800,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = FocusSessionSchema.parse(await createRes.json());
    expect(created.state).toBe('scheduled');
    expect(created.version).toBe(1);

    // start -> v2
    const started = FocusSessionSchema.parse(
      await (
        await fetch(`${baseUrl}/api/v1/sessions/${created.id}/actions`, {
          method: 'POST',
          headers: userA.headers,
          body: JSON.stringify({ action: 'start', expectedVersion: 1 }),
        })
      ).json(),
    );
    expect(started.state).toBe('running');
    expect(started.version).toBe(2);
    expect(started.runningSince).not.toBeNull();

    // stale expectedVersion: 1 -> 409 VERSION_CONFLICT
    const staleRes = await fetch(`${baseUrl}/api/v1/sessions/${created.id}/actions`, {
      method: 'POST',
      headers: userA.headers,
      body: JSON.stringify({ action: 'pause', expectedVersion: 1 }),
    });
    expect(staleRes.status).toBe(409);
    const staleErr = ErrorEnvelopeSchema.parse(await staleRes.json());
    expect(staleErr.error.code).toBe('VERSION_CONFLICT');
    expect(staleErr.error.details?.currentVersion).toBe(2);

    // pause -> v3
    const paused = FocusSessionSchema.parse(
      await (
        await fetch(`${baseUrl}/api/v1/sessions/${created.id}/actions`, {
          method: 'POST',
          headers: userA.headers,
          body: JSON.stringify({ action: 'pause', expectedVersion: 2 }),
        })
      ).json(),
    );
    expect(paused.state).toBe('paused');
    expect(paused.version).toBe(3);
    expect(paused.runningSince).toBeNull();

    // resume -> v4
    const resumed = FocusSessionSchema.parse(
      await (
        await fetch(`${baseUrl}/api/v1/sessions/${created.id}/actions`, {
          method: 'POST',
          headers: userA.headers,
          body: JSON.stringify({ action: 'resume', expectedVersion: 3 }),
        })
      ).json(),
    );
    expect(resumed.state).toBe('running');
    expect(resumed.version).toBe(4);

    // finish -> v5
    const finished = FocusSessionSchema.parse(
      await (
        await fetch(`${baseUrl}/api/v1/sessions/${created.id}/actions`, {
          method: 'POST',
          headers: userA.headers,
          body: JSON.stringify({ action: 'finish', expectedVersion: 4 }),
        })
      ).json(),
    );
    expect(finished.state).toBe('completed');
    expect(finished.version).toBe(5);
    expect(finished.finishedAt).not.toBeNull();

    // cancel on completed -> 422 INVALID_STATE
    const cancelRes = await fetch(`${baseUrl}/api/v1/sessions/${created.id}/actions`, {
      method: 'POST',
      headers: userA.headers,
      body: JSON.stringify({ action: 'cancel', expectedVersion: 5 }),
    });
    expect(cancelRes.status).toBe(422);
    expect(ErrorEnvelopeSchema.parse(await cancelRes.json()).error.code).toBe('INVALID_STATE');

    // Outbox has session.updated entries (one per action: start, pause, resume, finish)
    const outboxRes = await db.query<{ type: string; version: string }>(
      `SELECT type, version::text FROM outbox
       WHERE aggregate_type = 'focus_session' AND aggregate_id = $1
       ORDER BY version ASC`,
      [created.id],
    );
    expect(outboxRes.rows).toEqual([
      { type: 'session.updated', version: '2' },
      { type: 'session.updated', version: '3' },
      { type: 'session.updated', version: '4' },
      { type: 'session.updated', version: '5' },
    ]);

    // reflectionPrivate > 2000 rejected with 400
    const tooLongRes = await fetch(`${baseUrl}/api/v1/sessions/${created.id}/reflection`, {
      method: 'PUT',
      headers: userA.headers,
      body: JSON.stringify({
        selfReport: 'completed_goal',
        reflectionPrivate: 'x'.repeat(2001),
      }),
    });
    expect(tooLongRes.status).toBe(400);

    // PUT reflection maps selfReport bijectively & persists private reflection
    const reflRes = await fetch(`${baseUrl}/api/v1/sessions/${created.id}/reflection`, {
      method: 'PUT',
      headers: userA.headers,
      body: JSON.stringify({
        selfReport: 'completed_goal',
        reflectionPrivate: 'Finished cleanly without distractions.',
      }),
    });
    expect(reflRes.status).toBe(200);
    const refl = (await reflRes.json()) as {
      completionState: string;
      selfReport: string;
      reflectionPrivate: string;
    };
    expect(refl.completionState).toBe('reflected');
    expect(refl.selfReport).toBe('completed_goal');
    expect(refl.reflectionPrivate).toBe('Finished cleanly without distractions.');

    // Verify DB stores mapped 'completed'
    const dbPart = await db.query<{ self_report: string }>(
      'SELECT self_report FROM session_participants WHERE session_id = $1 AND user_id = $2',
      [created.id, userA.userId],
    );
    expect(dbPart.rows[0]?.self_report).toBe('completed');

    // User A GET sees own reflection
    const detailA = (await (
      await fetch(`${baseUrl}/api/v1/sessions/${created.id}`, { headers: userA.headers })
    ).json()) as { participant: { selfReport: string; reflectionPrivate: string } };
    expect(detailA.participant.selfReport).toBe('completed_goal');
    expect(detailA.participant.reflectionPrivate).toBe('Finished cleanly without distractions.');

    // User B gets 404 on User A's session, actions, and reflection
    expect(
      (await fetch(`${baseUrl}/api/v1/sessions/${created.id}`, { headers: userB.headers })).status,
    ).toBe(404);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/sessions/${created.id}/actions`, {
          method: 'POST',
          headers: userB.headers,
          body: JSON.stringify({ action: 'pause', expectedVersion: 5 }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await fetch(`${baseUrl}/api/v1/sessions/${created.id}/reflection`, {
          method: 'PUT',
          headers: userB.headers,
          body: JSON.stringify({ selfReport: 'ended_early', reflectionPrivate: 'nope' }),
        })
      ).status,
    ).toBe(404);

    // Lazy expiry test: create running session whose running_since is overdue
    const overdueSession = FocusSessionSchema.parse(
      await (
        await fetch(`${baseUrl}/api/v1/sessions`, {
          method: 'POST',
          headers: userA.headers,
          body: JSON.stringify({
            scope: 'personal',
            spaceId: null,
            missionId: null,
            title: 'Overdue session',
            durationSeconds: 300,
          }),
        })
      ).json(),
    );
    const pastRunningSince = '2026-12-01T10:00:00.000Z';
    const expectedFinishedAt = '2026-12-01T10:04:00.000Z'; // 300 - 60 = 240s remaining
    await db.query(
      `UPDATE focus_sessions
       SET state = 'running',
           started_at = $2::timestamptz,
           running_since = $2::timestamptz,
           accumulated_seconds = 60,
           version = 2
       WHERE id = $1`,
      [overdueSession.id, pastRunningSince],
    );

    const expiredRes = await fetch(`${baseUrl}/api/v1/sessions/${overdueSession.id}`, {
      headers: userA.headers,
    });
    expect(expiredRes.status).toBe(200);
    const expiredRaw = (await expiredRes.json()) as {
      participant: unknown;
      resources: unknown[];
      [key: string]: unknown;
    };
    const {
      participant: expiredParticipant,
      resources: expiredResources,
      ...expiredSessionFields
    } = expiredRaw;
    expect(expiredParticipant).not.toBeNull();
    expect(Array.isArray(expiredResources)).toBe(true);
    const expiredBody = FocusSessionSchema.parse(expiredSessionFields);
    expect(expiredBody.state).toBe('completed');
    expect(expiredBody.accumulatedSeconds).toBe(300);
    expect(expiredBody.runningSince).toBeNull();
    expect(expiredBody.finishedAt).toBe(expectedFinishedAt);
    expect(expiredBody.version).toBe(3);

    const expiredEvent = await db.query<{
      event_type: string;
      actor_id: string | null;
      session_version: number;
      occurred_at: Date;
    }>(
      `SELECT event_type, actor_id, session_version, occurred_at
       FROM session_events
       WHERE session_id = $1 AND session_version = 3`,
      [overdueSession.id],
    );
    expect(expiredEvent.rows).toHaveLength(1);
    expect(expiredEvent.rows[0]?.event_type).toBe('expired');
    expect(expiredEvent.rows[0]?.actor_id).toBeNull();
    expect(expiredEvent.rows[0]?.occurred_at.toISOString()).toBe(expectedFinishedAt);

    // Also verify POST /actions on an overdue running session persists lazy expiry instead of rolling back
    const overdueActionSession = FocusSessionSchema.parse(
      await (
        await fetch(`${baseUrl}/api/v1/sessions`, {
          method: 'POST',
          headers: userA.headers,
          body: JSON.stringify({
            scope: 'personal',
            spaceId: null,
            missionId: null,
            title: 'Overdue action session',
            durationSeconds: 120,
          }),
        })
      ).json(),
    );
    await db.query(
      `UPDATE focus_sessions
       SET state = 'running',
           started_at = '2026-12-01T11:00:00.000Z'::timestamptz,
           running_since = '2026-12-01T11:00:00.000Z'::timestamptz,
           accumulated_seconds = 0,
           version = 2
       WHERE id = $1`,
      [overdueActionSession.id],
    );
    const pauseOverdue = await fetch(`${baseUrl}/api/v1/sessions/${overdueActionSession.id}/actions`, {
      method: 'POST',
      headers: userA.headers,
      body: JSON.stringify({ action: 'pause', expectedVersion: 2 }),
    });
    expect(pauseOverdue.status).toBe(422);
    const persisted = await db.query<{ state: string; version: number; finished_at: Date }>(
      'SELECT state, version, finished_at FROM focus_sessions WHERE id = $1',
      [overdueActionSession.id],
    );
    expect(persisted.rows[0]?.state).toBe('completed');
    expect(persisted.rows[0]?.version).toBe(3);
    expect(persisted.rows[0]?.finished_at.toISOString()).toBe('2026-12-01T11:02:00.000Z');
  });
});
