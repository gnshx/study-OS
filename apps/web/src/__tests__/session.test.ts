import {
  AuthBootstrapRequestSchema,
  DataRequestCreateSchema,
} from '@studyos/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CSRF_HEADER_NAME } from '@/lib/api-client';
import {
  CURRENT_TERMS_VERSION,
  MeResponseSchema,
  ROADMAP_MODULES,
  bootstrapSession,
  clearSessionCsrfToken,
  createDataRequest,
  createGoal,
  deleteGoal,
  exchangeOidcCode,
  getSessionCsrfToken,
  logoutSession,
  setSessionCsrfToken,
  startOidcAuth,
  updatePreferences,
  updateProfile,
} from '@/lib/session';

const SAMPLE_USER_ID = '11111111-1111-4111-8111-111111111111';
const SAMPLE_TOPIC_ID = '22222222-2222-4222-8222-222222222222';
const SAMPLE_GOAL_ID = '33333333-3333-4333-8333-333333333333';
const SAMPLE_REQ_ID = '44444444-4444-4444-8444-444444444444';
const NOW = '2026-12-19T09:00:00Z';

function buildSampleMeResponse(quietHoursOverride?: unknown) {
  return {
    user: {
      id: SAMPLE_USER_ID,
      email: 'dev@studyos.local',
      emailVerified: true,
      status: 'active' as const,
      role: 'user' as const,
      onboardingComplete: false,
      adultAttestedAt: NOW,
      termsVersion: CURRENT_TERMS_VERSION,
      termsAcceptedAt: NOW,
      createdAt: NOW,
    },
    profile: {
      userId: SAMPLE_USER_ID,
      displayName: 'Alex Rivera',
      avatarResourceId: null,
      universityLabel: null,
      fieldOfStudy: 'Computer Science',
      declaredLevel: 'intermediate' as const,
      bio: '',
      timezone: 'UTC',
      style: 'quiet_focus' as const,
      discoverable: false,
      topicIds: [SAMPLE_TOPIC_ID],
      languages: ['en'],
      goals: [],
      availabilityWindows: [],
      createdAt: NOW,
      updatedAt: NOW,
    },
    preferences: {
      notificationJson: { emailDigest: false, sessionReminders: true },
      quietHoursJson: quietHoursOverride ?? null,
      theme: 'system' as const,
      memoryConsent: false,
      timezone: 'UTC',
    },
  };
}

function getCapturedCall(fetchMock: ReturnType<typeof vi.fn>, index = 0) {
  const call = fetchMock.mock.calls[index];
  if (!call) {
    throw new Error(`Expected fetch call at index ${index}`);
  }
  return {
    url: String(call[0]),
    init: (call[1] ?? {}) as RequestInit,
  };
}

describe('session contracts and constants', () => {
  it('exposes the current terms version', () => {
    expect(CURRENT_TERMS_VERSION).toBe('2026-12-19');
  });

  it('validates MeResponseSchema with full quiet hours and empty object fallback', () => {
    const withQuietHours = buildSampleMeResponse({
      enabled: true,
      startLocal: '22:00',
      endLocal: '07:00',
    });
    const parsedFull = MeResponseSchema.parse(withQuietHours);
    expect(parsedFull.profile.discoverable).toBe(false);
    expect(parsedFull.preferences.quietHoursJson).toEqual({
      enabled: true,
      startLocal: '22:00',
      endLocal: '07:00',
    });

    const parsedEmptyQuiet = MeResponseSchema.parse(buildSampleMeResponse({}));
    expect(parsedEmptyQuiet.preferences.quietHoursJson).toBeNull();

    expect(
      MeResponseSchema.safeParse({
        ...buildSampleMeResponse(),
        user: { invalid: true },
      }).success,
    ).toBe(false);
  });

  it('rejects underage or missing-terms AuthBootstrapRequestSchema payloads', () => {
    expect(
      AuthBootstrapRequestSchema.safeParse({
        identityToken: 'tok-123',
        adultAttested: false,
        termsVersion: CURRENT_TERMS_VERSION,
      }).success,
    ).toBe(false);

    expect(
      AuthBootstrapRequestSchema.safeParse({
        identityToken: 'tok-123',
        adultAttested: true,
        termsVersion: '',
      }).success,
    ).toBe(false);

    expect(
      AuthBootstrapRequestSchema.safeParse({
        identityToken: 'tok-123',
        adultAttested: true,
        termsVersion: CURRENT_TERMS_VERSION,
      }).success,
    ).toBe(true);
  });

  it('rejects unconfirmed DataRequestCreateSchema payloads', () => {
    expect(
      DataRequestCreateSchema.safeParse({
        type: 'delete',
        confirm: false,
      }).success,
    ).toBe(false);

    expect(
      DataRequestCreateSchema.safeParse({
        type: 'export',
        confirm: true,
        reason: 'Personal archive',
      }).success,
    ).toBe(true);
  });
});

describe('session API helpers and CSRF handling', () => {
  afterEach(() => {
    clearSessionCsrfToken();
    vi.unstubAllGlobals();
  });

  it('caches bootstrap csrfToken in memory and attaches X-CSRF-Token on mutations', async () => {
    const sampleMe = buildSampleMeResponse();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: sampleMe.user,
            onboardingRequired: true,
            csrfToken: 'csrf-from-bootstrap',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(sampleMe), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...sampleMe.preferences,
            discoverable: false,
            memoryConsent: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: SAMPLE_GOAL_ID,
            userId: SAMPLE_USER_ID,
            goalType: 'coursework',
            title: 'Finish linear algebra exercises',
            intent: 'Practice eigenvalues',
            active: true,
            visibility: 'private',
            createdAt: NOW,
            updatedAt: NOW,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: SAMPLE_REQ_ID,
            userId: SAMPLE_USER_ID,
            type: 'export',
            state: 'pending',
            requestedAt: NOW,
            completionAt: null,
            expiresAt: null,
          }),
          { status: 202, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    vi.stubGlobal('fetch', fetchMock);

    const bootstrap = await bootstrapSession({
      identityToken: 'dev-token-abc',
      adultAttested: true,
      termsVersion: CURRENT_TERMS_VERSION,
    });
    expect(bootstrap.onboardingRequired).toBe(true);
    expect(getSessionCsrfToken()).toBe('csrf-from-bootstrap');

    await updateProfile({
      displayName: 'Alex Rivera',
      topicIds: [SAMPLE_TOPIC_ID],
      discoverable: false,
      availabilityWindows: [
        {
          weekday: 1,
          localStart: '18:00',
          localEnd: '19:30',
          timezone: 'UTC',
        },
      ],
    });
    const profileCall = getCapturedCall(fetchMock, 1);
    expect(profileCall.url).toContain('/api/v1/me/profile');
    expect(profileCall.init.method).toBe('PATCH');
    expect(profileCall.init.credentials).toBe('include');
    expect(new Headers(profileCall.init.headers).get(CSRF_HEADER_NAME)).toBe(
      'csrf-from-bootstrap',
    );
    expect(JSON.parse(String(profileCall.init.body))).toEqual({
      displayName: 'Alex Rivera',
      topicIds: [SAMPLE_TOPIC_ID],
      discoverable: false,
      availabilityWindows: [
        {
          weekday: 1,
          localStart: '18:00',
          localEnd: '19:30',
          timezone: 'UTC',
        },
      ],
    });

    await updatePreferences({ memoryConsent: true, discoverable: false });
    const prefsCall = getCapturedCall(fetchMock, 2);
    expect(prefsCall.url).toContain('/api/v1/me/preferences');
    expect(prefsCall.init.method).toBe('PATCH');
    expect(new Headers(prefsCall.init.headers).get(CSRF_HEADER_NAME)).toBe(
      'csrf-from-bootstrap',
    );
    expect(JSON.parse(String(prefsCall.init.body))).toEqual({
      memoryConsent: true,
      discoverable: false,
    });

    const createdGoal = await createGoal({
      goalType: 'coursework',
      title: 'Finish linear algebra exercises',
      intent: 'Practice eigenvalues',
      visibility: 'private',
    });
    expect(createdGoal.id).toBe(SAMPLE_GOAL_ID);
    const goalCall = getCapturedCall(fetchMock, 3);
    expect(goalCall.url).toContain('/api/v1/me/goals');
    expect(goalCall.init.method).toBe('POST');
    expect(new Headers(goalCall.init.headers).get(CSRF_HEADER_NAME)).toBe(
      'csrf-from-bootstrap',
    );

    await deleteGoal(SAMPLE_GOAL_ID);
    const deleteCall = getCapturedCall(fetchMock, 4);
    expect(deleteCall.url).toContain(`/api/v1/me/goals/${SAMPLE_GOAL_ID}`);
    expect(deleteCall.init.method).toBe('DELETE');
    expect(new Headers(deleteCall.init.headers).get(CSRF_HEADER_NAME)).toBe(
      'csrf-from-bootstrap',
    );

    const dataReq = await createDataRequest({
      type: 'export',
      confirm: true,
      reason: 'Archive copy',
    });
    expect(dataReq.state).toBe('pending');
    const reqCall = getCapturedCall(fetchMock, 5);
    expect(reqCall.url).toContain('/api/v1/me/data-requests');
    expect(reqCall.init.method).toBe('POST');
    expect(new Headers(reqCall.init.headers).get(CSRF_HEADER_NAME)).toBe(
      'csrf-from-bootstrap',
    );
    expect(JSON.parse(String(reqCall.init.body))).toEqual({
      type: 'export',
      confirm: true,
      reason: 'Archive copy',
    });

    await logoutSession();
    const logoutCall = getCapturedCall(fetchMock, 6);
    expect(logoutCall.url).toContain('/api/v1/auth/logout');
    expect(logoutCall.init.method).toBe('POST');
    expect(new Headers(logoutCall.init.headers).get(CSRF_HEADER_NAME)).toBe(
      'csrf-from-bootstrap',
    );
    expect(getSessionCsrfToken()).toBeUndefined();
  });

  it('rejects invalid mutation payloads before issuing fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      bootstrapSession({
        identityToken: 'tok',
        adultAttested: false as unknown as true,
        termsVersion: CURRENT_TERMS_VERSION,
      }),
    ).rejects.toThrow();

    await expect(
      createDataRequest({
        type: 'delete',
        confirm: false as unknown as true,
      }),
    ).rejects.toThrow();

    await expect(
      updateProfile({
        availabilityWindows: [
          {
            weekday: 2,
            localStart: '19:00',
            localEnd: '18:00',
            timezone: 'UTC',
          },
        ],
      }),
    ).rejects.toThrow();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('clears in-memory CSRF token even when logout fails and on 401 responses', async () => {
    setSessionCsrfToken('csrf-before-failed-logout');
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Network offline'))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: 'UNAUTHORIZED',
              message: 'Session expired',
              requestId: 'req-401',
            },
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(logoutSession()).rejects.toThrow();
    expect(getSessionCsrfToken()).toBeUndefined();

    setSessionCsrfToken('csrf-before-401');
    await expect(
      createGoal({
        goalType: 'coursework',
        title: 'Should clear CSRF on 401',
      }),
    ).rejects.toThrow();
    expect(getSessionCsrfToken()).toBeUndefined();
  });

  it('uses Object.hasOwn semantics for ROADMAP_MODULES lookup to block prototype keys', () => {
    expect(Object.hasOwn(ROADMAP_MODULES, 'discover')).toBe(true);
    for (const protoKey of ['constructor', '__proto__', 'toString', 'valueOf']) {
      expect(Object.hasOwn(ROADMAP_MODULES, protoKey)).toBe(false);
    }
  });

  it('calls OIDC PKCE start and exchange endpoints and caches returned CSRF token', async () => {
    const sampleMe = buildSampleMeResponse();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            authorizationUrl: 'https://idp.example.edu/authorize?client_id=studyos',
            state: 'oidc-state-123',
            codeChallengeMethod: 'S256',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: sampleMe.user,
            onboardingRequired: true,
            csrfToken: 'csrf-from-oidc',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const start = await startOidcAuth('web');
    expect(start.state).toBe('oidc-state-123');
    expect(start.codeChallengeMethod).toBe('S256');
    const startCall = getCapturedCall(fetchMock, 0);
    expect(startCall.url).toContain('/api/v1/auth/oidc/start?platform=web');
    expect(startCall.init.method).toBe('GET');

    const exchanged = await exchangeOidcCode({
      code: 'auth-code-abc',
      state: 'oidc-state-123',
      adultAttested: true,
      termsAccepted: true,
      termsVersion: CURRENT_TERMS_VERSION,
    });
    expect(exchanged.onboardingRequired).toBe(true);
    expect(getSessionCsrfToken()).toBe('csrf-from-oidc');
    const exchangeCall = getCapturedCall(fetchMock, 1);
    expect(exchangeCall.url).toContain('/api/v1/auth/oidc/exchange');
    expect(exchangeCall.init.method).toBe('POST');
    expect(JSON.parse(String(exchangeCall.init.body))).toEqual({
      code: 'auth-code-abc',
      state: 'oidc-state-123',
      adultAttested: true,
      termsAccepted: true,
      termsVersion: CURRENT_TERMS_VERSION,
    });
  });

  it('rejects unattested OIDC exchange requests before calling fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      exchangeOidcCode({
        code: 'auth-code-abc',
        state: 'oidc-state-123',
        adultAttested: false as unknown as true,
        termsAccepted: true,
        termsVersion: CURRENT_TERMS_VERSION,
      }),
    ).rejects.toThrow();

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
