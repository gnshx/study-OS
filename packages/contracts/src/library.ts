import { HttpUrlSchema, IsoDateTimeSchema, ScopeSchema, UuidSchema } from './common.js';
import { z } from './zod.js';

export const MAX_PDF_BYTES = 20 * 1024 * 1024;
export const ALLOWED_UPLOAD_MIMES = ['application/pdf'] as const;

export const ResourceKindSchema = z.enum(['pdf', 'link', 'image']).openapi('ResourceKind');
export type ResourceKind = z.infer<typeof ResourceKindSchema>;

export const ResourceLifecycleSchema = z
  .enum(['pending_upload', 'scanning', 'processing', 'ready', 'rejected', 'deleted'])
  .openapi('ResourceLifecycle');
export type ResourceLifecycle = z.infer<typeof ResourceLifecycleSchema>;

function hasValidResourceScope(data: { scope: 'personal' | 'space'; spaceId: string | null }): boolean {
  return data.scope === 'personal' ? data.spaceId === null : data.spaceId !== null;
}

export const ResourceSchema = z
  .object({
    id: UuidSchema,
    uploaderId: UuidSchema,
    scope: ScopeSchema,
    spaceId: UuidSchema.nullable(),
    title: z.string().trim().min(1).max(200),
    kind: ResourceKindSchema,
    sourceUrl: HttpUrlSchema.nullable(),
    lifecycle: ResourceLifecycleSchema,
    currentVersionId: UuidSchema.nullable(),
    deletedAt: IsoDateTimeSchema.nullable(),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .strict()
  .refine(hasValidResourceScope, {
    message: 'spaceId must be null for personal resources and required for space resources',
    path: ['spaceId'],
  })
  .openapi('Resource');
export type Resource = z.infer<typeof ResourceSchema>;

export const ResourceUploadRequestSchema = z
  .object({
    fileName: z.string().trim().min(1).max(255),
    mime: z.enum(ALLOWED_UPLOAD_MIMES),
    declaredSizeBytes: z.number().int().min(1).max(MAX_PDF_BYTES),
    scope: ScopeSchema,
    spaceId: UuidSchema.nullable().default(null),
    title: z.string().trim().min(1).max(200),
  })
  .strict()
  .refine(hasValidResourceScope, {
    message: 'spaceId must be null for personal uploads and required for space uploads',
    path: ['spaceId'],
  })
  .openapi('ResourceUploadRequest');
export type ResourceUploadRequest = z.infer<typeof ResourceUploadRequestSchema>;

export const ResourceLinkCreateSchema = z
  .object({
    url: HttpUrlSchema,
    title: z.string().trim().min(1).max(200),
    scope: ScopeSchema,
    spaceId: UuidSchema.nullable().default(null),
  })
  .strict()
  .refine(hasValidResourceScope, {
    message: 'spaceId must be null for personal links and required for space links',
    path: ['spaceId'],
  })
  .openapi('ResourceLinkCreate');
export type ResourceLinkCreate = z.infer<typeof ResourceLinkCreateSchema>;

export const PrivateNoteCreateSchema = z
  .object({
    resourceId: UuidSchema.nullable().optional(),
    pageNumber: z.number().int().min(1).max(5000).nullable().optional(),
    missionId: UuidSchema.nullable().optional(),
    body: z.string().trim().min(1).max(20000),
  })
  .strict()
  .openapi('PrivateNoteCreate');
export type PrivateNoteCreate = z.infer<typeof PrivateNoteCreateSchema>;

export const ShareResourceSchema = z
  .object({
    destinationSpaceId: UuidSchema,
    confirm: z.literal(true, {
      errorMap: () => ({ message: 'Explicit sharing confirmation is required' }),
    }),
    title: z.string().trim().min(1).max(200).optional(),
  })
  .strict()
  .openapi('ShareResource');
export type ShareResource = z.infer<typeof ShareResourceSchema>;
