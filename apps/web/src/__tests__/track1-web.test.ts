import { afterEach, describe, expect, it, vi } from 'vitest';
import { CSRF_HEADER_NAME } from '@/lib/api-client';
import {
  FocusSessionDetailResponseSchema,
  attachSessionResource,
  detachSessionResource,
} from '@/lib/focus';
import {
  LinkedResourceSummarySchema,
  MissionDetailResponseSchema,
  attachMissionResource,
  detachMissionResource,
  isResourceCompatibleWithScope,
  joinMission,
  leaveMission,
} from '@/lib/missions';
import { clearSessionCsrfToken, setSessionCsrfToken } from '@/lib/session';
import { getSafeNotificationDisplay } from '@/lib/social';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const MISSION_ID = '22222222-2222-4222-8222-222222222222';
const SPACE_A = '33333333-3333-4333-8333-333333333333';
const SPACE_B = '44444444-4444-4444-8444-444444444444';
const SESSION_ID = '55555555-5555-4555-8555-555555555555';
const RESOURCE_ID = '66666666-6666-4666-8666-666666666666';
const NOW = '2026-12-20T12:00:00.000Z';

function sampleLinkedResource(overrides?: Record<string, unknown>) {
  return {
    id: RESOURCE_ID,
    title: 'Topology Notes',
    kind: 'pdf' as const,
    scope: 'personal' as const,
    spaceId: null,
    lifecycle: 'ready' as const,
    currentVersionId: '77777777-7777-4777-8777-777777777777',
    pageCount: 12,
    ...overrides,
  };
}

function getCall(fetchMock: ReturnType<typeof vi.fn>, index: number) {
  const call = fetchMock.mock.calls[index];
  if (!call) {
    throw new Error(`Expected fetch call at index ${index}`);
  }
  return {
    url: String(call[0]),
    init: (call[1] ?? {}) as RequestInit,
  };
}

describe('Track 1 linked resource schemas and scope rules', () => {
  it('parses LinkedResourceSummarySchema and defaults omitted resources arrays to []', () => {
    const linked = LinkedResourceSummarySchema.parse(sampleLinkedResource());
    expect(linked.title).toBe('Topology Notes');

    const missionWithoutResources = MissionDetailResponseSchema.parse({
      id: MISSION_ID,
      scope: 'personal',
      ownerId: USER_ID,
      spaceId: null,
      title: 'Topology Review',
      description: '',
      outcome: '',
      status: 'active',
      startAt: null,
      dueAt: null,
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
      milestones: [],
    });
    expect(missionWithoutResources.resources).toEqual([]);

    const missionWithResources = MissionDetailResponseSchema.parse({
      id: MISSION_ID,
      scope: 'space',
      ownerId: USER_ID,
      spaceId: SPACE_A,
      title: 'Group Topology',
      description: '',
      outcome: '',
      status: 'active',
      startAt: null,
      dueAt: null,
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
      milestones: [],
      resources: [sampleLinkedResource({ scope: 'space', spaceId: SPACE_A })],
    });
    expect(missionWithResources.resources).toHaveLength(1);

    const sessionWithResources = FocusSessionDetailResponseSchema.parse({
      id: SESSION_ID,
      creatorId: USER_ID,
      scope: 'mission',
      spaceId: null,
      missionId: MISSION_ID,
      title: 'Focus block',
      goal: '',
      state: 'scheduled',
      plannedStartAt: NOW,
      durationSeconds: 1500,
      startedAt: null,
      runningSince: null,
      accumulatedSeconds: 0,
      finishedAt: null,
      serverTime: NOW,
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
      participant: null,
      resources: [sampleLinkedResource()],
    });
    expect(sessionWithResources.resources).toHaveLength(1);
    expect(sessionWithResources.resources[0]?.id).toBe(RESOURCE_ID);
  });

  it('enforces strict personal vs space compatibility client-side', () => {
    expect(
      isResourceCompatibleWithScope(
        { scope: 'personal', spaceId: null },
        'personal',
        null,
      ),
    ).toBe(true);
    expect(
      isResourceCompatibleWithScope(
        { scope: 'personal', spaceId: null },
        'space',
        SPACE_A,
      ),
    ).toBe(false);
    expect(
      isResourceCompatibleWithScope(
        { scope: 'space', spaceId: SPACE_A },
        'space',
        SPACE_A,
      ),
    ).toBe(true);
    expect(
      isResourceCompatibleWithScope(
        { scope: 'space', spaceId: SPACE_A },
        'space',
        SPACE_B,
      ),
    ).toBe(false);
    expect(
      isResourceCompatibleWithScope(
        { scope: 'space', spaceId: SPACE_A },
        'personal',
        null,
      ),
    ).toBe(false);
  });
});

describe('Track 1 mission and session API helpers', () => {
  afterEach(() => {
    clearSessionCsrfToken();
    vi.unstubAllGlobals();
  });

  it('calls join/leave and attach/detach endpoints with X-CSRF-Token', async () => {
    setSessionCsrfToken('csrf-track1-token');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            missionId: MISSION_ID,
            userId: USER_ID,
            status: 'active',
            joined: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            missionId: MISSION_ID,
            userId: USER_ID,
            status: 'left',
            left: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            missionId: MISSION_ID,
            resource: {
              id: RESOURCE_ID,
              scope: 'personal',
              spaceId: null,
              title: 'Topology Notes',
              kind: 'pdf',
              lifecycle: 'ready',
              currentVersionId: '77777777-7777-4777-8777-777777777777',
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ok: true, missionId: MISSION_ID, resourceId: RESOURCE_ID }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            sessionId: SESSION_ID,
            resource: {
              id: RESOURCE_ID,
              scope: 'personal',
              spaceId: null,
              title: 'Topology Notes',
              kind: 'pdf',
              lifecycle: 'ready',
              currentVersionId: '77777777-7777-4777-8777-777777777777',
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ok: true, sessionId: SESSION_ID, resourceId: RESOURCE_ID }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    vi.stubGlobal('fetch', fetchMock);

    const joined = await joinMission(MISSION_ID);
    expect(joined.joined).toBe(true);
    expect(getCall(fetchMock, 0).url).toContain(`/api/v1/missions/${MISSION_ID}/join`);
    expect(new Headers(getCall(fetchMock, 0).init.headers).get(CSRF_HEADER_NAME)).toBe(
      'csrf-track1-token',
    );

    const left = await leaveMission(MISSION_ID);
    expect(left.left).toBe(true);
    expect(getCall(fetchMock, 1).url).toContain(`/api/v1/missions/${MISSION_ID}/leave`);

    await attachMissionResource(MISSION_ID, RESOURCE_ID);
    expect(getCall(fetchMock, 2).url).toContain(`/api/v1/missions/${MISSION_ID}/resources`);
    expect(getCall(fetchMock, 2).init.method).toBe('POST');
    expect(JSON.parse(String(getCall(fetchMock, 2).init.body))).toEqual({
      resourceId: RESOURCE_ID,
    });

    await detachMissionResource(MISSION_ID, RESOURCE_ID);
    expect(getCall(fetchMock, 3).url).toContain(
      `/api/v1/missions/${MISSION_ID}/resources/${RESOURCE_ID}`,
    );
    expect(getCall(fetchMock, 3).init.method).toBe('DELETE');

    await attachSessionResource(SESSION_ID, RESOURCE_ID);
    expect(getCall(fetchMock, 4).url).toContain(`/api/v1/sessions/${SESSION_ID}/resources`);
    expect(getCall(fetchMock, 4).init.method).toBe('POST');

    await detachSessionResource(SESSION_ID, RESOURCE_ID);
    expect(getCall(fetchMock, 5).url).toContain(
      `/api/v1/sessions/${SESSION_ID}/resources/${RESOURCE_ID}`,
    );
    expect(getCall(fetchMock, 5).init.method).toBe('DELETE');
  });

  it('rejects invalid UUIDs before issuing resource link requests', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(attachMissionResource('bad-id', RESOURCE_ID)).rejects.toThrow();
    await expect(detachSessionResource(SESSION_ID, 'bad-id')).rejects.toThrow();
    await expect(joinMission('bad-id')).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns privacy-safe notification labels without leaking private payload fields', () => {
    expect(
      getSafeNotificationDisplay({
        id: RESOURCE_ID,
        type: 'join_request.approved',
        objectType: 'space',
        objectId: SPACE_A,
        payloadMinimal: { secretNote: 'private text' },
        createdAt: NOW,
      }),
    ).toEqual({
      title: 'Space join request waiting',
      href: `/spaces/${SPACE_A}`,
    });

    expect(
      getSafeNotificationDisplay({
        id: RESOURCE_ID,
        type: 'session.updated',
        objectType: 'session',
        objectId: SESSION_ID,
        payloadMinimal: { reflectionPrivate: 'never show' },
        createdAt: NOW,
      }),
    ).toEqual({
      title: 'Focus session update',
      href: `/focus/${SESSION_ID}`,
    });
  });
});
