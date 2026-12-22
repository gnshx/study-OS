import { IsoDateTimeSchema, UuidSchema } from '@studyos/contracts';
import { z } from 'zod';
import { apiFetch } from './api-client';
import { getSessionCsrfToken } from './session';

export const RADAR_QUERY_KEYS = {
  presence: ['radar', 'presence'] as const,
  skills: (kind?: SkillKind | '', topicSlug?: string) =>
    ['radar', 'skills', kind ?? '', topicSlug ?? ''] as const,
};

export const RadarModeSchema = z.enum([
  'quiet_focus',
  'structured_checkins',
  'discussion',
  'exam_prep',
  'problem_solving',
]);
export type RadarMode = z.infer<typeof RadarModeSchema>;

export const RADAR_MODE_LABELS: Record<RadarMode, string> = {
  quiet_focus: 'Quiet focus',
  structured_checkins: 'Structured check-ins',
  discussion: 'Discussion',
  exam_prep: 'Exam prep',
  problem_solving: 'Problem solving',
};

export const RadarPresenceViewSchema = z
  .object({
    userId: UuidSchema,
    displayName: z.string().min(1),
    topicLabel: z.string().min(1),
    topicSlug: z.string().min(1),
    mode: z.string().min(1),
    focusSessionId: UuidSchema.nullable().optional(),
    note: z.string().nullable().optional(),
    expiresAt: IsoDateTimeSchema,
  })
  .passthrough();
export type RadarPresenceView = z.infer<typeof RadarPresenceViewSchema>;

export const RadarListResponseSchema = z.object({
  data: z.array(RadarPresenceViewSchema),
});

export const RadarPresenceInputSchema = z
  .object({
    topicLabel: z.string().trim().min(1, 'Topic is required').max(100),
    topicSlug: z.string().trim().min(1).max(100).optional(),
    mode: z.string().trim().min(1).max(60),
    focusSessionId: UuidSchema.nullable().optional(),
    note: z.string().trim().max(240).optional(),
    durationMinutes: z.number().int().min(15).max(240).optional(),
  })
  .strict();
export type RadarPresenceInput = z.infer<typeof RadarPresenceInputSchema>;

export const SkillKindSchema = z.enum(['teach', 'learn']);
export type SkillKind = z.infer<typeof SkillKindSchema>;

export const SkillLevelSchema = z.enum(['beginner', 'intermediate', 'advanced']);
export type SkillLevel = z.infer<typeof SkillLevelSchema>;

export const SkillEntryViewSchema = z
  .object({
    id: UuidSchema,
    userId: UuidSchema,
    displayName: z.string().optional(),
    kind: SkillKindSchema,
    topicLabel: z.string().min(1),
    topicSlug: z.string().min(1),
    level: z.string().min(1),
    note: z.string().nullable().optional(),
    createdAt: IsoDateTimeSchema.optional(),
  })
  .passthrough();
export type SkillEntryView = z.infer<typeof SkillEntryViewSchema>;

export const SkillListResponseSchema = z.object({
  data: z.array(SkillEntryViewSchema),
});

export const SkillUpsertInputSchema = z
  .object({
    kind: SkillKindSchema,
    topicLabel: z.string().trim().min(1, 'Topic is required').max(100),
    topicSlug: z.string().trim().min(1).max(100).optional(),
    level: z.string().trim().min(1).max(40),
    note: z.string().trim().max(240).optional(),
  })
  .strict();
export type SkillUpsertInput = z.infer<typeof SkillUpsertInputSchema>;

const OkSchema = z.object({ ok: z.boolean() }).passthrough();

function resolveCsrfToken(explicit?: string): string | undefined {
  return explicit ?? getSessionCsrfToken();
}

export async function listRadar(signal?: AbortSignal) {
  return apiFetch('/api/v1/radar', {
    schema: RadarListResponseSchema,
    signal,
  });
}

export async function upsertRadarPresence(
  input: RadarPresenceInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<RadarPresenceView> {
  const validated = RadarPresenceInputSchema.parse(input);
  return apiFetch('/api/v1/radar/presence', {
    method: 'PUT',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: RadarPresenceViewSchema,
    signal,
  });
}

export async function clearRadarPresence(
  csrfToken?: string,
  signal?: AbortSignal,
) {
  return apiFetch('/api/v1/radar/presence', {
    method: 'DELETE',
    csrfToken: resolveCsrfToken(csrfToken),
    schema: OkSchema,
    signal,
  });
}

export async function listSkills(
  filters: { kind?: SkillKind; topicSlug?: string } = {},
  signal?: AbortSignal,
) {
  const params = new URLSearchParams();
  if (filters.kind) {
    params.set('kind', filters.kind);
  }
  if (filters.topicSlug && filters.topicSlug.trim().length > 0) {
    params.set('topicSlug', filters.topicSlug.trim());
  }
  const qs = params.toString();
  return apiFetch(`/api/v1/skills${qs ? `?${qs}` : ''}`, {
    schema: SkillListResponseSchema,
    signal,
  });
}

export async function upsertSkill(
  input: SkillUpsertInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<SkillEntryView> {
  const validated = SkillUpsertInputSchema.parse(input);
  return apiFetch('/api/v1/skills', {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: SkillEntryViewSchema,
    signal,
  });
}

export async function deleteSkill(
  skillId: string,
  csrfToken?: string,
  signal?: AbortSignal,
) {
  const validId = UuidSchema.parse(skillId);
  return apiFetch(`/api/v1/skills/${encodeURIComponent(validId)}`, {
    method: 'DELETE',
    csrfToken: resolveCsrfToken(csrfToken),
    schema: z.union([OkSchema, z.undefined()]),
    signal,
  });
}
