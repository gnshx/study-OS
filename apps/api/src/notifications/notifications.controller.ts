import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { ApiEnv } from '@studyos/config';
import { UuidSchema, z } from '@studyos/contracts';
import type { Request } from 'express';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { API_ENV, DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import { toIsoString } from '../me/profile-mappers.js';

const NotificationsQuerySchema = z.object({
  unreadOnly: z
    .preprocess((v) => (v === 'true' ? true : v === 'false' ? false : v), z.boolean())
    .default(false),
});
type NotificationsQuery = z.infer<typeof NotificationsQuerySchema>;

export const PushDeviceRegisterSchema = z
  .object({
    token: z.string().trim().min(10).max(4096),
    platform: z.enum(['android', 'ios', 'web']),
  })
  .strict();
export type PushDeviceRegisterInput = z.infer<typeof PushDeviceRegisterSchema>;

const PUSH_TOKEN_ENVELOPE_VERSION = 1;
const PUSH_GCM_IV_LENGTH = 12;
const PUSH_GCM_TAG_LENGTH = 16;
let ephemeralDevPushKey: Buffer | null = null;

export function resolvePushEncryptionKey(nodeEnv: string, rawKey?: string): Buffer {
  const configured = (rawKey ?? process.env.PUSH_ENCRYPTION_KEY)?.trim();
  if (configured && configured.length > 0) {
    let decoded: Buffer;
    if (/^[a-fA-F0-9]{64}$/.test(configured)) {
      decoded = Buffer.from(configured, 'hex');
    } else {
      decoded = Buffer.from(configured, 'base64');
    }
    if (decoded.byteLength !== 32) {
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'PUSH_ENCRYPTION_KEY must decode to 32 bytes');
    }
    return decoded;
  }

  if (nodeEnv === 'staging' || nodeEnv === 'production') {
    throw new AppError(503, 'SERVICE_UNAVAILABLE', 'PUSH_ENCRYPTION_KEY is not configured');
  }

  if (ephemeralDevPushKey === null) {
    ephemeralDevPushKey = randomBytes(32);
  }
  return ephemeralDevPushKey;
}

export function encryptPushToken(token: string, key: Buffer): Buffer {
  const iv = randomBytes(PUSH_GCM_IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from([PUSH_TOKEN_ENVELOPE_VERSION]), iv, authTag, ciphertext]);
}

export function decryptPushToken(envelope: Buffer, key: Buffer): string {
  const minLen = 1 + PUSH_GCM_IV_LENGTH + PUSH_GCM_TAG_LENGTH + 1;
  if (envelope.byteLength < minLen || envelope[0] !== PUSH_TOKEN_ENVELOPE_VERSION) {
    throw new Error('Invalid encrypted push token envelope');
  }
  const ivStart = 1;
  const tagStart = ivStart + PUSH_GCM_IV_LENGTH;
  const dataStart = tagStart + PUSH_GCM_TAG_LENGTH;
  const iv = envelope.subarray(ivStart, tagStart);
  const authTag = envelope.subarray(tagStart, dataStart);
  const ciphertext = envelope.subarray(dataStart);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export interface NotificationView {
  id: string;
  userId: string;
  type: string;
  objectType: string;
  objectId: string;
  readAt: string | null;
  payloadMinimal: Record<string, unknown>;
  createdAt: string;
}

function requireActor(req: Request): Actor {
  if (!req.actor) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.actor;
}

@Controller('notifications')
export class NotificationsController {
  public constructor(
    @Inject(DATABASE_SERVICE) private readonly database: DatabaseService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  @Get()
  public async list(
    @Req() req: Request,
    @Query(new ZodValidationPipe(NotificationsQuerySchema)) query: NotificationsQuery,
  ): Promise<{ data: NotificationView[] }> {
    const actor = requireActor(req);
    const unreadClause = query.unreadOnly ? 'AND read_at IS NULL' : '';
    const res = await this.database.query<{
      id: string;
      user_id: string;
      type: string;
      object_type: string;
      object_id: string;
      read_at: Date | string | null;
      payload_minimal: Record<string, unknown>;
      created_at: Date | string;
    }>(
      `SELECT id, user_id, type, object_type, object_id, read_at, payload_minimal, created_at
       FROM notifications
       WHERE user_id = $1 ${unreadClause}
       ORDER BY created_at DESC
       LIMIT 50`,
      [actor.userId],
    );

    return {
      data: res.rows.map((row) => ({
        id: row.id,
        userId: row.user_id,
        type: row.type,
        objectType: row.object_type,
        objectId: row.object_id,
        readAt: row.read_at ? toIsoString(row.read_at) : null,
        payloadMinimal: row.payload_minimal ?? {},
        createdAt: toIsoString(row.created_at),
      })),
    };
  }

  @Put(':id/read')
  @HttpCode(200)
  public async markRead(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) notificationId: string,
  ): Promise<{ ok: true }> {
    const actor = requireActor(req);
    const res = await this.database.query(
      `UPDATE notifications
       SET read_at = COALESCE(read_at, now())
       WHERE id = $1 AND user_id = $2`,
      [notificationId, actor.userId],
    );
    if ((res.rowCount ?? 0) === 0) {
      throw new AppError(404, 'NOT_FOUND', 'Notification not found');
    }
    return { ok: true };
  }

  @Post('devices')
  @HttpCode(201)
  public async registerDevice(
    @Req() req: Request,
    @Body(new ZodValidationPipe(PushDeviceRegisterSchema)) body: PushDeviceRegisterInput,
  ): Promise<{ id: string; platform: 'android' | 'ios' | 'web'; active: boolean; createdAt: string }> {
    const actor = requireActor(req);
    const key = resolvePushEncryptionKey(this.env.NODE_ENV);
    const encryptedToken = encryptPushToken(body.token, key);

    const res = await this.database.query<{
      id: string;
      platform: 'android' | 'ios' | 'web';
      active: boolean;
      created_at: Date | string;
    }>(
      `INSERT INTO push_devices (user_id, provider_token_encrypted, platform, active, last_seen_at)
       VALUES ($1, $2, $3, true, now())
       RETURNING id, platform, active, created_at`,
      [actor.userId, encryptedToken, body.platform],
    );
    const row = res.rows[0]!;
    return {
      id: row.id,
      platform: row.platform,
      active: row.active,
      createdAt: toIsoString(row.created_at),
    };
  }

  @Delete('devices/:id')
  @HttpCode(200)
  public async deleteDevice(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) deviceId: string,
  ): Promise<{ ok: true; id: string }> {
    const actor = requireActor(req);
    const res = await this.database.query<{ id: string }>(
      `DELETE FROM push_devices
       WHERE id = $1 AND user_id = $2
       RETURNING id`,
      [deviceId, actor.userId],
    );
    if (!res.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Push device not found');
    }
    return { ok: true, id: res.rows[0].id };
  }
}
