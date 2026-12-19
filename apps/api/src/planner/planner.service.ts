import { Inject, Injectable } from '@nestjs/common';
import {
  type FocusSession,
  type FocusSessionState,
  type PlannerQuery,
  type TaskProgressState,
  TaskProgressStateSchema,
} from '@studyos/contracts';
import { AppError } from '../common/app-error.js';
import { DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import { computeExpiredTransition } from '../focus/focus-state.js';
import { FocusService, mapFocusSessionRow } from '../focus/focus.service.js';

export interface PlannerTaskItem {
  id: string;
  milestoneId: string;
  missionId: string;
  missionTitle: string;
  milestoneTitle: string;
  title: string;
  description: string;
  orderIndex: number;
  dueAt: string;
  required: boolean;
  progressState: TaskProgressState;
  progressVersion: number;
  completedAt: string | null;
}

export interface PlannerResponse {
  from: string;
  to: string;
  timezone: string;
  serverTime: string;
  tasks: PlannerTaskItem[];
  sessions: FocusSession[];
}

interface PlannerTaskRow {
  id: string;
  milestone_id: string;
  mission_id: string;
  mission_title: string;
  milestone_title: string;
  title: string;
  description: string;
  order_index: number;
  due_at: Date | string;
  required: boolean;
  progress_state: string | null;
  progress_version: number | null;
  progress_completed_at: Date | string | null;
}

interface PlannerSessionRow {
  id: string;
  creator_id: string;
  scope: 'personal' | 'space' | 'mission';
  space_id: string | null;
  mission_id: string | null;
  title: string;
  goal: string;
  state: FocusSessionState;
  planned_start_at: Date | string;
  duration_seconds: number;
  started_at: Date | string | null;
  running_since: Date | string | null;
  accumulated_seconds: number;
  finished_at: Date | string | null;
  version: number;
  created_at: Date | string;
  updated_at: Date | string;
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

export function assertValidIanaTimezone(timezone: string): void {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid IANA timezone', { timezone });
  }
}

const MAX_PLANNER_RANGE_MS = 93 * 24 * 60 * 60 * 1000;
const PLANNER_QUERY_LIMIT = 200;

@Injectable()
export class PlannerService {
  public constructor(
    @Inject(DATABASE_SERVICE) private readonly database: DatabaseService,
    @Inject(FocusService) private readonly focusService: FocusService,
  ) {}

  public async getPlanner(actorId: string, query: PlannerQuery): Promise<PlannerResponse> {
    assertValidIanaTimezone(query.timezone);
    const fromMs = Date.parse(query.from);
    const toMs = Date.parse(query.to);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs < fromMs) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid planner date range');
    }
    if (toMs - fromMs > MAX_PLANNER_RANGE_MS) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Planner date range cannot exceed 93 days');
    }
    const nowMs = Date.now();
    const serverTime = new Date(nowMs).toISOString();

    const tasksRes = await this.database.query<PlannerTaskRow>(
      `SELECT t.id,
              t.milestone_id,
              m.id AS mission_id,
              m.title AS mission_title,
              ms.title AS milestone_title,
              t.title,
              t.description,
              t.order_index,
              t.due_at,
              t.required,
              tp.state AS progress_state,
              tp.version AS progress_version,
              tp.completed_at AS progress_completed_at
       FROM tasks t
       JOIN milestones ms ON ms.id = t.milestone_id
       JOIN missions m ON m.id = ms.mission_id
       LEFT JOIN task_progress tp ON tp.task_id = t.id AND tp.user_id = $1
       WHERE m.status = 'active'
         AND t.due_at IS NOT NULL
         AND t.due_at >= $2::timestamptz
         AND t.due_at <= $3::timestamptz
         AND (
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
       ORDER BY t.due_at ASC, t.order_index ASC
       LIMIT ${PLANNER_QUERY_LIMIT}`,
      [actorId, query.from, query.to],
    );

    const sessionsRes = await this.database.query<PlannerSessionRow>(
      `SELECT fs.id, fs.creator_id, fs.scope, fs.space_id, fs.mission_id, fs.title, fs.goal,
              fs.state, fs.planned_start_at, fs.duration_seconds, fs.started_at, fs.running_since,
              fs.accumulated_seconds, fs.finished_at, fs.version, fs.created_at, fs.updated_at
       FROM focus_sessions fs
       WHERE fs.planned_start_at >= $2::timestamptz
         AND fs.planned_start_at <= $3::timestamptz
         AND (
           fs.creator_id = $1
           OR EXISTS (
             SELECT 1 FROM session_participants sp
             WHERE sp.session_id = fs.id AND sp.user_id = $1
           )
         )
         AND (
           fs.scope = 'personal'
           OR (
             fs.scope = 'space'
             AND fs.space_id IS NOT NULL
             AND EXISTS (
               SELECT 1 FROM space_members sm
               WHERE sm.space_id = fs.space_id AND sm.user_id = $1 AND sm.status = 'active'
             )
           )
           OR (
             fs.scope = 'mission'
             AND fs.mission_id IS NOT NULL
             AND EXISTS (
               SELECT 1 FROM missions m
               WHERE m.id = fs.mission_id
                 AND (
                   (m.scope = 'personal' AND (
                     m.owner_id = $1 OR EXISTS (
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
                       m.owner_id = $1 OR EXISTS (
                         SELECT 1 FROM mission_members mm
                         WHERE mm.mission_id = m.id AND mm.user_id = $1 AND mm.status = 'active'
                       )
                     )
                   )
                 )
             )
           )
         )
       ORDER BY fs.planned_start_at ASC, fs.created_at ASC
       LIMIT ${PLANNER_QUERY_LIMIT}`,
      [actorId, query.from, query.to],
    );

    const sessions: FocusSession[] = [];
    for (const row of sessionsRes.rows) {
      const expired = computeExpiredTransition(
        {
          state: row.state,
          durationSeconds: row.duration_seconds,
          accumulatedSeconds: row.accumulated_seconds,
          startedAt: toNullableIso(row.started_at),
          runningSince: toNullableIso(row.running_since),
          finishedAt: toNullableIso(row.finished_at),
          version: row.version,
        },
        nowMs,
      );
      if (expired !== null) {
        const reconciled = await this.focusService.reconcileSessionById(row.id, nowMs);
        sessions.push(mapFocusSessionRow(reconciled ?? row, serverTime));
      } else {
        sessions.push(mapFocusSessionRow(row, serverTime));
      }
    }

    const tasks: PlannerTaskItem[] = tasksRes.rows.map((row) => ({
      id: row.id,
      milestoneId: row.milestone_id,
      missionId: row.mission_id,
      missionTitle: row.mission_title,
      milestoneTitle: row.milestone_title,
      title: row.title,
      description: row.description,
      orderIndex: row.order_index,
      dueAt: toIso(row.due_at),
      required: row.required,
      progressState:
        row.progress_state !== null ? TaskProgressStateSchema.parse(row.progress_state) : 'todo',
      progressVersion: row.progress_version ?? 0,
      completedAt: toNullableIso(row.progress_completed_at),
    }));

    return {
      from: query.from,
      to: query.to,
      timezone: query.timezone,
      serverTime,
      tasks,
      sessions,
    };
  }
}
