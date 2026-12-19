import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { type ApiEnv, createLogger } from '@studyos/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DevFixtureAuthVerifier } from '../auth/dev-fixture-verifier.js';
import { DatabaseService } from '../database/database.service.js';
import { createApp } from '../main.js';
import { pseudonymizeSubject, sanitizeAnalyticsDimensions } from '../safety/telemetry.service.js';

const TEST_SECRET = 'studyos-p6-dev-fixture-secret-0123456789';
const TEST_EMAIL_DOMAIN = 'test-p6.local';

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

describe('EPIC-09 telemetry sanitization unit tests', () => {
  it('pseudonymizes user IDs deterministically and strips disallowed dimensions/PII', () => {
    const uid = '11111111-1111-4111-8111-111111111111';
    const sub1 = pseudonymizeSubject(uid, 'salt-a');
    const sub2 = pseudonymizeSubject(uid, 'salt-a');
    expect(sub1).toBe(sub2);
    expect(sub1).not.toContain(uid);
    expect(sub1).toMatch(/^[a-f0-9]{64}$/);

    const safe = sanitizeAnalyticsDimensions({
      platform: 'web',
      scope: 'personal',
      prompt: 'secret user prompt',
      bodyText: 'private chat message',
      email: 'alice@example.com',
      reasonCategory: 'alice@example.com',
      appVersion: '0.1.0',
    });
    expect(safe).toEqual({
      platform: 'web',
      scope: 'personal',
      appVersion: '0.1.0',
    });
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

describe.skipIf(!hasDb)('EPIC-09 safety, moderation, appeals, export, and telemetry integration', () => {
  let app: INestApplication;
  let db: DatabaseService;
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
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    const data = (await res.json()) as T;
    return { status: res.status, data, setCookies };
  }

  async function createUser(prefix: string): Promise<Session> {
    const email = `${prefix}-${randomUUID().slice(0, 8)}@${TEST_EMAIL_DOMAIN}`;
    const devTok = await apiJson<{ identityToken: string }>('/auth/dev-token', {
      method: 'POST',
      body: { email, displayName: prefix },
    });
    const boot = await apiJson<{ user: { id: string }; csrfToken: string }>('/auth/bootstrap', {
      method: 'POST',
      body: {
        identityToken: devTok.data.identityToken,
        adultAttested: true,
        termsVersion: '2026-12-19',
      },
    });
    return {
      userId: boot.data.user.id,
      cookieHeader: boot.setCookies.map((c) => c.split(';')[0] ?? '').filter(Boolean).join('; '),
      csrfToken: boot.data.csrfToken,
    };
  }

  beforeAll(async () => {
    prevSecret = process.env.DEV_FIXTURE_AUTH_SECRET;
    process.env.DEV_FIXTURE_AUTH_SECRET = TEST_SECRET;
    const env = createTestEnv();
    const logger = createLogger('api-p6-test', { level: 'error', write: () => {} });
    db = new DatabaseService(env, logger);
    const verifier = new DevFixtureAuthVerifier({ nodeEnv: 'test', secret: TEST_SECRET });
    app = await createApp({
      env,
      logger,
      database: db,
      authVerifier: verifier,
      redisHealth: { ping: async () => 'PONG' },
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
      await db.query(`DELETE FROM appeals WHERE requester_id = ANY($1::uuid[]) OR reviewer_id = ANY($1::uuid[])`, [ids]);
      await db.query(`DELETE FROM moderation_actions WHERE moderator_id = ANY($1::uuid[])`, [ids]);
      await db.query(`DELETE FROM reports WHERE reporter_id = ANY($1::uuid[]) OR assigned_to = ANY($1::uuid[])`, [ids]);
      await db.query(`DELETE FROM audit_log WHERE actor_id = ANY($1::uuid[])`, [ids]);
      await db.query(`DELETE FROM data_requests WHERE user_id = ANY($1::uuid[])`, [ids]);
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

  it('enforces staff-only moderation, reasoned actions, audit logging, appeals, export isolation, and allowlisted telemetry', async () => {
    const reporter = await createUser('rep');
    const target = await createUser('tgt');
    const staff = await createUser('mod');
    await db.query(`UPDATE users SET platform_role = 'moderator' WHERE id = $1`, [staff.userId]);

    // Reporter submits report against target user.
    const repRes = await apiJson<{ id: string; status: string }>('/reports', {
      method: 'POST',
      session: reporter,
      body: {
        targetType: 'user',
        targetId: target.userId,
        reason: 'harassment',
        contextNote: 'Repeated unwanted contact',
      },
    });
    expect(repRes.status).toBe(201);
    expect(repRes.data.status).toBe('open');

    // Non-staff CANNOT read moderation queue or act!
    expect((await apiJson('/admin/reports', { session: reporter })).status).toBe(403);
    expect(
      (
        await apiJson(`/admin/reports/${repRes.data.id}/actions`, {
          method: 'POST',
          session: reporter,
          body: {
            actionType: 'warn',
            targetType: 'user',
            targetId: target.userId,
            reason: 'Unauthorized attempt',
          },
        })
      ).status,
    ).toBe(403);

    // Staff lists queue and issues a warning.
    const queue = await apiJson<{ data: Array<{ id: string }> }>('/admin/reports?status=open', {
      session: staff,
    });
    expect(queue.status).toBe(200);
    expect(queue.data.data.some((r) => r.id === repRes.data.id)).toBe(true);

    const acted = await apiJson<{ actionId: string; status: string }>(
      `/admin/reports/${repRes.data.id}/actions`,
      {
        method: 'POST',
        session: staff,
        body: {
          actionType: 'warn',
          targetType: 'user',
          targetId: target.userId,
          reason: 'Confirmed unwanted outreach violating community rules',
        },
      },
    );
    expect(acted.status).toBe(200);
    expect(acted.data.status).toBe('resolved');

    // Target appeals the warning; staff reviews; reporter CANNOT see target's action or appeal it!
    const badAppeal = await apiJson('/appeals', {
      method: 'POST',
      session: reporter,
      body: {
        actionId: acted.data.actionId,
        explanation: 'I am not the target of this moderation action',
      },
    });
    expect(badAppeal.status).toBe(404);

    const goodAppeal = await apiJson<{ id: string; state: string }>('/appeals', {
      method: 'POST',
      session: target,
      body: {
        actionId: acted.data.actionId,
        explanation: 'I misunderstood the boundary and will not message again.',
      },
    });
    expect(goodAppeal.status).toBe(201);

    const reviewed = await apiJson<{ state: string }>(
      `/admin/appeals/${goodAppeal.data.id}/review`,
      {
        method: 'POST',
        session: staff,
        body: { resolution: 'Warning stands; account remains active.' },
      },
    );
    expect(reviewed.status).toBe(200);
    expect(reviewed.data.state).toBe('reviewed');

    // Audit log recorded report + moderation + appeal.
    const audit = await db.query<{ action: string }>(
      `SELECT action FROM audit_log WHERE actor_id = ANY($1::uuid[])`,
      [[reporter.userId, target.userId, staff.userId]],
    );
    const actions = audit.rows.map((r) => r.action);
    expect(actions).toContain('report.created');
    expect(actions).toContain('moderation.warn');
    expect(actions).toContain('appeal.created');
    expect(actions).toContain('appeal.reviewed');

    // Data export strictly isolated to requesting owner.
    const expReq = await apiJson<{ id: string }>('/me/data-requests', {
      method: 'POST',
      session: target,
      body: { type: 'export', confirm: true },
    });
    expect(expReq.status).toBe(202);
    expect(
      (await apiJson(`/me/data-requests/${expReq.data.id}/export`, { method: 'POST', session: reporter }))
        .status,
    ).toBe(404);
    const bundle = await apiJson<{ ownerUserId: string }>(
      `/me/data-requests/${expReq.data.id}/export`,
      { method: 'POST', session: target },
    );
    expect(bundle.status).toBe(200);
    expect(bundle.data.ownerUserId).toBe(target.userId);

    // Telemetry rejects unknown event names, accepts allowlisted ones.
    const badEvt = await apiJson<{ accepted: boolean }>('/telemetry/events', {
      method: 'POST',
      session: target,
      body: { eventType: 'raw_prompt_logged', dimensions: { prompt: 'secret' } },
    });
    expect(badEvt.data.accepted).toBe(false);
    const okEvt = await apiJson<{ accepted: boolean }>('/telemetry/events', {
      method: 'POST',
      session: target,
      body: { eventType: 'focus_completed', dimensions: { platform: 'web', scope: 'personal' } },
    });
    expect(okEvt.data.accepted).toBe(true);
  });
});
