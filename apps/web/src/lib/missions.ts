import {
  FocusSessionSchema,
  IsoDateTimeSchema,
  MilestoneCreateSchema,
  MissionCreateSchema,
  MissionSchema,
  MissionStatusSchema,
  PlannerQuerySchema,
  ScopeSchema,
  TaskCreateSchema,
  TaskProgressStateSchema,
  TaskProgressUpdateSchema,
  UuidSchema,
  type FocusSession,
  type Milestone,
  type MilestoneCreate,
  type Mission,
  type MissionCreate,
  type MissionStatus,
  type PlannerQuery,
  type Task,
  type TaskCreate,
  type TaskProgressState,
  type TaskProgressUpdate,
} from '@studyos/contracts';
import { z } from 'zod';
import { apiFetch } from './api-client';
import { getSessionCsrfToken } from './session';

export const MISSIONS_QUERY_KEYS = {
  all: ['missions'] as const,
  list: ['missions', 'list'] as const,
  detail: (missionId: string) => ['missions', 'detail', missionId] as const,
  planner: (from: string, to: string, timezone: string) =>
    ['planner', from, to, timezone] as const,
};

function hasValidScopeParent(data: {
  scope: 'personal' | 'space';
  spaceId: string | null;
}): boolean {
  return data.scope === 'personal' ? data.spaceId === null : data.spaceId !== null;
}

export const MissionSummarySchema = z
  .object({
    id: UuidSchema,
    scope: ScopeSchema,
    ownerId: UuidSchema,
    spaceId: UuidSchema.nullable(),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().max(2000),
    outcome: z.string().trim().max(500),
    status: MissionStatusSchema,
    startAt: IsoDateTimeSchema.nullable(),
    dueAt: IsoDateTimeSchema.nullable(),
    version: z.number().int().min(1),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
    totalRequiredTasks: z.number().int().min(0),
    completedRequiredTasks: z.number().int().min(0),
  })
  .refine(hasValidScopeParent, {
    message:
      'spaceId must be null for personal missions and required for space missions',
    path: ['spaceId'],
  });
export type MissionSummary = z.infer<typeof MissionSummarySchema>;

// Compile-time check ensuring MissionSummary stays compatible with @studyos/contracts Mission.
export type _MissionSummaryExtendsMission = MissionSummary extends Mission ? true : never;

export const MissionListResponseSchema = z.object({
  data: z.array(MissionSummarySchema),
});
export type MissionListResponse = z.infer<typeof MissionListResponseSchema>;

export const TaskProgressSummarySchema = z.object({
  state: TaskProgressStateSchema,
  version: z.number().int().min(0),
  completedAt: IsoDateTimeSchema.nullable(),
});
export type TaskProgressSummary = z.infer<typeof TaskProgressSummarySchema>;

export const MissionDetailTaskSchema = z.object({
  id: UuidSchema,
  milestoneId: UuidSchema,
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000),
  orderIndex: z.number().int().min(0),
  dueAt: IsoDateTimeSchema.nullable(),
  required: z.boolean(),
  version: z.number().int().min(1),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  myProgress: TaskProgressSummarySchema.nullable(),
});
export type MissionDetailTask = z.infer<typeof MissionDetailTaskSchema>;
export type _MissionDetailTaskExtendsTask = MissionDetailTask extends Task ? true : never;

export const MissionDetailMilestoneSchema = z.object({
  id: UuidSchema,
  missionId: UuidSchema,
  title: z.string().trim().min(1).max(160),
  orderIndex: z.number().int().min(0),
  dueAt: IsoDateTimeSchema.nullable(),
  required: z.boolean(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  tasks: z.array(MissionDetailTaskSchema),
});
export type MissionDetailMilestone = z.infer<typeof MissionDetailMilestoneSchema>;
export type _MissionDetailMilestoneExtendsMilestone =
  MissionDetailMilestone extends Milestone ? true : never;

export const MissionDetailResponseSchema = z.object({
  mission: MissionSchema,
  milestones: z.array(MissionDetailMilestoneSchema),
});
export type MissionDetailResponse = z.infer<typeof MissionDetailResponseSchema>;

export const MissionPatchInputSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(2000).optional(),
    outcome: z.string().trim().max(500).optional(),
    status: MissionStatusSchema.optional(),
    dueAt: IsoDateTimeSchema.nullable().optional(),
    expectedVersion: z.number().int().min(1),
  })
  .strict();
export type MissionPatchInput = z.infer<typeof MissionPatchInputSchema>;

export const TaskProgressUpdateResponseSchema = z.object({
  taskId: UuidSchema,
  state: TaskProgressStateSchema,
  version: z.number().int().min(1),
  completedAt: IsoDateTimeSchema.nullable(),
});
export type TaskProgressUpdateResponse = z.infer<
  typeof TaskProgressUpdateResponseSchema
>;

export const MilestoneResponseSchema = z.object({
  id: UuidSchema,
  missionId: UuidSchema,
  title: z.string().trim().min(1).max(160),
  orderIndex: z.number().int().min(0),
  dueAt: IsoDateTimeSchema.nullable(),
  required: z.boolean(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});

export const TaskResponseSchema = z.object({
  id: UuidSchema,
  milestoneId: UuidSchema,
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000),
  orderIndex: z.number().int().min(0),
  dueAt: IsoDateTimeSchema.nullable(),
  required: z.boolean(),
  version: z.number().int().min(1),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});

export const PlannerTaskItemSchema = z.object({
  id: UuidSchema,
  title: z.string().trim().min(1).max(200),
  missionId: UuidSchema,
  missionTitle: z.string().trim().min(1).max(160),
  dueAt: IsoDateTimeSchema.nullable(),
  required: z.boolean(),
  myState: TaskProgressStateSchema.nullable(),
});
export type PlannerTaskItem = z.infer<typeof PlannerTaskItemSchema>;

export const PlannerResponseSchema = z.object({
  tasks: z.array(PlannerTaskItemSchema),
  sessions: z.array(FocusSessionSchema),
});
export type PlannerResponse = z.infer<typeof PlannerResponseSchema>;
export type PlannerFocusSession = FocusSession;

function resolveCsrfToken(explicit?: string): string | undefined {
  return explicit ?? getSessionCsrfToken();
}

export async function listMissions(
  signal?: AbortSignal,
): Promise<MissionListResponse> {
  return apiFetch('/api/v1/missions', {
    schema: MissionListResponseSchema,
    signal,
  });
}

export async function createMission(
  input: MissionCreate,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<Mission> {
  const validated = MissionCreateSchema.parse(input);
  return apiFetch('/api/v1/missions', {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: MissionSchema,
    signal,
  });
}

export async function getMissionDetail(
  missionId: string,
  signal?: AbortSignal,
): Promise<MissionDetailResponse> {
  const validId = UuidSchema.parse(missionId);
  return apiFetch(`/api/v1/missions/${encodeURIComponent(validId)}`, {
    schema: MissionDetailResponseSchema,
    signal,
  });
}

export async function updateMission(
  missionId: string,
  input: MissionPatchInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<Mission> {
  const validId = UuidSchema.parse(missionId);
  const validated = MissionPatchInputSchema.parse(input);
  return apiFetch(`/api/v1/missions/${encodeURIComponent(validId)}`, {
    method: 'PATCH',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: MissionSchema,
    signal,
  });
}

export async function createMilestone(
  missionId: string,
  input: MilestoneCreate,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<Milestone> {
  const validId = UuidSchema.parse(missionId);
  const validated = MilestoneCreateSchema.parse(input);
  return apiFetch(
    `/api/v1/missions/${encodeURIComponent(validId)}/milestones`,
    {
      method: 'POST',
      body: validated,
      csrfToken: resolveCsrfToken(csrfToken),
      schema: MilestoneResponseSchema,
      signal,
    },
  );
}

export async function createTask(
  milestoneId: string,
  input: TaskCreate,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<Task> {
  const validId = UuidSchema.parse(milestoneId);
  const validated = TaskCreateSchema.parse(input);
  return apiFetch(`/api/v1/milestones/${encodeURIComponent(validId)}/tasks`, {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: TaskResponseSchema,
    signal,
  });
}

export async function updateTaskProgress(
  taskId: string,
  input: TaskProgressUpdate,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<TaskProgressUpdateResponse> {
  const validId = UuidSchema.parse(taskId);
  const validated = TaskProgressUpdateSchema.parse(input);
  return apiFetch(`/api/v1/tasks/${encodeURIComponent(validId)}/progress`, {
    method: 'PUT',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: TaskProgressUpdateResponseSchema,
    signal,
  });
}

export async function getPlanner(
  query: PlannerQuery,
  signal?: AbortSignal,
): Promise<PlannerResponse> {
  const validated = PlannerQuerySchema.parse(query);
  const search = new URLSearchParams({
    from: validated.from,
    to: validated.to,
    timezone: validated.timezone,
  });
  return apiFetch(`/api/v1/planner?${search.toString()}`, {
    schema: PlannerResponseSchema,
    signal,
  });
}

export const MISSION_STATUS_LABELS: Record<MissionStatus, string> = {
  draft: 'Draft',
  active: 'Active',
  completed: 'Completed',
  archived: 'Archived',
};

export const TASK_STATE_LABELS: Record<TaskProgressState, string> = {
  todo: 'To do',
  in_progress: 'In progress',
  done: 'Done',
};

export const NEXT_TASK_STATE: Record<TaskProgressState, TaskProgressState> = {
  todo: 'in_progress',
  in_progress: 'done',
  done: 'todo',
};

export function computeProgressPercent(completed: number, total: number): number {
  if (!Number.isFinite(completed) || !Number.isFinite(total) || total <= 0) {
    return 0;
  }
  const ratio = Math.min(1, Math.max(0, completed / total));
  return Math.round(ratio * 100);
}

export function formatShortDate(
  isoDate: string | null | undefined,
  timezone?: string,
): string {
  if (!isoDate) {
    return 'No due date';
  }
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) {
    return 'Invalid date';
  }
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(parsed);
  } catch {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(parsed);
  }
}

export function localDateTimeToIso(localValue: string): string | null {
  const trimmed = localValue.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed.toISOString();
}

export function isoToLocalDateTimeInput(isoDate: string | null | undefined): string {
  if (!isoDate) {
    return '';
  }
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) {
    return '';
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}T${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
}
