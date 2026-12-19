import { Controller, Get, HttpCode, Inject, Param, Put, Query, Req } from '@nestjs/common';
import { UuidSchema, z } from '@studyos/contracts';
import type { Request } from 'express';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import { toIsoString } from '../me/profile-mappers.js';

const NotificationsQuerySchema = z.object({
  unreadOnly: z
    .preprocess((v) => (v === 'true' ? true : v === 'false' ? false : v), z.boolean())
    .default(false),
});
type NotificationsQuery = z.infer<typeof NotificationsQuerySchema>;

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
  public constructor(@Inject(DATABASE_SERVICE) private readonly database: DatabaseService) {}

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
}
