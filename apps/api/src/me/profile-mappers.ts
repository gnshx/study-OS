import { AppError } from '../common/app-error.js';
import type { ApiEnv } from '@studyos/config';
import {
  type DeclaredLevel,
  DeclaredLevelSchema,
  type GoalType,
  GoalTypeSchema,
  GoalVisibilitySchema,
  LocalTimeSchema,
  type StudyStyle,
  StudyStyleSchema,
  type Theme,
  ThemeSchema,
  z,
} from '@studyos/contracts';

export const DEFAULT_PROFILE_TIMEZONE = 'Asia/Kolkata';
export const DEFAULT_STUDY_STYLE: StudyStyle = 'flexible';
export const MEMORY_CONSENT_VERSION = '2026-12-01';
export const DEV_TOKEN_TTL_SECONDS = 3600;
export const LANGUAGE_TAG_REGEX = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/;

export type DbDeclaredLevel = 'beginner' | 'intermediate' | 'advanced' | 'researcher';
export type DbStudyStyle = 'deep_solo' | 'silent_cowork' | 'active_discussion' | 'mixed';
export type DbGoalType =
  | 'exam_prep'
  | 'coursework'
  | 'self_study'
  | 'research'
  | 'project'
  | 'skill_building';

const DECLARED_LEVEL_TO_DB: Record<DeclaredLevel, DbDeclaredLevel> = {
  beginner: 'beginner',
  intermediate: 'intermediate',
  advanced: 'advanced',
  research: 'researcher',
};

const DB_TO_DECLARED_LEVEL: Record<DbDeclaredLevel, DeclaredLevel> = {
  beginner: 'beginner',
  intermediate: 'intermediate',
  advanced: 'advanced',
  researcher: 'research',
};

const STUDY_STYLE_TO_DB: Record<StudyStyle, DbStudyStyle> = {
  quiet_focus: 'deep_solo',
  structured_checkins: 'silent_cowork',
  collaborative_discussion: 'active_discussion',
  flexible: 'mixed',
};

const DB_TO_STUDY_STYLE: Record<DbStudyStyle, StudyStyle> = {
  deep_solo: 'quiet_focus',
  silent_cowork: 'structured_checkins',
  active_discussion: 'collaborative_discussion',
  mixed: 'flexible',
};

const GOAL_TYPE_TO_DB: Record<GoalType, DbGoalType> = {
  exam_prep: 'exam_prep',
  coursework: 'coursework',
  skill_building: 'skill_building',
  research: 'research',
  project: 'project',
  other: 'self_study',
};

const DB_TO_GOAL_TYPE: Record<DbGoalType, GoalType> = {
  exam_prep: 'exam_prep',
  coursework: 'coursework',
  self_study: 'other',
  research: 'research',
  project: 'project',
  skill_building: 'skill_building',
};

export const QuietHoursSchema = z
  .object({
    enabled: z.boolean(),
    startLocal: LocalTimeSchema,
    endLocal: LocalTimeSchema,
  })
  .strict();
export type QuietHours = z.infer<typeof QuietHoursSchema>;

export const GoalCreateSchema = z
  .object({
    goalType: GoalTypeSchema,
    title: z.string().trim().min(1).max(120),
    intent: z.string().trim().max(400).default(''),
    visibility: GoalVisibilitySchema.default('private'),
  })
  .strict();
export type GoalCreateInput = z.infer<typeof GoalCreateSchema>;

export const DevTokenRequestSchema = z
  .object({
    email: z.string().trim().email().max(254),
    displayName: z.string().trim().min(1).max(80).optional(),
  })
  .strict();
export type DevTokenRequest = z.infer<typeof DevTokenRequestSchema>;

export function isDevFixtureModeEnabled(env: Pick<ApiEnv, 'AUTH_MODE' | 'NODE_ENV'>): boolean {
  return (
    env.AUTH_MODE === 'dev_fixture' &&
    (env.NODE_ENV === 'development' || env.NODE_ENV === 'test')
  );
}

export function isSecureCookieEnv(env: Pick<ApiEnv, 'NODE_ENV'>): boolean {
  return env.NODE_ENV === 'staging' || env.NODE_ENV === 'production';
}

export function toDbDeclaredLevel(value: DeclaredLevel | null): DbDeclaredLevel | null {
  if (value === null) {
    return null;
  }
  return DECLARED_LEVEL_TO_DB[value];
}

export function fromDbDeclaredLevel(value: string | null): DeclaredLevel | null {
  if (value === null) {
    return null;
  }
  if (value in DB_TO_DECLARED_LEVEL) {
    return DB_TO_DECLARED_LEVEL[value as DbDeclaredLevel];
  }
  const parsed = DeclaredLevelSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function toDbStudyStyle(value: StudyStyle): DbStudyStyle {
  return STUDY_STYLE_TO_DB[value];
}

export function fromDbStudyStyle(value: string | null): StudyStyle {
  if (value !== null && value in DB_TO_STUDY_STYLE) {
    return DB_TO_STUDY_STYLE[value as DbStudyStyle];
  }
  const parsed = StudyStyleSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_STUDY_STYLE;
}

export function toDbGoalType(value: GoalType): DbGoalType {
  return GOAL_TYPE_TO_DB[value];
}

export function fromDbGoalType(value: string): GoalType {
  if (value in DB_TO_GOAL_TYPE) {
    return DB_TO_GOAL_TYPE[value as DbGoalType];
  }
  return GoalTypeSchema.parse(value);
}

export function fromDbTheme(value: string): Theme {
  const parsed = ThemeSchema.safeParse(value);
  return parsed.success ? parsed.data : 'system';
}

export function toIsoString(value: Date | string): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('Invalid timestamp value');
  }
  return parsed.toISOString();
}

export function formatLocalTime(value: string): string {
  const hhmm = value.trim().slice(0, 5);
  return LocalTimeSchema.parse(hhmm);
}

export function deriveSafeDisplayName(email: string | null): string {
  if (!email) {
    return 'Learner';
  }
  const atIndex = email.indexOf('@');
  const localPart = atIndex > 0 ? email.slice(0, atIndex) : email;
  const cleaned = localPart
    .replace(/[._-]+/g, ' ')
    .replace(/[^a-zA-Z0-9 ]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned.length > 0 ? cleaned : 'Learner';
}

export function parseNotificationJson(raw: unknown): Record<string, boolean> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'boolean') {
      result[key] = value;
    }
  }
  return result;
}

export function parseQuietHoursJson(raw: unknown): QuietHours | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  if (Object.keys(raw).length === 0) {
    return null;
  }
  const parsed = QuietHoursSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function computeOnboardingComplete(
  displayName: string,
  declaredLevel: DeclaredLevel | null,
  topicCount: number,
): boolean {
  return displayName.trim().length > 0 && (declaredLevel !== null || topicCount > 0);
}

export function getPgErrorCode(error: unknown): string | undefined {
  if (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    typeof error.code === 'string'
  ) {
    return error.code;
  }
  return undefined;
}

export function assertValidIanaTimezone(timezone: string): void {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid IANA timezone', { timezone });
  }
}
