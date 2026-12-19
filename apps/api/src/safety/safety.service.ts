import { Inject, Injectable } from '@nestjs/common';
import {
  type AppealCreate,
  type ModerationAction,
  type ReportCreate,
  type ReportStatus,
  type ReportTargetType,
} from '@studyos/contracts';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import { toIsoString } from '../me/profile-mappers.js';
import { WsGatewayService } from '../realtime/ws-gateway.js';
import { TelemetryService } from './telemetry.service.js';

export interface ReportSummaryView {
  id: string;
  reporterId: string;
  targetType: ReportTargetType;
  targetId: string;
  reason: string;
  contextNote: string | null;
  status: ReportStatus;
  assignedTo: string | null;
  resolutionReason: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  minimalEvidence: Record<string, unknown>;
}

export interface AppealView {
  id: string;
  requesterId: string;
  actionId: string;
  explanation: string;
  state: 'pending' | 'reviewed';
  resolution: string | null;
  reviewerId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ModerationActionResult {
  actionId: string;
  reportId: string;
  actionType: string;
  status: ReportStatus;
}

function assertStaff(actor: Actor): void {
  if (actor.role !== 'moderator' && actor.role !== 'admin') {
    throw new AppError(403, 'FORBIDDEN', 'Staff moderation permission required');
  }
}

@Injectable()
export class SafetyService {
  public constructor(
    @Inject(DATABASE_SERVICE) private readonly database: DatabaseService,
    @Inject(WsGatewayService) private readonly wsGateway: WsGatewayService,
    @Inject(TelemetryService) private readonly telemetry: TelemetryService,
  ) {}

  public async createReport(
    actor: Actor,
    input: ReportCreate,
    requestId: string | undefined,
  ): Promise<{ id: string; status: ReportStatus; createdAt: string }> {
    const result = await this.database.withTransaction(async (client) => {
      const inserted = await client.query<{
        id: string;
        status: ReportStatus;
        created_at: Date | string;
      }>(
        `INSERT INTO reports (reporter_id, target_type, target_id, reason, context_note, status)
         VALUES ($1, $2, $3, $4, $5, 'open')
         RETURNING id, status, created_at`,
        [actor.userId, input.targetType, input.targetId, input.reason, input.contextNote ?? null],
      );
      const row = inserted.rows[0]!;
      await client.query(
        `INSERT INTO audit_log (actor_id, action, target_type, target_id, scope_metadata, reason, request_id)
         VALUES ($1, 'report.created', $2, $3, $4::jsonb, $5, $6)`,
        [
          actor.userId,
          input.targetType,
          input.targetId,
          JSON.stringify({ reportId: row.id }),
          input.reason,
          requestId ?? null,
        ],
      );
      return {
        id: row.id,
        status: row.status,
        createdAt: toIsoString(row.created_at),
      };
    });

    await this.telemetry.recordEvent(actor.userId, 'report_created', {
      reasonCategory: input.reason,
    });
    return result;
  }

  public async listAdminReports(
    actor: Actor,
    statusFilter?: ReportStatus,
  ): Promise<{ data: ReportSummaryView[] }> {
    assertStaff(actor);
    const params: unknown[] = [];
    const whereClause = statusFilter ? (params.push(statusFilter), `WHERE r.status = $1`) : '';

    const res = await this.database.query<{
      id: string;
      reporter_id: string;
      target_type: ReportTargetType;
      target_id: string;
      reason: string;
      context_note: string | null;
      status: ReportStatus;
      assigned_to: string | null;
      resolution_reason: string | null;
      reviewed_at: Date | string | null;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `SELECT r.id, r.reporter_id, r.target_type, r.target_id, r.reason, r.context_note,
              r.status, r.assigned_to, r.resolution_reason, r.reviewed_at,
              r.created_at, r.updated_at
       FROM reports r
       ${whereClause}
       ORDER BY r.created_at DESC
       LIMIT 100`,
      params,
    );

    const data: ReportSummaryView[] = [];
    for (const row of res.rows) {
      let minimalEvidence: Record<string, unknown> = {};
      if (row.target_type === 'message') {
        const msg = await this.database.query<{
          deleted_at: Date | string | null;
          author_id: string;
          body_text: string;
        }>(`SELECT author_id, deleted_at, left(body_text, 240) AS body_text FROM messages WHERE id = $1`, [
          row.target_id,
        ]);
        if (msg.rows[0]) {
          minimalEvidence = {
            authorId: msg.rows[0].author_id,
            deleted: msg.rows[0].deleted_at !== null,
            excerpt: msg.rows[0].deleted_at ? null : msg.rows[0].body_text,
          };
        }
      } else if (row.target_type === 'user') {
        const usr = await this.database.query<{ status: string; display_name: string | null }>(
          `SELECT u.status, p.display_name FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = $1`,
          [row.target_id],
        );
        if (usr.rows[0]) {
          minimalEvidence = {
            status: usr.rows[0].status,
            displayName: usr.rows[0].display_name,
          };
        }
      } else if (row.target_type === 'space') {
        const sp = await this.database.query<{ title: string; status: string; visibility: string }>(
          `SELECT title, status, visibility FROM spaces WHERE id = $1`,
          [row.target_id],
        );
        if (sp.rows[0]) {
          minimalEvidence = {
            title: sp.rows[0].title,
            status: sp.rows[0].status,
            visibility: sp.rows[0].visibility,
          };
        }
      }

      data.push({
        id: row.id,
        reporterId: row.reporter_id,
        targetType: row.target_type,
        targetId: row.target_id,
        reason: row.reason,
        contextNote: row.context_note,
        status: row.status,
        assignedTo: row.assigned_to,
        resolutionReason: row.resolution_reason,
        reviewedAt: row.reviewed_at ? toIsoString(row.reviewed_at) : null,
        createdAt: toIsoString(row.created_at),
        updatedAt: toIsoString(row.updated_at),
        minimalEvidence,
      });
    }

    return { data };
  }

  public async applyModerationAction(
    actor: Actor,
    reportId: string,
    input: ModerationAction,
    requestId: string | undefined,
  ): Promise<ModerationActionResult> {
    assertStaff(actor);

    const outcome = await this.database.withTransaction(async (client) => {
      const reportRes = await client.query<{
        id: string;
        target_type: ReportTargetType;
        target_id: string;
        status: ReportStatus;
      }>(
        `SELECT id, target_type, target_id, status FROM reports WHERE id = $1 FOR UPDATE`,
        [reportId],
      );
      const report = reportRes.rows[0];
      if (!report) {
        throw new AppError(404, 'NOT_FOUND', 'Report not found');
      }
      if (report.status !== 'open' && report.status !== 'in_review') {
        throw new AppError(422, 'INVALID_STATE', 'Report has already been resolved or dismissed');
      }
      if (report.target_type !== input.targetType || report.target_id !== input.targetId) {
        throw new AppError(400, 'BAD_REQUEST', 'Action target must match the reported target');
      }

      const beforeState: Record<string, unknown> = { reportStatus: report.status };
      const afterState: Record<string, unknown> = {};
      let revokeUserId: string | null = null;
      let nextStatus: ReportStatus = input.actionType === 'dismiss' ? 'dismissed' : 'resolved';

      if (input.actionType === 'ban_from_space') {
        throw new AppError(
          422,
          'INVALID_STATE',
          'ban_from_space is not supported until spaceId target is modeled',
        );
      } else if (input.actionType === 'suspend_user') {
        if (input.targetType !== 'user') {
          throw new AppError(422, 'INVALID_STATE', 'suspend_user requires a user target');
        }
        if (input.targetId === actor.userId) {
          throw new AppError(403, 'FORBIDDEN', 'You cannot suspend your own account');
        }
        const usr = await client.query<{ status: string; platform_role: string }>(
          `SELECT status, platform_role FROM users WHERE id = $1 FOR UPDATE`,
          [input.targetId],
        );
        if (!usr.rows[0]) {
          throw new AppError(404, 'NOT_FOUND', 'Target user not found');
        }
        const targetRole = usr.rows[0].platform_role;
        if (actor.role !== 'admin' && (targetRole === 'admin' || targetRole === 'moderator')) {
          throw new AppError(403, 'FORBIDDEN', 'Only admins can suspend staff accounts');
        }
        beforeState.userStatus = usr.rows[0].status;
        await client.query(`UPDATE users SET status = 'suspended', updated_at = now() WHERE id = $1`, [
          input.targetId,
        ]);
        await client.query(
          `UPDATE profiles SET discoverable = false, updated_at = now() WHERE user_id = $1`,
          [input.targetId],
        );
        afterState.userStatus = 'suspended';
        revokeUserId = input.targetId;
      } else if (input.actionType === 'remove_content') {
        if (input.targetType !== 'message') {
          throw new AppError(422, 'INVALID_STATE', 'remove_content requires a message target');
        }
        const msg = await client.query<{ deleted_at: Date | string | null }>(
          `SELECT deleted_at FROM messages WHERE id = $1 FOR UPDATE`,
          [input.targetId],
        );
        if (!msg.rows[0]) {
          throw new AppError(404, 'NOT_FOUND', 'Target message not found');
        }
        beforeState.deleted = msg.rows[0].deleted_at !== null;
        await client.query(
          `UPDATE messages SET body_text = '', deleted_at = COALESCE(deleted_at, now()), revision = revision + 1, updated_at = now()
           WHERE id = $1`,
          [input.targetId],
        );
        afterState.deleted = true;
      } else if (input.actionType === 'close_space') {
        if (input.targetType !== 'space') {
          throw new AppError(422, 'INVALID_STATE', 'close_space requires a space target');
        }
        const sp = await client.query<{ status: string }>(
          `SELECT status FROM spaces WHERE id = $1 FOR UPDATE`,
          [input.targetId],
        );
        if (!sp.rows[0]) {
          throw new AppError(404, 'NOT_FOUND', 'Target space not found');
        }
        beforeState.spaceStatus = sp.rows[0].status;
        await client.query(`UPDATE spaces SET status = 'closed', updated_at = now() WHERE id = $1`, [
          input.targetId,
        ]);
        await client.query(`UPDATE channels SET status = 'closed', updated_at = now() WHERE space_id = $1`, [
          input.targetId,
        ]);
        afterState.spaceStatus = 'closed';
      } else if (input.actionType === 'warn' && input.targetType === 'user') {
        await client.query(
          `INSERT INTO notifications (user_id, type, object_type, object_id, payload_minimal)
           VALUES ($1, 'moderation.warning', 'report', $2, $3::jsonb)`,
          [input.targetId, reportId, JSON.stringify({ reportId })],
        );
        afterState.warned = true;
      }

      afterState.reportStatus = nextStatus;

      const actionRes = await client.query<{ id: string }>(
        `INSERT INTO moderation_actions (
           moderator_id, report_id, action_type, target_type, target_id, reason,
           before_state_minimal, after_state_minimal
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)
         RETURNING id`,
        [
          actor.userId,
          reportId,
          input.actionType,
          input.targetType,
          input.targetId,
          input.reason,
          JSON.stringify(beforeState),
          JSON.stringify(afterState),
        ],
      );
      const actionId = actionRes.rows[0]!.id;

      await client.query(
        `UPDATE reports
         SET status = $2,
             assigned_to = $3,
             resolution_reason = $4,
             reviewed_at = now(),
             updated_at = now()
         WHERE id = $1`,
        [reportId, nextStatus, actor.userId, input.reason],
      );

      await client.query(
        `INSERT INTO audit_log (actor_id, action, target_type, target_id, scope_metadata, reason, request_id)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
        [
          actor.userId,
          `moderation.${input.actionType}`,
          input.targetType,
          input.targetId,
          JSON.stringify({ reportId, actionId }),
          input.reason,
          requestId ?? null,
        ],
      );

      return { actionId, nextStatus, revokeUserId };
    });

    if (outcome.revokeUserId) {
      this.wsGateway.revokeAllForUser(outcome.revokeUserId);
    }

    await this.telemetry.recordEvent(actor.userId, 'report_resolved', {
      reasonCategory: input.actionType,
    });

    return {
      actionId: outcome.actionId,
      reportId,
      actionType: input.actionType,
      status: outcome.nextStatus,
    };
  }

  public async createAppeal(
    actor: Actor,
    input: AppealCreate,
    requestId: string | undefined,
  ): Promise<AppealView> {
    return this.database.withTransaction(async (client) => {
      const actionRes = await client.query<{
        id: string;
        target_type: string;
        target_id: string;
      }>(`SELECT id, target_type, target_id FROM moderation_actions WHERE id = $1 LIMIT 1`, [
        input.actionId,
      ]);
      const action = actionRes.rows[0];
      if (!action) {
        throw new AppError(404, 'NOT_FOUND', 'Moderation action not found');
      }

      let allowed = action.target_type === 'user' && action.target_id === actor.userId;
      if (!allowed && action.target_type === 'space') {
        const sp = await client.query<{ owner_id: string }>(`SELECT owner_id FROM spaces WHERE id = $1`, [
          action.target_id,
        ]);
        allowed = sp.rows[0]?.owner_id === actor.userId;
      }
      if (!allowed && action.target_type === 'message') {
        const msg = await client.query<{ author_id: string }>(
          `SELECT author_id FROM messages WHERE id = $1`,
          [action.target_id],
        );
        allowed = msg.rows[0]?.author_id === actor.userId;
      }
      if (!allowed) {
        throw new AppError(404, 'NOT_FOUND', 'Moderation action not found');
      }

      const inserted = await client.query<{
        id: string;
        requester_id: string;
        action_id: string;
        explanation: string;
        state: 'pending' | 'reviewed';
        resolution: string | null;
        reviewer_id: string | null;
        created_at: Date | string;
        updated_at: Date | string;
      }>(
        `INSERT INTO appeals (requester_id, action_id, explanation, state)
         VALUES ($1, $2, $3, 'pending')
         RETURNING id, requester_id, action_id, explanation, state, resolution, reviewer_id, created_at, updated_at`,
        [actor.userId, input.actionId, input.explanation],
      );
      const row = inserted.rows[0]!;
      await client.query(
        `INSERT INTO audit_log (actor_id, action, target_type, target_id, scope_metadata, request_id)
         VALUES ($1, 'appeal.created', 'moderation_action', $2, $3::jsonb, $4)`,
        [actor.userId, input.actionId, JSON.stringify({ appealId: row.id }), requestId ?? null],
      );
      return {
        id: row.id,
        requesterId: row.requester_id,
        actionId: row.action_id,
        explanation: row.explanation,
        state: row.state,
        resolution: row.resolution,
        reviewerId: row.reviewer_id,
        createdAt: toIsoString(row.created_at),
        updatedAt: toIsoString(row.updated_at),
      };
    });
  }

  public async listMyAppeals(actor: Actor): Promise<{ data: AppealView[] }> {
    const res = await this.database.query<{
      id: string;
      requester_id: string;
      action_id: string;
      explanation: string;
      state: 'pending' | 'reviewed';
      resolution: string | null;
      reviewer_id: string | null;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `SELECT id, requester_id, action_id, explanation, state, resolution, reviewer_id, created_at, updated_at
       FROM appeals
       WHERE requester_id = $1
       ORDER BY created_at DESC`,
      [actor.userId],
    );
    return {
      data: res.rows.map((row) => ({
        id: row.id,
        requesterId: row.requester_id,
        actionId: row.action_id,
        explanation: row.explanation,
        state: row.state,
        resolution: row.resolution,
        reviewerId: row.reviewer_id,
        createdAt: toIsoString(row.created_at),
        updatedAt: toIsoString(row.updated_at),
      })),
    };
  }

  public async listAdminAppeals(actor: Actor): Promise<{ data: AppealView[] }> {
    assertStaff(actor);
    const res = await this.database.query<{
      id: string;
      requester_id: string;
      action_id: string;
      explanation: string;
      state: 'pending' | 'reviewed';
      resolution: string | null;
      reviewer_id: string | null;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `SELECT id, requester_id, action_id, explanation, state, resolution, reviewer_id, created_at, updated_at
       FROM appeals
       ORDER BY created_at DESC
       LIMIT 100`,
    );
    return {
      data: res.rows.map((row) => ({
        id: row.id,
        requesterId: row.requester_id,
        actionId: row.action_id,
        explanation: row.explanation,
        state: row.state,
        resolution: row.resolution,
        reviewerId: row.reviewer_id,
        createdAt: toIsoString(row.created_at),
        updatedAt: toIsoString(row.updated_at),
      })),
    };
  }

  public async reviewAppeal(
    actor: Actor,
    appealId: string,
    resolution: string,
    requestId: string | undefined,
  ): Promise<AppealView> {
    assertStaff(actor);
    return this.database.withTransaction(async (client) => {
      const existing = await client.query<{
        id: string;
        requester_id: string;
        state: 'pending' | 'reviewed';
      }>(`SELECT id, requester_id, state FROM appeals WHERE id = $1 FOR UPDATE`, [appealId]);
      const appeal = existing.rows[0];
      if (!appeal) {
        throw new AppError(404, 'NOT_FOUND', 'Appeal not found');
      }
      if (appeal.requester_id === actor.userId) {
        throw new AppError(403, 'FORBIDDEN', 'You cannot review your own appeal');
      }
      if (appeal.state !== 'pending') {
        throw new AppError(422, 'INVALID_STATE', 'Appeal has already been reviewed');
      }

      const updated = await client.query<{
        id: string;
        requester_id: string;
        action_id: string;
        explanation: string;
        state: 'pending' | 'reviewed';
        resolution: string | null;
        reviewer_id: string | null;
        created_at: Date | string;
        updated_at: Date | string;
      }>(
        `UPDATE appeals
         SET state = 'reviewed',
             resolution = $2,
             reviewer_id = $3,
             updated_at = now()
         WHERE id = $1 AND state = 'pending'
         RETURNING id, requester_id, action_id, explanation, state, resolution, reviewer_id, created_at, updated_at`,
        [appealId, resolution, actor.userId],
      );
      const row = updated.rows[0]!;
      await client.query(
        `INSERT INTO audit_log (actor_id, action, target_type, target_id, scope_metadata, reason, request_id)
         VALUES ($1, 'appeal.reviewed', 'appeal', $2, '{}'::jsonb, $3, $4)`,
        [actor.userId, appealId, resolution, requestId ?? null],
      );
      return {
        id: row.id,
        requesterId: row.requester_id,
        actionId: row.action_id,
        explanation: row.explanation,
        state: row.state,
        resolution: row.resolution,
        reviewerId: row.reviewer_id,
        createdAt: toIsoString(row.created_at),
        updatedAt: toIsoString(row.updated_at),
      };
    });
  }

  public async listMyDataRequests(actor: Actor) {
    const res = await this.database.query<{
      id: string;
      user_id: string;
      type: 'export' | 'delete';
      state: 'pending' | 'processing' | 'complete' | 'failed';
      requested_at: Date | string;
      completion_at: Date | string | null;
      expires_at: Date | string | null;
    }>(
      `SELECT id, user_id, type, state, requested_at, completion_at, expires_at
       FROM data_requests
       WHERE user_id = $1
       ORDER BY requested_at DESC
       LIMIT 20`,
      [actor.userId],
    );
    return {
      data: res.rows.map((row) => ({
        id: row.id,
        userId: row.user_id,
        type: row.type,
        state: row.state,
        requestedAt: toIsoString(row.requested_at),
        completionAt: row.completion_at ? toIsoString(row.completion_at) : null,
        expiresAt: row.expires_at ? toIsoString(row.expires_at) : null,
      })),
    };
  }

  public async buildAuthorizedExportBundle(
    actor: Actor,
    dataRequestId: string,
    requestId: string | undefined,
  ): Promise<Record<string, unknown>> {
    return this.database.withTransaction(async (client) => {
      const reqRes = await client.query<{
        id: string;
        user_id: string;
        type: string;
        state: 'pending' | 'processing' | 'complete' | 'failed';
        expires_at: Date | string | null;
      }>(
        `SELECT id, user_id, type, state, expires_at
         FROM data_requests
         WHERE id = $1
         FOR UPDATE`,
        [dataRequestId],
      );
      const dataReq = reqRes.rows[0];
      if (!dataReq || dataReq.user_id !== actor.userId || dataReq.type !== 'export') {
        throw new AppError(404, 'NOT_FOUND', 'Export request not found');
      }
      if (dataReq.expires_at !== null && new Date(dataReq.expires_at).getTime() <= Date.now()) {
        throw new AppError(422, 'INVALID_STATE', 'Export request has expired');
      }
      if (dataReq.state === 'complete') {
        throw new AppError(422, 'INVALID_STATE', 'Export bundle has already been downloaded');
      }
      if (dataReq.state === 'failed') {
        throw new AppError(422, 'INVALID_STATE', 'Export request failed');
      }

      const profileRes = await client.query(
        `SELECT display_name, university_label, field_of_study, declared_level, bio, timezone, style, discoverable
         FROM profiles WHERE user_id = $1`,
        [actor.userId],
      );
      const goalsRes = await client.query(
        `SELECT goal_type, title, intent, visibility, active, created_at
         FROM profile_goals WHERE user_id = $1`,
        [actor.userId],
      );
      const missionsRes = await client.query(
        `SELECT id, scope, title, description, outcome, status, created_at
         FROM missions WHERE owner_id = $1`,
        [actor.userId],
      );
      const notesRes = await client.query(
        `SELECT id, resource_id, page_number, body, created_at, updated_at
         FROM private_notes WHERE author_id = $1`,
        [actor.userId],
      );
      const messagesRes = await client.query(
        `SELECT id, channel_id, sequence, body_text, deleted_at, created_at
         FROM messages WHERE author_id = $1 AND deleted_at IS NULL`,
        [actor.userId],
      );
      const reflectionsRes = await client.query(
        `SELECT session_id, completion_state, self_report, reflection_private, updated_at
         FROM session_participants WHERE user_id = $1`,
        [actor.userId],
      );
      const memoryRes = await client.query(
        `SELECT key, value_json, source_ref, updated_at
         FROM buddy_memory WHERE user_id = $1`,
        [actor.userId],
      );

      await client.query(
        `UPDATE data_requests
         SET state = 'complete',
             completion_at = now(),
             expires_at = COALESCE(expires_at, now()),
             updated_at = now()
         WHERE id = $1`,
        [dataRequestId],
      );
      await client.query(
        `INSERT INTO audit_log (actor_id, action, target_type, target_id, scope_metadata, request_id)
         VALUES ($1, 'data_export.downloaded', 'data_request', $2, '{}'::jsonb, $3)`,
        [actor.userId, dataRequestId, requestId ?? null],
      );

      return {
        exportedAt: new Date().toISOString(),
        requestId: dataRequestId,
        ownerUserId: actor.userId,
        profile: profileRes.rows[0] ?? null,
        goals: goalsRes.rows,
        ownedMissions: missionsRes.rows,
        privateNotes: notesRes.rows,
        authoredMessages: messagesRes.rows,
        focusReflections: reflectionsRes.rows,
        buddyMemory: memoryRes.rows,
      };
    });
  }
}
