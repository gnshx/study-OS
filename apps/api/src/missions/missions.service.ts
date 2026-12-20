import { Inject, Injectable } from '@nestjs/common';
import {
  type Milestone,
  type MilestoneCreate,
  MilestoneSchema,
  type Mission,
  type MissionCreate,
  MissionSchema,
  type MissionStatus,
  MissionStatusSchema,
  type Task,
  type TaskCreate,
  type TaskProgressState,
  TaskProgressStateSchema,
  type TaskProgressUpdate,
  TaskSchema,
  z,
} from '@studyos/contracts';
import type { PoolClient } from 'pg';
import { AppError } from '../common/app-error.js';
import { DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import { getPgErrorCode } from '../me/profile-mappers.js';
import { TelemetryService } from '../safety/telemetry.service.js';

const SPACE_STAFF_ROLES = new Set(['owner', 'admin', 'moderator']);

export const MissionPatchSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(2000).optional(),
    outcome: z.string().trim().max(500).optional(),
    status: MissionStatusSchema.optional(),
    dueAt: z.string().datetime({ offset: true }).nullable().optional(),
    expectedVersion: z.number().int().min(1),
  })
  .strict();
export type MissionPatch = z.infer<typeof MissionPatchSchema>;

export interface MissionSummary extends Mission {
  totalRequiredTasks: number;
  completedRequiredTasks: number;
}

export interface TaskProgressView {
  state: TaskProgressState;
  version: number;
  completedAt: string | null;
}

export interface TaskWithProgress extends Task {
  progress: TaskProgressView;
}

export interface MilestoneWithTasks extends Milestone {
  tasks: TaskWithProgress[];
}

export interface LinkedResourceSummary {
  id: string;
  scope: 'personal' | 'space';
  spaceId: string | null;
  title: string;
  kind: 'pdf' | 'link' | 'image';
  lifecycle: string;
  currentVersionId: string | null;
}

export interface MissionDetail extends MissionSummary {
  milestones: MilestoneWithTasks[];
  resources: LinkedResourceSummary[];
}

export interface TaskProgressRecord {
  taskId: string;
  userId: string;
  state: TaskProgressState;
  completedAt: string | null;
  version: number;
  updatedAt: string;
}

interface MissionRow {
  id: string;
  scope: 'personal' | 'space';
  owner_id: string;
  space_id: string | null;
  title: string;
  description: string;
  outcome: string;
  status: MissionStatus;
  start_at: Date | string;
  due_at: Date | string | null;
  version: number;
  created_at: Date | string;
  updated_at: Date | string;
}

interface MissionSummaryRow extends MissionRow {
  total_required_tasks: number | string;
  completed_required_tasks: number | string;
}

interface MilestoneRow {
  id: string;
  mission_id: string;
  title: string;
  order_index: number;
  due_at: Date | string | null;
  required: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

interface TaskRow {
  id: string;
  milestone_id: string;
  title: string;
  description: string;
  order_index: number;
  due_at: Date | string | null;
  required: boolean;
  version: number;
  created_at: Date | string;
  updated_at: Date | string;
}

interface TaskWithProgressRow extends TaskRow {
  progress_state: string | null;
  progress_version: number | null;
  progress_completed_at: Date | string | null;
}

interface TaskProgressRow {
  task_id: string;
  user_id: string;
  state: string;
  completed_at: Date | string | null;
  version: number;
  updated_at: Date | string;
}

interface MilestoneAccessRow {
  milestone_id: string;
  mission_id: string;
  scope: 'personal' | 'space';
  owner_id: string;
  space_id: string | null;
  has_space_access: boolean;
  space_role: string | null;
}

interface TaskAccessRow {
  task_id: string;
  mission_id: string;
  scope: 'personal' | 'space';
  owner_id: string;
  space_id: string | null;
  is_active_member: boolean;
  has_space_access: boolean;
}

function toIso(value: Date | string): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    throw new AppError(500, 'INTERNAL_ERROR', 'Invalid timestamp in database');
  }
  return new Date(parsed).toISOString();
}

function toNullableIso(value: Date | string | null): string | null {
  return value === null ? null : toIso(value);
}

function mapMission(row: MissionRow): Mission {
  return MissionSchema.parse({
    id: row.id,
    scope: row.scope,
    ownerId: row.owner_id,
    spaceId: row.space_id,
    title: row.title,
    description: row.description,
    outcome: row.outcome,
    status: row.status,
    startAt: toIso(row.start_at),
    dueAt: toNullableIso(row.due_at),
    version: row.version,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
}

function mapMilestone(row: MilestoneRow): Milestone {
  return MilestoneSchema.parse({
    id: row.id,
    missionId: row.mission_id,
    title: row.title,
    orderIndex: row.order_index,
    dueAt: toNullableIso(row.due_at),
    required: row.required,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
}

function mapTask(row: TaskRow): Task {
  return TaskSchema.parse({
    id: row.id,
    milestoneId: row.milestone_id,
    title: row.title,
    description: row.description,
    orderIndex: row.order_index,
    dueAt: toNullableIso(row.due_at),
    required: row.required,
    version: row.version,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
}

function mapTaskProgress(row: TaskProgressRow): TaskProgressRecord {
  return {
    taskId: row.task_id,
    userId: row.user_id,
    state: TaskProgressStateSchema.parse(row.state),
    completedAt: toNullableIso(row.completed_at),
    version: row.version,
    updatedAt: toIso(row.updated_at),
  };
}

function assertDueAfterStart(startIso: string, dueIso: string | null): void {
  if (dueIso === null) {
    return;
  }
  const startMs = Date.parse(startIso);
  const dueMs = Date.parse(dueIso);
  if (Number.isFinite(startMs) && Number.isFinite(dueMs) && dueMs < startMs) {
    throw new AppError(400, 'VALIDATION_ERROR', 'dueAt must not be earlier than startAt');
  }
}

@Injectable()
export class MissionsService {
  public constructor(
    @Inject(DATABASE_SERVICE) private readonly database: DatabaseService,
    @Inject(TelemetryService) private readonly telemetry: TelemetryService,
  ) {}

  public async listMissions(actorId: string): Promise<{ data: MissionSummary[] }> {
    const result = await this.database.query<MissionSummaryRow>(
      `SELECT
         m.id,
         m.scope,
         m.owner_id,
         m.space_id,
         m.title,
         m.description,
         m.outcome,
         m.status,
         m.start_at,
         m.due_at,
         m.version,
         m.created_at,
         m.updated_at,
         COUNT(t.id) FILTER (WHERE t.required = true)::int AS total_required_tasks,
         COUNT(tp.task_id) FILTER (WHERE t.required = true AND tp.state = 'done')::int AS completed_required_tasks
       FROM missions m
       LEFT JOIN milestones ms ON ms.mission_id = m.id
       LEFT JOIN tasks t ON t.milestone_id = ms.id
       LEFT JOIN task_progress tp ON tp.task_id = t.id AND tp.user_id = $1
       WHERE (
         (m.scope = 'personal' AND (
           m.owner_id = $1
           OR EXISTS (
             SELECT 1 FROM mission_members mm
             WHERE mm.mission_id = m.id AND mm.user_id = $1 AND mm.status = 'active'
           )
         ))
         OR (
           m.scope = 'space'
           AND EXISTS (
             SELECT 1 FROM space_members sm
             WHERE sm.space_id = m.space_id AND sm.user_id = $1 AND sm.status = 'active'
           )
           AND (
             m.owner_id = $1
             OR EXISTS (
               SELECT 1 FROM mission_members mm
               WHERE mm.mission_id = m.id AND mm.user_id = $1 AND mm.status = 'active'
             )
           )
         )
       )
       GROUP BY m.id
       ORDER BY m.updated_at DESC, m.created_at DESC`,
      [actorId],
    );

    return {
      data: result.rows.map((row) => ({
        ...mapMission(row),
        totalRequiredTasks: Number(row.total_required_tasks),
        completedRequiredTasks: Number(row.completed_required_tasks),
      })),
    };
  }

  public async createMission(actorId: string, input: MissionCreate): Promise<Mission> {
    const startAt = input.startAt ?? new Date().toISOString();
    const dueAt = input.dueAt ?? null;
    assertDueAfterStart(startAt, dueAt);

    let mission: Mission;
    try {
      mission = await this.database.withTransaction(async (client) => {
        if (input.scope === 'space') {
          await this.assertActiveSpaceMember(client, input.spaceId!, actorId);
        }

        const inserted = await client.query<MissionRow>(
          `INSERT INTO missions (
             scope, owner_id, space_id, title, description, outcome, status, start_at, due_at, version
           ) VALUES ($1, $2, $3, $4, $5, $6, 'active', $7::timestamptz, $8::timestamptz, 1)
           RETURNING id, scope, owner_id, space_id, title, description, outcome, status,
                     start_at, due_at, version, created_at, updated_at`,
          [
            input.scope,
            actorId,
            input.spaceId,
            input.title,
            input.description,
            input.outcome,
            startAt,
            dueAt,
          ],
        );

        const missionRow = inserted.rows[0];
        if (!missionRow) {
          throw new AppError(500, 'INTERNAL_ERROR', 'Failed to create mission');
        }

        await client.query(
          `INSERT INTO mission_members (mission_id, user_id, status)
           VALUES ($1, $2, 'active')`,
          [missionRow.id, actorId],
        );

        return mapMission(missionRow);
      });
    } catch (error) {
      if (getPgErrorCode(error) === '23514') {
        throw new AppError(400, 'VALIDATION_ERROR', 'Mission date or scope constraint violated');
      }
      throw error;
    }

    await this.telemetry
      .recordEvent(actorId, 'mission_created', { scope: mission.scope })
      .catch(() => {});
    return mission;
  }

  public async joinMission(
    actorId: string,
    missionId: string,
  ): Promise<{ missionId: string; userId: string; status: 'active'; joined: true }> {
    const result = await this.database.withTransaction(async (client) => {
      const mRes = await client.query<{
        id: string;
        scope: 'personal' | 'space';
        owner_id: string;
        space_id: string | null;
        status: MissionStatus;
      }>(
        `SELECT id, scope, owner_id, space_id, status
         FROM missions
         WHERE id = $1
         FOR UPDATE`,
        [missionId],
      );
      const mission = mRes.rows[0];
      if (!mission) {
        throw new AppError(404, 'NOT_FOUND', 'Mission not found');
      }

      if (mission.scope === 'personal') {
        if (mission.owner_id !== actorId) {
          throw new AppError(404, 'NOT_FOUND', 'Mission not found');
        }
      } else {
        await this.assertActiveSpaceMember(client, mission.space_id!, actorId);
      }

      if (mission.status === 'archived') {
        throw new AppError(422, 'INVALID_STATE', 'Cannot join an archived mission');
      }

      const existingRes = await client.query<{ status: string }>(
        `SELECT status FROM mission_members WHERE mission_id = $1 AND user_id = $2 FOR UPDATE`,
        [missionId, actorId],
      );
      const alreadyActive = existingRes.rows[0]?.status === 'active';

      await client.query(
        `INSERT INTO mission_members (mission_id, user_id, status, joined_at, left_at)
         VALUES ($1, $2, 'active', now(), NULL)
         ON CONFLICT (mission_id, user_id)
         DO UPDATE SET status = 'active', left_at = NULL, updated_at = now()`,
        [missionId, actorId],
      );

      return { alreadyActive, scope: mission.scope };
    });

    if (!result.alreadyActive) {
      await this.telemetry
        .recordEvent(actorId, 'mission_joined', { scope: result.scope })
        .catch(() => {});
    }

    return {
      missionId,
      userId: actorId,
      status: 'active',
      joined: true,
    };
  }

  public async leaveMission(
    actorId: string,
    missionId: string,
  ): Promise<{ missionId: string; userId: string; status: 'left'; left: true }> {
    await this.database.withTransaction(async (client) => {
      const mRes = await client.query<{ id: string; owner_id: string }>(
        `SELECT id, owner_id FROM missions WHERE id = $1 FOR UPDATE`,
        [missionId],
      );
      const mission = mRes.rows[0];
      if (!mission) {
        throw new AppError(404, 'NOT_FOUND', 'Mission not found');
      }

      const memberRes = await client.query<{ status: string }>(
        `SELECT status FROM mission_members WHERE mission_id = $1 AND user_id = $2 FOR UPDATE`,
        [missionId, actorId],
      );
      if (!memberRes.rows[0] || memberRes.rows[0].status !== 'active') {
        throw new AppError(404, 'NOT_FOUND', 'Mission membership not found');
      }
      if (mission.owner_id === actorId) {
        throw new AppError(422, 'INVALID_STATE', 'Mission owner cannot leave their own mission');
      }

      await client.query(
        `UPDATE mission_members
         SET status = 'left', left_at = now(), updated_at = now()
         WHERE mission_id = $1 AND user_id = $2`,
        [missionId, actorId],
      );
    });

    return {
      missionId,
      userId: actorId,
      status: 'left',
      left: true,
    };
  }

  public async getMissionDetail(actorId: string, missionId: string): Promise<MissionDetail> {
    const missionRes = await this.database.query<MissionRow>(
      `SELECT m.id, m.scope, m.owner_id, m.space_id, m.title, m.description, m.outcome,
              m.status, m.start_at, m.due_at, m.version, m.created_at, m.updated_at
       FROM missions m
       WHERE m.id = $1
         AND (
           (m.scope = 'personal' AND (
             m.owner_id = $2
             OR EXISTS (
               SELECT 1 FROM mission_members mm
               WHERE mm.mission_id = m.id AND mm.user_id = $2 AND mm.status = 'active'
             )
           ))
           OR (
             m.scope = 'space'
             AND EXISTS (
               SELECT 1 FROM space_members sm
               WHERE sm.space_id = m.space_id AND sm.user_id = $2 AND sm.status = 'active'
             )
             AND (
               m.owner_id = $2
               OR EXISTS (
                 SELECT 1 FROM mission_members mm
                 WHERE mm.mission_id = m.id AND mm.user_id = $2 AND mm.status = 'active'
               )
             )
           )
         )
       LIMIT 1`,
      [missionId, actorId],
    );

    const missionRow = missionRes.rows[0];
    if (!missionRow) {
      throw new AppError(404, 'NOT_FOUND', 'Mission not found');
    }

    const milestonesRes = await this.database.query<MilestoneRow>(
      `SELECT id, mission_id, title, order_index, due_at, required, created_at, updated_at
       FROM milestones
       WHERE mission_id = $1
       ORDER BY order_index ASC, created_at ASC`,
      [missionId],
    );

    const tasksRes = await this.database.query<TaskWithProgressRow>(
      `SELECT t.id, t.milestone_id, t.title, t.description, t.order_index, t.due_at,
              t.required, t.version, t.created_at, t.updated_at,
              tp.state AS progress_state,
              tp.version AS progress_version,
              tp.completed_at AS progress_completed_at
       FROM tasks t
       JOIN milestones ms ON ms.id = t.milestone_id
       LEFT JOIN task_progress tp ON tp.task_id = t.id AND tp.user_id = $2
       WHERE ms.mission_id = $1
       ORDER BY t.order_index ASC, t.created_at ASC`,
      [missionId, actorId],
    );

    const tasksByMilestone = new Map<string, TaskWithProgress[]>();
    let totalRequiredTasks = 0;
    let completedRequiredTasks = 0;

    for (const row of tasksRes.rows) {
      const state =
        row.progress_state !== null ? TaskProgressStateSchema.parse(row.progress_state) : 'todo';
      const version = row.progress_version ?? 0;
      const completedAt = toNullableIso(row.progress_completed_at);

      if (row.required) {
        totalRequiredTasks += 1;
        if (state === 'done') {
          completedRequiredTasks += 1;
        }
      }

      const list = tasksByMilestone.get(row.milestone_id) ?? [];
      list.push({
        ...mapTask(row),
        progress: { state, version, completedAt },
      });
      tasksByMilestone.set(row.milestone_id, list);
    }

    const milestones: MilestoneWithTasks[] = milestonesRes.rows.map((ms) => ({
      ...mapMilestone(ms),
      tasks: tasksByMilestone.get(ms.id) ?? [],
    }));

    const resourcesRes = await this.database.query<{
      id: string;
      scope: 'personal' | 'space';
      space_id: string | null;
      title: string;
      kind: 'pdf' | 'link' | 'image';
      lifecycle: string;
      current_version_id: string | null;
    }>(
      `SELECT r.id, r.scope, r.space_id, r.title, r.kind, r.lifecycle, r.current_version_id
       FROM mission_resources mr
       JOIN resources r ON r.id = mr.resource_id
       WHERE mr.mission_id = $1
         AND r.deleted_at IS NULL
         AND r.lifecycle <> 'deleted'
         AND (
           (r.scope = 'personal' AND r.uploader_id = $2)
           OR (
             r.scope = 'space'
             AND EXISTS (
               SELECT 1 FROM space_members sm
               WHERE sm.space_id = r.space_id AND sm.user_id = $2 AND sm.status = 'active'
             )
           )
         )
         AND ($3 = 'personal' OR (r.scope = 'space' AND r.space_id = $4))
       ORDER BY mr.created_at ASC`,
      [missionId, actorId, missionRow.scope, missionRow.space_id],
    );

    return {
      ...mapMission(missionRow),
      totalRequiredTasks,
      completedRequiredTasks,
      milestones,
      resources: resourcesRes.rows.map((r) => ({
        id: r.id,
        scope: r.scope,
        spaceId: r.space_id,
        title: r.title,
        kind: r.kind,
        lifecycle: r.lifecycle,
        currentVersionId: r.current_version_id,
      })),
    };
  }

  public async attachMissionResource(
    actorId: string,
    missionId: string,
    resourceId: string,
  ): Promise<{ missionId: string; resource: LinkedResourceSummary }> {
    return this.database.withTransaction(async (client) => {
      const mRes = await client.query<{
        id: string;
        scope: 'personal' | 'space';
        owner_id: string;
        space_id: string | null;
        has_space_access: boolean;
        space_role: string | null;
      }>(
        `SELECT m.id, m.scope, m.owner_id, m.space_id,
                (m.scope = 'personal' OR sm.status = 'active') AS has_space_access,
                sm.role AS space_role
         FROM missions m
         LEFT JOIN space_members sm
           ON sm.space_id = m.space_id AND sm.user_id = $2 AND sm.status = 'active'
         WHERE m.id = $1
         FOR UPDATE OF m`,
        [missionId, actorId],
      );
      const mission = mRes.rows[0];
      if (!mission || !mission.has_space_access) {
        throw new AppError(404, 'NOT_FOUND', 'Mission not found');
      }
      const canEditSpaceMission =
        mission.scope === 'space' &&
        mission.space_role !== null &&
        SPACE_STAFF_ROLES.has(mission.space_role);
      if (mission.owner_id !== actorId && !canEditSpaceMission) {
        if (mission.scope === 'personal') {
          throw new AppError(404, 'NOT_FOUND', 'Mission not found');
        }
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only the mission owner or space staff can attach resources',
        );
      }

      const rRes = await client.query<{
        id: string;
        uploader_id: string;
        scope: 'personal' | 'space';
        space_id: string | null;
        title: string;
        kind: 'pdf' | 'link' | 'image';
        lifecycle: string;
        current_version_id: string | null;
        deleted_at: Date | string | null;
        is_active_space_member: boolean;
      }>(
        `SELECT r.id, r.uploader_id, r.scope, r.space_id, r.title, r.kind, r.lifecycle,
                r.current_version_id, r.deleted_at,
                (sm.status = 'active') AS is_active_space_member
         FROM resources r
         LEFT JOIN space_members sm
           ON sm.space_id = r.space_id AND sm.user_id = $2 AND sm.status = 'active'
         WHERE r.id = $1
         LIMIT 1`,
        [resourceId, actorId],
      );
      const resource = rRes.rows[0];
      if (!resource || resource.deleted_at !== null || resource.lifecycle === 'deleted') {
        throw new AppError(404, 'NOT_FOUND', 'Resource not found');
      }
      const hasResourceAccess =
        resource.scope === 'personal'
          ? resource.uploader_id === actorId
          : Boolean(resource.is_active_space_member);
      if (!hasResourceAccess) {
        throw new AppError(404, 'NOT_FOUND', 'Resource not found');
      }

      if (mission.scope === 'space') {
        if (resource.scope !== 'space' || resource.space_id !== mission.space_id) {
          throw new AppError(
            422,
            'INVALID_STATE',
            'Space missions can only link resources belonging to the same space; copy-share first',
          );
        }
      }

      await client.query(
        `INSERT INTO mission_resources (mission_id, resource_id, added_by)
         VALUES ($1, $2, $3)
         ON CONFLICT (mission_id, resource_id) DO NOTHING`,
        [missionId, resourceId, actorId],
      );

      return {
        missionId,
        resource: {
          id: resource.id,
          scope: resource.scope,
          spaceId: resource.space_id,
          title: resource.title,
          kind: resource.kind,
          lifecycle: resource.lifecycle,
          currentVersionId: resource.current_version_id,
        },
      };
    });
  }

  public async detachMissionResource(
    actorId: string,
    missionId: string,
    resourceId: string,
  ): Promise<{ ok: true; missionId: string; resourceId: string }> {
    await this.database.withTransaction(async (client) => {
      const mRes = await client.query<{
        id: string;
        scope: 'personal' | 'space';
        owner_id: string;
        has_space_access: boolean;
        space_role: string | null;
      }>(
        `SELECT m.id, m.scope, m.owner_id,
                (m.scope = 'personal' OR sm.status = 'active') AS has_space_access,
                sm.role AS space_role
         FROM missions m
         LEFT JOIN space_members sm
           ON sm.space_id = m.space_id AND sm.user_id = $2 AND sm.status = 'active'
         WHERE m.id = $1
         FOR UPDATE OF m`,
        [missionId, actorId],
      );
      const mission = mRes.rows[0];
      if (!mission || !mission.has_space_access) {
        throw new AppError(404, 'NOT_FOUND', 'Mission not found');
      }
      const canEditSpaceMission =
        mission.scope === 'space' &&
        mission.space_role !== null &&
        SPACE_STAFF_ROLES.has(mission.space_role);
      if (mission.owner_id !== actorId && !canEditSpaceMission) {
        if (mission.scope === 'personal') {
          throw new AppError(404, 'NOT_FOUND', 'Mission not found');
        }
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only the mission owner or space staff can detach resources',
        );
      }

      const delRes = await client.query(
        `DELETE FROM mission_resources WHERE mission_id = $1 AND resource_id = $2`,
        [missionId, resourceId],
      );
      if ((delRes.rowCount ?? 0) === 0) {
        throw new AppError(404, 'NOT_FOUND', 'Linked resource not found');
      }
    });

    return { ok: true, missionId, resourceId };
  }

  public async updateMission(
    actorId: string,
    missionId: string,
    input: MissionPatch,
  ): Promise<Mission> {
    try {
      return await this.database.withTransaction(async (client) => {
        const locked = await client.query<
          MissionRow & { has_space_access: boolean; space_role: string | null }
        >(
          `SELECT m.id, m.scope, m.owner_id, m.space_id, m.title, m.description, m.outcome,
                  m.status, m.start_at, m.due_at, m.version, m.created_at, m.updated_at,
                  (
                    m.scope = 'personal' OR sm.status = 'active'
                  ) AS has_space_access,
                  sm.role AS space_role
           FROM missions m
           LEFT JOIN space_members sm
             ON sm.space_id = m.space_id AND sm.user_id = $2 AND sm.status = 'active'
           WHERE m.id = $1
           FOR UPDATE OF m`,
          [missionId, actorId],
        );

        const row = locked.rows[0];
        if (!row || !row.has_space_access) {
          throw new AppError(404, 'NOT_FOUND', 'Mission not found');
        }

        const canEditSpaceMission =
          row.scope === 'space' && row.space_role !== null && SPACE_STAFF_ROLES.has(row.space_role);
        if (row.owner_id !== actorId && !canEditSpaceMission) {
          if (row.scope === 'personal') {
            throw new AppError(404, 'NOT_FOUND', 'Mission not found');
          }
          throw new AppError(
            403,
            'FORBIDDEN',
            'Only the mission owner or space staff can update this mission',
          );
        }

        if (row.version !== input.expectedVersion) {
          throw new AppError(409, 'VERSION_CONFLICT', 'Mission version conflict', {
            currentVersion: row.version,
          });
        }

        const nextTitle = input.title ?? row.title;
        const nextDescription = input.description ?? row.description;
        const nextOutcome = input.outcome ?? row.outcome;
        const nextStatus = input.status ?? row.status;
        const nextDueAt = input.dueAt !== undefined ? input.dueAt : toNullableIso(row.due_at);

        assertDueAfterStart(toIso(row.start_at), nextDueAt);

        if (nextStatus === 'completed') {
          const countsRes = await client.query<{
            total_required: number | string;
            completed_required: number | string;
          }>(
            `SELECT
               COUNT(t.id)::int AS total_required,
               COUNT(tp.task_id) FILTER (WHERE tp.state = 'done')::int AS completed_required
             FROM tasks t
             JOIN milestones ms ON ms.id = t.milestone_id
             LEFT JOIN task_progress tp ON tp.task_id = t.id AND tp.user_id = $2
             WHERE ms.mission_id = $1 AND t.required = true`,
            [missionId, row.owner_id],
          );

          const totalRequired = Number(countsRes.rows[0]?.total_required ?? 0);
          const completedRequired = Number(countsRes.rows[0]?.completed_required ?? 0);
          if (totalRequired === 0 || completedRequired < totalRequired) {
            throw new AppError(
              422,
              'INVALID_STATE',
              'Mission cannot be completed until at least one required task exists and all required tasks are done',
              {
                totalRequiredTasks: totalRequired,
                completedRequiredTasks: completedRequired,
              },
            );
          }
        }

        const updated = await client.query<MissionRow>(
          `UPDATE missions
           SET title = $2,
               description = $3,
               outcome = $4,
               status = $5,
               due_at = $6::timestamptz,
               version = version + 1,
               updated_at = now()
           WHERE id = $1
           RETURNING id, scope, owner_id, space_id, title, description, outcome, status,
                     start_at, due_at, version, created_at, updated_at`,
          [missionId, nextTitle, nextDescription, nextOutcome, nextStatus, nextDueAt],
        );

        const updatedRow = updated.rows[0];
        if (!updatedRow) {
          throw new AppError(500, 'INTERNAL_ERROR', 'Failed to update mission');
        }
        return mapMission(updatedRow);
      });
    } catch (error) {
      if (getPgErrorCode(error) === '23514') {
        throw new AppError(400, 'VALIDATION_ERROR', 'dueAt must not be earlier than startAt');
      }
      throw error;
    }
  }

  public async createMilestone(
    actorId: string,
    missionId: string,
    input: MilestoneCreate,
  ): Promise<Milestone> {
    const access = await this.database.query<{
      id: string;
      scope: 'personal' | 'space';
      owner_id: string;
      has_space_access: boolean;
      space_role: string | null;
    }>(
      `SELECT m.id, m.scope, m.owner_id,
              (
                m.scope = 'personal' OR sm.status = 'active'
              ) AS has_space_access,
              sm.role AS space_role
       FROM missions m
       LEFT JOIN space_members sm
         ON sm.space_id = m.space_id AND sm.user_id = $2 AND sm.status = 'active'
       WHERE m.id = $1
       LIMIT 1`,
      [missionId, actorId],
    );

    const mission = access.rows[0];
    if (!mission || !mission.has_space_access) {
      throw new AppError(404, 'NOT_FOUND', 'Mission not found');
    }
    const canEditSpaceMission =
      mission.scope === 'space' &&
      mission.space_role !== null &&
      SPACE_STAFF_ROLES.has(mission.space_role);
    if (mission.owner_id !== actorId && !canEditSpaceMission) {
      if (mission.scope === 'personal') {
        throw new AppError(404, 'NOT_FOUND', 'Mission not found');
      }
      throw new AppError(
        403,
        'FORBIDDEN',
        'Only the mission owner or space staff can add milestones',
      );
    }

    try {
      const inserted = await this.database.query<MilestoneRow>(
        `INSERT INTO milestones (mission_id, title, order_index, due_at, required)
         VALUES ($1, $2, $3, $4::timestamptz, $5)
         RETURNING id, mission_id, title, order_index, due_at, required, created_at, updated_at`,
        [missionId, input.title, input.orderIndex, input.dueAt ?? null, input.required],
      );
      const row = inserted.rows[0];
      if (!row) {
        throw new AppError(500, 'INTERNAL_ERROR', 'Failed to create milestone');
      }
      return mapMilestone(row);
    } catch (error) {
      if (getPgErrorCode(error) === '23505') {
        throw new AppError(
          409,
          'CONFLICT',
          'A milestone with this orderIndex already exists for this mission',
        );
      }
      throw error;
    }
  }

  public async createTask(
    actorId: string,
    milestoneId: string,
    input: TaskCreate,
  ): Promise<Task> {
    const access = await this.database.query<MilestoneAccessRow>(
      `SELECT ms.id AS milestone_id,
              m.id AS mission_id,
              m.scope,
              m.owner_id,
              m.space_id,
              (
                m.scope = 'personal' OR sm.status = 'active'
              ) AS has_space_access,
              sm.role AS space_role
       FROM milestones ms
       JOIN missions m ON m.id = ms.mission_id
       LEFT JOIN space_members sm
         ON sm.space_id = m.space_id AND sm.user_id = $2 AND sm.status = 'active'
       WHERE ms.id = $1
       LIMIT 1`,
      [milestoneId, actorId],
    );

    const row = access.rows[0];
    if (!row || !row.has_space_access) {
      throw new AppError(404, 'NOT_FOUND', 'Milestone not found');
    }
    const canEditSpaceMission =
      row.scope === 'space' && row.space_role !== null && SPACE_STAFF_ROLES.has(row.space_role);
    if (row.owner_id !== actorId && !canEditSpaceMission) {
      if (row.scope === 'personal') {
        throw new AppError(404, 'NOT_FOUND', 'Milestone not found');
      }
      throw new AppError(
        403,
        'FORBIDDEN',
        'Only the mission owner or space staff can add tasks',
      );
    }

    try {
      const inserted = await this.database.query<TaskRow>(
        `INSERT INTO tasks (milestone_id, title, description, order_index, due_at, required, version)
         VALUES ($1, $2, $3, $4, $5::timestamptz, $6, 1)
         RETURNING id, milestone_id, title, description, order_index, due_at,
                   required, version, created_at, updated_at`,
        [
          milestoneId,
          input.title,
          input.description,
          input.orderIndex,
          input.dueAt ?? null,
          input.required,
        ],
      );
      const taskRow = inserted.rows[0];
      if (!taskRow) {
        throw new AppError(500, 'INTERNAL_ERROR', 'Failed to create task');
      }
      return mapTask(taskRow);
    } catch (error) {
      if (getPgErrorCode(error) === '23505') {
        throw new AppError(
          409,
          'CONFLICT',
          'A task with this orderIndex already exists for this milestone',
        );
      }
      throw error;
    }
  }

  public async updateTaskProgress(
    actorId: string,
    taskId: string,
    input: TaskProgressUpdate,
  ): Promise<TaskProgressRecord> {
    return this.database.withTransaction(async (client) => {
      const access = await client.query<TaskAccessRow>(
        `SELECT t.id AS task_id,
                m.id AS mission_id,
                m.scope,
                m.owner_id,
                m.space_id,
                EXISTS (
                  SELECT 1 FROM mission_members mm
                  WHERE mm.mission_id = m.id AND mm.user_id = $2 AND mm.status = 'active'
                ) AS is_active_member,
                (
                  m.scope = 'personal' OR EXISTS (
                    SELECT 1 FROM space_members sm
                    WHERE sm.space_id = m.space_id AND sm.user_id = $2 AND sm.status = 'active'
                  )
                ) AS has_space_access
         FROM tasks t
         JOIN milestones ms ON ms.id = t.milestone_id
         JOIN missions m ON m.id = ms.mission_id
         WHERE t.id = $1
         LIMIT 1`,
        [taskId, actorId],
      );

      const taskAccess = access.rows[0];
      if (
        !taskAccess ||
        !taskAccess.has_space_access ||
        (taskAccess.owner_id !== actorId && !taskAccess.is_active_member)
      ) {
        throw new AppError(404, 'NOT_FOUND', 'Task not found');
      }

      if (input.expectedVersion === 0) {
        const inserted = await client.query<TaskProgressRow>(
          `INSERT INTO task_progress (task_id, user_id, state, completed_at, version)
           VALUES ($1, $2, $3, CASE WHEN $3 = 'done' THEN now() ELSE NULL END, 1)
           ON CONFLICT (task_id, user_id) DO NOTHING
           RETURNING task_id, user_id, state, completed_at, version, updated_at`,
          [taskId, actorId, input.state],
        );

        const row = inserted.rows[0];
        if (row) {
          return mapTaskProgress(row);
        }

        const existing = await client.query<{ version: number }>(
          'SELECT version FROM task_progress WHERE task_id = $1 AND user_id = $2',
          [taskId, actorId],
        );
        throw new AppError(409, 'VERSION_CONFLICT', 'Task progress already exists', {
          currentVersion: existing.rows[0]?.version ?? 0,
        });
      }

      const updated = await client.query<TaskProgressRow>(
        `UPDATE task_progress
         SET state = $3,
             completed_at = CASE WHEN $3 = 'done' THEN now() ELSE NULL END,
             version = version + 1,
             updated_at = now()
         WHERE task_id = $1 AND user_id = $2 AND version = $4
         RETURNING task_id, user_id, state, completed_at, version, updated_at`,
        [taskId, actorId, input.state, input.expectedVersion],
      );

      const row = updated.rows[0];
      if (row) {
        return mapTaskProgress(row);
      }

      const existing = await client.query<{ version: number }>(
        'SELECT version FROM task_progress WHERE task_id = $1 AND user_id = $2',
        [taskId, actorId],
      );
      throw new AppError(409, 'VERSION_CONFLICT', 'Task progress version conflict', {
        currentVersion: existing.rows[0]?.version ?? 0,
      });
    });
  }

  private async assertActiveSpaceMember(
    client: PoolClient,
    spaceId: string,
    userId: string,
  ): Promise<void> {
    const res = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM space_members
         WHERE space_id = $1 AND user_id = $2 AND status = 'active'
       ) AS exists`,
      [spaceId, userId],
    );
    if (!res.rows[0]?.exists) {
      throw new AppError(404, 'NOT_FOUND', 'Space not found');
    }
  }
}
