import {
  FocusSessionSchema,
  IsoDateTimeSchema,
  MilestoneCreateSchema,
  MissionCreateSchema,
  MissionSchema,
  MissionStatusSchema,
  PlannerQuerySchema,
  ResourceKindSchema,
  ResourceLifecycleSchema,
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

const RawTaskProgressSummarySchema = z.object({
  state: TaskProgressStateSchema,
  version: z.number().int().min(0),
  completedAt: IsoDateTimeSchema.nullable(),
});

export const TaskProgressSummarySchema = RawTaskProgressSummarySchema;
export type TaskProgressSummary = z.infer<typeof TaskProgressSummarySchema>;

const RawMissionDetailTaskSchema = z.object({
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
  myProgress: TaskProgressSummarySchema.nullable().optional(),
  progress: TaskProgressSummarySchema.nullable().optional(),
});

function normalizeMissionDetailTask(
  raw: z.infer<typeof RawMissionDetailTaskSchema>,
): MissionDetailTask {
  return {
    id: raw.id,
    milestoneId: raw.milestoneId,
    title: raw.title,
    description: raw.description,
    orderIndex: raw.orderIndex,
    dueAt: raw.dueAt,
    required: raw.required,
    version: raw.version,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    myProgress: raw.myProgress !== undefined ? raw.myProgress : (raw.progress ?? null),
  };
}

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

const RawMissionDetailMilestoneSchema = z.object({
  id: UuidSchema,
  missionId: UuidSchema,
  title: z.string().trim().min(1).max(160),
  orderIndex: z.number().int().min(0),
  dueAt: IsoDateTimeSchema.nullable(),
  required: z.boolean(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  tasks: z.array(RawMissionDetailTaskSchema),
});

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

export const LinkedResourceSummarySchema = z
  .object({
    id: UuidSchema,
    title: z.string().trim().min(1).max(200),
    kind: ResourceKindSchema,
    scope: ScopeSchema,
    spaceId: UuidSchema.nullable(),
    lifecycle: ResourceLifecycleSchema,
    currentVersionId: UuidSchema.nullable().optional(),
    versionId: UuidSchema.nullable().optional(),
    pageCount: z.number().int().min(0).nullable().optional(),
    sourceUrl: z.string().nullable().optional(),
    attachedAt: IsoDateTimeSchema.optional(),
  })
  .passthrough();
export type LinkedResourceSummary = z.infer<typeof LinkedResourceSummarySchema>;

export const MissionMembershipResponseSchema = z
  .object({
    missionId: UuidSchema.optional(),
    userId: UuidSchema.optional(),
    status: z.enum(['active', 'left']).optional(),
    joined: z.boolean().optional(),
    left: z.boolean().optional(),
    ok: z.boolean().optional(),
  })
  .passthrough();
export type MissionMembershipResponse = z.infer<
  typeof MissionMembershipResponseSchema
>;

export const ResourceLinkActionResponseSchema = z
  .object({
    ok: z.boolean().optional(),
    attached: z.boolean().optional(),
    detached: z.boolean().optional(),
    missionId: UuidSchema.optional(),
    sessionId: UuidSchema.optional(),
    resourceId: UuidSchema.optional(),
    resource: LinkedResourceSummarySchema.optional(),
  })
  .passthrough();
export type ResourceLinkActionResponse = z.infer<
  typeof ResourceLinkActionResponseSchema
>;

export function isResourceCompatibleWithScope(
  resource: { scope: 'personal' | 'space'; spaceId: string | null },
  targetScope: 'personal' | 'space',
  targetSpaceId: string | null,
): boolean {
  if (targetScope === 'space') {
    return resource.scope === 'space' && resource.spaceId === targetSpaceId;
  }
  return resource.scope === 'personal';
}

const RawMissionDetailResponseSchema = z.union([
  z.object({
    mission: MissionSchema,
    milestones: z.array(RawMissionDetailMilestoneSchema),
    resources: z.array(LinkedResourceSummarySchema).optional(),
  }),
  z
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
      totalRequiredTasks: z.number().int().min(0).optional(),
      completedRequiredTasks: z.number().int().min(0).optional(),
      milestones: z.array(RawMissionDetailMilestoneSchema),
      resources: z.array(LinkedResourceSummarySchema).optional(),
    })
    .refine(hasValidScopeParent, {
      message:
        'spaceId must be null for personal missions and required for space missions',
      path: ['spaceId'],
    }),
]);

export type MissionDetailResponse = {
  mission: Mission;
  milestones: MissionDetailMilestone[];
  resources: LinkedResourceSummary[];
};

export const MissionDetailResponseSchema =
  RawMissionDetailResponseSchema.transform((raw): MissionDetailResponse => {
    const milestones: MissionDetailMilestone[] = raw.milestones.map((ms) => ({
      id: ms.id,
      missionId: ms.missionId,
      title: ms.title,
      orderIndex: ms.orderIndex,
      dueAt: ms.dueAt,
      required: ms.required,
      createdAt: ms.createdAt,
      updatedAt: ms.updatedAt,
      tasks: ms.tasks.map(normalizeMissionDetailTask),
    }));

    if ('mission' in raw) {
      return {
        mission: raw.mission,
        milestones,
        resources: raw.resources ?? [],
      };
    }

    const mission: Mission = {
      id: raw.id,
      scope: raw.scope,
      ownerId: raw.ownerId,
      spaceId: raw.spaceId,
      title: raw.title,
      description: raw.description,
      outcome: raw.outcome,
      status: raw.status,
      startAt: raw.startAt,
      dueAt: raw.dueAt,
      version: raw.version,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    };
    return { mission, milestones, resources: raw.resources ?? [] };
  });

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

const RawPlannerTaskItemSchema = z.object({
  id: UuidSchema,
  title: z.string().trim().min(1).max(200),
  missionId: UuidSchema,
  missionTitle: z.string().trim().min(1).max(160),
  dueAt: IsoDateTimeSchema.nullable(),
  required: z.boolean(),
  myState: TaskProgressStateSchema.nullable().optional(),
  progressState: TaskProgressStateSchema.nullable().optional(),
});

export type PlannerTaskItem = {
  id: string;
  title: string;
  missionId: string;
  missionTitle: string;
  dueAt: string | null;
  required: boolean;
  myState: TaskProgressState | null;
};

export const PlannerTaskItemSchema = RawPlannerTaskItemSchema.transform(
  (row): PlannerTaskItem => ({
    id: row.id,
    title: row.title,
    missionId: row.missionId,
    missionTitle: row.missionTitle,
    dueAt: row.dueAt,
    required: row.required,
    myState: row.myState !== undefined ? row.myState : (row.progressState ?? null),
  }),
);

export const PlannerResponseSchema = z.object({
  from: IsoDateTimeSchema.optional(),
  to: IsoDateTimeSchema.optional(),
  timezone: z.string().min(1).max(64).optional(),
  serverTime: IsoDateTimeSchema.optional(),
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

export async function joinMission(
  missionId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<MissionMembershipResponse> {
  const validId = UuidSchema.parse(missionId);
  return apiFetch(`/api/v1/missions/${encodeURIComponent(validId)}/join`, {
    method: 'POST',
    csrfToken: resolveCsrfToken(csrfToken),
    schema: MissionMembershipResponseSchema,
    signal,
  });
}

export async function leaveMission(
  missionId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<MissionMembershipResponse> {
  const validId = UuidSchema.parse(missionId);
  return apiFetch(`/api/v1/missions/${encodeURIComponent(validId)}/leave`, {
    method: 'POST',
    csrfToken: resolveCsrfToken(csrfToken),
    schema: MissionMembershipResponseSchema,
    signal,
  });
}

export async function attachMissionResource(
  missionId: string,
  resourceId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<ResourceLinkActionResponse> {
  const validMissionId = UuidSchema.parse(missionId);
  const validResourceId = UuidSchema.parse(resourceId);
  return apiFetch(
    `/api/v1/missions/${encodeURIComponent(validMissionId)}/resources`,
    {
      method: 'POST',
      body: { resourceId: validResourceId },
      csrfToken: resolveCsrfToken(csrfToken),
      schema: ResourceLinkActionResponseSchema,
      signal,
    },
  );
}

export async function detachMissionResource(
  missionId: string,
  resourceId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<ResourceLinkActionResponse | undefined> {
  const validMissionId = UuidSchema.parse(missionId);
  const validResourceId = UuidSchema.parse(resourceId);
  return apiFetch(
    `/api/v1/missions/${encodeURIComponent(validMissionId)}/resources/${encodeURIComponent(validResourceId)}`,
    {
      method: 'DELETE',
      csrfToken: resolveCsrfToken(csrfToken),
      schema: z.union([ResourceLinkActionResponseSchema, z.undefined()]),
      signal,
    },
  );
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
