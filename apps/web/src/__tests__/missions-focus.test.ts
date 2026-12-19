import { FocusSessionSchema } from '@studyos/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CSRF_HEADER_NAME } from '@/lib/api-client';
import {
  FocusMembershipActionResponseSchema,
  FocusReflectionClientSchema,
  FocusReflectionResponseSchema,
  FocusSessionDetailResponseSchema,
  MAX_REFLECTION_CHARS,
  computeRemainingSeconds,
  computeServerCalibratedRemainingSeconds,
  createFocusSession,
  formatClockSeconds,
  formatDurationSummary,
  joinFocusSession,
  leaveFocusSession,
  performFocusSessionAction,
  saveFocusReflection,
} from '@/lib/focus';
import {
  MissionDetailResponseSchema,
  MissionListResponseSchema,
  MissionPatchInputSchema,
  MissionSummarySchema,
  PlannerResponseSchema,
  computeProgressPercent,
  createMission,
  updateTaskProgress,
} from '@/lib/missions';
import { clearSessionCsrfToken, setSessionCsrfToken } from '@/lib/session';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const MISSION_ID = '22222222-2222-4222-8222-222222222222';
const SPACE_ID = '33333333-3333-4333-8333-333333333333';
const MILESTONE_ID = '44444444-4444-4444-8444-444444444444';
const TASK_ID = '55555555-5555-4555-8555-555555555555';
const SESSION_ID = '66666666-6666-4666-8666-666666666666';
const NOW = '2026-12-19T10:00:00Z';

function buildMission(overrides?: Record<string, unknown>) {
  return {
    id: MISSION_ID,
    scope: 'personal' as const,
    ownerId: USER_ID,
    spaceId: null,
    title: 'Linear Algebra Final Prep',
    description: 'Review eigenvalues, SVD, and orthogonality.',
    outcome: 'Solve practice exams cleanly without notes.',
    status: 'active' as const,
    startAt: NOW,
    dueAt: '2026-12-26T17:00:00Z',
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function buildFocusSession(overrides?: Record<string, unknown>) {
  return {
    id: SESSION_ID,
    creatorId: USER_ID,
    scope: 'personal' as const,
    spaceId: null,
    missionId: null,
    title: 'Deep work block',
    goal: 'Finish problem set 3',
    state: 'running' as const,
    plannedStartAt: '2026-12-19T09:50:00Z',
    durationSeconds: 1500,
    startedAt: '2026-12-19T09:50:00Z',
    runningSince: '2026-12-19T09:55:00Z',
    accumulatedSeconds: 300,
    finishedAt: null,
    serverTime: NOW,
    version: 2,
    createdAt: '2026-12-19T09:45:00Z',
    updatedAt: NOW,
    ...overrides,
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

describe('formatClockSeconds and formatting helpers', () => {
  it('formats 0, 59, 1500, and 3661 accurately', () => {
    expect(formatClockSeconds(0)).toBe('00:00');
    expect(formatClockSeconds(59)).toBe('00:59');
    expect(formatClockSeconds(1500)).toBe('25:00');
    expect(formatClockSeconds(3661)).toBe('01:01:01');
  });

  it('clamps negative, fractional, and non-finite seconds safely', () => {
    expect(formatClockSeconds(-42)).toBe('00:00');
    expect(formatClockSeconds(59.9)).toBe('00:59');
    expect(formatClockSeconds(Number.NaN)).toBe('00:00');
    expect(formatClockSeconds(Number.POSITIVE_INFINITY)).toBe('00:00');
  });

  it('formats readable duration summaries and progress percentages', () => {
    expect(formatDurationSummary(0)).toBe('0 sec');
    expect(formatDurationSummary(45)).toBe('45 sec');
    expect(formatDurationSummary(1500)).toBe('25 min');
    expect(formatDurationSummary(3600)).toBe('1 hr');
    expect(formatDurationSummary(3900)).toBe('1 hr 5 min');

    expect(computeProgressPercent(0, 0)).toBe(0);
    expect(computeProgressPercent(2, 4)).toBe(50);
    expect(computeProgressPercent(5, 4)).toBe(100);
  });
});

describe('mission schemas', () => {
  it('parses valid MissionSummary and MissionListResponse payloads', () => {
    const summary = {
      ...buildMission(),
      totalRequiredTasks: 4,
      completedRequiredTasks: 2,
    };
    const parsed = MissionSummarySchema.parse(summary);
    expect(parsed.totalRequiredTasks).toBe(4);
    expect(parsed.completedRequiredTasks).toBe(2);

    const list = MissionListResponseSchema.parse({ data: [summary] });
    expect(list.data).toHaveLength(1);
  });

  it('rejects scope/spaceId mismatch and negative task counts in MissionSummarySchema', () => {
    expect(
      MissionSummarySchema.safeParse({
        ...buildMission({ scope: 'personal', spaceId: SPACE_ID }),
        totalRequiredTasks: 2,
        completedRequiredTasks: 1,
      }).success,
    ).toBe(false);

    expect(
      MissionSummarySchema.safeParse({
        ...buildMission({ scope: 'space', spaceId: null }),
        totalRequiredTasks: 2,
        completedRequiredTasks: 1,
      }).success,
    ).toBe(false);

    expect(
      MissionSummarySchema.safeParse({
        ...buildMission(),
        totalRequiredTasks: -1,
        completedRequiredTasks: 0,
      }).success,
    ).toBe(false);
  });

  it('parses MissionDetailResponseSchema with null and populated myProgress', () => {
    const parsed = MissionDetailResponseSchema.parse({
      mission: buildMission(),
      milestones: [
        {
          id: MILESTONE_ID,
          missionId: MISSION_ID,
          title: 'Week 1: Eigenvalues',
          orderIndex: 0,
          dueAt: null,
          required: true,
          createdAt: NOW,
          updatedAt: NOW,
          tasks: [
            {
              id: TASK_ID,
              milestoneId: MILESTONE_ID,
              title: 'Complete sheet 4',
              description: '',
              orderIndex: 0,
              dueAt: '2026-12-21T18:00:00Z',
              required: true,
              version: 1,
              createdAt: NOW,
              updatedAt: NOW,
              myProgress: null,
            },
          ],
        },
      ],
    });
    expect(parsed.milestones[0]?.tasks[0]?.myProgress).toBeNull();
  });

  it('validates MissionPatchInputSchema expectedVersion and PlannerResponseSchema', () => {
    expect(
      MissionPatchInputSchema.safeParse({
        status: 'completed',
        expectedVersion: 0,
      }).success,
    ).toBe(false);

    expect(
      MissionPatchInputSchema.safeParse({
        status: 'completed',
        expectedVersion: 1,
      }).success,
    ).toBe(true);

    const planner = PlannerResponseSchema.parse({
      tasks: [
        {
          id: TASK_ID,
          title: 'Complete sheet 4',
          missionId: MISSION_ID,
          missionTitle: 'Linear Algebra Final Prep',
          dueAt: '2026-12-21T18:00:00Z',
          required: true,
          myState: 'in_progress',
        },
      ],
      sessions: [buildFocusSession()],
    });
    expect(planner.tasks).toHaveLength(1);
    expect(planner.sessions).toHaveLength(1);
  });
});

describe('focus schemas and server-calibrated timer math', () => {
  it('validates FocusSession and FocusSessionDetailResponseSchema', () => {
    const session = FocusSessionSchema.parse(buildFocusSession());
    expect(session.durationSeconds).toBe(1500);

    const missionScoped = FocusSessionSchema.parse(
      buildFocusSession({ scope: 'mission', spaceId: null, missionId: MISSION_ID }),
    );
    expect(missionScoped.scope).toBe('mission');

    const detail = FocusSessionDetailResponseSchema.parse({
      session,
      myParticipant: {
        completionState: 'reflected',
        selfReport: 'completed_goal',
        reflectionPrivate: 'Solved all five proofs cleanly.',
      },
    });
    expect(detail.myParticipant?.selfReport).toBe('completed_goal');
  });

  it('computes remaining seconds across running, paused, scheduled, and terminal states', () => {
    const running = buildFocusSession();
    // At serverTime (10:00:00Z): accumulated=300s + running since 09:55:00Z (300s) = 600s elapsed -> 900s left
    expect(computeRemainingSeconds(running, Date.parse(NOW))).toBe(900);

    // Monotonic offset: 60 seconds after fetch, 840 seconds remain (even if client wall clock skews)
    expect(
      computeServerCalibratedRemainingSeconds(running, NOW, 1000, 61_000),
    ).toBe(840);

    // Clamps to 0 when elapsed exceeds durationSeconds
    expect(
      computeServerCalibratedRemainingSeconds(running, NOW, 1000, 2_000_000),
    ).toBe(0);

    const paused = buildFocusSession({ state: 'paused', runningSince: null });
    expect(computeRemainingSeconds(paused, Date.parse(NOW) + 500_000)).toBe(1200);

    const scheduled = buildFocusSession({
      state: 'scheduled',
      runningSince: null,
      accumulatedSeconds: 0,
    });
    expect(computeRemainingSeconds(scheduled, Date.parse(NOW))).toBe(1500);

    const completed = buildFocusSession({ state: 'completed' });
    expect(computeRemainingSeconds(completed, Date.parse(NOW))).toBe(0);

    const cancelled = buildFocusSession({ state: 'cancelled' });
    expect(computeRemainingSeconds(cancelled, Date.parse(NOW))).toBe(0);
  });

  it('enforces max 2000 characters on FocusReflectionClientSchema', () => {
    expect(MAX_REFLECTION_CHARS).toBe(2000);

    expect(
      FocusReflectionClientSchema.safeParse({
        selfReport: 'completed_goal',
        reflectionPrivate: null,
      }).success,
    ).toBe(true);

    expect(
      FocusReflectionClientSchema.safeParse({
        selfReport: 'partial_progress',
        reflectionPrivate: 'a'.repeat(2000),
      }).success,
    ).toBe(true);

    expect(
      FocusReflectionClientSchema.safeParse({
        selfReport: 'partial_progress',
        reflectionPrivate: 'a'.repeat(2001),
      }).success,
    ).toBe(false);
  });
});

describe('mission and focus API helpers attach CSRF token', () => {
  afterEach(() => {
    clearSessionCsrfToken();
    vi.unstubAllGlobals();
  });

  it('sends X-CSRF-Token and expectedVersion: 0 on mutations', async () => {
    setSessionCsrfToken('csrf-phase3-token');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(buildMission()), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            taskId: TASK_ID,
            state: 'in_progress',
            version: 1,
            completedAt: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify(buildFocusSession({ state: 'scheduled', version: 1 })),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(buildFocusSession()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            selfReport: 'completed_goal',
            reflectionPrivate: 'Clear progress',
            completionState: 'reflected',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    vi.stubGlobal('fetch', fetchMock);

    await createMission({
      scope: 'personal',
      spaceId: null,
      title: 'Linear Algebra Final Prep',
      description: '',
      outcome: '',
    });
    const missionCall = getCapturedCall(fetchMock, 0);
    expect(missionCall.url).toContain('/api/v1/missions');
    expect(missionCall.init.method).toBe('POST');
    expect(new Headers(missionCall.init.headers).get(CSRF_HEADER_NAME)).toBe(
      'csrf-phase3-token',
    );

    await updateTaskProgress(TASK_ID, {
      state: 'in_progress',
      expectedVersion: 0,
    });
    const progressCall = getCapturedCall(fetchMock, 1);
    expect(progressCall.url).toContain(`/api/v1/tasks/${TASK_ID}/progress`);
    expect(progressCall.init.method).toBe('PUT');
    expect(JSON.parse(String(progressCall.init.body))).toEqual({
      state: 'in_progress',
      expectedVersion: 0,
    });
    expect(new Headers(progressCall.init.headers).get(CSRF_HEADER_NAME)).toBe(
      'csrf-phase3-token',
    );

    await createFocusSession({
      scope: 'mission',
      spaceId: null,
      missionId: MISSION_ID,
      title: 'Deep work block',
      goal: 'Finish problem set 3',
      durationSeconds: 1500,
    });
    const createSessionCall = getCapturedCall(fetchMock, 2);
    expect(createSessionCall.url).toContain('/api/v1/sessions');
    expect(createSessionCall.init.method).toBe('POST');
    expect(
      new Headers(createSessionCall.init.headers).get(CSRF_HEADER_NAME),
    ).toBe('csrf-phase3-token');

    await performFocusSessionAction(SESSION_ID, {
      action: 'start',
      expectedVersion: 1,
    });
    const actionCall = getCapturedCall(fetchMock, 3);
    expect(actionCall.url).toContain(`/api/v1/sessions/${SESSION_ID}/actions`);
    expect(actionCall.init.method).toBe('POST');

    await saveFocusReflection(SESSION_ID, {
      selfReport: 'completed_goal',
      reflectionPrivate: 'Clear progress',
    });
    const reflectionCall = getCapturedCall(fetchMock, 4);
    expect(reflectionCall.url).toContain(
      `/api/v1/sessions/${SESSION_ID}/reflection`,
    );
    expect(reflectionCall.init.method).toBe('PUT');
  });

  it('normalizes live flat mission detail, planner, focus detail, reflection, and join/leave payloads', async () => {
    const flatMissionDetail = MissionDetailResponseSchema.parse({
      ...buildMission(),
      totalRequiredTasks: 1,
      completedRequiredTasks: 1,
      milestones: [
        {
          id: MILESTONE_ID,
          missionId: MISSION_ID,
          title: 'Week 1',
          orderIndex: 0,
          dueAt: null,
          required: true,
          createdAt: NOW,
          updatedAt: NOW,
          tasks: [
            {
              id: TASK_ID,
              milestoneId: MILESTONE_ID,
              title: 'Read Ch 1',
              description: '',
              orderIndex: 0,
              dueAt: NOW,
              required: true,
              version: 1,
              createdAt: NOW,
              updatedAt: NOW,
              progress: {
                state: 'done',
                version: 1,
                completedAt: NOW,
              },
            },
          ],
        },
      ],
    });
    expect(flatMissionDetail.mission.id).toBe(MISSION_ID);
    expect(flatMissionDetail.milestones[0]?.tasks[0]?.myProgress).toEqual({
      state: 'done',
      version: 1,
      completedAt: NOW,
    });

    const livePlanner = PlannerResponseSchema.parse({
      from: NOW,
      to: '2026-12-26T10:00:00Z',
      timezone: 'UTC',
      serverTime: NOW,
      tasks: [
        {
          id: TASK_ID,
          milestoneId: MILESTONE_ID,
          missionId: MISSION_ID,
          missionTitle: 'Linear Algebra Final Prep',
          milestoneTitle: 'Week 1',
          title: 'Read Ch 1',
          description: '',
          orderIndex: 0,
          dueAt: NOW,
          required: true,
          progressState: 'in_progress',
          progressVersion: 1,
          completedAt: null,
        },
      ],
      sessions: [buildFocusSession()],
    });
    expect(livePlanner.tasks[0]?.myState).toBe('in_progress');

    const flatParticipant = {
      sessionId: SESSION_ID,
      userId: USER_ID,
      completionState: 'reflected',
      selfReport: 'completed_goal',
      reflectionPrivate: 'Done cleanly',
      joinedAt: NOW,
      leftAt: null,
      updatedAt: NOW,
    };
    const flatFocusDetail = FocusSessionDetailResponseSchema.parse({
      ...buildFocusSession(),
      participant: flatParticipant,
    });
    expect(flatFocusDetail.session.id).toBe(SESSION_ID);
    expect(flatFocusDetail.myParticipant?.completionState).toBe('reflected');

    const flatReflection = FocusReflectionResponseSchema.parse(flatParticipant);
    expect(flatReflection.ok).toBe(true);
    expect(flatReflection.selfReport).toBe('completed_goal');

    const flatMembership = FocusMembershipActionResponseSchema.parse({
      ...flatParticipant,
      completionState: 'joined',
      selfReport: null,
      reflectionPrivate: null,
    });
    expect(flatMembership.ok).toBe(true);
    expect(flatMembership.participant?.completionState).toBe('joined');

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...flatParticipant,
            completionState: 'joined',
            selfReport: null,
            reflectionPrivate: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...flatParticipant,
            completionState: 'left',
            leftAt: NOW,
            selfReport: null,
            reflectionPrivate: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);
    const joined = await joinFocusSession(SESSION_ID, 'tok');
    expect(joined.participant?.completionState).toBe('joined');
    const left = await leaveFocusSession(SESSION_ID, 'tok');
    expect(left.participant?.completionState).toBe('left');
  });
});
