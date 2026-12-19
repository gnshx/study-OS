import { FocusScopeSchema, IsoDateTimeSchema, UuidSchema } from './common.js';
import { z } from './zod.js';

export const MIN_FOCUS_DURATION_SECONDS = 60;
export const MAX_FOCUS_DURATION_SECONDS = 14400;

export const FocusSessionStateSchema = z
  .enum(['scheduled', 'running', 'paused', 'completed', 'cancelled'])
  .openapi('FocusSessionState');
export type FocusSessionState = z.infer<typeof FocusSessionStateSchema>;

export const FocusCompletionSelfReportSchema = z
  .enum(['completed_goal', 'partial_progress', 'blocked', 'ended_early'])
  .openapi('FocusCompletionSelfReport');
export type FocusCompletionSelfReport = z.infer<typeof FocusCompletionSelfReportSchema>;

function hasValidFocusScope(data: {
  scope: 'personal' | 'space' | 'mission';
  spaceId: string | null;
  missionId: string | null;
}): boolean {
  if (data.scope === 'personal') {
    return data.spaceId === null && data.missionId === null;
  }
  if (data.scope === 'space') {
    return data.spaceId !== null && data.missionId === null;
  }
  // ADR-002: when scope = 'mission', spaceId is null and authz traverses missionId -> missions.space_id.
  return data.spaceId === null && data.missionId !== null;
}

export const FocusSessionSnapshotSchema = z
  .object({
    id: UuidSchema,
    state: FocusSessionStateSchema,
    durationSeconds: z
      .number()
      .int()
      .min(MIN_FOCUS_DURATION_SECONDS)
      .max(MAX_FOCUS_DURATION_SECONDS),
    accumulatedSeconds: z.number().int().min(0),
    runningSince: IsoDateTimeSchema.nullable(),
    serverTime: IsoDateTimeSchema,
    version: z.number().int().min(1),
  })
  .strict()
  .openapi('FocusSessionSnapshot');
export type FocusSessionSnapshot = z.infer<typeof FocusSessionSnapshotSchema>;

export const FocusSessionSchema = z
  .object({
    id: UuidSchema,
    creatorId: UuidSchema,
    scope: FocusScopeSchema,
    spaceId: UuidSchema.nullable(),
    missionId: UuidSchema.nullable(),
    title: z.string().trim().min(1).max(160),
    goal: z.string().trim().max(500),
    state: FocusSessionStateSchema,
    plannedStartAt: IsoDateTimeSchema,
    durationSeconds: z
      .number()
      .int()
      .min(MIN_FOCUS_DURATION_SECONDS)
      .max(MAX_FOCUS_DURATION_SECONDS),
    startedAt: IsoDateTimeSchema.nullable(),
    runningSince: IsoDateTimeSchema.nullable(),
    accumulatedSeconds: z.number().int().min(0),
    finishedAt: IsoDateTimeSchema.nullable(),
    serverTime: IsoDateTimeSchema,
    version: z.number().int().min(1),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .strict()
  .refine(hasValidFocusScope, {
    message:
      'Focus scope must match exactly one parent: none for personal, spaceId for space, missionId for mission',
    path: ['scope'],
  })
  .openapi('FocusSession');
export type FocusSession = z.infer<typeof FocusSessionSchema>;

export const FocusSessionCreateSchema = z
  .object({
    scope: FocusScopeSchema,
    spaceId: UuidSchema.nullable().default(null),
    missionId: UuidSchema.nullable().default(null),
    title: z.string().trim().min(1).max(160),
    goal: z.string().trim().max(500).default(''),
    plannedStartAt: IsoDateTimeSchema.optional(),
    durationSeconds: z
      .number()
      .int()
      .min(MIN_FOCUS_DURATION_SECONDS)
      .max(MAX_FOCUS_DURATION_SECONDS),
  })
  .strict()
  .refine(hasValidFocusScope, {
    message:
      'Focus scope must match exactly one parent: none for personal, spaceId for space, missionId for mission',
    path: ['scope'],
  })
  .openapi('FocusSessionCreate');
export type FocusSessionCreate = z.infer<typeof FocusSessionCreateSchema>;

export const FocusSessionActionSchema = z
  .object({
    action: z.enum(['start', 'pause', 'resume', 'finish', 'cancel']),
    expectedVersion: z.number().int().min(1),
  })
  .strict()
  .openapi('FocusSessionAction');
export type FocusSessionAction = z.infer<typeof FocusSessionActionSchema>;

export const FocusReflectionSchema = z
  .object({
    selfReport: FocusCompletionSelfReportSchema,
    reflectionPrivate: z.string().trim().max(4000).nullable(),
  })
  .strict()
  .openapi('FocusReflection');
export type FocusReflection = z.infer<typeof FocusReflectionSchema>;

export type FocusTimerInput = Pick<
  FocusSessionSnapshot,
  'state' | 'durationSeconds' | 'accumulatedSeconds' | 'runningSince'
>;

/**
 * Pure server/client remaining-seconds calculation (04-LLD.md §3 & §6).
 * Returns whole seconds remaining, monotonically clamped to [0, durationSeconds].
 * Terminal states (`completed`, `cancelled`) always return 0.
 */
export function computeRemainingSeconds(snapshot: FocusTimerInput, nowMs: number): number {
  if (snapshot.state === 'completed' || snapshot.state === 'cancelled') {
    return 0;
  }

  let elapsedSeconds = snapshot.accumulatedSeconds;
  if (snapshot.state === 'running' && snapshot.runningSince !== null) {
    const runningSinceMs = Date.parse(snapshot.runningSince);
    if (Number.isFinite(runningSinceMs) && Number.isFinite(nowMs)) {
      elapsedSeconds += Math.max(0, (nowMs - runningSinceMs) / 1000);
    }
  }

  return Math.max(0, Math.floor(snapshot.durationSeconds - elapsedSeconds));
}
