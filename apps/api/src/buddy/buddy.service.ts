import { Inject, Injectable } from '@nestjs/common';
import {
  type BuddyProposalStatus,
  IsoDateTimeSchema,
  UuidSchema,
  z,
} from '@studyos/contracts';
import type { PoolClient } from 'pg';
import { AppError } from '../common/app-error.js';
import { DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import { MEMORY_CONSENT_VERSION } from '../me/profile-mappers.js';

export const BuddyMemoryKeySchema = z.string().trim().min(1).max(120);

export const BuddyMemoryUpsertSchema = z
  .object({
    valueJson: z.record(z.string(), z.unknown()),
    sourceRef: z.string().trim().max(255).nullable().optional(),
    expiresAt: IsoDateTimeSchema.nullable().optional(),
  })
  .strict();
export type BuddyMemoryUpsert = z.infer<typeof BuddyMemoryUpsertSchema>;

export const BuddySuggestionRequestSchema = z
  .object({
    prompt: z.string().trim().max(1500).optional(),
  })
  .strict();
export type BuddySuggestionRequest = z.infer<typeof BuddySuggestionRequestSchema>;

const CreateFocusSessionActionSchema = z
  .object({
    scope: z.enum(['personal', 'mission']),
    missionId: UuidSchema.nullable().default(null),
    title: z.string().trim().min(1).max(160),
    goal: z.string().trim().max(500).default(''),
    durationSeconds: z.number().int().min(60).max(14400),
  })
  .strict()
  .refine(
    (data) => (data.scope === 'mission' ? data.missionId !== null : data.missionId === null),
    { message: 'missionId must match scope' },
  );

const CreateTaskActionSchema = z
  .object({
    milestoneId: UuidSchema,
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(4000).default(''),
    required: z.boolean().default(true),
    orderIndex: z.number().int().min(0).optional(),
  })
  .strict();

export interface BuddyMemoryRecord {
  key: string;
  valueJson: Record<string, unknown>;
  sourceRef: string | null;
  consentVersion: string;
  updatedAt: string;
  expiresAt: string | null;
}

export interface BuddyMemoryListResponse {
  consentEnabled: boolean;
  items: BuddyMemoryRecord[];
}

export interface BuddyProposalView {
  id: string;
  userId: string;
  actionType: string;
  inputJson: Record<string, unknown>;
  expectedVersion: number | null;
  expiresAt: string;
  status: BuddyProposalStatus;
  resultRef: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface BuddySuggestionResponse {
  suggestionText: string;
  rationale: string;
  contextUsed: {
    missionCount: number;
    openTaskCount: number;
    recentSessions: number;
    memoryEnabled: boolean;
  };
  proposal: BuddyProposalView;
}

export interface BuddyProposalConfirmResponse {
  proposal: BuddyProposalView;
  applied: true;
  idempotentReplay: boolean;
  result: Record<string, unknown>;
}

interface BuddyMemoryRow {
  key: string;
  value_json: Record<string, unknown>;
  source_ref: string | null;
  consent_version: string;
  updated_at: Date | string;
  expires_at: Date | string | null;
}

interface BuddyProposalRow {
  id: string;
  user_id: string;
  action_type: string;
  input_json: Record<string, unknown>;
  expected_version: number | null;
  expires_at: Date | string;
  status: BuddyProposalStatus;
  result_ref: Record<string, unknown> | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface OpenTaskRow {
  task_id: string;
  task_title: string;
  task_due_at: Date | string | null;
  mission_id: string;
  mission_title: string;
  mission_version: number;
}

interface ActiveMissionRow {
  id: string;
  title: string;
  version: number;
  milestone_id: string | null;
  milestone_title: string | null;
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

function mapMemoryRow(row: BuddyMemoryRow): BuddyMemoryRecord {
  return {
    key: row.key,
    valueJson:
      row.value_json !== null && typeof row.value_json === 'object' && !Array.isArray(row.value_json)
        ? row.value_json
        : {},
    sourceRef: row.source_ref,
    consentVersion: row.consent_version,
    updatedAt: toIso(row.updated_at),
    expiresAt: toNullableIso(row.expires_at),
  };
}

function mapProposalRow(row: BuddyProposalRow): BuddyProposalView {
  return {
    id: row.id,
    userId: row.user_id,
    actionType: row.action_type,
    inputJson:
      row.input_json !== null && typeof row.input_json === 'object' && !Array.isArray(row.input_json)
        ? row.input_json
        : {},
    expectedVersion: row.expected_version,
    expiresAt: toIso(row.expires_at),
    status: row.status,
    resultRef:
      row.result_ref !== null && typeof row.result_ref === 'object' && !Array.isArray(row.result_ref)
        ? row.result_ref
        : null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

@Injectable()
export class BuddyService {
  public constructor(@Inject(DATABASE_SERVICE) private readonly database: DatabaseService) {}

  public async getMemory(actorId: string): Promise<BuddyMemoryListResponse> {
    const consent = await this.getMemoryConsent(actorId);
    const res = await this.database.query<BuddyMemoryRow>(
      `SELECT key, value_json, source_ref, consent_version, updated_at, expires_at
       FROM buddy_memory
       WHERE user_id = $1
         AND (expires_at IS NULL OR expires_at > now())
       ORDER BY updated_at DESC`,
      [actorId],
    );

    return {
      consentEnabled: consent.enabled,
      items: res.rows.map(mapMemoryRow),
    };
  }

  public async upsertMemory(
    actorId: string,
    key: string,
    input: BuddyMemoryUpsert,
  ): Promise<BuddyMemoryRecord> {
    const consent = await this.getMemoryConsent(actorId);
    if (!consent.enabled) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Memory consent must be enabled before storing buddy memory',
      );
    }

    const res = await this.database.query<BuddyMemoryRow>(
      `INSERT INTO buddy_memory (
         user_id, key, value_json, source_ref, consent_version, expires_at
       ) VALUES ($1, $2, $3::jsonb, $4, $5, $6::timestamptz)
       ON CONFLICT (user_id, key)
       DO UPDATE SET
         value_json = EXCLUDED.value_json,
         source_ref = EXCLUDED.source_ref,
         consent_version = EXCLUDED.consent_version,
         expires_at = EXCLUDED.expires_at,
         updated_at = now()
       RETURNING key, value_json, source_ref, consent_version, updated_at, expires_at`,
      [
        actorId,
        key,
        JSON.stringify(input.valueJson),
        input.sourceRef ?? null,
        consent.version,
        input.expiresAt ?? null,
      ],
    );

    return mapMemoryRow(res.rows[0]!);
  }

  public async deleteMemory(
    actorId: string,
    key: string,
  ): Promise<{ key: string; deleted: boolean }> {
    // Always allowed even when memory_consent is disabled so users retain full control.
    const res = await this.database.query(
      `DELETE FROM buddy_memory
       WHERE user_id = $1 AND key = $2`,
      [actorId, key],
    );
    return { key, deleted: (res.rowCount ?? 0) > 0 };
  }

  public async createSuggestion(
    actorId: string,
    input: BuddySuggestionRequest,
  ): Promise<BuddySuggestionResponse> {
    const consent = await this.getMemoryConsent(actorId);

    const [missionsRes, openTasksRes, sessionsRes, memoryRes] = await Promise.all([
      this.database.query<ActiveMissionRow>(
        `SELECT m.id,
                m.title,
                m.version,
                (
                  SELECT ms.id FROM milestones ms
                  WHERE ms.mission_id = m.id
                  ORDER BY ms.order_index ASC, ms.created_at ASC
                  LIMIT 1
                ) AS milestone_id,
                (
                  SELECT ms.title FROM milestones ms
                  WHERE ms.mission_id = m.id
                  ORDER BY ms.order_index ASC, ms.created_at ASC
                  LIMIT 1
                ) AS milestone_title
         FROM missions m
         WHERE m.status = 'active'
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
         ORDER BY m.due_at ASC NULLS LAST, m.updated_at DESC
         LIMIT 10`,
        [actorId],
      ),
      this.database.query<OpenTaskRow>(
        `SELECT t.id AS task_id,
                t.title AS task_title,
                t.due_at AS task_due_at,
                m.id AS mission_id,
                m.title AS mission_title,
                m.version AS mission_version
         FROM tasks t
         JOIN milestones ms ON ms.id = t.milestone_id
         JOIN missions m ON m.id = ms.mission_id
         LEFT JOIN task_progress tp ON tp.task_id = t.id AND tp.user_id = $1
         WHERE m.status = 'active'
           AND t.required = true
           AND COALESCE(tp.state, 'todo') <> 'done'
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
         ORDER BY t.due_at ASC NULLS LAST, t.order_index ASC, t.created_at ASC
         LIMIT 10`,
        [actorId],
      ),
      this.database.query<{ cnt: string | number }>(
        `SELECT COUNT(*)::int AS cnt
         FROM focus_sessions fs
         WHERE fs.state = 'completed'
           AND (
             fs.creator_id = $1
             OR EXISTS (
               SELECT 1 FROM session_participants sp
               WHERE sp.session_id = fs.id AND sp.user_id = $1
             )
           )`,
        [actorId],
      ),
      consent.enabled
        ? this.database.query<{ key: string }>(
            `SELECT key FROM buddy_memory
             WHERE user_id = $1 AND (expires_at IS NULL OR expires_at > now())
             ORDER BY updated_at DESC
             LIMIT 5`,
            [actorId],
          )
        : Promise.resolve({ rows: [] as Array<{ key: string }> }),
    ]);

    const missionCount = missionsRes.rows.length;
    const openTaskCount = openTasksRes.rows.length;
    const recentSessions = Number(sessionsRes.rows[0]?.cnt ?? 0);
    const hasMemory = consent.enabled && memoryRes.rows.length > 0;
    const wantsTask =
      typeof input.prompt === 'string' &&
      /\b(add|create|new)\s+task\b/i.test(input.prompt);

    let actionType: 'create_focus_session' | 'create_task';
    let actionInput: Record<string, unknown>;
    let expectedVersion: number | null = null;
    let suggestionText: string;
    let rationale: string;

    const topTask = openTasksRes.rows[0];
    const topMissionWithMilestone = missionsRes.rows.find((m) => m.milestone_id !== null);

    if (wantsTask && topMissionWithMilestone && topMissionWithMilestone.milestone_id !== null) {
      const taskTitle = `Follow-up review: ${topMissionWithMilestone.title}`.slice(0, 200);
      actionType = 'create_task';
      actionInput = {
        milestoneId: topMissionWithMilestone.milestone_id,
        title: taskTitle,
        description: 'Suggested next-step task created by StudyBuddy Lite after confirmation.',
        required: true,
      };
      expectedVersion = topMissionWithMilestone.version;
      suggestionText = `Add a required task "${taskTitle}" to milestone "${topMissionWithMilestone.milestone_title ?? 'Milestone'}".`;
      rationale = `Based on active mission "${topMissionWithMilestone.title}"${hasMemory ? ' and your opted-in study preferences' : ''}.`;
    } else if (topTask) {
      const dueSuffix =
        topTask.task_due_at !== null
          ? ` (due ${toIso(topTask.task_due_at).slice(0, 10)})`
          : '';
      actionType = 'create_focus_session';
      actionInput = {
        scope: 'mission',
        missionId: topTask.mission_id,
        title: `Focus: ${topTask.task_title}`.slice(0, 160),
        goal: `Make concrete progress on "${topTask.task_title}" in ${topTask.mission_title}.`.slice(0, 500),
        durationSeconds: 1500,
      };
      expectedVersion = null;
      suggestionText = `Start a 25-minute focus session on "${topTask.task_title}"${dueSuffix}.`;
      rationale = `You have ${openTaskCount} incomplete required task(s) across ${missionCount} active mission(s) and ${recentSessions} completed focus session(s)${hasMemory ? ', with opted-in buddy memory available' : ''}.`;
    } else if (topMissionWithMilestone && topMissionWithMilestone.milestone_id !== null) {
      const taskTitle = `Review next milestone for ${topMissionWithMilestone.title}`.slice(0, 200);
      actionType = 'create_task';
      actionInput = {
        milestoneId: topMissionWithMilestone.milestone_id,
        title: taskTitle,
        description: 'Plan the next actionable study step.',
        required: true,
      };
      expectedVersion = topMissionWithMilestone.version;
      suggestionText = `Your active mission "${topMissionWithMilestone.title}" has no remaining required tasks. Add "${taskTitle}" to keep momentum.`;
      rationale = `Found ${missionCount} active mission(s), 0 open required tasks, and ${recentSessions} completed session(s).`;
    } else {
      actionType = 'create_focus_session';
      actionInput = {
        scope: 'personal',
        missionId: null,
        title: 'Starter Focus Session',
        goal: 'Review your study goals and outline one concrete next step.',
        durationSeconds: 1500,
      };
      expectedVersion = null;
      suggestionText = 'Schedule a 25-minute starter focus session to plan your next study goal.';
      rationale = `Found ${missionCount} active mission(s), ${openTaskCount} open required task(s), and ${recentSessions} completed session(s).`;
    }

    const inserted = await this.database.query<BuddyProposalRow>(
      `INSERT INTO buddy_proposals (
         user_id, action_type, input_json, expected_version, expires_at, status, result_ref
       ) VALUES ($1, $2, $3::jsonb, $4, now() + interval '15 minutes', 'proposed', NULL)
       RETURNING id, user_id, action_type, input_json, expected_version, expires_at,
                 status, result_ref, created_at, updated_at`,
      [actorId, actionType, JSON.stringify(actionInput), expectedVersion],
    );

    return {
      suggestionText,
      rationale,
      contextUsed: {
        missionCount,
        openTaskCount,
        recentSessions,
        memoryEnabled: consent.enabled,
      },
      proposal: mapProposalRow(inserted.rows[0]!),
    };
  }

  public async listProposals(actorId: string): Promise<{ data: BuddyProposalView[] }> {
    const res = await this.database.query<BuddyProposalRow>(
      `SELECT id, user_id, action_type, input_json, expected_version, expires_at,
              status, result_ref, created_at, updated_at
       FROM buddy_proposals
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [actorId],
    );

    return { data: res.rows.map(mapProposalRow) };
  }

  public async confirmProposal(
    actorId: string,
    proposalId: string,
  ): Promise<BuddyProposalConfirmResponse> {
    const outcome = await this.database.withTransaction(
      async (
        client,
      ): Promise<
        | { kind: 'expired' }
        | { kind: 'ok'; response: BuddyProposalConfirmResponse }
      > => {
        const locked = await client.query<BuddyProposalRow>(
          `SELECT id, user_id, action_type, input_json, expected_version, expires_at,
                  status, result_ref, created_at, updated_at
           FROM buddy_proposals
           WHERE id = $1 AND user_id = $2
           FOR UPDATE`,
          [proposalId, actorId],
        );

        const row = locked.rows[0];
        if (!row) {
          throw new AppError(404, 'NOT_FOUND', 'Proposal not found');
        }

        if (row.status === 'applied') {
          const proposal = mapProposalRow(row);
          return {
            kind: 'ok',
            response: {
              proposal,
              applied: true,
              idempotentReplay: true,
              result: proposal.resultRef ?? {},
            },
          };
        }

        if (row.status === 'rejected') {
          throw new AppError(422, 'INVALID_STATE', 'Proposal was already rejected');
        }
        if (row.status === 'expired') {
          throw new AppError(422, 'INVALID_STATE', 'Proposal has expired');
        }

        const expiresAtMs = new Date(row.expires_at).getTime();
        if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
          await client.query(
            `UPDATE buddy_proposals
             SET status = 'expired', updated_at = now()
             WHERE id = $1`,
            [proposalId],
          );
          return { kind: 'expired' };
        }

        let resultRef: Record<string, unknown>;
        if (row.action_type === 'create_focus_session') {
          resultRef = await this.executeCreateFocusSession(client, actorId, row.input_json);
        } else if (row.action_type === 'create_task') {
          resultRef = await this.executeCreateTask(
            client,
            actorId,
            row.input_json,
            row.expected_version,
          );
        } else {
          throw new AppError(422, 'INVALID_STATE', 'Unsupported proposal action type');
        }

        const updated = await client.query<BuddyProposalRow>(
          `UPDATE buddy_proposals
           SET status = 'applied', result_ref = $2::jsonb, updated_at = now()
           WHERE id = $1
           RETURNING id, user_id, action_type, input_json, expected_version, expires_at,
                     status, result_ref, created_at, updated_at`,
          [proposalId, JSON.stringify(resultRef)],
        );

        return {
          kind: 'ok',
          response: {
            proposal: mapProposalRow(updated.rows[0]!),
            applied: true,
            idempotentReplay: false,
            result: resultRef,
          },
        };
      },
    );

    if (outcome.kind === 'expired') {
      throw new AppError(422, 'INVALID_STATE', 'Proposal has expired');
    }

    return outcome.response;
  }

  public async rejectProposal(
    actorId: string,
    proposalId: string,
  ): Promise<BuddyProposalView> {
    return this.database.withTransaction(async (client) => {
      const locked = await client.query<BuddyProposalRow>(
        `SELECT id, user_id, action_type, input_json, expected_version, expires_at,
                status, result_ref, created_at, updated_at
         FROM buddy_proposals
         WHERE id = $1 AND user_id = $2
         FOR UPDATE`,
        [proposalId, actorId],
      );

      const row = locked.rows[0];
      if (!row) {
        throw new AppError(404, 'NOT_FOUND', 'Proposal not found');
      }
      if (row.status === 'rejected') {
        return mapProposalRow(row);
      }
      if (row.status === 'applied' || row.status === 'expired') {
        throw new AppError(422, 'INVALID_STATE', `Proposal cannot be rejected when ${row.status}`);
      }

      const updated = await client.query<BuddyProposalRow>(
        `UPDATE buddy_proposals
         SET status = 'rejected', updated_at = now()
         WHERE id = $1
         RETURNING id, user_id, action_type, input_json, expected_version, expires_at,
                   status, result_ref, created_at, updated_at`,
        [proposalId],
      );
      return mapProposalRow(updated.rows[0]!);
    });
  }

  private async executeCreateFocusSession(
    client: PoolClient,
    actorId: string,
    rawInput: unknown,
  ): Promise<Record<string, unknown>> {
    const parsed = CreateFocusSessionActionSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError(422, 'INVALID_STATE', 'Proposal payload is invalid');
    }
    const input = parsed.data;

    if (input.scope === 'mission') {
      const missionCheck = await client.query<{ exists: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM missions m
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
         ) AS exists`,
        [input.missionId, actorId],
      );
      if (!missionCheck.rows[0]?.exists) {
        throw new AppError(404, 'NOT_FOUND', 'Target mission not found');
      }
    }

    const nowIso = new Date().toISOString();
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO focus_sessions (
         creator_id, scope, space_id, mission_id, title, goal, state,
         planned_start_at, duration_seconds, accumulated_seconds, version
       ) VALUES ($1, $2, NULL, $3, $4, $5, 'scheduled', $6::timestamptz, $7, 0, 1)
       RETURNING id`,
      [
        actorId,
        input.scope,
        input.scope === 'mission' ? input.missionId : null,
        input.title,
        input.goal,
        nowIso,
        input.durationSeconds,
      ],
    );
    const sessionId = inserted.rows[0]!.id;

    await client.query(
      `INSERT INTO session_events (session_id, event_type, actor_id, session_version, occurred_at)
       VALUES ($1, 'created', $2, 1, $3::timestamptz)`,
      [sessionId, actorId, nowIso],
    );
    await client.query(
      `INSERT INTO session_participants (session_id, user_id, completion_state)
       VALUES ($1, $2, 'joined')`,
      [sessionId, actorId],
    );

    return { type: 'focus_session', id: sessionId };
  }

  private async executeCreateTask(
    client: PoolClient,
    actorId: string,
    rawInput: unknown,
    expectedVersion: number | null,
  ): Promise<Record<string, unknown>> {
    const parsed = CreateTaskActionSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError(422, 'INVALID_STATE', 'Proposal payload is invalid');
    }
    const input = parsed.data;

    const msCheck = await client.query<{
      milestone_id: string;
      owner_id: string;
      scope: 'personal' | 'space';
      mission_version: number;
      has_space_access: boolean;
    }>(
      `SELECT ms.id AS milestone_id,
              m.owner_id,
              m.scope,
              m.version AS mission_version,
              (
                m.scope = 'personal' OR EXISTS (
                  SELECT 1 FROM space_members sm
                  WHERE sm.space_id = m.space_id AND sm.user_id = $2 AND sm.status = 'active'
                )
              ) AS has_space_access
       FROM milestones ms
       JOIN missions m ON m.id = ms.mission_id
       WHERE ms.id = $1
       FOR UPDATE OF ms`,
      [input.milestoneId, actorId],
    );

    const ms = msCheck.rows[0];
    if (!ms || !ms.has_space_access) {
      throw new AppError(404, 'NOT_FOUND', 'Target milestone not found');
    }
    if (ms.owner_id !== actorId) {
      if (ms.scope === 'personal') {
        throw new AppError(404, 'NOT_FOUND', 'Target milestone not found');
      }
      throw new AppError(403, 'FORBIDDEN', 'Only the mission owner can add tasks');
    }
    if (expectedVersion !== null && ms.mission_version !== expectedVersion) {
      throw new AppError(409, 'VERSION_CONFLICT', 'Target mission changed since proposal was created', {
        currentVersion: ms.mission_version,
      });
    }

    const orderRes = await client.query<{ next_index: string | number; taken: boolean }>(
      `SELECT COALESCE(MAX(order_index) + 1, 0)::int AS next_index,
              EXISTS (
                SELECT 1 FROM tasks WHERE milestone_id = $1 AND order_index = $2
              ) AS taken
       FROM tasks
       WHERE milestone_id = $1`,
      [input.milestoneId, input.orderIndex ?? -1],
    );
    const nextIndex =
      input.orderIndex !== undefined && !orderRes.rows[0]?.taken
        ? input.orderIndex
        : Number(orderRes.rows[0]?.next_index ?? 0);

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO tasks (milestone_id, title, description, order_index, required, version)
       VALUES ($1, $2, $3, $4, $5, 1)
       RETURNING id`,
      [input.milestoneId, input.title, input.description, nextIndex, input.required],
    );

    return {
      type: 'task',
      id: inserted.rows[0]!.id,
      milestoneId: input.milestoneId,
    };
  }

  private async getMemoryConsent(
    actorId: string,
  ): Promise<{ enabled: boolean; version: string }> {
    const res = await this.database.query<{
      memory_consent: boolean;
      memory_consent_version: string | null;
    }>(
      `SELECT memory_consent, memory_consent_version
       FROM preferences
       WHERE user_id = $1
       LIMIT 1`,
      [actorId],
    );
    const row = res.rows[0];
    return {
      enabled: Boolean(row?.memory_consent),
      version: row?.memory_consent_version ?? MEMORY_CONSENT_VERSION,
    };
  }
}
