import {
  FocusCompletionSelfReportSchema,
  FocusSessionActionSchema,
  FocusSessionCreateSchema,
  FocusSessionSchema,
  IsoDateTimeSchema,
  MAX_FOCUS_DURATION_SECONDS,
  MIN_FOCUS_DURATION_SECONDS,
  UuidSchema,
  computeRemainingSeconds,
  type FocusCompletionSelfReport,
  type FocusSession,
  type FocusSessionAction,
  type FocusSessionCreate,
  type FocusSessionState,
  type FocusTimerInput,
} from '@studyos/contracts';
import { z } from 'zod';
import { apiFetch } from './api-client';
import {
  LinkedResourceSummarySchema,
  ResourceLinkActionResponseSchema,
  type LinkedResourceSummary,
  type ResourceLinkActionResponse,
} from './missions';
import { getSessionCsrfToken } from './session';

export {
  MAX_FOCUS_DURATION_SECONDS,
  MIN_FOCUS_DURATION_SECONDS,
  computeRemainingSeconds,
};

// Matches the database constraint on session_participants.reflection_private (<= 2000 chars).
export const MAX_REFLECTION_CHARS = 2000;

export const FOCUS_QUERY_KEYS = {
  all: ['focus-sessions'] as const,
  list: ['focus-sessions', 'list'] as const,
  detail: (sessionId: string) => ['focus-sessions', 'detail', sessionId] as const,
};

export const FocusSessionListResponseSchema = z.object({
  data: z.array(FocusSessionSchema),
});
export type FocusSessionListResponse = z.infer<
  typeof FocusSessionListResponseSchema
>;

export const FocusParticipantSummarySchema = z.object({
  sessionId: UuidSchema.optional(),
  userId: UuidSchema.optional(),
  completionState: z.string().min(1),
  selfReport: FocusCompletionSelfReportSchema.nullable(),
  reflectionPrivate: z.string().nullable(),
  joinedAt: IsoDateTimeSchema.optional(),
  leftAt: IsoDateTimeSchema.nullable().optional(),
  updatedAt: IsoDateTimeSchema.optional(),
});
export type FocusParticipantSummary = z.infer<
  typeof FocusParticipantSummarySchema
>;

const RawFocusSessionDetailResponseSchema = z.union([
  z.object({
    session: FocusSessionSchema,
    myParticipant: FocusParticipantSummarySchema.nullable(),
    resources: z.array(LinkedResourceSummarySchema).optional(),
  }),
  z
    .object({
      participant: FocusParticipantSummarySchema.nullable().optional(),
      myParticipant: FocusParticipantSummarySchema.nullable().optional(),
      resources: z.array(LinkedResourceSummarySchema).optional(),
    })
    .passthrough(),
]);

export type FocusSessionDetailResponse = {
  session: FocusSession;
  myParticipant: FocusParticipantSummary | null;
  resources: LinkedResourceSummary[];
};

export const FocusSessionDetailResponseSchema =
  RawFocusSessionDetailResponseSchema.transform((raw): FocusSessionDetailResponse => {
    if ('session' in raw) {
      return {
        session: FocusSessionSchema.parse(raw.session),
        myParticipant: raw.myParticipant ?? null,
        resources: raw.resources ?? [],
      };
    }
    const { participant, myParticipant, resources, ...session } = raw as Record<
      string,
      unknown
    > & {
      participant?: FocusParticipantSummary | null;
      myParticipant?: FocusParticipantSummary | null;
      resources?: LinkedResourceSummary[];
    };
    return {
      session: FocusSessionSchema.parse(session),
      myParticipant: myParticipant !== undefined ? myParticipant : (participant ?? null),
      resources: resources ?? [],
    };
  });

export const FocusReflectionClientSchema = z
  .object({
    selfReport: FocusCompletionSelfReportSchema,
    reflectionPrivate: z
      .string()
      .trim()
      .max(
        MAX_REFLECTION_CHARS,
        `Reflection must be ${MAX_REFLECTION_CHARS} characters or fewer.`,
      )
      .nullable(),
  })
  .strict();
export type FocusReflectionClientInput = z.infer<
  typeof FocusReflectionClientSchema
>;

const RawFocusReflectionResponseSchema = z.object({
  ok: z.literal(true).optional(),
  sessionId: UuidSchema.optional(),
  userId: UuidSchema.optional(),
  selfReport: FocusCompletionSelfReportSchema.nullable(),
  reflectionPrivate: z.string().nullable(),
  completionState: z.string().min(1),
  joinedAt: IsoDateTimeSchema.optional(),
  leftAt: IsoDateTimeSchema.nullable().optional(),
  updatedAt: IsoDateTimeSchema.optional(),
});

export type FocusReflectionResponse = {
  ok: true;
  sessionId?: string;
  userId?: string;
  selfReport: FocusCompletionSelfReport | null;
  reflectionPrivate: string | null;
  completionState: string;
  joinedAt?: string;
  leftAt?: string | null;
  updatedAt?: string;
};

export const FocusReflectionResponseSchema =
  RawFocusReflectionResponseSchema.transform((raw): FocusReflectionResponse => ({
    ...raw,
    ok: true as const,
  }));

function resolveCsrfToken(explicit?: string): string | undefined {
  return explicit ?? getSessionCsrfToken();
}

export async function listSessions(
  signal?: AbortSignal,
): Promise<FocusSessionListResponse> {
  return apiFetch('/api/v1/sessions', {
    schema: FocusSessionListResponseSchema,
    signal,
  });
}

export async function createFocusSession(
  input: FocusSessionCreate,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<FocusSession> {
  const validated = FocusSessionCreateSchema.parse(input);
  return apiFetch('/api/v1/sessions', {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: FocusSessionSchema,
    signal,
  });
}

export async function getFocusSessionDetail(
  sessionId: string,
  signal?: AbortSignal,
): Promise<FocusSessionDetailResponse> {
  const validId = UuidSchema.parse(sessionId);
  return apiFetch(`/api/v1/sessions/${encodeURIComponent(validId)}`, {
    schema: FocusSessionDetailResponseSchema,
    signal,
  });
}

export async function performFocusSessionAction(
  sessionId: string,
  input: FocusSessionAction,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<FocusSession> {
  const validId = UuidSchema.parse(sessionId);
  const validated = FocusSessionActionSchema.parse(input);
  return apiFetch(`/api/v1/sessions/${encodeURIComponent(validId)}/actions`, {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: FocusSessionSchema,
    signal,
  });
}

const RawFocusMembershipActionResponseSchema = z.union([
  FocusParticipantSummarySchema,
  z.object({
    ok: z.boolean().optional(),
    participant: FocusParticipantSummarySchema.nullable().optional(),
  }),
]);

export type FocusMembershipActionResponse = {
  ok: boolean;
  participant: FocusParticipantSummary | null;
};

export const FocusMembershipActionResponseSchema =
  RawFocusMembershipActionResponseSchema.transform((raw): FocusMembershipActionResponse => {
    if ('completionState' in raw) {
      return {
        ok: true,
        participant: raw,
      };
    }
    return {
      ok: raw.ok ?? true,
      participant: raw.participant ?? null,
    };
  });

export async function joinFocusSession(
  sessionId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<FocusMembershipActionResponse> {
  const validId = UuidSchema.parse(sessionId);
  return apiFetch(`/api/v1/sessions/${encodeURIComponent(validId)}/join`, {
    method: 'POST',
    csrfToken: resolveCsrfToken(csrfToken),
    schema: FocusMembershipActionResponseSchema,
    signal,
  });
}

export async function leaveFocusSession(
  sessionId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<FocusMembershipActionResponse> {
  const validId = UuidSchema.parse(sessionId);
  return apiFetch(`/api/v1/sessions/${encodeURIComponent(validId)}/leave`, {
    method: 'POST',
    csrfToken: resolveCsrfToken(csrfToken),
    schema: FocusMembershipActionResponseSchema,
    signal,
  });
}

export async function attachSessionResource(
  sessionId: string,
  resourceId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<ResourceLinkActionResponse> {
  const validSessionId = UuidSchema.parse(sessionId);
  const validResourceId = UuidSchema.parse(resourceId);
  return apiFetch(
    `/api/v1/sessions/${encodeURIComponent(validSessionId)}/resources`,
    {
      method: 'POST',
      body: { resourceId: validResourceId },
      csrfToken: resolveCsrfToken(csrfToken),
      schema: ResourceLinkActionResponseSchema,
      signal,
    },
  );
}

export async function detachSessionResource(
  sessionId: string,
  resourceId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<ResourceLinkActionResponse | undefined> {
  const validSessionId = UuidSchema.parse(sessionId);
  const validResourceId = UuidSchema.parse(resourceId);
  return apiFetch(
    `/api/v1/sessions/${encodeURIComponent(validSessionId)}/resources/${encodeURIComponent(validResourceId)}`,
    {
      method: 'DELETE',
      csrfToken: resolveCsrfToken(csrfToken),
      schema: z.union([ResourceLinkActionResponseSchema, z.undefined()]),
      signal,
    },
  );
}

export async function saveFocusReflection(
  sessionId: string,
  input: FocusReflectionClientInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<FocusReflectionResponse> {
  const validId = UuidSchema.parse(sessionId);
  const validated = FocusReflectionClientSchema.parse(input);
  return apiFetch(
    `/api/v1/sessions/${encodeURIComponent(validId)}/reflection`,
    {
      method: 'PUT',
      body: validated,
      csrfToken: resolveCsrfToken(csrfToken),
      schema: FocusReflectionResponseSchema,
      signal,
    },
  );
}

/**
 * Formats whole seconds as MM:SS (< 1 hour) or HH:MM:SS (>= 1 hour).
 * Clamps negative or non-finite inputs to 00:00.
 */
export function formatClockSeconds(totalSeconds: number): string {
  const clamped =
    Number.isFinite(totalSeconds) && totalSeconds > 0
      ? Math.floor(totalSeconds)
      : 0;
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;

  const pad = (value: number): string => String(value).padStart(2, '0');
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

export function formatDurationSummary(totalSeconds: number): string {
  const clamped =
    Number.isFinite(totalSeconds) && totalSeconds > 0
      ? Math.floor(totalSeconds)
      : 0;
  if (clamped < 60) {
    return `${clamped} sec`;
  }
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  if (hours === 0) {
    return `${minutes} min`;
  }
  if (minutes === 0) {
    return `${hours} hr`;
  }
  return `${hours} hr ${minutes} min`;
}

/**
 * Anchors client countdown math to the server timestamp plus monotonic elapsed time
 * from performance.now(), preventing wall-clock jumps from skewing the countdown.
 */
export function computeServerCalibratedNowMs(
  serverTimeIso: string,
  fetchedAtPerfMs: number,
  currentPerfMs: number,
): number {
  const serverMs = Date.parse(serverTimeIso);
  if (!Number.isFinite(serverMs)) {
    return Date.now();
  }
  const deltaMs =
    Number.isFinite(fetchedAtPerfMs) && Number.isFinite(currentPerfMs)
      ? Math.max(0, currentPerfMs - fetchedAtPerfMs)
      : 0;
  return serverMs + deltaMs;
}

export function computeServerCalibratedRemainingSeconds(
  snapshot: FocusTimerInput,
  serverTimeIso: string,
  fetchedAtPerfMs: number,
  currentPerfMs: number,
): number {
  const calibratedNowMs = computeServerCalibratedNowMs(
    serverTimeIso,
    fetchedAtPerfMs,
    currentPerfMs,
  );
  return computeRemainingSeconds(snapshot, calibratedNowMs);
}

export const FOCUS_STATE_LABELS: Record<FocusSessionState, string> = {
  scheduled: 'Scheduled',
  running: 'Running',
  paused: 'Paused',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const SELF_REPORT_LABELS: Record<FocusCompletionSelfReport, string> = {
  completed_goal: 'Completed goal',
  partial_progress: 'Partial progress',
  blocked: 'Blocked',
  ended_early: 'Ended early',
};

export const SELF_REPORT_DESCRIPTIONS: Record<
  FocusCompletionSelfReport,
  string
> = {
  completed_goal: 'Finished what you intended for this session.',
  partial_progress: 'Made meaningful headway; more remains for next time.',
  blocked: 'Ran into a question, missing source, or obstacle.',
  ended_early: 'Stopped before finishing the planned time.',
};

export const FOCUS_SCOPE_LABELS: Record<'personal' | 'space' | 'mission', string> = {
  personal: 'Only me',
  mission: 'Mission focus',
  space: 'Shared space',
};
