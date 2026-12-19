import { IsoDateTimeSchema, UuidSchema } from './common.js';
import { z } from './zod.js';

export const DeclaredLevelSchema = z
  .enum(['beginner', 'intermediate', 'advanced', 'research'])
  .openapi('DeclaredLevel');
export type DeclaredLevel = z.infer<typeof DeclaredLevelSchema>;

export const StudyStyleSchema = z
  .enum(['quiet_focus', 'structured_checkins', 'collaborative_discussion', 'flexible'])
  .openapi('StudyStyle');
export type StudyStyle = z.infer<typeof StudyStyleSchema>;

export const ThemeSchema = z.enum(['light', 'dark', 'system']).openapi('Theme');
export type Theme = z.infer<typeof ThemeSchema>;

export const GoalTypeSchema = z
  .enum(['exam_prep', 'coursework', 'skill_building', 'research', 'project', 'other'])
  .openapi('GoalType');
export type GoalType = z.infer<typeof GoalTypeSchema>;

export const GoalVisibilitySchema = z
  .enum(['private', 'discoverable'])
  .openapi('GoalVisibility');
export type GoalVisibility = z.infer<typeof GoalVisibilitySchema>;

export const LocalTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected 24-hour local time in HH:MM format')
  .openapi({ example: '09:00' });
export type LocalTime = z.infer<typeof LocalTimeSchema>;

export const AvailabilityWindowSchema = z
  .object({
    id: UuidSchema.optional(),
    weekday: z.number().int().min(0).max(6),
    localStart: LocalTimeSchema,
    localEnd: LocalTimeSchema,
    timezone: z.string().trim().min(1).max(64),
  })
  .strict()
  .refine((window) => window.localStart < window.localEnd, {
    message: 'localStart must be earlier than localEnd',
    path: ['localEnd'],
  })
  .openapi('AvailabilityWindow');
export type AvailabilityWindow = z.infer<typeof AvailabilityWindowSchema>;

export const GoalSchema = z
  .object({
    id: UuidSchema,
    userId: UuidSchema,
    goalType: GoalTypeSchema,
    title: z.string().trim().min(1).max(160),
    intent: z.string().trim().max(400),
    active: z.boolean(),
    visibility: GoalVisibilitySchema,
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .strict()
  .openapi('Goal');
export type Goal = z.infer<typeof GoalSchema>;

export const ProfileSchema = z
  .object({
    userId: UuidSchema,
    displayName: z.string().trim().min(1).max(80),
    avatarResourceId: UuidSchema.nullable(),
    universityLabel: z.string().trim().max(120).nullable(),
    fieldOfStudy: z.string().trim().max(120).nullable(),
    declaredLevel: DeclaredLevelSchema.nullable(),
    bio: z.string().trim().max(500),
    timezone: z.string().trim().min(1).max(64),
    style: StudyStyleSchema,
    discoverable: z.boolean(),
    topicIds: z.array(UuidSchema).max(30),
    languages: z.array(z.string().trim().min(2).max(35)).max(10),
    goals: z.array(GoalSchema),
    availabilityWindows: z.array(AvailabilityWindowSchema),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .strict()
  .openapi('Profile');
export type Profile = z.infer<typeof ProfileSchema>;

/**
 * Public discovery projection. Strictly excludes email, exact availability windows,
 * and birth date (ADR-009 / 04-LLD.md §2).
 */
export const PublicProfileProjectionSchema = z
  .object({
    userId: UuidSchema,
    displayName: z.string().trim().min(1).max(80),
    avatarResourceId: UuidSchema.nullable(),
    universityLabel: z.string().trim().max(120).nullable(),
    fieldOfStudy: z.string().trim().max(120).nullable(),
    declaredLevel: DeclaredLevelSchema.nullable(),
    bio: z.string().trim().max(500),
    style: StudyStyleSchema,
    topicIds: z.array(UuidSchema).max(30),
    languages: z.array(z.string().trim().min(2).max(35)).max(10),
    discoverableGoals: z.array(
      z
        .object({
          goalType: GoalTypeSchema,
          title: z.string().trim().min(1).max(160),
          intent: z.string().trim().max(400),
        })
        .strict(),
    ),
    matchReasons: z.array(z.string().trim().min(1).max(120)).max(3).optional(),
    hasScheduleOverlap: z.boolean().optional(),
  })
  .strict()
  .openapi('PublicProfileProjection');
export type PublicProfileProjection = z.infer<typeof PublicProfileProjectionSchema>;

export const ProfileUpdateSchema = z
  .object({
    displayName: z.string().trim().min(1).max(80).optional(),
    avatarResourceId: UuidSchema.nullable().optional(),
    universityLabel: z.string().trim().max(120).nullable().optional(),
    fieldOfStudy: z.string().trim().max(120).nullable().optional(),
    declaredLevel: DeclaredLevelSchema.nullable().optional(),
    bio: z.string().trim().max(500).optional(),
    timezone: z.string().trim().min(1).max(64).optional(),
    style: StudyStyleSchema.optional(),
    discoverable: z.boolean().optional(),
    topicIds: z.array(UuidSchema).max(30).optional(),
    languages: z.array(z.string().trim().min(2).max(35)).max(10).optional(),
    availabilityWindows: z.array(AvailabilityWindowSchema).max(42).optional(),
  })
  .strict()
  .openapi('ProfileUpdate');
export type ProfileUpdate = z.infer<typeof ProfileUpdateSchema>;

export const PreferencesUpdateSchema = z
  .object({
    notificationJson: z.record(z.string(), z.boolean()).optional(),
    quietHoursJson: z
      .object({
        enabled: z.boolean(),
        startLocal: LocalTimeSchema,
        endLocal: LocalTimeSchema,
      })
      .strict()
      .optional(),
    theme: ThemeSchema.optional(),
    memoryConsent: z.boolean().optional(),
    discoverable: z.boolean().optional(),
    timezone: z.string().trim().min(1).max(64).optional(),
  })
  .strict()
  .openapi('PreferencesUpdate');
export type PreferencesUpdate = z.infer<typeof PreferencesUpdateSchema>;
