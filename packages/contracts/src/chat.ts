import { IsoDateTimeSchema, UuidSchema } from './common.js';
import { z } from './zod.js';

export const ChannelTypeSchema = z.enum(['discussion', 'resources', 'dm']).openapi('ChannelType');
export type ChannelType = z.infer<typeof ChannelTypeSchema>;

export const ChannelStatusSchema = z.enum(['active', 'closed']).openapi('ChannelStatus');
export type ChannelStatus = z.infer<typeof ChannelStatusSchema>;

export const ChannelSchema = z
  .object({
    id: UuidSchema,
    spaceId: UuidSchema.nullable(),
    connectionId: UuidSchema.nullable(),
    type: ChannelTypeSchema,
    title: z.string().trim().min(1).max(120),
    nextSequence: z.number().int().min(1),
    status: ChannelStatusSchema,
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .strict()
  .refine(
    (channel) => (channel.spaceId !== null) !== (channel.connectionId !== null),
    {
      message: 'Channel must belong to exactly one parent: either spaceId or connectionId',
      path: ['spaceId'],
    },
  )
  .openapi('Channel');
export type Channel = z.infer<typeof ChannelSchema>;

export const MessageSchema = z
  .object({
    id: UuidSchema,
    channelId: UuidSchema,
    authorId: UuidSchema,
    sequence: z.number().int().min(1),
    clientMessageId: UuidSchema,
    bodyText: z.string().max(4000).nullable(),
    editedAt: IsoDateTimeSchema.nullable(),
    deletedAt: IsoDateTimeSchema.nullable(),
    revision: z.number().int().min(1),
    createdAt: IsoDateTimeSchema,
  })
  .strict()
  .openapi('Message');
export type Message = z.infer<typeof MessageSchema>;

export const MessageCreateSchema = z
  .object({
    clientMessageId: UuidSchema,
    bodyText: z.string().trim().min(1).max(4000),
  })
  .strict()
  .openapi('MessageCreate');
export type MessageCreate = z.infer<typeof MessageCreateSchema>;

export const MessageUpdateSchema = z
  .object({
    bodyText: z.string().trim().min(1).max(4000),
    expectedRevision: z.number().int().min(1),
  })
  .strict()
  .openapi('MessageUpdate');
export type MessageUpdate = z.infer<typeof MessageUpdateSchema>;

export const ReadAckSchema = z
  .object({
    lastReadSeq: z.number().int().min(0),
  })
  .strict()
  .openapi('ReadAck');
export type ReadAck = z.infer<typeof ReadAckSchema>;

export const WsEventTypeSchema = z
  .enum([
    'message.created',
    'message.updated',
    'message.deleted',
    'session.updated',
    'mission.updated',
    'resource.updated',
    'job.updated',
    'notification.created',
    'membership.revoked',
    'connection.updated',
  ])
  .openapi('WsEventType');
export type WsEventType = z.infer<typeof WsEventTypeSchema>;

export const WsEventScopeSchema = z
  .object({
    kind: z.enum([
      'channel',
      'session',
      'mission',
      'space',
      'resource',
      'job',
      'user',
      'connection',
    ]),
    id: UuidSchema,
  })
  .strict()
  .openapi('WsEventScope');
export type WsEventScope = z.infer<typeof WsEventScopeSchema>;

export const WsEventSchema = z
  .object({
    type: WsEventTypeSchema,
    eventId: UuidSchema,
    scope: WsEventScopeSchema,
    version: z.number().int().min(0),
    occurredAt: IsoDateTimeSchema,
    payload: z.record(z.string(), z.unknown()),
  })
  .strict()
  .openapi('WsEvent');
export type WsEvent = z.infer<typeof WsEventSchema>;
