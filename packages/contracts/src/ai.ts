import { IsoDateTimeSchema, ScopeSchema, UuidSchema } from './common.js';
import { z } from './zod.js';

export const MAX_AI_MESSAGE_CHARS = 1500;

export const NotebookCreateSchema = z
  .object({
    scope: ScopeSchema,
    spaceId: UuidSchema.nullable().default(null),
    title: z.string().trim().min(1).max(200),
  })
  .strict()
  .refine((data) => (data.scope === 'personal' ? data.spaceId === null : data.spaceId !== null), {
    message: 'spaceId must be null for personal notebooks and required for space notebooks',
    path: ['spaceId'],
  })
  .openapi('NotebookCreate');
export type NotebookCreate = z.infer<typeof NotebookCreateSchema>;

export const AiThreadPurposeSchema = z.enum(['qa', 'buddy']).openapi('AiThreadPurpose');
export type AiThreadPurpose = z.infer<typeof AiThreadPurposeSchema>;

export const AiThreadCreateSchema = z
  .object({
    notebookId: UuidSchema.nullable().default(null),
    purpose: AiThreadPurposeSchema,
  })
  .strict()
  .refine(
    (data) => (data.purpose === 'qa' ? data.notebookId !== null : true),
    {
      message: 'notebookId is required when purpose is qa',
      path: ['notebookId'],
    },
  )
  .openapi('AiThreadCreate');
export type AiThreadCreate = z.infer<typeof AiThreadCreateSchema>;

export const AiMessageCreateSchema = z
  .object({
    content: z.string().trim().min(1).max(MAX_AI_MESSAGE_CHARS),
    sourceVersionIds: z.array(UuidSchema).max(50).optional(),
  })
  .strict()
  .openapi('AiMessageCreate');
export type AiMessageCreate = z.infer<typeof AiMessageCreateSchema>;

export const CitationSchema = z
  .object({
    ordinal: z.number().int().min(1),
    resourceId: UuidSchema,
    versionId: UuidSchema,
    chunkId: UuidSchema,
    pageStart: z.number().int().min(1).nullable(),
    pageEnd: z.number().int().min(1).nullable(),
    excerpt: z.string().max(2000),
  })
  .strict()
  .openapi('Citation');
export type Citation = z.infer<typeof CitationSchema>;

export const AnswerStatusSchema = z
  .enum(['grounded', 'abstained', 'failed'])
  .openapi('AnswerStatus');
export type AnswerStatus = z.infer<typeof AnswerStatusSchema>;

export const GroundedAnswerSchema = z
  .object({
    status: AnswerStatusSchema,
    answer: z.string().max(8000),
    citations: z.array(CitationSchema),
  })
  .strict()
  .refine(
    (data) => {
      if (data.status === 'grounded') {
        return data.citations.length >= 1;
      }
      return data.citations.length === 0;
    },
    {
      message:
        'Grounded answers must include at least one citation; abstained or failed answers must include none',
      path: ['citations'],
    },
  )
  .openapi('GroundedAnswer');
export type GroundedAnswer = z.infer<typeof GroundedAnswerSchema>;

export const BuddyMemoryItemSchema = z
  .object({
    key: z.string().trim().min(1).max(100),
    valueJson: z.record(z.string(), z.unknown()),
    sourceRef: z.string().max(255).nullable(),
    consentVersion: z.string().trim().min(1).max(64),
    updatedAt: IsoDateTimeSchema,
    expiresAt: IsoDateTimeSchema.nullable(),
  })
  .strict()
  .openapi('BuddyMemoryItem');
export type BuddyMemoryItem = z.infer<typeof BuddyMemoryItemSchema>;

export const BuddyProposalStatusSchema = z
  .enum(['proposed', 'applied', 'rejected', 'expired'])
  .openapi('BuddyProposalStatus');
export type BuddyProposalStatus = z.infer<typeof BuddyProposalStatusSchema>;

export const BuddyProposalSchema = z
  .object({
    id: UuidSchema,
    userId: UuidSchema,
    actionType: z.string().trim().min(1).max(100),
    inputJson: z.record(z.string(), z.unknown()),
    expectedVersion: z.number().int().min(0).nullable(),
    expiresAt: IsoDateTimeSchema,
    status: BuddyProposalStatusSchema,
    resultRef: z.string().max(255).nullable(),
  })
  .strict()
  .openapi('BuddyProposal');
export type BuddyProposal = z.infer<typeof BuddyProposalSchema>;
