import { IsoDateTimeSchema, UuidSchema } from './common.js';
import { z } from './zod.js';

export const SpaceVisibilitySchema = z.enum(['public', 'private']).openapi('SpaceVisibility');
export type SpaceVisibility = z.infer<typeof SpaceVisibilitySchema>;

export const SpaceJoinPolicySchema = z
  .enum(['open', 'invite', 'approval'])
  .openapi('SpaceJoinPolicy');
export type SpaceJoinPolicy = z.infer<typeof SpaceJoinPolicySchema>;

export const SpaceStatusSchema = z.enum(['active', 'closed']).openapi('SpaceStatus');
export type SpaceStatus = z.infer<typeof SpaceStatusSchema>;

export const MemberRoleSchema = z
  .enum(['owner', 'admin', 'moderator', 'member'])
  .openapi('MemberRole');
export type MemberRole = z.infer<typeof MemberRoleSchema>;

export const MemberStatusSchema = z
  .enum(['active', 'left', 'removed', 'banned'])
  .openapi('MemberStatus');
export type MemberStatus = z.infer<typeof MemberStatusSchema>;

export const SpaceSchema = z
  .object({
    id: UuidSchema,
    ownerId: UuidSchema,
    title: z.string().trim().min(1).max(120),
    slug: z
      .string()
      .trim()
      .min(2)
      .max(80)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    description: z.string().trim().max(2000),
    rules: z.string().trim().max(4000),
    visibility: SpaceVisibilitySchema,
    joinPolicy: SpaceJoinPolicySchema,
    status: SpaceStatusSchema,
    version: z.number().int().min(1),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .strict()
  .openapi('Space');
export type Space = z.infer<typeof SpaceSchema>;

export const SpaceCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    slug: z
      .string()
      .trim()
      .min(2)
      .max(80)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .optional(),
    description: z.string().trim().max(2000).default(''),
    rules: z.string().trim().max(4000).default(''),
    visibility: SpaceVisibilitySchema.default('private'),
    joinPolicy: SpaceJoinPolicySchema.default('invite'),
  })
  .strict()
  .openapi('SpaceCreate');
export type SpaceCreate = z.infer<typeof SpaceCreateSchema>;

export const InviteCreateSchema = z
  .object({
    expiresInHours: z.number().int().min(1).max(720).default(72),
    maxUses: z.number().int().min(1).max(500).default(10),
    intendedUserId: UuidSchema.nullable().optional(),
  })
  .strict()
  .openapi('InviteCreate');
export type InviteCreate = z.infer<typeof InviteCreateSchema>;

export const JoinRequestActionSchema = z
  .object({
    action: z.enum(['approve', 'decline']),
    reason: z.string().trim().max(500).optional(),
  })
  .strict()
  .openapi('JoinRequestAction');
export type JoinRequestAction = z.infer<typeof JoinRequestActionSchema>;
