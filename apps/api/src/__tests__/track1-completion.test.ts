import 'reflect-metadata';
import { generateKeyPairSync, randomBytes, randomUUID, sign as cryptoSign } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { type ApiEnv, createLogger } from '@studyos/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiWorkerClientLike } from '../ai/ai-worker-client.js';
import { DevFixtureAuthVerifier } from '../auth/dev-fixture-verifier.js';
import { OidcAuthVerifier } from '../auth/oidc-auth-verifier.js';
import { DatabaseService } from '../database/database.service.js';
import type { StorageAdapter } from '../library/storage.service.js';
import { createApp } from '../main.js';
import { shouldDeliverNotification } from '../notifications/notification-policy.js';
import {
  decryptPushToken,
  encryptPushToken,
  resolvePushEncryptionKey,
} from '../notifications/notifications.controller.js';
import { pseudonymizeSubject } from '../safety/telemetry.service.js';

const TEST_SECRET = 'studyos-track1-dev-fixture-secret-0123456789';
const TEST_EMAIL_DOMAIN = 'test-track1.local';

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

class StubAiWorker implements AiWorkerClientLike {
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
      answer: 'No sources available',
      citations: [],
      reason: 'no_sources',
      supportRatio: 0,
    };
  }
  public async generateStudioArtifact(input: {
    kind: 'summary' | 'flashcards' | 'quiz' | 'mind_map' | 'study_guide';
    title: string;
  }) {
    return {
      provider: 'local' as const,
      modelId: 'studio-local-v1',
      kind: input.kind,
      status: 'insufficient_sources',
      content: {},
    };
  }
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

describe('Track 1 & 3 unit tests', () => {
  it('enforces notification category toggles, overnight quiet hours, and safety bypasses', () => {
    // 23:30 UTC == 05:00 Asia/Kolkata (inside 22:00-07:00 IST overnight window)
    const istNight = new Date('2026-12-19T23:30:00.000Z');
    // 03:30 UTC == 09:00 Asia/Kolkata (outside 22:00-07:00 IST)
    const istMorning = new Date('2026-12-19T03:30:00.000Z');

    const overnightPrefs = {
      notificationJson: { dmMessages: true, connections: false },
      quietHoursJson: { enabled: true, startLocal: '22:00', endLocal: '07:00' },
      timezone: 'Asia/Kolkata',
    };

    expect(shouldDeliverNotification(overnightPrefs, 'dm.message', istNight)).toBe(false);
    expect(shouldDeliverNotification(overnightPrefs, 'dm.message', istMorning)).toBe(true);
    expect(shouldDeliverNotification(overnightPrefs, 'connection.requested', istMorning)).toBe(false);
    // Unset category defaults to allowed outside quiet hours.
    expect(shouldDeliverNotification(overnightPrefs, 'space.message', istMorning)).toBe(true);
    // Safety / moderation notices always bypass toggles & quiet hours.
    expect(shouldDeliverNotification(overnightPrefs, 'moderation.warning', istNight)).toBe(true);
    expect(shouldDeliverNotification(overnightPrefs, 'membership.revoked', istNight)).toBe(true);
  });

  it('encrypts/decrypts push device tokens with AES-256-GCM and fails closed in production', () => {
    const key = randomBytes(32);
    const token = 'fcm-device-token-example-0123456789abcdef';
    const ct1 = encryptPushToken(token, key);
    const ct2 = encryptPushToken(token, key);
    // Random IV ensures unique ciphertexts.
    expect(ct1.equals(ct2)).toBe(false);
    expect(ct1.toString('utf8')).not.toContain(token);
    expect(decryptPushToken(ct1, key)).toBe(token);
    // Tampering fails GCM auth tag check.
    const tampered = Buffer.from(ct1);
    tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 0xff;
    expect(() => decryptPushToken(tampered, key)).toThrow();

    // Production without PUSH_ENCRYPTION_KEY fails closed.
    const prev = process.env.PUSH_ENCRYPTION_KEY;
    delete process.env.PUSH_ENCRYPTION_KEY;
    try {
      expect(() => resolvePushEncryptionKey('production')).toThrow();
    } finally {
      if (prev !== undefined) {
        process.env.PUSH_ENCRYPTION_KEY = prev;
      }
    }
  });

  it('verifies real RSA-2048 JWKS tokens and rejects expired, wrong aud/iss, tampered, alg=none, and unverified emails', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'rsa-test-1', use: 'sig', alg: 'RS256' };
    let jwksCalls = 0;

    const verifier = new OidcAuthVerifier({
      issuer: 'https://issuer.studyos.test',
      audience: 'studyos-api',
      jwksUri: 'https://issuer.studyos.test/.well-known/jwks.json',
      fetchFn: async () => {
        jwksCalls += 1;
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });

    const nowSec = Math.floor(Date.now() / 1000);
    const validClaims = {
      iss: 'https://issuer.studyos.test',
      aud: 'studyos-api',
      sub: 'user-oidc-123',
      email: 'Alice@University.EDU',
      email_verified: true,
      iat: nowSec - 10,
      exp: nowSec + 300,
    };

    const validJwt = signRsaJwt({ alg: 'RS256', kid: 'rsa-test-1', typ: 'JWT' }, validClaims, privateKey);
    const identity = await verifier.verify(validJwt);
    expect(identity).toEqual({
      issuer: 'https://issuer.studyos.test',
      subject: 'user-oidc-123',
      email: 'alice@university.edu',
      emailVerified: true,
    });
    expect(jwksCalls).toBe(1);

    // Cache hit on second valid verify
    await verifier.verify(validJwt);
    expect(jwksCalls).toBe(1);

    // Expired
    const expiredJwt = signRsaJwt(
      { alg: 'RS256', kid: 'rsa-test-1' },
      { ...validClaims, exp: nowSec - 5 },
      privateKey,
    );
    await expect(verifier.verify(expiredJwt)).rejects.toMatchObject({ status: 401 });

    // Wrong audience
    const wrongAudJwt = signRsaJwt(
      { alg: 'RS256', kid: 'rsa-test-1' },
      { ...validClaims, aud: 'wrong-api' },
      privateKey,
    );
    await expect(verifier.verify(wrongAudJwt)).rejects.toMatchObject({ status: 401 });

    // Wrong issuer
    const wrongIssJwt = signRsaJwt(
      { alg: 'RS256', kid: 'rsa-test-1' },
      { ...validClaims, iss: 'https://evil.example' },
      privateKey,
    );
    await expect(verifier.verify(wrongIssJwt)).rejects.toMatchObject({ status: 401 });

    // Tampered signature
    const parts = validJwt.split('.');
    const badSig = parts[2]!.slice(0, -2) + (parts[2]!.endsWith('AA') ? 'BB' : 'AA');
    await expect(verifier.verify(`${parts[0]}.${parts[1]}.${badSig}`)).rejects.toMatchObject({ status: 401 });

    // Unverified email
    const unverifiedJwt = signRsaJwt(
      { alg: 'RS256', kid: 'rsa-test-1' },
      { ...validClaims, email_verified: false },
      privateKey,
    );
    await expect(verifier.verify(unverifiedJwt)).rejects.toMatchObject({ status: 403 });

    // alg: none rejected
    const noneHeader = Buffer.from(JSON.stringify({ alg: 'none', kid: 'rsa-test-1' })).toString('base64url');
    const nonePayload = Buffer.from(JSON.stringify(validClaims)).toString('base64url');
    await expect(verifier.verify(`${noneHeader}.${nonePayload}.sig`)).rejects.toMatchObject({ status: 401 });

    // Plaintext http JWKS rejected by default
    expect(
      () =>
        new OidcAuthVerifier({
          issuer: 'https://issuer.studyos.test',
          audience: 'studyos-api',
          jwksUri: 'http://issuer.studyos.test/.well-known/jwks.json',
        }),
    ).toThrow();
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

describe.skipIf(!hasDb)('Track 1 completion integration tests', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let baseUrl: string;
  let prevSecret: string | undefined;

  async function apiJson<T = Record<string, unknown>>(
    path: string,
    opts: {
      method?: string;
      body?: unknown;
      session?: Session;
      headers?: Record<string, string>;
    } = {},
  ) {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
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
    return { status: res.status, data, res };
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
        termsVersion: '2026-12-20',
      },
    });
    const setCookies =
      typeof boot.res.headers.getSetCookie === 'function' ? boot.res.headers.getSetCookie() : [];
    return {
      userId: boot.data.user.id,
      cookieHeader: setCookies.map((c) => c.split(';')[0] ?? '').filter(Boolean).join('; '),
      csrfToken: boot.data.csrfToken,
    };
  }

  beforeAll(async () => {
    prevSecret = process.env.DEV_FIXTURE_AUTH_SECRET;
    process.env.DEV_FIXTURE_AUTH_SECRET = TEST_SECRET;
    const env = createTestEnv();
    const logger = createLogger('api-track1-test', { level: 'error', write: () => {} });
    db = new DatabaseService(env, logger);
    app = await createApp({
      env,
      logger,
      database: db,
      authVerifier: new DevFixtureAuthVerifier({ nodeEnv: 'test', secret: TEST_SECRET }),
      redisHealth: { ping: async () => 'PONG' },
      storageService: new StubStorage(),
      aiWorkerClient: new StubAiWorker(),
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
      await db.query(`DELETE FROM ai_threads WHERE owner_id = ANY($1::uuid[])`, [ids]);
      await db.query(`DELETE FROM notebooks WHERE owner_id = ANY($1::uuid[])`, [ids]);
      await db.query(`DELETE FROM focus_sessions WHERE creator_id = ANY($1::uuid[])`, [ids]);
      await db.query(`DELETE FROM missions WHERE owner_id = ANY($1::uuid[])`, [ids]);
      await db.query(`DELETE FROM spaces WHERE owner_id = ANY($1::uuid[])`, [ids]);
      await db.query(
        `DELETE FROM resource_chunks WHERE version_id IN (
           SELECT rv.id FROM resource_versions rv
           JOIN resources r ON r.id = rv.resource_id
           WHERE r.uploader_id = ANY($1::uuid[])
         )`,
        [ids],
      );
      await db.query(`UPDATE resources SET current_version_id = NULL WHERE uploader_id = ANY($1::uuid[])`, [ids]);
      await db.query(
        `DELETE FROM resource_versions WHERE resource_id IN (SELECT id FROM resources WHERE uploader_id = ANY($1::uuid[]))`,
        [ids],
      );
      await db.query(`DELETE FROM resources WHERE uploader_id = ANY($1::uuid[])`, [ids]);
      await db.query(`DELETE FROM usage_ledger WHERE user_id = ANY($1::uuid[])`, [ids]);
      await db.query(`DELETE FROM jobs WHERE requested_by = ANY($1::uuid[])`, [ids]);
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

  it('links/unlinks mission_resources and session_resources with strict scope enforcement', async () => {
    const owner = await createUser('link-owner');
    const outsider = await createUser('link-outsider');

    const sp1 = await apiJson<{ space: { id: string } }>('/spaces', {
      method: 'POST',
      session: owner,
      body: { title: 'Scope Space One', visibility: 'private', joinPolicy: 'invite' },
    });
    const sp2 = await apiJson<{ space: { id: string } }>('/spaces', {
      method: 'POST',
      session: owner,
      body: { title: 'Scope Space Two', visibility: 'private', joinPolicy: 'invite' },
    });
    const space1Id = sp1.data.space.id;
    const space2Id = sp2.data.space.id;

    const personalLink = await apiJson<{ id: string }>('/resources/links', {
      method: 'POST',
      session: owner,
      body: { scope: 'personal', spaceId: null, title: 'Personal Paper', url: 'https://example.org/p1' },
    });
    const space1Link = await apiJson<{ id: string }>('/resources/links', {
      method: 'POST',
      session: owner,
      body: { scope: 'space', spaceId: space1Id, title: 'Space1 Paper', url: 'https://example.org/s1' },
    });
    const space2Link = await apiJson<{ id: string }>('/resources/links', {
      method: 'POST',
      session: owner,
      body: { scope: 'space', spaceId: space2Id, title: 'Space2 Paper', url: 'https://example.org/s2' },
    });

    const personalMission = await apiJson<{ id: string }>('/missions', {
      method: 'POST',
      session: owner,
      body: { scope: 'personal', spaceId: null, title: 'Personal Link Mission' },
    });
    const spaceMission = await apiJson<{ id: string }>('/missions', {
      method: 'POST',
      session: owner,
      body: { scope: 'space', spaceId: space1Id, title: 'Space Link Mission' },
    });

    // Personal -> personal mission works and shows up on GET /missions/:id
    expect(
      (
        await apiJson(`/missions/${personalMission.data.id}/resources`, {
          method: 'POST',
          session: owner,
          body: { resourceId: personalLink.data.id },
        })
      ).status,
    ).toBe(201);
    const pMissionDetail = await apiJson<{ resources: Array<{ id: string }> }>(
      `/missions/${personalMission.data.id}`,
      { session: owner },
    );
    expect(pMissionDetail.data.resources.map((r) => r.id)).toEqual([personalLink.data.id]);

    // Personal or cross-space -> space mission MUST fail 422!
    expect(
      (
        await apiJson(`/missions/${spaceMission.data.id}/resources`, {
          method: 'POST',
          session: owner,
          body: { resourceId: personalLink.data.id },
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await apiJson(`/missions/${spaceMission.data.id}/resources`, {
          method: 'POST',
          session: owner,
          body: { resourceId: space2Link.data.id },
        })
      ).status,
    ).toBe(422);

    // Same-space -> space mission works, outsider denied 404
    expect(
      (
        await apiJson(`/missions/${spaceMission.data.id}/resources`, {
          method: 'POST',
          session: owner,
          body: { resourceId: space1Link.data.id },
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await apiJson(`/missions/${spaceMission.data.id}/resources`, {
          method: 'POST',
          session: outsider,
          body: { resourceId: space1Link.data.id },
        })
      ).status,
    ).toBe(404);

    // Session linked to space mission rejects personal resource (422), accepts space1 resource (201)
    const spaceMissionSession = await apiJson<{ id: string }>('/sessions', {
      method: 'POST',
      session: owner,
      body: {
        scope: 'mission',
        spaceId: null,
        missionId: spaceMission.data.id,
        title: 'Space Mission Focus',
        goal: 'Review paper',
        durationSeconds: 1800,
      },
    });
    expect(
      (
        await apiJson(`/sessions/${spaceMissionSession.data.id}/resources`, {
          method: 'POST',
          session: owner,
          body: { resourceId: personalLink.data.id },
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await apiJson(`/sessions/${spaceMissionSession.data.id}/resources`, {
          method: 'POST',
          session: owner,
          body: { resourceId: space1Link.data.id },
        })
      ).status,
    ).toBe(201);
    const sDetail = await apiJson<{ resources: Array<{ id: string }> }>(
      `/sessions/${spaceMissionSession.data.id}`,
      { session: owner },
    );
    expect(sDetail.data.resources.map((r) => r.id)).toEqual([space1Link.data.id]);

    // Detach works cleanly
    expect(
      (
        await apiJson(`/sessions/${spaceMissionSession.data.id}/resources/${space1Link.data.id}`, {
          method: 'DELETE',
          session: owner,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await apiJson(`/missions/${personalMission.data.id}/resources/${personalLink.data.id}`, {
          method: 'DELETE',
          session: owner,
        })
      ).status,
    ).toBe(200);
  });

  it('backs Idempotency-Key against Postgres across connections, spaces join, buddy confirm, uploads, and threads', async () => {
    const a = await createUser('idem-a');
    const b = await createUser('idem-b');

    // 1. POST /connections
    const connKey = `conn-${randomUUID()}`;
    const c1 = await apiJson<{ id: string }>('/connections', {
      method: 'POST',
      session: a,
      headers: { 'Idempotency-Key': connKey },
      body: { targetUserId: b.userId, introMessage: 'Hi' },
    });
    const c2 = await apiJson<{ id: string }>('/connections', {
      method: 'POST',
      session: a,
      headers: { 'Idempotency-Key': connKey },
      body: { targetUserId: b.userId, introMessage: 'Hi' },
    });
    expect(c1.status).toBe(201);
    expect(c2.status).toBe(201);
    expect(c2.data.id).toBe(c1.data.id);

    const cDiff = await apiJson('/connections', {
      method: 'POST',
      session: a,
      headers: { 'Idempotency-Key': connKey },
      body: { targetUserId: b.userId, introMessage: 'Different payload' },
    });
    expect(cDiff.status).toBe(409);

    // 2. POST /resources/uploads
    const uploadKey = `upl-${randomUUID()}`;
    const u1 = await apiJson<{ resource: { id: string } }>('/resources/uploads', {
      method: 'POST',
      session: a,
      headers: { 'Idempotency-Key': uploadKey },
      body: { fileName: 'doc.pdf', mime: 'application/pdf', declaredSizeBytes: 1024, scope: 'personal', spaceId: null, title: 'Doc' },
    });
    const u2 = await apiJson<{ resource: { id: string } }>('/resources/uploads', {
      method: 'POST',
      session: a,
      headers: { 'Idempotency-Key': uploadKey },
      body: { fileName: 'doc.pdf', mime: 'application/pdf', declaredSizeBytes: 1024, scope: 'personal', spaceId: null, title: 'Doc' },
    });
    expect(u1.status).toBe(201);
    expect(u2.status).toBe(201);
    expect(u2.data.resource.id).toBe(u1.data.resource.id);

    // 3. POST /spaces/:id/join
    const sp = await apiJson<{ space: { id: string } }>('/spaces', {
      method: 'POST',
      session: a,
      body: { title: 'Idem Open Space', visibility: 'public', joinPolicy: 'open' },
    });
    const joinKey = `join-${randomUUID()}`;
    const j1 = await apiJson<{ joined: boolean }>(`/spaces/${sp.data.space.id}/join`, {
      method: 'POST',
      session: b,
      headers: { 'Idempotency-Key': joinKey },
      body: {},
    });
    const j2 = await apiJson<{ joined: boolean }>(`/spaces/${sp.data.space.id}/join`, {
      method: 'POST',
      session: b,
      headers: { 'Idempotency-Key': joinKey },
      body: {},
    });
    expect(j1.status).toBe(200);
    expect(j2.status).toBe(200);
    expect(j2.data).toEqual(j1.data);

    // 4. POST /buddy/proposals/:id/confirm
    const sug = await apiJson<{ proposal: { id: string } }>('/buddy/suggestions', {
      method: 'POST',
      session: a,
      body: { prompt: 'Help me start' },
    });
    const confirmKey = `bud-${randomUUID()}`;
    const b1 = await apiJson<{ proposal: { id: string }; applied: boolean }>(
      `/buddy/proposals/${sug.data.proposal.id}/confirm`,
      { method: 'POST', session: a, headers: { 'Idempotency-Key': confirmKey } },
    );
    const b2 = await apiJson<{ proposal: { id: string }; applied: boolean }>(
      `/buddy/proposals/${sug.data.proposal.id}/confirm`,
      { method: 'POST', session: a, headers: { 'Idempotency-Key': confirmKey } },
    );
    expect(b1.status).toBe(200);
    expect(b2.status).toBe(200);
    expect(b2.data.proposal.id).toBe(b1.data.proposal.id);

    // 5. POST /threads/:id/messages
    const nb = await apiJson<{ id: string }>('/notebooks', {
      method: 'POST',
      session: a,
      body: { scope: 'personal', spaceId: null, title: 'Idem NB' },
    });
    const th = await apiJson<{ id: string }>(`/notebooks/${nb.data.id}/threads`, {
      method: 'POST',
      session: a,
      body: { notebookId: nb.data.id, purpose: 'qa' },
    });
    const msgKey = `msg-${randomUUID()}`;
    const m1 = await apiJson<{ messageId: string }>(`/threads/${th.data.id}/messages`, {
      method: 'POST',
      session: a,
      headers: { 'Idempotency-Key': msgKey },
      body: { content: 'Question with no docs' },
    });
    const m2 = await apiJson<{ messageId: string }>(`/threads/${th.data.id}/messages`, {
      method: 'POST',
      session: a,
      headers: { 'Idempotency-Key': msgKey },
      body: { content: 'Question with no docs' },
    });
    expect(m1.status).toBe(201);
    expect(m2.status).toBe(201);
    expect(m2.data.messageId).toBe(m1.data.messageId);
  });

  it('encrypts push devices, honors muted notifications, and isolates/cancels jobs with ledger release', async () => {
    const a = await createUser('notif-a');
    const b = await createUser('notif-b');

    // Push device registration stores ciphertext, cross-user delete returns 404, owner delete returns 200
    const rawPushToken = 'web-push-secret-token-abcdef0123456789';
    const reg = await apiJson<{ id: string; platform: string }>('/notifications/devices', {
      method: 'POST',
      session: a,
      body: { token: rawPushToken, platform: 'web' },
    });
    expect(reg.status).toBe(201);
    const dbDev = await db.query<{ provider_token_encrypted: Buffer }>(
      `SELECT provider_token_encrypted FROM push_devices WHERE id = $1`,
      [reg.data.id],
    );
    expect(dbDev.rows[0]!.provider_token_encrypted.toString('utf8')).not.toContain(rawPushToken);
    expect((await apiJson(`/notifications/devices/${reg.data.id}`, { method: 'DELETE', session: b })).status).toBe(404);
    expect((await apiJson(`/notifications/devices/${reg.data.id}`, { method: 'DELETE', session: a })).status).toBe(200);

    // Muted category suppresses connection.requested notification
    await apiJson('/me/preferences', {
      method: 'PATCH',
      session: b,
      body: { notificationJson: { connections: false } },
    });
    await apiJson('/connections', {
      method: 'POST',
      session: a,
      body: { targetUserId: b.userId },
    });
    const bNotifs = await apiJson<{ data: Array<{ type: string }> }>('/notifications', { session: b });
    expect(bNotifs.data.data.some((n) => n.type === 'connection.requested')).toBe(false);

    // Jobs GET/cancel owner isolation and reserved usage_ledger release
    const jobId = randomUUID();
    await db.query(
      `INSERT INTO jobs (id, type, requested_by, input_refs, state, attempt, max_attempts, reserved_cost_units)
       VALUES ($1, 'ai_answer', $2, '{}'::jsonb, 'queued', 0, 1, 10)`,
      [jobId, a.userId],
    );
    await db.query(
      `INSERT INTO usage_ledger (user_id, job_id, provider_model, operation, reserved_units, actual_units, status)
       VALUES ($1, $2, 'test-model', 'ai_answer', 10, 0, 'reserved')`,
      [a.userId, jobId],
    );

    expect((await apiJson(`/jobs/${jobId}`, { session: b })).status).toBe(404);
    expect((await apiJson(`/jobs/${jobId}/cancel`, { method: 'POST', session: b })).status).toBe(404);

    const got = await apiJson<{ state: string }>(`/jobs/${jobId}`, { session: a });
    expect(got.status).toBe(200);
    expect(got.data.state).toBe('queued');

    const cancelled = await apiJson<{ state: string; releasedUsage: boolean }>(`/jobs/${jobId}/cancel`, {
      method: 'POST',
      session: a,
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.data.state).toBe('cancelled');
    expect(cancelled.data.releasedUsage).toBe(true);

    const ledgerRow = await db.query<{ status: string; actual_units: number }>(
      `SELECT status, actual_units FROM usage_ledger WHERE job_id = $1`,
      [jobId],
    );
    expect(ledgerRow.rows[0]).toEqual({ status: 'released', actual_units: 0 });
  });
});
