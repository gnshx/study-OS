import { Inject, Injectable } from '@nestjs/common';
import {
  type Connection,
  type ConnectionAction,
  type ConnectionCreate,
  ConnectionSchema,
  type ConnectionStatus,
  type DiscoverQuery,
  type GoalType,
  type PublicProfileProjection,
  type StudyStyle,
} from '@studyos/contracts';
import type { PoolClient } from 'pg';
import { AppError } from '../common/app-error.js';
import { DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import {
  formatLocalTime,
  fromDbDeclaredLevel,
  fromDbGoalType,
  fromDbStudyStyle,
  parseNotificationJson,
  parseQuietHoursJson,
  toDbGoalType,
  toDbStudyStyle,
  toIsoString,
} from '../me/profile-mappers.js';
import { toPublicProfileProjection } from '../me/public-profile.js';
import { shouldDeliverNotification } from '../notifications/notification-policy.js';
import { WsGatewayService } from '../realtime/ws-gateway.js';
import { TelemetryService } from '../safety/telemetry.service.js';
import {
  computeExplainableMatch,
  type MatchAvailabilityWindow,
  type MatchProfileInput,
} from './matching.js';

const CONNECTION_REOPEN_COOLDOWN_MS = 24 * 60 * 60 * 1000;

function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&');
}

export interface ConnectionPeerSummary {
  userId: string;
  displayName: string;
  fieldOfStudy: string | null;
  universityLabel: string | null;
  style: StudyStyle;
}

export interface ConnectionWithPeer extends Connection {
  peer: ConnectionPeerSummary;
  dmChannelId: string | null;
}

export interface BlockView {
  blockedId: string;
  displayName: string;
  createdAt: string;
}

interface ConnectionRow {
  id: string;
  user_low_id: string;
  user_high_id: string;
  requester_id: string;
  intro_note: string | null;
  status: ConnectionStatus;
  version: number;
  created_at: Date | string;
  updated_at: Date | string;
  dm_channel_id?: string | null;
  peer_user_id?: string;
  peer_display_name?: string;
  peer_field_of_study?: string | null;
  peer_university_label?: string | null;
  peer_style?: string | null;
}

interface ProfileCandidateRow {
  user_id: string;
  display_name: string;
  avatar_resource_id: string | null;
  university_label: string | null;
  field_of_study: string | null;
  declared_level: string | null;
  bio: string | null;
  style: string;
}

interface TopicRow {
  user_id: string;
  topic_id: string;
  label: string;
}

interface LanguageRow {
  user_id: string;
  language_tag: string;
}

interface GoalRow {
  user_id: string;
  goal_type: string;
  title: string;
  intent: string;
  visibility: string;
}

interface AvailabilityRow {
  user_id: string;
  weekday: number;
  local_start: string;
  local_end: string;
  timezone: string;
}

function orderPair(a: string, b: string): [string, string] {
  return a.toLowerCase() < b.toLowerCase() ? [a, b] : [b, a];
}

function mapConnectionRow(row: ConnectionRow): Connection {
  return ConnectionSchema.parse({
    id: row.id,
    userLowId: row.user_low_id,
    userHighId: row.user_high_id,
    requesterId: row.requester_id,
    status: row.status,
    introMessage: row.intro_note,
    version: row.version,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  });
}

function encodeDiscoverCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ offset }), 'utf8').toString('base64url');
}

function decodeDiscoverCursor(cursor: string | undefined): number {
  if (!cursor) {
    return 0;
  }
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      offset?: unknown;
    };
    if (typeof parsed.offset === 'number' && Number.isInteger(parsed.offset) && parsed.offset >= 0) {
      return parsed.offset;
    }
  } catch {
    // Fall through to validation error.
  }
  throw new AppError(400, 'BAD_REQUEST', 'Invalid pagination cursor');
}

@Injectable()
export class ConnectionsService {
  public constructor(
    @Inject(DATABASE_SERVICE) private readonly database: DatabaseService,
    @Inject(WsGatewayService) private readonly wsGateway: WsGatewayService,
    @Inject(TelemetryService) private readonly telemetry: TelemetryService,
  ) {}

  public async discoverProfiles(
    actorId: string,
    query: DiscoverQuery,
  ): Promise<{ data: PublicProfileProjection[]; nextCursor: string | null }> {
    const limit = Math.min(query.limit ?? 20, 50);
    const offset = decodeDiscoverCursor(query.cursor);

    const conditions: string[] = [
      `u.status = 'active'`,
      `u.adult_attested_at IS NOT NULL`,
      `p.discoverable = true`,
      `u.id <> $1`,
      `NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_id = $1 AND b.blocked_id = u.id)
            OR (b.blocker_id = u.id AND b.blocked_id = $1)
       )`,
      `NOT EXISTS (
         SELECT 1 FROM connections c
         WHERE c.user_low_id = LEAST($1::uuid, u.id)
           AND c.user_high_id = GREATEST($1::uuid, u.id)
           AND c.status IN ('pending', 'accepted')
       )`,
    ];
    const params: unknown[] = [actorId];

    if (query.topicId) {
      params.push(query.topicId);
      conditions.push(
        `EXISTS (SELECT 1 FROM profile_topics pt WHERE pt.user_id = u.id AND pt.topic_id = $${params.length})`,
      );
    }
    if (query.goalType) {
      params.push(toDbGoalType(query.goalType));
      conditions.push(
        `EXISTS (
           SELECT 1 FROM profile_goals pg
           WHERE pg.user_id = u.id AND pg.active = true AND pg.visibility = 'discoverable'
             AND pg.goal_type = $${params.length}
         )`,
      );
    }
    if (query.style) {
      params.push(toDbStudyStyle(query.style));
      conditions.push(`p.style = $${params.length}`);
    }
    if (query.language) {
      params.push(escapeLikePattern(query.language.trim().toLowerCase()));
      conditions.push(
        `EXISTS (
           SELECT 1 FROM profile_languages pl
           WHERE pl.user_id = u.id AND lower(pl.language_tag) LIKE $${params.length} || '%' ESCAPE '\\'
         )`,
      );
    }

    const candidatesRes = await this.database.query<ProfileCandidateRow>(
      `SELECT u.id AS user_id, p.display_name, p.avatar_resource_id, p.university_label,
              p.field_of_study, p.declared_level, p.bio, p.style
       FROM users u
       JOIN profiles p ON p.user_id = u.id
       WHERE ${conditions.join(' AND ')}
       ORDER BY u.id ASC
       LIMIT 200`,
      params,
    );

    if (candidatesRes.rows.length === 0) {
      return { data: [], nextCursor: null };
    }

    const candidateIds = candidatesRes.rows.map((row) => row.user_id);
    const allUserIds = [actorId, ...candidateIds];

    const [actorStyleRes, topicsRes, langsRes, goalsRes, windowsRes] = await Promise.all([
      this.database.query<{ style: string }>(`SELECT style FROM profiles WHERE user_id = $1`, [
        actorId,
      ]),
      this.database.query<TopicRow>(
        `SELECT pt.user_id, pt.topic_id, t.label
         FROM profile_topics pt
         JOIN topics t ON t.id = pt.topic_id
         WHERE pt.user_id = ANY($1::uuid[])`,
        [allUserIds],
      ),
      this.database.query<LanguageRow>(
        `SELECT user_id, language_tag
         FROM profile_languages
         WHERE user_id = ANY($1::uuid[])`,
        [allUserIds],
      ),
      this.database.query<GoalRow>(
        `SELECT user_id, goal_type, title, intent, visibility
         FROM profile_goals
         WHERE user_id = ANY($1::uuid[]) AND active = true`,
        [allUserIds],
      ),
      this.database.query<AvailabilityRow>(
        `SELECT user_id, weekday, local_start::text AS local_start, local_end::text AS local_end, timezone
         FROM availability_windows
         WHERE user_id = ANY($1::uuid[])`,
        [allUserIds],
      ),
    ]);

    const topicsByUser = new Map<string, string[]>();
    const topicLabelsByUser = new Map<string, Record<string, string>>();
    for (const row of topicsRes.rows) {
      const list = topicsByUser.get(row.user_id) ?? [];
      list.push(row.topic_id);
      topicsByUser.set(row.user_id, list);
      const labelMap = topicLabelsByUser.get(row.user_id) ?? {};
      labelMap[row.topic_id] = row.label;
      topicLabelsByUser.set(row.user_id, labelMap);
    }

    const langsByUser = new Map<string, string[]>();
    for (const row of langsRes.rows) {
      const list = langsByUser.get(row.user_id) ?? [];
      list.push(row.language_tag);
      langsByUser.set(row.user_id, list);
    }

    const matchGoalsByUser = new Map<string, GoalType[]>();
    const discoverableGoalsByUser = new Map<
      string,
      Array<{ goalType: GoalType; title: string; intent: string }>
    >();
    for (const row of goalsRes.rows) {
      const goalType = fromDbGoalType(row.goal_type);
      if (row.user_id === actorId || row.visibility === 'discoverable') {
        const types = matchGoalsByUser.get(row.user_id) ?? [];
        types.push(goalType);
        matchGoalsByUser.set(row.user_id, types);
      }
      if (row.visibility === 'discoverable') {
        const list = discoverableGoalsByUser.get(row.user_id) ?? [];
        list.push({ goalType, title: row.title, intent: row.intent ?? '' });
        discoverableGoalsByUser.set(row.user_id, list);
      }
    }

    const windowsByUser = new Map<string, MatchAvailabilityWindow[]>();
    for (const row of windowsRes.rows) {
      const list = windowsByUser.get(row.user_id) ?? [];
      list.push({
        weekday: row.weekday,
        localStart: formatLocalTime(row.local_start),
        localEnd: formatLocalTime(row.local_end),
        timezone: row.timezone,
      });
      windowsByUser.set(row.user_id, list);
    }

    const actorMatchInput: MatchProfileInput = {
      userId: actorId,
      topicIds: topicsByUser.get(actorId) ?? [],
      topicLabels: topicLabelsByUser.get(actorId) ?? {},
      goalTypes: matchGoalsByUser.get(actorId) ?? [],
      studyStyle: actorStyleRes.rows[0] ? fromDbStudyStyle(actorStyleRes.rows[0].style) : null,
      languages: langsByUser.get(actorId) ?? [],
      availabilityWindows: windowsByUser.get(actorId) ?? [],
    };

    const referenceDate = new Date();
    const ranked: Array<{ score: number; projection: PublicProfileProjection }> = [];
    for (const candidate of candidatesRes.rows) {
      const candidateInput: MatchProfileInput = {
        userId: candidate.user_id,
        topicIds: topicsByUser.get(candidate.user_id) ?? [],
        topicLabels: topicLabelsByUser.get(candidate.user_id) ?? {},
        goalTypes: matchGoalsByUser.get(candidate.user_id) ?? [],
        studyStyle: fromDbStudyStyle(candidate.style),
        languages: langsByUser.get(candidate.user_id) ?? [],
        availabilityWindows: windowsByUser.get(candidate.user_id) ?? [],
      };

      const match = computeExplainableMatch(actorMatchInput, candidateInput, referenceDate);
      if (match === null) {
        continue;
      }
      if (query.hasOverlap === true && !match.hasScheduleOverlap) {
        continue;
      }

      const nowIso = referenceDate.toISOString();
      const projection = toPublicProfileProjection(
        {
          userId: candidate.user_id,
          displayName: candidate.display_name,
          avatarResourceId: candidate.avatar_resource_id,
          universityLabel: candidate.university_label,
          fieldOfStudy: candidate.field_of_study,
          declaredLevel: fromDbDeclaredLevel(candidate.declared_level),
          bio: candidate.bio ?? '',
          timezone: 'UTC',
          style: fromDbStudyStyle(candidate.style),
          discoverable: true,
          topicIds: candidateInput.topicIds,
          languages: candidateInput.languages,
          goals: (discoverableGoalsByUser.get(candidate.user_id) ?? []).map((g, idx) => ({
            id: `00000000-0000-4000-8000-${String(idx).padStart(12, '0')}`,
            userId: candidate.user_id,
            goalType: g.goalType,
            title: g.title,
            intent: g.intent,
            active: true,
            visibility: 'discoverable' as const,
            createdAt: nowIso,
            updatedAt: nowIso,
          })),
          availabilityWindows: [],
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          matchReasons: match.matchReasons,
          hasScheduleOverlap: match.hasScheduleOverlap,
        },
      );
      ranked.push({ score: match.internalScore, projection });
    }

    ranked.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return a.projection.userId.localeCompare(b.projection.userId);
    });

    const page = ranked.slice(offset, offset + limit).map((item) => item.projection);
    const nextCursor = offset + limit < ranked.length ? encodeDiscoverCursor(offset + limit) : null;
    return { data: page, nextCursor };
  }

  public async listConnections(
    actorId: string,
    filters: { status?: ConnectionStatus; direction?: 'incoming' | 'sent' | 'all' },
  ): Promise<{ data: ConnectionWithPeer[] }> {
    const conditions: string[] = [
      `($1::uuid = c.user_low_id OR $1::uuid = c.user_high_id)`,
    ];
    const params: unknown[] = [actorId];

    if (filters.status) {
      params.push(filters.status);
      conditions.push(`c.status = $${params.length}`);
    }
    if (filters.direction === 'incoming') {
      conditions.push(`c.requester_id <> $1::uuid`);
    } else if (filters.direction === 'sent') {
      conditions.push(`c.requester_id = $1::uuid`);
    }

    const res = await this.database.query<ConnectionRow>(
      `SELECT c.id, c.user_low_id, c.user_high_id, c.requester_id, c.intro_note, c.status,
              c.version, c.created_at, c.updated_at,
              ch.id AS dm_channel_id,
              peer.user_id AS peer_user_id,
              peer.display_name AS peer_display_name,
              peer.field_of_study AS peer_field_of_study,
              peer.university_label AS peer_university_label,
              peer.style AS peer_style
       FROM connections c
       LEFT JOIN channels ch ON ch.connection_id = c.id AND ch.type = 'dm'
       JOIN profiles peer ON peer.user_id = CASE
         WHEN c.user_low_id = $1::uuid THEN c.user_high_id
         ELSE c.user_low_id
       END
       WHERE ${conditions.join(' AND ')}
       ORDER BY c.updated_at DESC`,
      params,
    );

    const data: ConnectionWithPeer[] = res.rows.map((row) => ({
      ...mapConnectionRow(row),
      peer: {
        userId: row.peer_user_id ?? (row.user_low_id === actorId ? row.user_high_id : row.user_low_id),
        displayName: row.peer_display_name ?? 'Study partner',
        fieldOfStudy: row.peer_field_of_study ?? null,
        universityLabel: row.peer_university_label ?? null,
        style: fromDbStudyStyle(row.peer_style ?? null),
      },
      dmChannelId: row.status === 'accepted' ? (row.dm_channel_id ?? null) : null,
    }));

    return { data };
  }

  public async createConnection(
    actorId: string,
    input: ConnectionCreate,
  ): Promise<Connection> {
    if (actorId === input.targetUserId) {
      throw new AppError(400, 'BAD_REQUEST', 'Cannot connect with yourself');
    }

    const [lowId, highId] = orderPair(actorId, input.targetUserId);

    return this.database.withTransaction(async (client) => {
      // Serialize bilateral connection requests and blocks on the ordered user pair.
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
        `${lowId}:${highId}`,
      ]);

      const targetRes = await client.query<{ id: string; status: string; blocked: boolean }>(
        `SELECT u.id, u.status,
                EXISTS (
                  SELECT 1 FROM blocks b
                  WHERE (b.blocker_id = $1 AND b.blocked_id = u.id)
                     OR (b.blocker_id = u.id AND b.blocked_id = $1)
                ) AS blocked
         FROM users u
         WHERE u.id = $2
         LIMIT 1`,
        [actorId, input.targetUserId],
      );
      const target = targetRes.rows[0];
      if (!target || target.status !== 'active' || target.blocked) {
        throw new AppError(404, 'NOT_FOUND', 'User not available for connection');
      }

      const existingRes = await client.query<ConnectionRow>(
        `SELECT id, user_low_id, user_high_id, requester_id, intro_note, status,
                version, created_at, updated_at
         FROM connections
         WHERE user_low_id = $1 AND user_high_id = $2
         FOR UPDATE`,
        [lowId, highId],
      );
      const existing = existingRes.rows[0];

      if (existing) {
        if (existing.status === 'pending' || existing.status === 'accepted') {
          return mapConnectionRow(existing);
        }
        const updatedAtMs = new Date(existing.updated_at).getTime();
        if (Number.isFinite(updatedAtMs) && Date.now() - updatedAtMs < CONNECTION_REOPEN_COOLDOWN_MS) {
          throw new AppError(
            429,
            'RATE_LIMITED',
            'Please wait 24 hours before sending another request to this learner',
          );
        }
        const reopened = await client.query<ConnectionRow>(
          `UPDATE connections
           SET requester_id = $2,
               intro_note = $3,
               status = 'pending',
               version = version + 1,
               updated_at = now()
           WHERE id = $1
           RETURNING id, user_low_id, user_high_id, requester_id, intro_note, status,
                     version, created_at, updated_at`,
          [existing.id, actorId, input.introMessage ?? null],
        );
        const row = reopened.rows[0]!;
        await this.recordConnectionNotification(
          client,
          input.targetUserId,
          'connection.requested',
          row.id,
          row.version,
        );
        return mapConnectionRow(row);
      }

      const inserted = await client.query<ConnectionRow>(
        `INSERT INTO connections (user_low_id, user_high_id, requester_id, intro_note, status, version)
         VALUES ($1, $2, $3, $4, 'pending', 1)
         ON CONFLICT (user_low_id, user_high_id) DO NOTHING
         RETURNING id, user_low_id, user_high_id, requester_id, intro_note, status,
                   version, created_at, updated_at`,
        [lowId, highId, actorId, input.introMessage ?? null],
      );
      const row = inserted.rows[0];
      if (!row) {
        const refetched = await client.query<ConnectionRow>(
          `SELECT id, user_low_id, user_high_id, requester_id, intro_note, status,
                  version, created_at, updated_at
           FROM connections
           WHERE user_low_id = $1 AND user_high_id = $2
           LIMIT 1`,
          [lowId, highId],
        );
        if (refetched.rows[0]) {
          return mapConnectionRow(refetched.rows[0]);
        }
        throw new AppError(409, 'CONFLICT', 'Connection request conflicted; please retry');
      }
      await this.recordConnectionNotification(
        client,
        input.targetUserId,
        'connection.requested',
        row.id,
        row.version,
      );
      return mapConnectionRow(row);
    });
  }

  public async performConnectionAction(
    actorId: string,
    connectionId: string,
    input: ConnectionAction,
  ): Promise<ConnectionWithPeer> {
    const result = await this.database.withTransaction(async (client) => {
      const locked = await client.query<ConnectionRow>(
        `SELECT id, user_low_id, user_high_id, requester_id, intro_note, status,
                version, created_at, updated_at
         FROM connections
         WHERE id = $1
         FOR UPDATE`,
        [connectionId],
      );
      const row = locked.rows[0];
      if (!row || (row.user_low_id !== actorId && row.user_high_id !== actorId)) {
        throw new AppError(404, 'NOT_FOUND', 'Connection not found');
      }

      if (row.version !== input.expectedVersion) {
        throw new AppError(409, 'VERSION_CONFLICT', 'Connection changed. Refresh and retry.', {
          currentVersion: row.version,
        });
      }

      const peerId = row.user_low_id === actorId ? row.user_high_id : row.user_low_id;
      const blockedRes = await client.query<{ blocked: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM blocks
           WHERE (blocker_id = $1 AND blocked_id = $2)
              OR (blocker_id = $2 AND blocked_id = $1)
         ) AS blocked`,
        [row.user_low_id, row.user_high_id],
      );
      const isBlocked = blockedRes.rows[0]?.blocked === true;

      let nextStatus: ConnectionStatus;
      switch (input.action) {
        case 'accept':
          if (isBlocked) {
            throw new AppError(404, 'NOT_FOUND', 'Connection not available');
          }
          if (row.status !== 'pending') {
            throw new AppError(422, 'INVALID_STATE', 'Only pending requests can be accepted');
          }
          if (row.requester_id === actorId) {
            throw new AppError(403, 'FORBIDDEN', 'Only the recipient can accept a request');
          }
          nextStatus = 'accepted';
          break;
        case 'decline':
          if (row.status !== 'pending') {
            throw new AppError(422, 'INVALID_STATE', 'Only pending requests can be declined');
          }
          if (row.requester_id === actorId) {
            throw new AppError(403, 'FORBIDDEN', 'Only the recipient can decline a request');
          }
          nextStatus = 'declined';
          break;
        case 'cancel':
          if (row.status !== 'pending') {
            throw new AppError(422, 'INVALID_STATE', 'Only pending requests can be cancelled');
          }
          if (row.requester_id !== actorId) {
            throw new AppError(403, 'FORBIDDEN', 'Only the requester can cancel a request');
          }
          nextStatus = 'cancelled';
          break;
        case 'disconnect':
          if (row.status !== 'accepted') {
            throw new AppError(422, 'INVALID_STATE', 'Only accepted connections can be disconnected');
          }
          nextStatus = 'disconnected';
          break;
      }

      const updatedRes = await client.query<ConnectionRow>(
        `UPDATE connections
         SET status = $2,
             version = version + 1,
             updated_at = now()
         WHERE id = $1
         RETURNING id, user_low_id, user_high_id, requester_id, intro_note, status,
                   version, created_at, updated_at`,
        [connectionId, nextStatus],
      );
      const updated = updatedRes.rows[0]!;

      let dmChannelId: string | null = null;
      if (nextStatus === 'accepted') {
        const chRes = await client.query<{ id: string }>(
          `INSERT INTO channels (connection_id, type, title, status)
           VALUES ($1, 'dm', 'Direct Message', 'active')
           ON CONFLICT (connection_id) WHERE connection_id IS NOT NULL AND type = 'dm'
           DO UPDATE SET status = 'active', updated_at = now()
           RETURNING id`,
          [connectionId],
        );
        dmChannelId = chRes.rows[0]?.id ?? null;
        await this.recordConnectionNotification(
          client,
          peerId,
          'connection.accepted',
          connectionId,
          updated.version,
        );
      } else {
        await client.query(
          `INSERT INTO outbox (type, aggregate_type, aggregate_id, scope, version, payload_minimal)
           VALUES ('connection.updated', 'connection', $1, $2, $3, $4::jsonb)`,
          [
            connectionId,
            `connection:${connectionId}`,
            updated.version,
            JSON.stringify({ connectionId, status: nextStatus, version: updated.version }),
          ],
        );
        if (nextStatus === 'disconnected') {
          await client.query(
            `UPDATE channels SET status = 'closed', updated_at = now()
             WHERE connection_id = $1 AND type = 'dm'`,
            [connectionId],
          );
        }
      }

      const peerRes = await client.query<{
        user_id: string;
        display_name: string;
        field_of_study: string | null;
        university_label: string | null;
        style: string;
      }>(
        `SELECT user_id, display_name, field_of_study, university_label, style
         FROM profiles
         WHERE user_id = $1`,
        [peerId],
      );
      const peer = peerRes.rows[0];

      return {
        accepted: nextStatus === 'accepted',
        disconnected: nextStatus === 'disconnected',
        peerId,
        view: {
          ...mapConnectionRow(updated),
          peer: {
            userId: peerId,
            displayName: peer?.display_name ?? 'Study partner',
            fieldOfStudy: peer?.field_of_study ?? null,
            universityLabel: peer?.university_label ?? null,
            style: fromDbStudyStyle(peer?.style ?? null),
          },
          dmChannelId,
        } satisfies ConnectionWithPeer,
      };
    });

    if (result.accepted) {
      await this.telemetry.recordEvent(actorId, 'connection_accepted').catch(() => {});
    }
    if (result.disconnected) {
      await this.wsGateway.revokeUserDmChannels(actorId, result.peerId);
    }

    return result.view;
  }

  public async listBlocks(actorId: string): Promise<{ data: BlockView[] }> {
    const res = await this.database.query<{
      blocked_id: string;
      display_name: string;
      created_at: Date | string;
    }>(
      `SELECT b.blocked_id, p.display_name, b.created_at
       FROM blocks b
       JOIN profiles p ON p.user_id = b.blocked_id
       WHERE b.blocker_id = $1
       ORDER BY b.created_at DESC`,
      [actorId],
    );
    return {
      data: res.rows.map((row) => ({
        blockedId: row.blocked_id,
        displayName: row.display_name,
        createdAt: toIsoString(row.created_at),
      })),
    };
  }

  public async blockUser(actorId: string, targetUserId: string): Promise<{ ok: true }> {
    if (actorId === targetUserId) {
      throw new AppError(400, 'BAD_REQUEST', 'Cannot block yourself');
    }

    const [lowId, highId] = orderPair(actorId, targetUserId);
    await this.database.withTransaction(async (client) => {
      // Serialize with createConnection so no pending request/notification lands post-block.
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
        `${lowId}:${highId}`,
      ]);

      const targetExists = await client.query<{ id: string }>(
        `SELECT id FROM users WHERE id = $1 LIMIT 1`,
        [targetUserId],
      );
      if (!targetExists.rows[0]) {
        throw new AppError(404, 'NOT_FOUND', 'User not found');
      }

      await client.query(
        `INSERT INTO blocks (blocker_id, blocked_id)
         VALUES ($1, $2)
         ON CONFLICT (blocker_id, blocked_id) DO NOTHING`,
        [actorId, targetUserId],
      );

      const updatedConn = await client.query<{ id: string; version: number }>(
        `UPDATE connections
         SET status = 'disconnected',
             version = version + 1,
             updated_at = now()
         WHERE user_low_id = $1 AND user_high_id = $2
           AND status IN ('pending', 'accepted')
         RETURNING id, version`,
        [lowId, highId],
      );

      const conn = updatedConn.rows[0];
      if (conn) {
        await client.query(
          `UPDATE channels SET status = 'closed', updated_at = now()
           WHERE connection_id = $1 AND type = 'dm'`,
          [conn.id],
        );
        await client.query(
          `INSERT INTO outbox (type, aggregate_type, aggregate_id, scope, version, payload_minimal)
           VALUES ('connection.updated', 'connection', $1, $2, $3, $4::jsonb)`,
          [
            conn.id,
            `connection:${conn.id}`,
            conn.version,
            JSON.stringify({ connectionId: conn.id, status: 'disconnected', version: conn.version }),
          ],
        );
      }
    });

    await this.wsGateway.revokeUserDmChannels(actorId, targetUserId);
    await this.telemetry.recordEvent(actorId, 'block_created').catch(() => {});
    return { ok: true };
  }

  public async unblockUser(actorId: string, targetUserId: string): Promise<{ ok: true }> {
    await this.database.query(
      `DELETE FROM blocks WHERE blocker_id = $1 AND blocked_id = $2`,
      [actorId, targetUserId],
    );
    return { ok: true };
  }

  private async recordConnectionNotification(
    client: PoolClient,
    recipientId: string,
    eventType: 'connection.requested' | 'connection.accepted',
    connectionId: string,
    version: number,
  ): Promise<void> {
    await client.query(
      `INSERT INTO outbox (type, aggregate_type, aggregate_id, scope, version, payload_minimal)
       VALUES ('connection.updated', 'connection', $1, $2, $3, $4::jsonb)`,
      [
        connectionId,
        `connection:${connectionId}`,
        version,
        JSON.stringify({ connectionId, eventType, version }),
      ],
    );
    const prefRes = await client.query<{
      notification_json: unknown;
      quiet_hours_json: unknown;
      timezone: string;
    }>(
      `SELECT notification_json, quiet_hours_json, timezone FROM preferences WHERE user_id = $1 LIMIT 1`,
      [recipientId],
    );
    const prefRow = prefRes.rows[0];
    const deliver = shouldDeliverNotification(
      prefRow
        ? {
            notificationJson: parseNotificationJson(prefRow.notification_json),
            quietHoursJson: parseQuietHoursJson(prefRow.quiet_hours_json),
            timezone: prefRow.timezone,
          }
        : null,
      eventType,
    );
    if (deliver) {
      await client.query(
        `INSERT INTO notifications (user_id, type, object_type, object_id, payload_minimal)
         VALUES ($1, $2, 'connection', $3, $4::jsonb)`,
        [recipientId, eventType, connectionId, JSON.stringify({ connectionId })],
      );
    }
  }
}
