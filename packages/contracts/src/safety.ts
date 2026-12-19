import { UuidSchema } from './common.js';
import { z } from './zod.js';

export const ReportTargetTypeSchema = z
  .enum(['user', 'message', 'space'])
  .openapi('ReportTargetType');
export type ReportTargetType = z.infer<typeof ReportTargetTypeSchema>;

export const ReportReasonSchema = z
  .enum([
    'harassment',
    'spam',
    'inappropriate_content',
    'safety_concern',
    'impersonation',
    'copyright',
    'other',
  ])
  .openapi('ReportReason');
export type ReportReason = z.infer<typeof ReportReasonSchema>;

export const ReportStatusSchema = z
  .enum(['open', 'in_review', 'resolved', 'dismissed'])
  .openapi('ReportStatus');
export type ReportStatus = z.infer<typeof ReportStatusSchema>;

export const ReportCreateSchema = z
  .object({
    targetType: ReportTargetTypeSchema,
    targetId: UuidSchema,
    reason: ReportReasonSchema,
    contextNote: z.string().trim().max(1000).optional(),
  })
  .strict()
  .openapi('ReportCreate');
export type ReportCreate = z.infer<typeof ReportCreateSchema>;

export const ModerationActionTypeSchema = z
  .enum([
    'dismiss',
    'warn',
    'remove_content',
    'suspend_user',
    'close_space',
    'ban_from_space',
  ])
  .openapi('ModerationActionType');
export type ModerationActionType = z.infer<typeof ModerationActionTypeSchema>;

export const ModerationActionSchema = z
  .object({
    actionType: ModerationActionTypeSchema,
    targetType: ReportTargetTypeSchema,
    targetId: UuidSchema,
    reason: z.string().trim().min(5).max(1000),
  })
  .strict()
  .openapi('ModerationAction');
export type ModerationAction = z.infer<typeof ModerationActionSchema>;

export const AppealCreateSchema = z
  .object({
    actionId: UuidSchema,
    explanation: z.string().trim().min(10).max(2000),
  })
  .strict()
  .openapi('AppealCreate');
export type AppealCreate = z.infer<typeof AppealCreateSchema>;
