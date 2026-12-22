import { Inject, Injectable } from '@nestjs/common';
import { UuidSchema, z } from '@studyos/contracts';
import { AppError } from '../common/app-error.js';
import { DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import { toIsoString } from '../me/profile-mappers.js';

export const RadarModeSchema = z.enum([
  'silent_cowork',
  'active_discussion',
  'exam_prep',
  'research',
]);
export type RadarMode = z.infer<typeof RadarModeSchema>;

export const SkillKindSchema = z.enum(['teach', 'learn']);
export type SkillKind = z.infer<typeof SkillKindSchema>;

export const SkillLevelSchema = z.enum(['beginner', 'intermediate', 'advanced']);
export type SkillLevel = z.infer<typeof SkillLevelSchema>;

export const RadarPresenceUpsertSchema = z
  .object({
    topicLabel: z.string().trim().min(1).max(120),
    topicSlug: z.string().trim().min(1).max(120).optional(),
    mode: RadarModeSchema,
    focusSessionId: UuidSchema.nullable().optional(),
    note: z.string().trim().max(300).nullable().optional(),
    durationMinutes: z.number().int().min(15).max(240).optional(),
  })
  .strict();
export type RadarPresenceUpsert = z.infer<typeof RadarPresenceUpsertSchema>;

export const SkillUpsertSchema = z
  .object({
    kind: SkillKindSchema,
    topicLabel: z.string().trim().min(1).max(120),
    topicSlug: z.string().trim().min(1).max(120).optional(),
    level: SkillLevelSchema,
    note: z.string().trim().max(300).nullable().optional(),
  })
  .strict();
export type SkillUpsert = z.infer<typeof SkillUpsertSchema>;

export interface RadarPresenceView {
  userId: string;
  displayName: string;
  topicLabel: string;
  topicSlug: string;
  mode: RadarMode;
  focusSessionId: string | null;
  note: string | null;
  expiresAt: string;
}

export interface SkillEntryView {
  id: string;
  userId: string;
  displayName: string;
  kind: SkillKind;
  topicSlug: string;
  topicLabel: string;
  level: SkillLevel;
  note: string | null;
  createdAt: string;
}

export function slugifyTopic(label: string): string {
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
  if (!slug) {
    throw new AppError(400, 'BAD_REQUEST', 'Topic label must contain at least one alphanumeric character');
  }
  return slug;
}

@Injectable()
export class RadarService {
  public constructor(@Inject(DATABASE_SERVICE) private readonly database: DatabaseService) {}

  public async listRadar(actorId: string): Promise<{ data: RadarPresenceView[] }> {
    const res = await this.database.query<{
      user_id: string;
      display_name: string | null;
      topic_label: string;
      topic_slug: string;
      mode: RadarMode;
      focus_session_id: string | null;
      note: string | null;
      expires_at: Date | string;
    }>(
      `SELECT r.user_id,
              p.display_name,
              r.topic_label,
              r.topic_slug,
              r.mode,
              r.focus_session_id,
              r.note,
              r.expires_at
       FROM radar_presence r
       LEFT JOIN profiles p ON p.user_id = r.user_id
       WHERE r.expires_at > now()
         AND NOT EXISTS (
           SELECT 1 FROM blocks b
           WHERE (b.blocker_id = $1 AND b.blocked_id = r.user_id)
              OR (b.blocker_id = r.user_id AND b.blocked_id = $1)
         )
       ORDER BY r.expires_at DESC
       LIMIT 100`,
      [actorId],
    );

    return {
      data: res.rows.map((row) => ({
        userId: row.user_id,
        displayName: row.display_name ?? 'Learner',
        topicLabel: row.topic_label,
        topicSlug: row.topic_slug,
        mode: row.mode,
        focusSessionId: row.focus_session_id,
        note: row.note,
        expiresAt: toIsoString(row.expires_at),
      })),
    };
  }

  public async upsertPresence(
    actorId: string,
    input: RadarPresenceUpsert,
  ): Promise<RadarPresenceView> {
    const topicSlug = input.topicSlug ? slugifyTopic(input.topicSlug) : slugifyTopic(input.topicLabel);
    const clampedMinutes = Math.max(15, Math.min(240, input.durationMinutes ?? 60));
    const expiresAt = new Date(Date.now() + clampedMinutes * 60_000).toISOString();

    if (input.focusSessionId) {
      const sessRes = await this.database.query<{ id: string }>(
        `SELECT id FROM focus_sessions WHERE id = $1 AND creator_id = $2 LIMIT 1`,
        [input.focusSessionId, actorId],
      );
      if (!sessRes.rows[0]) {
        throw new AppError(404, 'NOT_FOUND', 'Focus session not found');
      }
    }

    const res = await this.database.query<{
      user_id: string;
      topic_label: string;
      topic_slug: string;
      mode: RadarMode;
      focus_session_id: string | null;
      note: string | null;
      expires_at: Date | string;
    }>(
      `INSERT INTO radar_presence (user_id, topic_label, topic_slug, mode, focus_session_id, note, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)
       ON CONFLICT (user_id)
       DO UPDATE SET
         topic_label = EXCLUDED.topic_label,
         topic_slug = EXCLUDED.topic_slug,
         mode = EXCLUDED.mode,
         focus_session_id = EXCLUDED.focus_session_id,
         note = EXCLUDED.note,
         expires_at = EXCLUDED.expires_at,
         created_at = now()
       RETURNING user_id, topic_label, topic_slug, mode, focus_session_id, note, expires_at`,
      [
        actorId,
        input.topicLabel,
        topicSlug,
        input.mode,
        input.focusSessionId ?? null,
        input.note ?? null,
        expiresAt,
      ],
    );
    const profileRes = await this.database.query<{ display_name: string }>(
      `SELECT display_name FROM profiles WHERE user_id = $1 LIMIT 1`,
      [actorId],
    );
    const row = res.rows[0]!;
    return {
      userId: row.user_id,
      displayName: profileRes.rows[0]?.display_name ?? 'Learner',
      topicLabel: row.topic_label,
      topicSlug: row.topic_slug,
      mode: row.mode,
      focusSessionId: row.focus_session_id,
      note: row.note,
      expiresAt: toIsoString(row.expires_at),
    };
  }

  public async clearPresence(actorId: string): Promise<{ ok: true }> {
    await this.database.query(`DELETE FROM radar_presence WHERE user_id = $1`, [actorId]);
    return { ok: true };
  }

  public async listSkills(
    actorId: string,
    filters: { kind?: SkillKind; topicSlug?: string },
  ): Promise<{ data: SkillEntryView[] }> {
    const conditions: string[] = [
      `NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_id = $1 AND b.blocked_id = s.user_id)
            OR (b.blocker_id = s.user_id AND b.blocked_id = $1)
       )`,
    ];
    const params: unknown[] = [actorId];

    if (filters.kind) {
      params.push(filters.kind);
      conditions.push(`s.kind = $${params.length}`);
    }
    if (filters.topicSlug) {
      params.push(slugifyTopic(filters.topicSlug));
      conditions.push(`s.topic_slug = $${params.length}`);
    }

    const res = await this.database.query<{
      id: string;
      user_id: string;
      display_name: string | null;
      kind: SkillKind;
      topic_slug: string;
      topic_label: string;
      level: SkillLevel;
      note: string | null;
      created_at: Date | string;
    }>(
      `SELECT s.id, s.user_id, p.display_name, s.kind, s.topic_slug, s.topic_label,
              s.level, s.note, s.created_at
       FROM skill_exchange_entries s
       LEFT JOIN profiles p ON p.user_id = s.user_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY s.created_at DESC
       LIMIT 100`,
      params,
    );

    return {
      data: res.rows.map((row) => ({
        id: row.id,
        userId: row.user_id,
        displayName: row.display_name ?? 'Learner',
        kind: row.kind,
        topicSlug: row.topic_slug,
        topicLabel: row.topic_label,
        level: row.level,
        note: row.note,
        createdAt: toIsoString(row.created_at),
      })),
    };
  }

  public async upsertSkill(actorId: string, input: SkillUpsert): Promise<SkillEntryView> {
    const topicSlug = input.topicSlug ? slugifyTopic(input.topicSlug) : slugifyTopic(input.topicLabel);
    const res = await this.database.query<{
      id: string;
      user_id: string;
      kind: SkillKind;
      topic_slug: string;
      topic_label: string;
      level: SkillLevel;
      note: string | null;
      created_at: Date | string;
    }>(
      `INSERT INTO skill_exchange_entries (user_id, kind, topic_slug, topic_label, level, note)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, kind, topic_slug)
       DO UPDATE SET
         topic_label = EXCLUDED.topic_label,
         level = EXCLUDED.level,
         note = EXCLUDED.note
       RETURNING id, user_id, kind, topic_slug, topic_label, level, note, created_at`,
      [actorId, input.kind, topicSlug, input.topicLabel, input.level, input.note ?? null],
    );
    const profileRes = await this.database.query<{ display_name: string }>(
      `SELECT display_name FROM profiles WHERE user_id = $1 LIMIT 1`,
      [actorId],
    );
    const row = res.rows[0]!;
    return {
      id: row.id,
      userId: row.user_id,
      displayName: profileRes.rows[0]?.display_name ?? 'Learner',
      kind: row.kind,
      topicSlug: row.topic_slug,
      topicLabel: row.topic_label,
      level: row.level,
      note: row.note,
      createdAt: toIsoString(row.created_at),
    };
  }

  public async deleteSkill(actorId: string, skillId: string): Promise<{ ok: true; id: string }> {
    const res = await this.database.query<{ id: string }>(
      `DELETE FROM skill_exchange_entries WHERE id = $1 AND user_id = $2 RETURNING id`,
      [skillId, actorId],
    );
    if (!res.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Skill entry not found');
    }
    return { ok: true, id: res.rows[0].id };
  }
}
