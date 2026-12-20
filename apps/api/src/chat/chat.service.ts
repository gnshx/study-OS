import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  type MessageCreate,
  type MessageUpdate,
  type ReadAck,
  type WsEvent,
} from '@studyos/contracts';
import type { QueryResult, QueryResultRow } from 'pg';
import { AppError } from '../common/app-error.js';
import { DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import { parseNotificationJson, parseQuietHoursJson, toIsoString } from '../me/profile-mappers.js';
import { shouldDeliverNotification } from '../notifications/notification-policy.js';
import { WsGatewayService } from '../realtime/ws-gateway.js';

export interface MessageWithAuthor {
  id: string;
  channelId: string;
  authorId: string;
  authorDisplayName: string;
  sequence: number;
  clientMessageId: string;
  bodyText: string | null;
  editedAt: string | null;
  deletedAt: string | null;
  revision: number;
  createdAt: string;
}

interface SqlExecutor {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<R>>;
}

interface ChannelAccessRow {
  id: string;
  space_id: string | null;
  connection_id: string | null;
  type: 'discussion' | 'resources' | 'dm';
  status: 'active' | 'closed';
  next_sequence: string | number;
  member_role: string | null;
  member_status: string | null;
  conn_status: string | null;
  conn_low_id: string | null;
  conn_high_id: string | null;
  is_blocked: boolean;
}

interface MessageRow {
  id: string;
  channel_id: string;
  author_id: string;
  author_display_name: string;
  sequence: string | number;
  client_message_id: string;
  body_text: string;
  revision: number;
  edited_at: Date | string | null;
  deleted_at: Date | string | null;
  created_at: Date | string;
}

function mapMessageRow(row: MessageRow): MessageWithAuthor {
  const deleted = row.deleted_at !== null;
  return {
    id: row.id,
    channelId: row.channel_id,
    authorId: row.author_id,
    authorDisplayName: row.author_display_name,
    sequence: Number(row.sequence),
    clientMessageId: row.client_message_id,
    bodyText: deleted ? null : row.body_text,
    editedAt: row.edited_at ? toIsoString(row.edited_at) : null,
    deletedAt: row.deleted_at ? toIsoString(row.deleted_at) : null,
    revision: row.revision,
    createdAt: toIsoString(row.created_at),
  };
}

@Injectable()
export class ChatService {
  public constructor(
    @Inject(DATABASE_SERVICE) private readonly database: DatabaseService,
    @Inject(WsGatewayService) private readonly wsGateway: WsGatewayService,
  ) {}

  public async listMessages(
    actorId: string,
    channelId: string,
    query: { beforeSeq?: number; afterSeq?: number; limit?: number },
  ): Promise<{ data: MessageWithAuthor[]; lastReadSeq: number; highWatermark: number }> {
    const channel = await this.assertChannelAccess(this.database, actorId, channelId);
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 100);

    const conditions: string[] = [
      `m.channel_id = $1`,
      `NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_id = $2 AND b.blocked_id = m.author_id)
            OR (b.blocker_id = m.author_id AND b.blocked_id = $2)
       )`,
    ];
    const params: unknown[] = [channelId, actorId];

    let orderClause = 'ORDER BY m.sequence DESC';
    if (query.afterSeq !== undefined) {
      params.push(query.afterSeq);
      conditions.push(`m.sequence > $${params.length}`);
      orderClause = 'ORDER BY m.sequence ASC';
    } else if (query.beforeSeq !== undefined) {
      params.push(query.beforeSeq);
      conditions.push(`m.sequence < $${params.length}`);
    }

    params.push(limit);
    const res = await this.database.query<MessageRow>(
      `SELECT m.id, m.channel_id, m.author_id, p.display_name AS author_display_name,
              m.sequence, m.client_message_id, m.body_text, m.revision,
              m.edited_at, m.deleted_at, m.created_at
       FROM messages m
       JOIN profiles p ON p.user_id = m.author_id
       WHERE ${conditions.join(' AND ')}
       ${orderClause}
       LIMIT $${params.length}`,
      params,
    );

    const readRes = await this.database.query<{ last_read_seq: string | number }>(
      `SELECT last_read_seq FROM channel_reads WHERE channel_id = $1 AND user_id = $2`,
      [channelId, actorId],
    );

    const rows = query.afterSeq !== undefined ? res.rows : [...res.rows].reverse();
    const highWatermark = Math.max(0, Number(channel.next_sequence) - 1);

    return {
      data: rows.map(mapMessageRow),
      lastReadSeq: Number(readRes.rows[0]?.last_read_seq ?? 0),
      highWatermark,
    };
  }

  public async sendMessage(
    actorId: string,
    channelId: string,
    input: MessageCreate,
  ): Promise<{ message: MessageWithAuthor; replayed: boolean }> {
    const result = await this.database.withTransaction(async (client) => {
      const channel = await this.assertChannelAccess(client, actorId, channelId, true);
      if (channel.status !== 'active') {
        throw new AppError(422, 'INVALID_STATE', 'This channel is closed');
      }

      const existingRes = await client.query<MessageRow>(
        `SELECT m.id, m.channel_id, m.author_id, p.display_name AS author_display_name,
                m.sequence, m.client_message_id, m.body_text, m.revision,
                m.edited_at, m.deleted_at, m.created_at
         FROM messages m
         JOIN profiles p ON p.user_id = m.author_id
         WHERE m.channel_id = $1 AND m.author_id = $2 AND m.client_message_id = $3
         LIMIT 1`,
        [channelId, actorId, input.clientMessageId],
      );

      const existing = existingRes.rows[0];
      if (existing) {
        if (existing.deleted_at === null && existing.body_text === input.bodyText) {
          return {
            message: mapMessageRow(existing),
            replayed: true,
            event: null as WsEvent | null,
          };
        }
        throw new AppError(
          409,
          'CONFLICT',
          'A message with this clientMessageId already exists with different content',
        );
      }

      const sequence = Number(channel.next_sequence);
      await client.query(
        `UPDATE channels SET next_sequence = next_sequence + 1, updated_at = now() WHERE id = $1`,
        [channelId],
      );

      const insertedRes = await client.query<{ id: string; created_at: Date | string }>(
        `INSERT INTO messages (channel_id, author_id, sequence, client_message_id, body_text, revision)
         VALUES ($1, $2, $3, $4, $5, 1)
         RETURNING id, created_at`,
        [channelId, actorId, sequence, input.clientMessageId, input.bodyText],
      );
      const inserted = insertedRes.rows[0]!;

      const authorRes = await client.query<{ display_name: string }>(
        `SELECT display_name FROM profiles WHERE user_id = $1`,
        [actorId],
      );

      const message: MessageWithAuthor = {
        id: inserted.id,
        channelId,
        authorId: actorId,
        authorDisplayName: authorRes.rows[0]?.display_name ?? 'Learner',
        sequence,
        clientMessageId: input.clientMessageId,
        bodyText: input.bodyText,
        editedAt: null,
        deletedAt: null,
        revision: 1,
        createdAt: toIsoString(inserted.created_at),
      };

      const eventId = randomUUID();
      const occurredAt = message.createdAt;
      await client.query(
        `INSERT INTO outbox (id, type, aggregate_type, aggregate_id, scope, version, payload_minimal)
         VALUES ($1, 'message.created', 'message', $2, $3, $4, $5::jsonb)`,
        [
          eventId,
          message.id,
          `channel:${channelId}`,
          sequence,
          JSON.stringify({ messageId: message.id, channelId, sequence, revision: 1 }),
        ],
      );

      // Minimal notifications without private message snippets, honoring user prefs & quiet hours!
      const nowDate = new Date();
      if (channel.type === 'dm' && channel.conn_low_id && channel.conn_high_id) {
        const recipientId = channel.conn_low_id === actorId ? channel.conn_high_id : channel.conn_low_id;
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
          'dm.message',
          nowDate,
        );
        if (deliver) {
          await client.query(
            `INSERT INTO notifications (user_id, type, object_type, object_id, payload_minimal)
             VALUES ($1, 'dm.message', 'connection', $2, $3::jsonb)`,
            [recipientId, channel.connection_id, JSON.stringify({ channelId })],
          );
        }
      } else if (channel.space_id) {
        const recipientsRes = await client.query<{
          user_id: string;
          notification_json: unknown;
          quiet_hours_json: unknown;
          timezone: string | null;
        }>(
          `SELECT sm.user_id, pr.notification_json, pr.quiet_hours_json, pr.timezone
           FROM space_members sm
           LEFT JOIN preferences pr ON pr.user_id = sm.user_id
           WHERE sm.space_id = $1
             AND sm.status = 'active'
             AND sm.user_id <> $2
             AND NOT EXISTS (
               SELECT 1 FROM blocks b
               WHERE (b.blocker_id = sm.user_id AND b.blocked_id = $2)
                  OR (b.blocker_id = $2 AND b.blocked_id = sm.user_id)
             )`,
          [channel.space_id, actorId],
        );
        const eligibleUserIds: string[] = [];
        for (const r of recipientsRes.rows) {
          const deliver = shouldDeliverNotification(
            {
              notificationJson: parseNotificationJson(r.notification_json),
              quietHoursJson: parseQuietHoursJson(r.quiet_hours_json),
              timezone: r.timezone,
            },
            'space.message',
            nowDate,
          );
          if (deliver) {
            eligibleUserIds.push(r.user_id);
          }
        }
        if (eligibleUserIds.length > 0) {
          await client.query(
            `INSERT INTO notifications (user_id, type, object_type, object_id, payload_minimal)
             SELECT unnest($1::uuid[]), 'space.message', 'channel', $2, $3::jsonb`,
            [eligibleUserIds, channelId, JSON.stringify({ channelId, spaceId: channel.space_id })],
          );
        }
      }

      const event: WsEvent = {
        type: 'message.created',
        eventId,
        scope: { kind: 'channel', id: channelId },
        version: 1,
        occurredAt,
        payload: { messageId: message.id, channelId, sequence, revision: 1 },
      };

      return { message, replayed: false, event };
    });

    if (result.event) {
      this.wsGateway.broadcastEvent(result.event);
    }

    return { message: result.message, replayed: result.replayed };
  }

  public async editMessage(
    actorId: string,
    messageId: string,
    input: MessageUpdate,
  ): Promise<MessageWithAuthor> {
    const result = await this.database.withTransaction(async (client) => {
      const msgRes = await client.query<{
        id: string;
        channel_id: string;
        author_id: string;
        revision: number;
        deleted_at: Date | string | null;
      }>(
        `SELECT id, channel_id, author_id, revision, deleted_at
         FROM messages
         WHERE id = $1
         FOR UPDATE`,
        [messageId],
      );
      const msg = msgRes.rows[0];
      if (!msg) {
        throw new AppError(404, 'NOT_FOUND', 'Message not found');
      }
      const channel = await this.assertChannelAccess(client, actorId, msg.channel_id);
      if (channel.status !== 'active') {
        throw new AppError(422, 'INVALID_STATE', 'This channel is closed');
      }
      if (msg.author_id !== actorId) {
        throw new AppError(403, 'FORBIDDEN', 'Only the message author can edit this message');
      }
      if (msg.deleted_at !== null) {
        throw new AppError(422, 'INVALID_STATE', 'Deleted messages cannot be edited');
      }
      if (msg.revision !== input.expectedRevision) {
        throw new AppError(409, 'VERSION_CONFLICT', 'Message revision conflict', {
          currentVersion: msg.revision,
        });
      }

      const updatedRes = await client.query<MessageRow>(
        `UPDATE messages m
         SET body_text = $2,
             edited_at = now(),
             revision = revision + 1,
             updated_at = now()
         FROM profiles p
         WHERE m.id = $1 AND p.user_id = m.author_id
         RETURNING m.id, m.channel_id, m.author_id, p.display_name AS author_display_name,
                   m.sequence, m.client_message_id, m.body_text, m.revision,
                   m.edited_at, m.deleted_at, m.created_at`,
        [messageId, input.bodyText],
      );
      const message = mapMessageRow(updatedRes.rows[0]!);
      const eventId = randomUUID();
      await client.query(
        `INSERT INTO outbox (id, type, aggregate_type, aggregate_id, scope, version, payload_minimal)
         VALUES ($1, 'message.updated', 'message', $2, $3, $4, $5::jsonb)`,
        [
          eventId,
          message.id,
          `channel:${message.channelId}`,
          message.revision,
          JSON.stringify({ messageId: message.id, channelId: message.channelId, sequence: message.sequence, revision: message.revision }),
        ],
      );

      const event: WsEvent = {
        type: 'message.updated',
        eventId,
        scope: { kind: 'channel', id: message.channelId },
        version: message.revision,
        occurredAt: new Date().toISOString(),
        payload: { messageId: message.id, channelId: message.channelId, sequence: message.sequence, revision: message.revision },
      };

      return { message, event };
    });

    this.wsGateway.broadcastEvent(result.event);
    return result.message;
  }

  public async deleteMessage(actorId: string, messageId: string): Promise<MessageWithAuthor> {
    const result = await this.database.withTransaction(async (client) => {
      const msgRes = await client.query<{
        id: string;
        channel_id: string;
        author_id: string;
        deleted_at: Date | string | null;
      }>(
        `SELECT id, channel_id, author_id, deleted_at
         FROM messages
         WHERE id = $1
         FOR UPDATE`,
        [messageId],
      );
      const msg = msgRes.rows[0];
      if (!msg) {
        throw new AppError(404, 'NOT_FOUND', 'Message not found');
      }
      const channel = await this.assertChannelAccess(client, actorId, msg.channel_id);
      if (channel.status !== 'active') {
        throw new AppError(422, 'INVALID_STATE', 'This channel is closed');
      }
      const isStaff =
        channel.space_id !== null &&
        (channel.member_role === 'owner' ||
          channel.member_role === 'admin' ||
          channel.member_role === 'moderator');

      if (msg.author_id !== actorId && !isStaff) {
        throw new AppError(403, 'FORBIDDEN', 'Not permitted to delete this message');
      }

      const updatedRes = await client.query<MessageRow>(
        `UPDATE messages m
         SET body_text = '',
             deleted_at = COALESCE(deleted_at, now()),
             revision = CASE WHEN deleted_at IS NULL THEN revision + 1 ELSE revision END,
             updated_at = now()
         FROM profiles p
         WHERE m.id = $1 AND p.user_id = m.author_id
         RETURNING m.id, m.channel_id, m.author_id, p.display_name AS author_display_name,
                   m.sequence, m.client_message_id, m.body_text, m.revision,
                   m.edited_at, m.deleted_at, m.created_at`,
        [messageId],
      );
      const message = mapMessageRow(updatedRes.rows[0]!);
      const eventId = randomUUID();
      await client.query(
        `INSERT INTO outbox (id, type, aggregate_type, aggregate_id, scope, version, payload_minimal)
         VALUES ($1, 'message.deleted', 'message', $2, $3, $4, $5::jsonb)`,
        [
          eventId,
          message.id,
          `channel:${message.channelId}`,
          message.revision,
          JSON.stringify({ messageId: message.id, channelId: message.channelId, sequence: message.sequence, revision: message.revision }),
        ],
      );

      const event: WsEvent = {
        type: 'message.deleted',
        eventId,
        scope: { kind: 'channel', id: message.channelId },
        version: message.revision,
        occurredAt: new Date().toISOString(),
        payload: { messageId: message.id, channelId: message.channelId, sequence: message.sequence, revision: message.revision },
      };

      return { message, event };
    });

    this.wsGateway.broadcastEvent(result.event);
    return result.message;
  }

  public async acknowledgeRead(
    actorId: string,
    channelId: string,
    input: ReadAck,
  ): Promise<{ lastReadSeq: number }> {
    const channel = await this.assertChannelAccess(this.database, actorId, channelId);
    const highWatermark = Math.max(0, Number(channel.next_sequence) - 1);
    const clampedSeq = Math.max(0, Math.min(input.lastReadSeq, highWatermark));

    const res = await this.database.query<{ last_read_seq: string | number }>(
      `INSERT INTO channel_reads (channel_id, user_id, last_read_seq, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (channel_id, user_id)
       DO UPDATE SET
         last_read_seq = GREATEST(channel_reads.last_read_seq, EXCLUDED.last_read_seq),
         updated_at = now()
       RETURNING last_read_seq`,
      [channelId, actorId, clampedSeq],
    );
    return { lastReadSeq: Number(res.rows[0]?.last_read_seq ?? clampedSeq) };
  }

  private async assertChannelAccess(
    executor: SqlExecutor,
    actorId: string,
    channelId: string,
    lockChannel = false,
  ): Promise<ChannelAccessRow> {
    const lockSql = lockChannel ? 'FOR UPDATE OF ch' : '';
    const res = await executor.query<ChannelAccessRow>(
      `SELECT ch.id, ch.space_id, ch.connection_id, ch.type, ch.status, ch.next_sequence,
              sm.role AS member_role, sm.status AS member_status,
              conn.status AS conn_status, conn.user_low_id AS conn_low_id, conn.user_high_id AS conn_high_id,
              CASE WHEN conn.id IS NOT NULL THEN EXISTS (
                SELECT 1 FROM blocks b
                WHERE (b.blocker_id = conn.user_low_id AND b.blocked_id = conn.user_high_id)
                   OR (b.blocker_id = conn.user_high_id AND b.blocked_id = conn.user_low_id)
              ) ELSE false END AS is_blocked
       FROM channels ch
       LEFT JOIN space_members sm ON sm.space_id = ch.space_id AND sm.user_id = $2
       LEFT JOIN connections conn ON conn.id = ch.connection_id
       WHERE ch.id = $1
       ${lockSql}`,
      [channelId, actorId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new AppError(404, 'NOT_FOUND', 'Channel not found');
    }

    if (row.space_id !== null) {
      if (row.member_status !== 'active') {
        throw new AppError(404, 'NOT_FOUND', 'Channel not found');
      }
      return row;
    }

    if (
      row.connection_id !== null &&
      row.conn_status === 'accepted' &&
      !row.is_blocked &&
      (row.conn_low_id === actorId || row.conn_high_id === actorId)
    ) {
      return row;
    }

    throw new AppError(404, 'NOT_FOUND', 'Channel not found');
  }
}
