import { IsoDateTimeSchema, ScopeSchema, UuidSchema } from './common.js';
import { z } from './zod.js';

export const MissionStatusSchema = z
  .enum(['draft', 'active', 'completed', 'archived'])
  .openapi('MissionStatus');
export type MissionStatus = z.infer<typeof MissionStatusSchema>;

export const TaskProgressStateSchema = z
  .enum(['todo', 'in_progress', 'done'])
  .openapi('TaskProgressState');
export type TaskProgressState = z.infer<typeof TaskProgressStateSchema>;

function hasValidScopeParent(data: { scope: 'personal' | 'space'; spaceId: string | null }): boolean {
  return data.scope === 'personal' ? data.spaceId === null : data.spaceId !== null;
}

export const MissionSchema = z
  .object({
    id: UuidSchema,
    scope: ScopeSchema,
    ownerId: UuidSchema,
    spaceId: UuidSchema.nullable(),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().max(2000),
    outcome: z.string().trim().max(500),
    status: MissionStatusSchema,
    startAt: IsoDateTimeSchema.nullable(),
    dueAt: IsoDateTimeSchema.nullable(),
    version: z.number().int().min(1),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .strict()
  .refine(hasValidScopeParent, {
    message: 'spaceId must be null for personal missions and required for space missions',
    path: ['spaceId'],
  })
  .openapi('Mission');
export type Mission = z.infer<typeof MissionSchema>;

export const MissionCreateSchema = z
  .object({
    scope: ScopeSchema,
    spaceId: UuidSchema.nullable().default(null),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().max(2000).default(''),
    outcome: z.string().trim().max(500).default(''),
    startAt: IsoDateTimeSchema.nullable().optional(),
    dueAt: IsoDateTimeSchema.nullable().optional(),
  })
  .strict()
  .refine(hasValidScopeParent, {
    message: 'spaceId must be null for personal missions and required for space missions',
    path: ['spaceId'],
  })
  .openapi('MissionCreate');
export type MissionCreate = z.infer<typeof MissionCreateSchema>;

export const MilestoneSchema = z
  .object({
    id: UuidSchema,
    missionId: UuidSchema,
    title: z.string().trim().min(1).max(160),
    orderIndex: z.number().int().min(0),
    dueAt: IsoDateTimeSchema.nullable(),
    required: z.boolean(),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .strict()
  .openapi('Milestone');
export type Milestone = z.infer<typeof MilestoneSchema>;

export const MilestoneCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    orderIndex: z.number().int().min(0),
    dueAt: IsoDateTimeSchema.nullable().optional(),
    required: z.boolean().default(true),
  })
  .strict()
  .openapi('MilestoneCreate');
export type MilestoneCreate = z.infer<typeof MilestoneCreateSchema>;

export const TaskSchema = z
  .object({
    id: UuidSchema,
    milestoneId: UuidSchema,
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(2000),
    orderIndex: z.number().int().min(0),
    dueAt: IsoDateTimeSchema.nullable(),
    required: z.boolean(),
    version: z.number().int().min(1),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .strict()
  .openapi('Task');
export type Task = z.infer<typeof TaskSchema>;

export const TaskCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(2000).default(''),
    orderIndex: z.number().int().min(0),
    dueAt: IsoDateTimeSchema.nullable().optional(),
    required: z.boolean().default(true),
  })
  .strict()
  .openapi('TaskCreate');
export type TaskCreate = z.infer<typeof TaskCreateSchema>;

export const TaskProgressUpdateSchema = z
  .object({
    state: TaskProgressStateSchema,
    expectedVersion: z.number().int().min(0),
  })
  .strict()
  .openapi('TaskProgressUpdate');
export type TaskProgressUpdate = z.infer<typeof TaskProgressUpdateSchema>;

export const PlannerQuerySchema = z
  .object({
    from: IsoDateTimeSchema,
    to: IsoDateTimeSchema,
    timezone: z.string().trim().min(1).max(64),
  })
  .refine((query) => Date.parse(query.from) < Date.parse(query.to), {
    message: 'from must be earlier than to',
    path: ['to'],
  })
  .openapi('PlannerQuery');
export type PlannerQuery = z.infer<typeof PlannerQuerySchema>;
