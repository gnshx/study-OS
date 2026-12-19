import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { type ApiEnv, createLogger } from '@studyos/config';
import {
  AuthBootstrapResponseSchema,
  DataRequestSchema,
  ErrorEnvelopeSchema,
  GoalSchema,
  ProfileSchema,
  PublicProfileProjectionSchema,
  SessionUserSchema,
  z,
} from '@studyos/contracts';
import type { Request, Response } from 'express';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../auth/auth.service.js';
import { DevFixtureAuthVerifier } from '../auth/dev-fixture-verifier.js';
import { AppError } from '../common/app-error.js';
import { HttpExceptionFilter } from '../common/http-exception.filter.js';
import { DatabaseService } from '../database/database.service.js';
import { createApp } from '../main.js';
import {
  deriveSafeDisplayName,
  fromDbDeclaredLevel,
  fromDbGoalType,
  fromDbStudyStyle,
  toDbDeclaredLevel,
  toDbGoalType,
  toDbStudyStyle,
} from '../me/profile-mappers.js';
import { toPublicProfileProjection } from '../me/public-profile.js';

const TEST_SECRET = 'studyos-epic01-dev-fixture-secret-0123456789';
const TEST_EMAIL_DOMAIN = 'test-epic01.local';

function createSilentLogger() {
  return createLogger('api-epic01-test', {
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

function parseSetCookies(headers: Headers): Map<string, { value: string; raw: string }> {
  const cookies = new Map<string, { value: string; raw: string }>();
  const rawList =
    typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : [];
  for (const raw of rawList) {
    const firstPart = raw.split(';', 1)[0] ?? '';
    const eqIndex = firstPart.indexOf('=');
    if (eqIndex > 0) {
      const name = firstPart.slice(0, eqIndex).trim();
      const value = firstPart.slice(eqIndex + 1).trim();
      cookies.set(name, { value: decodeURIComponent(value), raw });
    }
  }
  return cookies;
}

describe('EPIC-01 unit tests', () => {
  it('toPublicProfileProjection strips email, exact availability windows, birthDate, timezone, and private goals', () => {
    const now = '2026-12-19T09:00:00.000Z';
    const userId = '11111111-1111-4111-8111-111111111111';
    const topicId = '22222222-2222-4222-8222-222222222222';
    const profileWithSensitiveExtras = {
      userId,
      displayName: 'Priya Sharma',
      avatarResourceId: null,
      universityLabel: 'State University',
      fieldOfStudy: 'Computer Science',
      declaredLevel: 'research' as const,
      bio: 'Studying consensus protocols.',
      timezone: 'Asia/Kolkata',
      style: 'quiet_focus' as const,
      discoverable: true,
      topicIds: [topicId],
      languages: ['en', 'hi'],
      goals: [
        {
          id: '33333333-3333-4333-8333-333333333333',
          userId,
          goalType: 'research' as const,
          title: 'Finish Raft notes',
          intent: 'Peer review',
          active: true,
          visibility: 'discoverable' as const,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: '44444444-4444-4444-8444-444444444444',
          userId,
          goalType: 'exam_prep' as const,
          title: 'Secret exam weakness',
          intent: 'Private only',
          active: true,
          visibility: 'private' as const,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: '55555555-5555-4555-8555-555555555555',
          userId,
          goalType: 'project' as const,
          title: 'Inactive goal',
          intent: 'Should be hidden',
          active: false,
          visibility: 'discoverable' as const,
          createdAt: now,
          updatedAt: now,
        },
      ],
      availabilityWindows: [
        {
          id: '66666666-6666-4666-8666-666666666666',
          weekday: 2,
          localStart: '18:00',
          localEnd: '20:00',
          timezone: 'Asia/Kolkata',
        },
      ],
      createdAt: now,
      updatedAt: now,
      // Stray sensitive fields that must never survive projection
      email: 'priya@secret.example.edu',
      birthDate: '2001-04-12',
    };

    const projection = toPublicProfileProjection(
      profileWithSensitiveExtras as Parameters<typeof toPublicProfileProjection>[0],
      {
        matchReasons: ['Shared topic: Distributed Systems'],
        hasScheduleOverlap: true,
      },
    );

    const parsed = PublicProfileProjectionSchema.parse(projection);
    expect(parsed.userId).toBe(userId);
    expect(parsed.discoverableGoals).toEqual([
      {
        goalType: 'research',
        title: 'Finish Raft notes',
        intent: 'Peer review',
      },
    ]);
    expect(parsed.hasScheduleOverlap).toBe(true);
    expect('email' in parsed).toBe(false);
    expect('availabilityWindows' in parsed).toBe(false);
    expect('birthDate' in parsed).toBe(false);
    expect('timezone' in parsed).toBe(false);
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain('priya@secret.example.edu');
    expect(serialized).not.toContain('2001-04-12');
    expect(serialized).not.toContain('18:00');
    expect(serialized).not.toContain('Secret exam weakness');
    expect(serialized).not.toContain('Inactive goal');
  });

  it('refuses dev-token with 404 when NODE_ENV=production, NODE_ENV=staging, or AUTH_MODE=oidc', () => {
    const fakeVerifier = { verify: vi.fn() };
    const fakeDb = {} as DatabaseService;
    const fakeTelemetry = { recordEvent: vi.fn(async () => ({ accepted: true })) };

    const prodService = new AuthService(
      createTestEnv({ NODE_ENV: 'production', AUTH_MODE: 'dev_fixture' }),
      fakeVerifier,
      fakeDb,
      fakeTelemetry as never,
    );
    expect(prodService.getAuthMode()).toEqual({ authMode: 'oidc' });
    expect(() => prodService.issueDevToken({ email: 'a@example.com' })).toThrowError(AppError);
    try {
      prodService.issueDevToken({ email: 'a@example.com' });
      expect.unreachable('Expected 404');
    } catch (error) {
      expect(error).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    }

    const stagingService = new AuthService(
      createTestEnv({ NODE_ENV: 'staging', AUTH_MODE: 'dev_fixture' }),
      fakeVerifier,
      fakeDb,
      fakeTelemetry as never,
    );
    expect(stagingService.getAuthMode()).toEqual({ authMode: 'oidc' });
    expect(() => stagingService.issueDevToken({ email: 'a@example.com' })).toThrowError(
      expect.objectContaining({ status: 404, code: 'NOT_FOUND' }),
    );

    const oidcService = new AuthService(
      createTestEnv({ NODE_ENV: 'development', AUTH_MODE: 'oidc' }),
      fakeVerifier,
      fakeDb,
      fakeTelemetry as never,
    );
    expect(oidcService.getAuthMode()).toEqual({ authMode: 'oidc' });
    expect(() => oidcService.issueDevToken({ email: 'a@example.com' })).toThrowError(
      expect.objectContaining({ status: 404, code: 'NOT_FOUND' }),
    );
  });

  it('mints deterministic dev fixture tokens for the same normalized email', async () => {
    const prevSecret = process.env.DEV_FIXTURE_AUTH_SECRET;
    process.env.DEV_FIXTURE_AUTH_SECRET = TEST_SECRET;
    try {
      const verifier = new DevFixtureAuthVerifier({ nodeEnv: 'test', secret: TEST_SECRET });
      const fakeTelemetry = { recordEvent: vi.fn(async () => ({ accepted: true })) };
      const service = new AuthService(
        createTestEnv(),
        verifier,
        {} as DatabaseService,
        fakeTelemetry as never,
      );
      const t1 = service.issueDevToken({ email: 'Alice.Test@Example.EDU' });
      const t2 = service.issueDevToken({ email: '  alice.test@example.edu  ' });
      expect(t1.expiresInSeconds).toBe(3600);
      expect(t2.expiresInSeconds).toBe(3600);
      const id1 = await verifier.verify(t1.identityToken);
      const id2 = await verifier.verify(t2.identityToken);
      expect(id1.subject).toBe(id2.subject);
      expect(id1.email).toBe('alice.test@example.edu');
      expect(id1.emailVerified).toBe(true);
    } finally {
      if (prevSecret === undefined) {
        delete process.env.DEV_FIXTURE_AUTH_SECRET;
      } else {
        process.env.DEV_FIXTURE_AUTH_SECRET = prevSecret;
      }
    }
  });

  it('round-trips contract-to-DB enum mappings losslessly', () => {
    for (const lvl of ['beginner', 'intermediate', 'advanced', 'research'] as const) {
      expect(fromDbDeclaredLevel(toDbDeclaredLevel(lvl))).toBe(lvl);
    }
    for (const style of [
      'quiet_focus',
      'structured_checkins',
      'collaborative_discussion',
      'flexible',
    ] as const) {
      expect(fromDbStudyStyle(toDbStudyStyle(style))).toBe(style);
    }
    for (const goalType of [
      'exam_prep',
      'coursework',
      'skill_building',
      'research',
      'project',
      'other',
    ] as const) {
      expect(fromDbGoalType(toDbGoalType(goalType))).toBe(goalType);
    }
    expect(deriveSafeDisplayName('alice.smith_42@example.edu')).toBe('alice smith 42');
    expect(deriveSafeDisplayName(null)).toBe('Learner');
  });

  it('serializes ACCOUNT_DISABLED AppError to valid ErrorEnvelopeSchema JSON', () => {
    const filter = new HttpExceptionFilter(createSilentLogger());
    let status = 0;
    let body: unknown;
    const req = { requestId: 'req-disabled-1234', headers: {} } as unknown as Request;
    const res = {
      headersSent: false,
      setHeader: vi.fn(),
      status: (code: number) => {
        status = code;
        return res;
      },
      json: (payload: unknown) => {
        body = payload;
        return res;
      },
    } as unknown as Response;

    filter.catch(new AppError(403, 'ACCOUNT_DISABLED', 'Account is not active'), {
      switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
    } as never);

    expect(status).toBe(403);
    const parsed = ErrorEnvelopeSchema.parse(body);
    expect(parsed.error.code).toBe('FORBIDDEN');
    expect(parsed.error.details?.reason).toBe('ACCOUNT_DISABLED');
  });
});

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
const requireDb = process.env.REQUIRE_DB === '1';

if (requireDb && !hasDatabaseUrl) {
  describe('EPIC-01 PostgreSQL integration tests', () => {
    it('requires DATABASE_URL when REQUIRE_DB=1', () => {
      throw new Error('REQUIRE_DB=1 is set but DATABASE_URL is missing');
    });
  });
}

const describeDb = hasDatabaseUrl ? describe : describe.skip;

const MeResponseSchema = z
  .object({
    user: SessionUserSchema,
    profile: ProfileSchema,
    preferences: z
      .object({
        notificationJson: z.record(z.string(), z.boolean()),
        quietHoursJson: z
          .object({
            enabled: z.boolean(),
            startLocal: z.string(),
            endLocal: z.string(),
          })
          .strict()
          .nullable(),
        theme: z.enum(['light', 'dark', 'system']),
        memoryConsent: z.boolean(),
        timezone: z.string(),
      })
      .strict(),
  })
  .strict();

describeDb('EPIC-01 PostgreSQL integration tests', () => {
  let app: INestApplication;
  let baseUrl: string;
  let db: DatabaseService;
  let prevDevSecret: string | undefined;
  let runTag: string;
  let seededTopicIds: string[] = [];
  const createdEmails = new Set<string>();

  function uniqueEmail(label: string): string {
    const email = `${label}-${runTag}-${Math.random().toString(36).slice(2, 8)}@${TEST_EMAIL_DOMAIN}`;
    createdEmails.add(email.toLowerCase());
    return email;
  }

  async function cleanupTestUsers(): Promise<void> {
    if (createdEmails.size === 0) {
      return;
    }
    const emails = Array.from(createdEmails);
    const userRes = await db.query<{ id: string }>(
      'SELECT id FROM users WHERE normalized_email = ANY($1::text[])',
      [emails],
    );
    const userIds = userRes.rows.map((r) => r.id);
    if (userIds.length > 0) {
      await db.query('DELETE FROM data_requests WHERE user_id = ANY($1::uuid[])', [userIds]);
      await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
    }
    createdEmails.clear();
  }

  async function issueAndBootstrap(label: string) {
    const email = uniqueEmail(label);
    const tokenRes = await fetch(`${baseUrl}/api/v1/auth/dev-token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    expect(tokenRes.status).toBe(200);
    const tokenJson = (await tokenRes.json()) as {
      identityToken: string;
      expiresInSeconds: number;
    };

    const bootRes = await fetch(`${baseUrl}/api/v1/auth/bootstrap`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identityToken: tokenJson.identityToken,
        adultAttested: true,
        termsVersion: '2026-12-01',
      }),
    });
    expect(bootRes.status).toBe(200);
    const cookies = parseSetCookies(bootRes.headers);
    const sessionCookie = cookies.get('studyos_session');
    const csrfCookie = cookies.get('studyos_csrf');
    expect(sessionCookie?.raw.toLowerCase()).toContain('httponly');
    expect(sessionCookie?.raw.toLowerCase()).toContain('samesite=lax');
    expect(csrfCookie?.raw.toLowerCase()).not.toContain('httponly');

    const body = AuthBootstrapResponseSchema.parse(await bootRes.json());
    expect(body.csrfToken).toBe(csrfCookie?.value);

    const cookieHeader = `studyos_session=${encodeURIComponent(sessionCookie!.value)}; studyos_csrf=${encodeURIComponent(csrfCookie!.value)}`;
    return {
      email,
      identityToken: tokenJson.identityToken,
      sessionCookie: sessionCookie!.value,
      csrfToken: csrfCookie!.value,
      cookieHeader,
      bootstrap: body,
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

    const topicsRes = await fetch(`${baseUrl}/api/v1/topics`);
    expect(topicsRes.status).toBe(200);
    const topicsBody = (await topicsRes.json()) as {
      data: Array<{ id: string; slug: string; label: string; discipline: string; parentId: string | null }>;
    };
    seededTopicIds = topicsBody.data.map((t) => t.id);
    if (seededTopicIds.length === 0) {
      throw new Error('Expected seeded topics in PostgreSQL database before running EPIC-01 tests');
    }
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

  it('exposes auth mode and bootstraps idempotently with safe privacy defaults', async () => {
    const modeRes = await fetch(`${baseUrl}/api/v1/auth/mode`);
    expect(modeRes.status).toBe(200);
    expect(await modeRes.json()).toEqual({ authMode: 'dev_fixture' });

    const first = await issueAndBootstrap('boot');
    expect(first.bootstrap.onboardingRequired).toBe(true);
    expect(first.bootstrap.user.onboardingComplete).toBe(false);

    const meRes = await fetch(`${baseUrl}/api/v1/me`, {
      headers: { cookie: first.cookieHeader },
    });
    expect(meRes.status).toBe(200);
    const me = MeResponseSchema.parse(await meRes.json());
    expect(me.user.id).toBe(first.bootstrap.user.id);
    expect(me.profile.discoverable).toBe(false);
    expect(me.profile.timezone).toBe('Asia/Kolkata');
    expect(me.profile.style).toBe('flexible');
    expect(me.preferences.memoryConsent).toBe(false);
    expect(me.preferences.theme).toBe('system');

    // Repeat bootstrap with same identity token is idempotent
    const secondRes = await fetch(`${baseUrl}/api/v1/auth/bootstrap`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identityToken: first.identityToken,
        adultAttested: true,
        termsVersion: '2026-12-01',
      }),
    });
    expect(secondRes.status).toBe(200);
    const secondBody = AuthBootstrapResponseSchema.parse(await secondRes.json());
    expect(secondBody.user.id).toBe(first.bootstrap.user.id);

    // Reject missing adult attestation
    const badRes = await fetch(`${baseUrl}/api/v1/auth/bootstrap`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identityToken: first.identityToken,
        adultAttested: false,
        termsVersion: '2026-12-01',
      }),
    });
    expect(badRes.status).toBe(400);

    // Logout clears cookies
    const logoutRes = await fetch(`${baseUrl}/api/v1/auth/logout`, { method: 'POST' });
    expect(logoutRes.status).toBe(200);
    expect(await logoutRes.json()).toEqual({ ok: true });
    const logoutCookies = parseSetCookies(logoutRes.headers);
    expect(logoutCookies.get('studyos_session')?.value).toBe('');
    expect(logoutCookies.get('studyos_csrf')?.value).toBe('');
  });

  it('persists profile updates, enforces CSRF, rejects unknown topics and invalid windows', async () => {
    const session = await issueAndBootstrap('profile');

    // Unauthenticated /me rejected
    const unauth = await fetch(`${baseUrl}/api/v1/me`);
    expect(unauth.status).toBe(401);

    // Cookie PATCH without CSRF header rejected
    const noCsrf = await fetch(`${baseUrl}/api/v1/me/profile`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: session.cookieHeader },
      body: JSON.stringify({ displayName: 'Should Fail' }),
    });
    expect(noCsrf.status).toBe(403);
    expect(ErrorEnvelopeSchema.parse(await noCsrf.json()).error.code).toBe('CSRF_INVALID');

    const chosenTopics = seededTopicIds.slice(0, 2);
    const updateRes = await fetch(`${baseUrl}/api/v1/me/profile`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: session.cookieHeader,
        'x-csrf-token': session.csrfToken,
      },
      body: JSON.stringify({
        displayName: 'Ananya Rao',
        declaredLevel: 'research',
        style: 'quiet_focus',
        timezone: 'UTC',
        topicIds: chosenTopics,
        languages: ['en', 'hi'],
        availabilityWindows: [
          { weekday: 1, localStart: '09:00', localEnd: '11:30', timezone: 'UTC' },
          { weekday: 3, localStart: '18:00', localEnd: '20:00', timezone: 'UTC' },
        ],
      }),
    });
    expect(updateRes.status).toBe(200);
    const updated = MeResponseSchema.parse(await updateRes.json());
    expect(updated.user.onboardingComplete).toBe(true);
    expect(updated.profile.displayName).toBe('Ananya Rao');
    expect(updated.profile.declaredLevel).toBe('research');
    expect(updated.profile.style).toBe('quiet_focus');
    expect(updated.profile.timezone).toBe('UTC');
    // Preferences timezone unchanged when updating profile only
    expect(updated.preferences.timezone).toBe('Asia/Kolkata');
    expect([...updated.profile.topicIds].sort()).toEqual([...chosenTopics].sort());
    expect(updated.profile.languages).toEqual(['en', 'hi']);
    expect(updated.profile.availabilityWindows).toHaveLength(2);
    expect(updated.profile.availabilityWindows[0]?.localStart).toBe('09:00');
    expect(updated.profile.availabilityWindows[0]?.localEnd).toBe('11:30');

    // Unknown topic ID -> 400
    const unknownTopicRes = await fetch(`${baseUrl}/api/v1/me/profile`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: session.cookieHeader,
        'x-csrf-token': session.csrfToken,
      },
      body: JSON.stringify({ topicIds: ['99999999-9999-4999-8999-999999999999'] }),
    });
    expect(unknownTopicRes.status).toBe(400);

    // Invalid availability window (localStart >= localEnd) -> 400
    const badWindowRes = await fetch(`${baseUrl}/api/v1/me/profile`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: session.cookieHeader,
        'x-csrf-token': session.csrfToken,
      },
      body: JSON.stringify({
        availabilityWindows: [
          { weekday: 2, localStart: '18:00', localEnd: '18:00', timezone: 'UTC' },
        ],
      }),
    });
    expect(badWindowRes.status).toBe(400);
  });

  it('scopes goals strictly to the owning actor and returns 404 for another user goal', async () => {
    const userA = await issueAndBootstrap('goal-a');
    const userB = await issueAndBootstrap('goal-b');

    const createRes = await fetch(`${baseUrl}/api/v1/me/goals`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: userA.cookieHeader,
        'x-csrf-token': userA.csrfToken,
      },
      body: JSON.stringify({
        goalType: 'other',
        title: 'Build distributed KV prototype',
        intent: 'Independent mastery',
        visibility: 'discoverable',
      }),
    });
    expect(createRes.status).toBe(201);
    const goal = GoalSchema.parse(await createRes.json());
    expect(goal.goalType).toBe('other');
    expect(goal.userId).toBe(userA.bootstrap.user.id);

    // User B cannot delete User A's goal
    const crossDelete = await fetch(`${baseUrl}/api/v1/me/goals/${goal.id}`, {
      method: 'DELETE',
      headers: {
        cookie: userB.cookieHeader,
        'x-csrf-token': userB.csrfToken,
      },
    });
    expect(crossDelete.status).toBe(404);

    // Row still intact in DB
    const stillExists = await db.query<{ id: string }>(
      'SELECT id FROM profile_goals WHERE id = $1',
      [goal.id],
    );
    expect(stillExists.rows).toHaveLength(1);

    // Owner deletes cleanly
    const ownDelete = await fetch(`${baseUrl}/api/v1/me/goals/${goal.id}`, {
      method: 'DELETE',
      headers: {
        cookie: userA.cookieHeader,
        'x-csrf-token': userA.csrfToken,
      },
    });
    expect(ownDelete.status).toBe(200);
    expect(await ownDelete.json()).toEqual({ ok: true });
  });

  it('updates preferences, creates export request without PII in audit log, and delete request blocks subsequent AuthGuard access', async () => {
    const session = await issueAndBootstrap('privacy');

    const prefsRes = await fetch(`${baseUrl}/api/v1/me/preferences`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: session.cookieHeader,
        'x-csrf-token': session.csrfToken,
      },
      body: JSON.stringify({
        theme: 'dark',
        memoryConsent: true,
        discoverable: true,
        timezone: 'Europe/London',
        notificationJson: { sessionReminders: true },
        quietHoursJson: { enabled: true, startLocal: '22:00', endLocal: '07:00' },
      }),
    });
    expect(prefsRes.status).toBe(200);
    const prefs = await prefsRes.json();
    expect(prefs).toEqual({
      notificationJson: { sessionReminders: true },
      quietHoursJson: { enabled: true, startLocal: '22:00', endLocal: '07:00' },
      theme: 'dark',
      memoryConsent: true,
      timezone: 'Europe/London',
      discoverable: true,
    });

    // Export data request
    const exportRes = await fetch(`${baseUrl}/api/v1/me/data-requests`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: session.cookieHeader,
        'x-csrf-token': session.csrfToken,
      },
      body: JSON.stringify({
        type: 'export',
        confirm: true,
        reason: 'personal backup ' + session.email,
      }),
    });
    expect(exportRes.status).toBe(202);
    const exportReq = DataRequestSchema.parse(await exportRes.json());
    expect(exportReq.type).toBe('export');
    expect(exportReq.state).toBe('pending');

    const auditRes = await db.query<{ scope_metadata: unknown; reason: string | null }>(
      `SELECT scope_metadata, reason FROM audit_log
       WHERE actor_id = $1 AND action = 'data_request.export'`,
      [session.bootstrap.user.id],
    );
    expect(auditRes.rows).toHaveLength(1);
    const auditSerialized = JSON.stringify(auditRes.rows[0]);
    expect(auditSerialized).not.toContain(session.email);

    // Delete data request transitions status='deleting', clears discoverable/memory_consent & cookies
    const deleteRes = await fetch(`${baseUrl}/api/v1/me/data-requests`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: session.cookieHeader,
        'x-csrf-token': session.csrfToken,
      },
      body: JSON.stringify({ type: 'delete', confirm: true }),
    });
    expect(deleteRes.status).toBe(202);
    const deleteReq = DataRequestSchema.parse(await deleteRes.json());
    expect(deleteReq.type).toBe('delete');
    expect(deleteReq.state).toBe('pending');

    const deleteCookies = parseSetCookies(deleteRes.headers);
    expect(deleteCookies.get('studyos_session')?.value).toBe('');

    const dbState = await db.query<{ status: string; discoverable: boolean; memory_consent: boolean }>(
      `SELECT u.status, p.discoverable, pr.memory_consent
       FROM users u
       JOIN profiles p ON p.user_id = u.id
       JOIN preferences pr ON pr.user_id = u.id
       WHERE u.id = $1`,
      [session.bootstrap.user.id],
    );
    expect(dbState.rows[0]).toEqual({
      status: 'deleting',
      discoverable: false,
      memory_consent: false,
    });

    // Subsequent AuthGuard request with same valid token MUST fail 403!
    const afterDeleteMe = await fetch(`${baseUrl}/api/v1/me`, {
      headers: { authorization: `Bearer ${session.identityToken}` },
    });
    expect(afterDeleteMe.status).toBe(403);

    // Re-bootstrap of deleting account MUST also fail 403!
    const afterDeleteBootstrap = await fetch(`${baseUrl}/api/v1/auth/bootstrap`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identityToken: session.identityToken,
        adultAttested: true,
        termsVersion: '2026-12-01',
      }),
    });
    expect(afterDeleteBootstrap.status).toBe(403);
    expect(ErrorEnvelopeSchema.parse(await afterDeleteBootstrap.json()).error.details?.reason).toBe(
      'ACCOUNT_DISABLED',
    );
  });
});
