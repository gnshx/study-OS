import { IsoDateTimeSchema, PaginationQuerySchema, UuidSchema } from './common.js';
import { GoalTypeSchema, StudyStyleSchema } from './profile.js';
import { z } from './zod.js';

export const ConnectionStatusSchema = z
  .enum(['pending', 'accepted', 'declined', 'cancelled', 'disconnected'])
  .openapi('ConnectionStatus');
export type ConnectionStatus = z.infer<typeof ConnectionStatusSchema>;

export const ConnectionSchema = z
  .object({
    id: UuidSchema,
    userLowId: UuidSchema,
    userHighId: UuidSchema,
    requesterId: UuidSchema,
    status: ConnectionStatusSchema,
    introMessage: z.string().trim().max(500).nullable(),
    version: z.number().int().min(1),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .strict()
  .refine((conn) => conn.userLowId < conn.userHighId, {
    message: 'userLowId must be strictly less than userHighId',
    path: ['userHighId'],
  })
  .refine(
    (conn) => conn.requesterId === conn.userLowId || conn.requesterId === conn.userHighId,
    {
      message: 'requesterId must belong to the ordered user pair',
      path: ['requesterId'],
    },
  )
  .openapi('Connection');
export type Connection = z.infer<typeof ConnectionSchema>;

export const ConnectionCreateSchema = z
  .object({
    targetUserId: UuidSchema,
    introMessage: z.string().trim().max(500).optional(),
  })
  .strict()
  .openapi('ConnectionCreate');
export type ConnectionCreate = z.infer<typeof ConnectionCreateSchema>;

export const ConnectionActionSchema = z
  .object({
    action: z.enum(['accept', 'decline', 'cancel', 'disconnect']),
    expectedVersion: z.number().int().min(1),
  })
  .strict()
  .openapi('ConnectionAction');
export type ConnectionAction = z.infer<typeof ConnectionActionSchema>;

export const DiscoverQuerySchema = PaginationQuerySchema.extend({
  topicId: UuidSchema.optional(),
  goalType: GoalTypeSchema.optional(),
  style: StudyStyleSchema.optional(),
  language: z.string().trim().min(2).max(35).optional(),
  hasOverlap: z
    .preprocess((val) => {
      if (val === 'true') return true;
      if (val === 'false') return false;
      return val;
    }, z.boolean())
    .optional(),
}).openapi('DiscoverQuery');
export type DiscoverQuery = z.infer<typeof DiscoverQuerySchema>;

export const BlockCreateSchema = z
  .object({
    targetUserId: UuidSchema,
  })
  .strict()
  .openapi('BlockCreate');
export type BlockCreate = z.infer<typeof BlockCreateSchema>;
