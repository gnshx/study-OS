import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  type FocusCompletionSelfReport,
  FocusCompletionSelfReportSchema,
  type FocusSession,
  type FocusSessionAction,
  type FocusSessionCreate,
  FocusSessionSchema,
  type FocusSessionState,
  z,
} from '@studyos/contracts';
import type { PoolClient } from 'pg';
import { AppError } from '../common/app-error.js';
import { DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import { WsGatewayService } from '../realtime/ws-gateway.js';
import { TelemetryService } from '../safety/telemetry.service.js';
import {
  applyFocusAction,
  computeExpiredTransition,
  type FocusStateSnapshot,
  fromDbSelfReport,
  toDbSelfReport,
} from './focus-state.js';

export const MAX_REFLECTION_PRIVATE_LENGTH = 2000;

export const FocusReflectionApiSchema = z
  .object({
    selfReport: FocusCompletionSelfReportSchema,
    reflectionPrivate: z.string().trim().max(MAX_REFLECTION_PRIVATE_LENGTH).nullable(),
  })
  .strict();
export type FocusReflectionApiInput = z.infer<typeof FocusReflectionApiSchema>;

export interface FocusParticipantView {
  sessionId: string;
  userId: string;
  completionState: 'joined' | 'left' | 'reflected';
  selfReport: FocusCompletionSelfReport | null;
  reflectionPrivate: string | null;
  joinedAt: string;
  leftAt: string | null;
  updatedAt: string;
}

export interface SessionLinkedResourceSummary {
  id: string;
  scope: 'personal' | 'space';
  spaceId: string | null;
  title: string;
  kind: 'pdf' | 'link' | 'image';
  lifecycle: string;
  currentVersionId: string | null;
}

export interface FocusSessionDetail extends FocusSession {
  participant: FocusParticipantView | null;
  resources: SessionLinkedResourceSummary[];
}

interface FocusSessionRow {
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

interface FocusParticipantRow {
  session_id: string;
  user_id: string;
  completion_state: 'joined' | 'left' | 'reflected';
  self_report: string | null;
  reflection_private: string | null;
  joined_at: Date | string;
  left_at: Date | string | null;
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

function toSnapshot(row: FocusSessionRow): FocusStateSnapshot {
  return {
    state: row.state,
    durationSeconds: row.duration_seconds,
    accumulatedSeconds: row.accumulated_seconds,
    startedAt: toNullableIso(row.started_at),
    runningSince: toNullableIso(row.running_since),
    finishedAt: toNullableIso(row.finished_at),
    version: row.version,
  };
}

function outboxScopeForSession(row: Pick<FocusSessionRow, 'scope' | 'creator_id' | 'space_id' | 'mission_id'>): string {
  if (row.scope === 'space' && row.space_id !== null) {
    return `space:${row.space_id}`;
  }
  if (row.scope === 'mission' && row.mission_id !== null) {
    return `mission:${row.mission_id}`;
  }
  return `personal:${row.creator_id}`;
}

export function mapFocusSessionRow(row: FocusSessionRow, serverTime: string): FocusSession {
  return FocusSessionSchema.parse({
    id: row.id,
    creatorId: row.creator_id,
    scope: row.scope,
    spaceId: row.space_id,
    missionId: row.mission_id,
    title: row.title,
    goal: row.goal,
    state: row.state,
    plannedStartAt: toIso(row.planned_start_at),
    durationSeconds: row.duration_seconds,
    startedAt: toNullableIso(row.started_at),
    runningSince: toNullableIso(row.running_since),
    accumulatedSeconds: row.accumulated_seconds,
    finishedAt: toNullableIso(row.finished_at),
    serverTime,
    version: row.version,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
}

function mapParticipantRow(row: FocusParticipantRow): FocusParticipantView {
  return {
    sessionId: row.session_id,
    userId: row.user_id,
    completionState: row.completion_state,
    selfReport: row.self_report !== null ? fromDbSelfReport(row.self_report) : null,
    reflectionPrivate: row.reflection_private,
    joinedAt: toIso(row.joined_at),
    leftAt: toNullableIso(row.left_at),
    updatedAt: toIso(row.updated_at),
  };
}

@Injectable()
export class FocusService {
  public constructor(
    @Inject(DATABASE_SERVICE) private readonly database: DatabaseService,
    @Inject(WsGatewayService) private readonly wsGateway: WsGatewayService,
    @Inject(TelemetryService) private readonly telemetry: TelemetryService,
  ) {}

  private broadcastSessionUpdated(
    row: Pick<FocusSessionRow, 'id' | 'state' | 'version'>,
    eventType: string,
    occurredAt: string,
  ): void {
    this.wsGateway.broadcastEvent({
      type: 'session.updated',
      eventId: randomUUID(),
      scope: { kind: 'session', id: row.id },
      version: row.version,
      occurredAt,
      payload: {
        sessionId: row.id,
        state: row.state,
        version: row.version,
        eventType,
      },
    });
  }

  public async listSessions(
    actorId: string,
    stateFilter?: FocusSessionState,
  ): Promise<{ data: FocusSession[]; serverTime: string }> {
    const nowMs = Date.now();
    const serverTime = new Date(nowMs).toISOString();

    const initialRes = await this.database.query<FocusSessionRow>(
      `SELECT fs.id, fs.creator_id, fs.scope, fs.space_id, fs.mission_id, fs.title, fs.goal,
              fs.state, fs.planned_start_at, fs.duration_seconds, fs.started_at, fs.running_since,
              fs.accumulated_seconds, fs.finished_at, fs.version, fs.created_at, fs.updated_at
       FROM focus_sessions fs
       WHERE (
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
       ORDER BY fs.planned_start_at DESC, fs.created_at DESC`,
      [actorId],
    );

    const reconciledRows: FocusSessionRow[] = [];
    for (const row of initialRes.rows) {
      if (computeExpiredTransition(toSnapshot(row), nowMs) !== null) {
        const reconciled = await this.reconcileSessionById(row.id, nowMs);
        reconciledRows.push(reconciled ?? row);
      } else {
        reconciledRows.push(row);
      }
    }

    const filtered =
      stateFilter !== undefined
        ? reconciledRows.filter((row) => row.state === stateFilter)
        : reconciledRows;

    return {
      data: filtered.map((row) => mapFocusSessionRow(row, serverTime)),
      serverTime,
    };
  }

  public async createSession(actorId: string, input: FocusSessionCreate): Promise<FocusSession> {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const plannedStartAt = input.plannedStartAt ?? nowIso;

    return this.database.withTransaction(async (client) => {
      if (input.scope === 'mission') {
        await this.assertMissionAccess(client, input.missionId!, actorId);
      } else if (input.scope === 'space') {
        await this.assertActiveSpaceMember(client, input.spaceId!, actorId);
      }

      const inserted = await client.query<FocusSessionRow>(
        `INSERT INTO focus_sessions (
           creator_id, scope, space_id, mission_id, title, goal, state,
           planned_start_at, duration_seconds, accumulated_seconds, version
         ) VALUES ($1, $2, $3, $4, $5, $6, 'scheduled', $7::timestamptz, $8, 0, 1)
         RETURNING id, creator_id, scope, space_id, mission_id, title, goal, state,
                   planned_start_at, duration_seconds, started_at, running_since,
                   accumulated_seconds, finished_at, version, created_at, updated_at`,
        [
          actorId,
          input.scope,
          input.spaceId,
          input.missionId,
          input.title,
          input.goal,
          plannedStartAt,
          input.durationSeconds,
        ],
      );

      const sessionRow = inserted.rows[0];
      if (!sessionRow) {
        throw new AppError(500, 'INTERNAL_ERROR', 'Failed to create focus session');
      }

      await client.query(
        `INSERT INTO session_events (session_id, event_type, actor_id, session_version, occurred_at)
         VALUES ($1, 'created', $2, 1, $3::timestamptz)`,
        [sessionRow.id, actorId, nowIso],
      );

      await client.query(
        `INSERT INTO session_participants (session_id, user_id, completion_state)
         VALUES ($1, $2, 'joined')`,
        [sessionRow.id, actorId],
      );

      return mapFocusSessionRow(sessionRow, nowIso);
    });
  }

  public async getSessionDetail(actorId: string, sessionId: string): Promise<FocusSessionDetail> {
    const nowMs = Date.now();
    const serverTime = new Date(nowMs).toISOString();

    return this.database.withTransaction(async (client) => {
      const locked = await client.query<
        FocusSessionRow & { is_participant: boolean; has_scope_access: boolean }
      >(
        `SELECT fs.id, fs.creator_id, fs.scope, fs.space_id, fs.mission_id, fs.title, fs.goal,
                fs.state, fs.planned_start_at, fs.duration_seconds, fs.started_at, fs.running_since,
                fs.accumulated_seconds, fs.finished_at, fs.version, fs.created_at, fs.updated_at,
                EXISTS (
                  SELECT 1 FROM session_participants sp
                  WHERE sp.session_id = fs.id AND sp.user_id = $2
                ) AS is_participant,
                (
                  (fs.scope = 'space' AND fs.space_id IS NOT NULL AND EXISTS (
                    SELECT 1 FROM space_members sm
                    WHERE sm.space_id = fs.space_id AND sm.user_id = $2 AND sm.status = 'active'
                  ))
                  OR (fs.scope = 'mission' AND fs.mission_id IS NOT NULL AND EXISTS (
                    SELECT 1 FROM missions m
                    WHERE m.id = fs.mission_id
                      AND (
                        (m.scope = 'personal' AND (
                          m.owner_id = $2 OR EXISTS (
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
                            m.owner_id = $2 OR EXISTS (
                              SELECT 1 FROM mission_members mm
                              WHERE mm.mission_id = m.id AND mm.user_id = $2 AND mm.status = 'active'
                            )
                          )
                        )
                      )
                  ))
                ) AS has_scope_access
         FROM focus_sessions fs
         WHERE fs.id = $1
         FOR UPDATE OF fs`,
        [sessionId, actorId],
      );

      let row: FocusSessionRow | undefined = locked.rows[0];
      const isParticipant = locked.rows[0]?.is_participant ?? false;
      const hasScopeAccess = locked.rows[0]?.has_scope_access ?? false;
      const allowed =
        row !== undefined &&
        (row.scope === 'personal'
          ? row.creator_id === actorId || isParticipant
          : hasScopeAccess);
      if (!row || !allowed) {
        throw new AppError(404, 'NOT_FOUND', 'Focus session not found');
      }

      const expired = computeExpiredTransition(toSnapshot(row), nowMs);
      if (expired !== null) {
        row = await this.persistExpiredTransition(client, row, expired);
      }

      const participantRes = await client.query<FocusParticipantRow>(
        `SELECT session_id, user_id, completion_state, self_report, reflection_private,
                joined_at, left_at, updated_at
         FROM session_participants
         WHERE session_id = $1 AND user_id = $2
         LIMIT 1`,
        [sessionId, actorId],
      );

      let effectiveSpaceId: string | null = row.scope === 'space' ? row.space_id : null;
      if (row.scope === 'mission' && row.mission_id !== null) {
        const mRes = await client.query<{ scope: 'personal' | 'space'; space_id: string | null }>(
          `SELECT scope, space_id FROM missions WHERE id = $1 LIMIT 1`,
          [row.mission_id],
        );
        if (mRes.rows[0]?.scope === 'space') {
          effectiveSpaceId = mRes.rows[0].space_id;
        }
      }

      const resourcesRes = await client.query<{
        id: string;
        scope: 'personal' | 'space';
        space_id: string | null;
        title: string;
        kind: 'pdf' | 'link' | 'image';
        lifecycle: string;
        current_version_id: string | null;
      }>(
        `SELECT r.id, r.scope, r.space_id, r.title, r.kind, r.lifecycle, r.current_version_id
         FROM session_resources sr
         JOIN resources r ON r.id = sr.resource_id
         WHERE sr.session_id = $1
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
           AND ($3::uuid IS NULL OR (r.scope = 'space' AND r.space_id = $3::uuid))
         ORDER BY sr.created_at ASC`,
        [sessionId, actorId, effectiveSpaceId],
      );

      const participantRow = participantRes.rows[0];
      return {
        ...mapFocusSessionRow(row, serverTime),
        participant: participantRow ? mapParticipantRow(participantRow) : null,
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
    });
  }

  public async attachSessionResource(
    actorId: string,
    sessionId: string,
    resourceId: string,
  ): Promise<{ sessionId: string; resource: SessionLinkedResourceSummary }> {
    return this.database.withTransaction(async (client) => {
      const sRes = await client.query<{
        id: string;
        creator_id: string;
        scope: 'personal' | 'space' | 'mission';
        space_id: string | null;
        mission_id: string | null;
        mission_scope: 'personal' | 'space' | null;
        mission_space_id: string | null;
      }>(
        `SELECT fs.id, fs.creator_id, fs.scope, fs.space_id, fs.mission_id,
                m.scope AS mission_scope, m.space_id AS mission_space_id
         FROM focus_sessions fs
         LEFT JOIN missions m ON m.id = fs.mission_id
         WHERE fs.id = $1
         FOR UPDATE OF fs`,
        [sessionId],
      );
      const session = sRes.rows[0];
      if (!session) {
        throw new AppError(404, 'NOT_FOUND', 'Focus session not found');
      }

      if (session.scope === 'personal') {
        if (session.creator_id !== actorId) {
          throw new AppError(404, 'NOT_FOUND', 'Focus session not found');
        }
      } else if (session.scope === 'space') {
        await this.assertActiveSpaceMember(client, session.space_id!, actorId);
      } else if (session.scope === 'mission') {
        await this.assertMissionAccess(client, session.mission_id!, actorId);
      }

      const effectiveSpaceId =
        session.scope === 'space'
          ? session.space_id
          : session.scope === 'mission' && session.mission_scope === 'space'
            ? session.mission_space_id
            : null;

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

      if (effectiveSpaceId !== null) {
        if (resource.scope !== 'space' || resource.space_id !== effectiveSpaceId) {
          throw new AppError(
            422,
            'INVALID_STATE',
            'Space sessions can only link resources belonging to the same space; copy-share first',
          );
        }
      }

      await client.query(
        `INSERT INTO session_resources (session_id, resource_id, added_by)
         VALUES ($1, $2, $3)
         ON CONFLICT (session_id, resource_id) DO NOTHING`,
        [sessionId, resourceId, actorId],
      );

      return {
        sessionId,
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

  public async detachSessionResource(
    actorId: string,
    sessionId: string,
    resourceId: string,
  ): Promise<{ ok: true; sessionId: string; resourceId: string }> {
    await this.database.withTransaction(async (client) => {
      const sRes = await client.query<{
        id: string;
        creator_id: string;
        scope: 'personal' | 'space' | 'mission';
        space_id: string | null;
        mission_id: string | null;
      }>(
        `SELECT id, creator_id, scope, space_id, mission_id
         FROM focus_sessions
         WHERE id = $1
         FOR UPDATE`,
        [sessionId],
      );
      const session = sRes.rows[0];
      if (!session) {
        throw new AppError(404, 'NOT_FOUND', 'Focus session not found');
      }
      if (session.scope === 'personal') {
        if (session.creator_id !== actorId) {
          throw new AppError(404, 'NOT_FOUND', 'Focus session not found');
        }
      } else if (session.scope === 'space') {
        await this.assertActiveSpaceMember(client, session.space_id!, actorId);
      } else if (session.scope === 'mission') {
        await this.assertMissionAccess(client, session.mission_id!, actorId);
      }

      const delRes = await client.query(
        `DELETE FROM session_resources WHERE session_id = $1 AND resource_id = $2`,
        [sessionId, resourceId],
      );
      if ((delRes.rowCount ?? 0) === 0) {
        throw new AppError(404, 'NOT_FOUND', 'Linked resource not found');
      }
    });

    return { ok: true, sessionId, resourceId };
  }

  public async applyAction(
    actorId: string,
    sessionId: string,
    input: FocusSessionAction,
  ): Promise<FocusSession> {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const outcome = await this.database.withTransaction(
      async (
        client,
      ): Promise<
        | { kind: 'ok'; session: FocusSession; eventType: string; completed: boolean }
        | { kind: 'expired'; updatedRow: FocusSessionRow; currentVersion: number; expectedMatched: boolean; finishedAt: string }
      > => {
        const locked = await client.query<FocusSessionRow & { is_participant: boolean }>(
          `SELECT fs.id, fs.creator_id, fs.scope, fs.space_id, fs.mission_id, fs.title, fs.goal,
                  fs.state, fs.planned_start_at, fs.duration_seconds, fs.started_at, fs.running_since,
                  fs.accumulated_seconds, fs.finished_at, fs.version, fs.created_at, fs.updated_at,
                  EXISTS (
                    SELECT 1 FROM session_participants sp
                    WHERE sp.session_id = fs.id AND sp.user_id = $2
                  ) AS is_participant
           FROM focus_sessions fs
           WHERE fs.id = $1
           FOR UPDATE OF fs`,
          [sessionId, actorId],
        );

        const row = locked.rows[0];
        if (!row) {
          throw new AppError(404, 'NOT_FOUND', 'Focus session not found');
        }
        if (row.creator_id !== actorId) {
          if (row.is_participant) {
            throw new AppError(403, 'FORBIDDEN', 'Only the session creator can control this session');
          }
          throw new AppError(404, 'NOT_FOUND', 'Focus session not found');
        }

        // Check lazy expiry first and commit it cleanly (returning outside rollback path).
        const expired = computeExpiredTransition(toSnapshot(row), nowMs);
        if (expired !== null) {
          const updatedRow = await this.persistExpiredTransition(client, row, expired);
          return {
            kind: 'expired',
            updatedRow,
            currentVersion: updatedRow.version,
            expectedMatched: row.version === input.expectedVersion,
            finishedAt: expired.finishedAt ?? nowIso,
          };
        }

        if (row.version !== input.expectedVersion) {
          throw new AppError(409, 'VERSION_CONFLICT', 'Focus session version conflict', {
            currentVersion: row.version,
          });
        }

        const transition = applyFocusAction(toSnapshot(row), input.action, nowMs);

        const updatedRes = await client.query<FocusSessionRow>(
          `UPDATE focus_sessions
           SET state = $2,
               accumulated_seconds = $3,
               started_at = $4::timestamptz,
               running_since = $5::timestamptz,
               finished_at = $6::timestamptz,
               version = $7,
               updated_at = now()
           WHERE id = $1
           RETURNING id, creator_id, scope, space_id, mission_id, title, goal, state,
                     planned_start_at, duration_seconds, started_at, running_since,
                     accumulated_seconds, finished_at, version, created_at, updated_at`,
          [
            sessionId,
            transition.nextState,
            transition.accumulatedSeconds,
            transition.startedAt,
            transition.runningSince,
            transition.finishedAt,
            transition.version,
          ],
        );

        const updatedRow = updatedRes.rows[0];
        if (!updatedRow) {
          throw new AppError(500, 'INTERNAL_ERROR', 'Failed to update focus session');
        }

        await client.query(
          `INSERT INTO session_events (session_id, event_type, actor_id, session_version, occurred_at)
           VALUES ($1, $2, $3, $4, $5::timestamptz)`,
          [sessionId, transition.eventType, actorId, transition.version, nowIso],
        );

        await client.query(
          `INSERT INTO outbox (type, aggregate_type, aggregate_id, scope, version, payload_minimal)
           VALUES ('session.updated', 'focus_session', $1, $2, $3, $4::jsonb)`,
          [
            sessionId,
            outboxScopeForSession(updatedRow),
            transition.version,
            JSON.stringify({
              sessionId,
              state: transition.nextState,
              version: transition.version,
              eventType: transition.eventType,
            }),
          ],
        );

        return {
          kind: 'ok',
          session: mapFocusSessionRow(updatedRow, nowIso),
          eventType: transition.eventType,
          completed: transition.nextState === 'completed',
        };
      },
    );

    if (outcome.kind === 'expired') {
      this.broadcastSessionUpdated(outcome.updatedRow, 'expired', outcome.finishedAt);
      await this.telemetry
        .recordEvent(actorId, 'focus_completed', { scope: outcome.updatedRow.scope })
        .catch(() => {});
      if (!outcome.expectedMatched) {
        throw new AppError(409, 'VERSION_CONFLICT', 'Focus session expired and version changed', {
          currentVersion: outcome.currentVersion,
          state: 'completed',
        });
      }
      throw new AppError(422, 'INVALID_STATE', 'Focus session has already expired and completed', {
        currentVersion: outcome.currentVersion,
        state: 'completed',
      });
    }

    this.broadcastSessionUpdated(outcome.session, outcome.eventType, nowIso);
    if (outcome.completed) {
      await this.telemetry
        .recordEvent(actorId, 'focus_completed', { scope: outcome.session.scope })
        .catch(() => {});
    }
    return outcome.session;
  }

  public async putReflection(
    actorId: string,
    sessionId: string,
    input: FocusReflectionApiInput,
  ): Promise<FocusParticipantView> {
    const access = await this.database.query<{
      id: string;
      creator_id: string;
      scope: 'personal' | 'space' | 'mission';
      is_participant: boolean;
      has_scope_access: boolean;
    }>(
      `SELECT fs.id, fs.creator_id, fs.scope,
              EXISTS (
                SELECT 1 FROM session_participants sp
                WHERE sp.session_id = fs.id AND sp.user_id = $2
              ) AS is_participant,
              (
                (fs.scope = 'space' AND fs.space_id IS NOT NULL AND EXISTS (
                  SELECT 1 FROM space_members sm
                  WHERE sm.space_id = fs.space_id AND sm.user_id = $2 AND sm.status = 'active'
                ))
                OR (fs.scope = 'mission' AND fs.mission_id IS NOT NULL AND EXISTS (
                  SELECT 1 FROM missions m
                  WHERE m.id = fs.mission_id
                    AND (
                      (m.scope = 'personal' AND (
                        m.owner_id = $2 OR EXISTS (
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
                          m.owner_id = $2 OR EXISTS (
                            SELECT 1 FROM mission_members mm
                            WHERE mm.mission_id = m.id AND mm.user_id = $2 AND mm.status = 'active'
                          )
                        )
                      )
                    )
                ))
              ) AS has_scope_access
       FROM focus_sessions fs
       WHERE fs.id = $1
       LIMIT 1`,
      [sessionId, actorId],
    );

    const row = access.rows[0];
    const allowed =
      row !== undefined &&
      (row.scope === 'personal'
        ? row.creator_id === actorId || row.is_participant
        : row.is_participant && row.has_scope_access);
    if (!row || !allowed) {
      throw new AppError(404, 'NOT_FOUND', 'Focus session not found');
    }

    const dbSelfReport = toDbSelfReport(input.selfReport);
    const upserted = await this.database.query<FocusParticipantRow>(
      `INSERT INTO session_participants (
         session_id, user_id, completion_state, self_report, reflection_private, updated_at
       ) VALUES ($1, $2, 'reflected', $3, $4, now())
       ON CONFLICT (session_id, user_id)
       DO UPDATE SET
         completion_state = 'reflected',
         self_report = EXCLUDED.self_report,
         reflection_private = EXCLUDED.reflection_private,
         updated_at = now()
       RETURNING session_id, user_id, completion_state, self_report, reflection_private,
                 joined_at, left_at, updated_at`,
      [sessionId, actorId, dbSelfReport, input.reflectionPrivate],
    );

    const participantRow = upserted.rows[0];
    if (!participantRow) {
      throw new AppError(500, 'INTERNAL_ERROR', 'Failed to save reflection');
    }
    return mapParticipantRow(participantRow);
  }

  public async joinSession(actorId: string, sessionId: string): Promise<FocusParticipantView> {
    return this.database.withTransaction(async (client) => {
      const res = await client.query<FocusSessionRow>(
        `SELECT id, creator_id, scope, space_id, mission_id, title, goal, state,
                planned_start_at, duration_seconds, started_at, running_since,
                accumulated_seconds, finished_at, version, created_at, updated_at
         FROM focus_sessions
         WHERE id = $1
         FOR UPDATE`,
        [sessionId],
      );
      const session = res.rows[0];
      if (!session) {
        throw new AppError(404, 'NOT_FOUND', 'Focus session not found');
      }

      if (session.creator_id !== actorId) {
        if (session.scope === 'personal') {
          throw new AppError(404, 'NOT_FOUND', 'Focus session not found');
        }
        if (session.scope === 'space') {
          await this.assertActiveSpaceMember(client, session.space_id!, actorId);
        } else if (session.scope === 'mission') {
          await this.assertMissionAccess(client, session.mission_id!, actorId);
        }
      }

      if (session.state === 'cancelled') {
        throw new AppError(422, 'INVALID_STATE', 'Cannot join a cancelled focus session');
      }

      const upserted = await client.query<FocusParticipantRow>(
        `INSERT INTO session_participants (session_id, user_id, completion_state, joined_at, left_at)
         VALUES ($1, $2, 'joined', now(), NULL)
         ON CONFLICT (session_id, user_id)
         DO UPDATE SET
           completion_state = CASE
             WHEN session_participants.completion_state = 'reflected' THEN 'reflected'
             ELSE 'joined'
           END,
           left_at = NULL,
           updated_at = now()
         RETURNING session_id, user_id, completion_state, self_report, reflection_private,
                   joined_at, left_at, updated_at`,
        [sessionId, actorId],
      );

      await client.query(
        `INSERT INTO session_attendance_segments (session_id, user_id, joined_at)
         VALUES ($1, $2, now())
         ON CONFLICT (session_id, user_id) WHERE left_at IS NULL
         DO NOTHING`,
        [sessionId, actorId],
      );

      return mapParticipantRow(upserted.rows[0]!);
    });
  }

  public async leaveSession(actorId: string, sessionId: string): Promise<FocusParticipantView> {
    return this.database.withTransaction(async (client) => {
      const existing = await client.query<FocusParticipantRow>(
        `SELECT session_id, user_id, completion_state, self_report, reflection_private,
                joined_at, left_at, updated_at
         FROM session_participants
         WHERE session_id = $1 AND user_id = $2
         FOR UPDATE`,
        [sessionId, actorId],
      );
      if (!existing.rows[0]) {
        throw new AppError(404, 'NOT_FOUND', 'Focus session participation not found');
      }

      await client.query(
        `UPDATE session_attendance_segments
         SET left_at = GREATEST(joined_at, now())
         WHERE session_id = $1 AND user_id = $2 AND left_at IS NULL`,
        [sessionId, actorId],
      );

      const updated = await client.query<FocusParticipantRow>(
        `UPDATE session_participants
         SET completion_state = CASE
               WHEN completion_state = 'reflected' THEN 'reflected'
               ELSE 'left'
             END,
             left_at = now(),
             updated_at = now()
         WHERE session_id = $1 AND user_id = $2
         RETURNING session_id, user_id, completion_state, self_report, reflection_private,
                   joined_at, left_at, updated_at`,
        [sessionId, actorId],
      );

      return mapParticipantRow(updated.rows[0]!);
    });
  }

  public async reconcileSessionById(
    sessionId: string,
    nowMs: number,
  ): Promise<FocusSessionRow | null> {
    const outcome = await this.database.withTransaction(async (client) => {
      const locked = await client.query<FocusSessionRow>(
        `SELECT id, creator_id, scope, space_id, mission_id, title, goal, state,
                planned_start_at, duration_seconds, started_at, running_since,
                accumulated_seconds, finished_at, version, created_at, updated_at
         FROM focus_sessions
         WHERE id = $1
         FOR UPDATE`,
        [sessionId],
      );
      const row = locked.rows[0];
      if (!row) {
        return null;
      }
      const expired = computeExpiredTransition(toSnapshot(row), nowMs);
      if (expired === null) {
        return { row, expiredAt: null as string | null };
      }
      const updated = await this.persistExpiredTransition(client, row, expired);
      return { row: updated, expiredAt: expired.finishedAt };
    });

    if (outcome === null) {
      return null;
    }
    if (outcome.expiredAt !== null) {
      this.broadcastSessionUpdated(outcome.row, 'expired', outcome.expiredAt);
      if (outcome.row.creator_id) {
        await this.telemetry
          .recordEvent(outcome.row.creator_id, 'focus_completed', { scope: outcome.row.scope })
          .catch(() => {});
      }
    }
    return outcome.row;
  }

  private async persistExpiredTransition(
    client: PoolClient,
    row: FocusSessionRow,
    expired: NonNullable<ReturnType<typeof computeExpiredTransition>>,
  ): Promise<FocusSessionRow> {
    const updatedRes = await client.query<FocusSessionRow>(
      `UPDATE focus_sessions
       SET state = 'completed',
           accumulated_seconds = $2,
           running_since = NULL,
           finished_at = $3::timestamptz,
           version = $4,
           updated_at = now()
       WHERE id = $1
       RETURNING id, creator_id, scope, space_id, mission_id, title, goal, state,
                 planned_start_at, duration_seconds, started_at, running_since,
                 accumulated_seconds, finished_at, version, created_at, updated_at`,
      [row.id, expired.accumulatedSeconds, expired.finishedAt, expired.version],
    );

    const updatedRow = updatedRes.rows[0];
    if (!updatedRow) {
      throw new AppError(500, 'INTERNAL_ERROR', 'Failed to expire focus session');
    }

    await client.query(
      `INSERT INTO session_events (session_id, event_type, actor_id, session_version, occurred_at)
       VALUES ($1, 'expired', NULL, $2, $3::timestamptz)`,
      [row.id, expired.version, expired.finishedAt],
    );

    await client.query(
      `INSERT INTO outbox (type, aggregate_type, aggregate_id, scope, version, payload_minimal)
       VALUES ('session.updated', 'focus_session', $1, $2, $3, $4::jsonb)`,
      [
        row.id,
        outboxScopeForSession(updatedRow),
        expired.version,
        JSON.stringify({
          sessionId: row.id,
          state: 'completed',
          version: expired.version,
          eventType: 'expired',
        }),
      ],
    );

    return updatedRow;
  }

  private async assertMissionAccess(
    client: PoolClient,
    missionId: string,
    actorId: string,
  ): Promise<void> {
    const res = await client.query<{ exists: boolean }>(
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
      [missionId, actorId],
    );
    if (!res.rows[0]?.exists) {
      throw new AppError(404, 'NOT_FOUND', 'Mission not found');
    }
  }

  private async assertActiveSpaceMember(
    client: PoolClient,
    spaceId: string,
    actorId: string,
  ): Promise<void> {
    const res = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM space_members
         WHERE space_id = $1 AND user_id = $2 AND status = 'active'
       ) AS exists`,
      [spaceId, actorId],
    );
    if (!res.rows[0]?.exists) {
      throw new AppError(404, 'NOT_FOUND', 'Space not found');
    }
  }
}
