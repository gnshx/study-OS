import {
  ALLOWED_UPLOAD_MIMES,
  HttpUrlSchema,
  IsoDateTimeSchema,
  MAX_PDF_BYTES,
  PrivateNoteCreateSchema,
  ResourceKindSchema,
  ResourceLifecycleSchema,
  ResourceLinkCreateSchema,
  ResourceSchema,
  ResourceUploadRequestSchema,
  ScopeSchema,
  ShareResourceSchema,
  UuidSchema,
  type PrivateNoteCreate,
  type Resource,
  type ResourceKind,
  type ResourceLifecycle,
  type ResourceLinkCreate,
  type ResourceUploadRequest,
  type ShareResource,
} from '@studyos/contracts';
import { z } from 'zod';
import { ApiError, CSRF_HEADER_NAME, apiFetch } from './api-client';
import { getSessionCsrfToken } from './session';

export { MAX_PDF_BYTES, ALLOWED_UPLOAD_MIMES };

export const LIBRARY_QUERY_KEYS = {
  all: ['library'] as const,
  resources: ['library', 'resources'] as const,
  resourceDetail: (resourceId: string) =>
    ['library', 'resources', resourceId] as const,
  resourceNotes: (resourceId: string) =>
    ['library', 'resources', resourceId, 'notes'] as const,
};

export const ResourceVersionSummarySchema = z.object({
  id: UuidSchema,
  resourceId: UuidSchema.optional(),
  versionNum: z.number().int().min(1),
  mime: z.string().min(1).max(128),
  sizeBytes: z.number().int().min(0),
  sha256: z.string().nullable().optional(),
  state: ResourceLifecycleSchema,
  pageCount: z.number().int().min(0).nullable(),
  extractionModel: z.string().nullable(),
  createdAt: IsoDateTimeSchema.optional(),
  updatedAt: IsoDateTimeSchema.optional(),
});
export type ResourceVersionSummary = z.infer<typeof ResourceVersionSummarySchema>;

export const ResourceItemSchema = z
  .object({
    id: UuidSchema,
    uploaderId: UuidSchema,
    scope: ScopeSchema,
    spaceId: UuidSchema.nullable(),
    sourceProvenanceResourceId: UuidSchema.nullable().optional(),
    title: z.string().trim().min(1).max(200),
    kind: ResourceKindSchema,
    sourceUrl: HttpUrlSchema.nullable(),
    lifecycle: ResourceLifecycleSchema,
    currentVersionId: UuidSchema.nullable(),
    deletedAt: IsoDateTimeSchema.nullable(),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
    version: ResourceVersionSummarySchema.nullable().optional(),
  })
  .refine(
    (data) =>
      data.scope === 'personal' ? data.spaceId === null : data.spaceId !== null,
    {
      message:
        'spaceId must be null for personal resources and required for space resources',
      path: ['spaceId'],
    },
  );
export type ResourceItem = z.infer<typeof ResourceItemSchema>;

export const ResourceListResponseSchema = z.object({
  data: z.array(ResourceItemSchema),
});
export type ResourceListResponse = z.infer<typeof ResourceListResponseSchema>;

const RawResourceDetailResponseSchema = z.union([
  z.object({
    resource: ResourceItemSchema,
    version: ResourceVersionSummarySchema.nullable(),
  }),
  ResourceItemSchema,
]);

export type ResourceDetailResponse = {
  resource: Resource;
  version: ResourceVersionSummary | null;
};

function normalizeResourceDetail(
  payload: z.infer<typeof RawResourceDetailResponseSchema>,
): ResourceDetailResponse {
  if ('resource' in payload) {
    return {
      resource: payload.resource,
      version: payload.version,
    };
  }
  const { version = null, sourceProvenanceResourceId: _prov, ...rest } = payload;
  return {
    resource: rest,
    version,
  };
}

export const ResourceDetailResponseSchema =
  RawResourceDetailResponseSchema.transform(normalizeResourceDetail);

export const ResourceUploadInitResponseSchema = z.object({
  resource: ResourceItemSchema,
  versionId: UuidSchema,
  uploadUrl: HttpUrlSchema,
  expiresInSeconds: z.number().int().positive(),
});
export type ResourceUploadInitResponse = z.infer<
  typeof ResourceUploadInitResponseSchema
>;

const RawResourceCompleteUploadResponseSchema = z.union([
  z.object({
    resource: ResourceItemSchema,
    pageCount: z.number().int().min(0),
    chunkCount: z.number().int().min(0),
  }),
  z.object({
    resource: ResourceItemSchema,
    version: ResourceVersionSummarySchema.nullable(),
    chunkCount: z.number().int().min(0),
    jobId: UuidSchema.optional(),
  }),
]);

export type ResourceCompleteUploadResponse = {
  resource: Resource;
  pageCount: number;
  chunkCount: number;
};

function normalizeCompleteUpload(
  payload: z.infer<typeof RawResourceCompleteUploadResponseSchema>,
): ResourceCompleteUploadResponse {
  if ('pageCount' in payload) {
    return {
      resource: payload.resource,
      pageCount: payload.pageCount,
      chunkCount: payload.chunkCount,
    };
  }
  return {
    resource: payload.resource,
    pageCount: payload.version?.pageCount ?? 0,
    chunkCount: payload.chunkCount,
  };
}

export const ResourceCompleteUploadResponseSchema =
  RawResourceCompleteUploadResponseSchema.transform(normalizeCompleteUpload);

export const ResourceReadUrlResponseSchema = z.object({
  url: HttpUrlSchema,
  expiresInSeconds: z.number().int().positive(),
});
export type ResourceReadUrlResponse = z.infer<
  typeof ResourceReadUrlResponseSchema
>;

export const OkResponseSchema = z.object({
  ok: z.literal(true),
});
export type OkResponse = z.infer<typeof OkResponseSchema>;

export const DeleteResourceResponseSchema = z.union([
  OkResponseSchema,
  z.object({
    id: UuidSchema,
    lifecycle: z.literal('deleted'),
    deletedAt: IsoDateTimeSchema,
  }),
]);
export type DeleteResourceResponse = z.infer<
  typeof DeleteResourceResponseSchema
>;

export const DeleteNoteResponseSchema = z.union([
  OkResponseSchema,
  z.object({
    id: UuidSchema,
    deleted: z.boolean(),
  }),
]);
export type DeleteNoteResponse = z.infer<typeof DeleteNoteResponseSchema>;

export const PrivateNoteSchema = z.object({
  id: UuidSchema,
  authorId: UuidSchema,
  resourceId: UuidSchema.nullable(),
  pageNumber: z.number().int().min(1).max(5000).nullable(),
  missionId: UuidSchema.nullable(),
  body: z.string().min(1).max(20000),
  version: z.number().int().min(1),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type PrivateNote = z.infer<typeof PrivateNoteSchema>;

export const PrivateNoteListResponseSchema = z.object({
  data: z.array(PrivateNoteSchema),
});
export type PrivateNoteListResponse = z.infer<
  typeof PrivateNoteListResponseSchema
>;

export const ResourceNoteCreateInputSchema = z
  .object({
    pageNumber: z.number().int().min(1).max(5000).nullable().optional(),
    missionId: UuidSchema.nullable().optional(),
    body: z.string().trim().min(1, 'Note cannot be empty').max(20000),
  })
  .strict();
export type ResourceNoteCreateInput = z.infer<
  typeof ResourceNoteCreateInputSchema
>;

export const PrivateNoteUpdateInputSchema = z
  .object({
    body: z.string().trim().min(1, 'Note cannot be empty').max(20000),
    pageNumber: z.number().int().min(1).max(5000).nullable().optional(),
    expectedVersion: z.number().int().min(1),
  })
  .strict();
export type PrivateNoteUpdateInput = z.infer<
  typeof PrivateNoteUpdateInputSchema
>;

export const LibraryScopeFilterSchema = z.enum(['all', 'personal', 'space']);
export type LibraryScopeFilter = z.infer<typeof LibraryScopeFilterSchema>;

export {
  HttpUrlSchema,
  PrivateNoteCreateSchema,
  ResourceKindSchema,
  ResourceLifecycleSchema,
  ResourceLinkCreateSchema,
  ResourceSchema,
  ResourceUploadRequestSchema,
  ScopeSchema,
  ShareResourceSchema,
};
export type {
  PrivateNoteCreate,
  Resource,
  ResourceKind,
  ResourceLifecycle,
  ResourceLinkCreate,
  ResourceUploadRequest,
  ShareResource,
};

function resolveCsrfToken(explicit?: string): string | undefined {
  return explicit ?? getSessionCsrfToken();
}

export function validatePdfUploadSelection(file: {
  name: string;
  type: string;
  size: number;
}): string | null {
  if (file.type !== 'application/pdf') {
    return 'Only PDF files (application/pdf) are supported.';
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return 'Selected PDF file appears to be empty.';
  }
  if (file.size > MAX_PDF_BYTES) {
    return `PDF must be ${formatBytes(MAX_PDF_BYTES)} or smaller.`;
  }
  if (file.name.trim().length === 0 || file.name.trim().length > 255) {
    return 'File name must be between 1 and 255 characters.';
  }
  return null;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  const mb = kb / 1024;
  return `${mb % 1 === 0 ? mb.toFixed(0) : mb.toFixed(1)} MB`;
}

export function validateStorageUrl(rawUrl: string): URL {
  const validUrl = HttpUrlSchema.parse(rawUrl);
  const parsed = new URL(validUrl);
  if (parsed.username !== '' || parsed.password !== '') {
    throw new ApiError(
      400,
      'BAD_REQUEST',
      'Storage URL must not contain embedded credentials.',
      'client',
    );
  }
  if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') {
    throw new ApiError(
      400,
      'BAD_REQUEST',
      'Storage URLs must use HTTPS in production.',
      'client',
    );
  }
  const configuredOrigin = process.env.NEXT_PUBLIC_STORAGE_ORIGIN?.trim();
  if (configuredOrigin) {
    let expected: URL;
    try {
      expected = new URL(configuredOrigin);
    } catch {
      throw new ApiError(
        500,
        'INTERNAL_ERROR',
        'NEXT_PUBLIC_STORAGE_ORIGIN is invalid.',
        'client',
      );
    }
    if (
      (expected.protocol !== 'http:' && expected.protocol !== 'https:') ||
      expected.username !== '' ||
      expected.password !== ''
    ) {
      throw new ApiError(
        500,
        'INTERNAL_ERROR',
        'NEXT_PUBLIC_STORAGE_ORIGIN must be a valid HTTP(S) origin.',
        'client',
      );
    }
    if (process.env.NODE_ENV === 'production' && expected.protocol !== 'https:') {
      throw new ApiError(
        500,
        'INTERNAL_ERROR',
        'NEXT_PUBLIC_STORAGE_ORIGIN must use HTTPS in production.',
        'client',
      );
    }
    if (parsed.origin !== expected.origin) {
      throw new ApiError(
        400,
        'BAD_REQUEST',
        'Storage URL origin does not match configured storage origin.',
        'client',
      );
    }
  }
  return parsed;
}

export function buildPdfViewerUrl(
  signedUrl: string,
  pageNumber?: number | null,
): string {
  const parsed = validateStorageUrl(signedUrl);
  if (
    typeof pageNumber === 'number' &&
    Number.isInteger(pageNumber) &&
    pageNumber >= 1
  ) {
    parsed.hash = `page=${pageNumber}`;
  } else {
    parsed.hash = '';
  }
  return parsed.toString();
}

export function isSafeHttpUrl(rawUrl: string | null | undefined): rawUrl is string {
  if (!rawUrl) {
    return false;
  }
  return HttpUrlSchema.safeParse(rawUrl).success;
}

export async function listResources(
  signal?: AbortSignal,
): Promise<ResourceListResponse> {
  return apiFetch('/api/v1/resources', {
    schema: ResourceListResponseSchema,
    signal,
  });
}

export async function getResourceDetail(
  resourceId: string,
  signal?: AbortSignal,
): Promise<ResourceDetailResponse> {
  const validId = UuidSchema.parse(resourceId);
  const raw = await apiFetch(
    `/api/v1/resources/${encodeURIComponent(validId)}`,
    {
      schema: RawResourceDetailResponseSchema,
      signal,
    },
  );
  return normalizeResourceDetail(raw);
}

export async function initResourceUpload(
  input: ResourceUploadRequest,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<ResourceUploadInitResponse> {
  const validated = ResourceUploadRequestSchema.parse(input);
  return apiFetch('/api/v1/resources/uploads', {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: ResourceUploadInitResponseSchema,
    signal,
  });
}

/**
 * Direct PUT upload to a presigned object-storage URL.
 * Intentionally omits credentials and X-CSRF-Token so app cookies and CSRF
 * tokens are never leaked to the storage host.
 */
export async function uploadFileToPresignedUrl(
  uploadUrl: string,
  file: Blob | ArrayBuffer | Uint8Array,
  mime: (typeof ALLOWED_UPLOAD_MIMES)[number] = 'application/pdf',
  signal?: AbortSignal,
): Promise<void> {
  const validUrl = validateStorageUrl(uploadUrl).toString();
  if (!(ALLOWED_UPLOAD_MIMES as readonly string[]).includes(mime)) {
    throw new ApiError(
      400,
      'BAD_REQUEST',
      'Only application/pdf uploads are permitted.',
      'client',
    );
  }

  const headers = new Headers();
  headers.set('Content-Type', mime);
  // Guarantee the CSRF header is never present on presigned storage uploads.
  headers.delete(CSRF_HEADER_NAME);

  const body: BodyInit =
    file instanceof Blob
      ? file
      : file instanceof ArrayBuffer
        ? file
        : new Uint8Array(file);

  let response: Response;
  try {
    response = await fetch(validUrl, {
      method: 'PUT',
      headers,
      body,
      credentials: 'omit',
      signal,
    });
  } catch (error) {
    if (
      (error instanceof DOMException && error.name === 'AbortError') ||
      (error instanceof Error && error.name === 'AbortError')
    ) {
      throw error;
    }
    const message =
      error instanceof Error && error.message.length > 0
        ? error.message
        : 'Storage upload failed';
    throw new ApiError(0, 'NETWORK_ERROR', message, 'client', undefined, {
      cause: error,
    });
  }

  if (!response.ok) {
    throw new ApiError(
      response.status,
      'INTERNAL_ERROR',
      `File upload failed with status ${response.status}.`,
      response.headers.get('x-request-id') ?? 'storage',
    );
  }
}

export async function completeResourceUpload(
  resourceId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<ResourceCompleteUploadResponse> {
  const validId = UuidSchema.parse(resourceId);
  const raw = await apiFetch(
    `/api/v1/resources/${encodeURIComponent(validId)}/complete-upload`,
    {
      method: 'POST',
      csrfToken: resolveCsrfToken(csrfToken),
      schema: RawResourceCompleteUploadResponseSchema,
      signal,
    },
  );
  return normalizeCompleteUpload(raw);
}

export async function createResourceLink(
  input: ResourceLinkCreate,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<Resource> {
  const validated = ResourceLinkCreateSchema.parse(input);
  return apiFetch('/api/v1/resources/links', {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: ResourceSchema,
    signal,
  });
}

export async function getResourceReadUrl(
  resourceId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<ResourceReadUrlResponse> {
  const validId = UuidSchema.parse(resourceId);
  return apiFetch(`/api/v1/resources/${encodeURIComponent(validId)}/read-url`, {
    method: 'POST',
    csrfToken: resolveCsrfToken(csrfToken),
    schema: ResourceReadUrlResponseSchema,
    signal,
  });
}

export async function shareResourceCopy(
  resourceId: string,
  input: ShareResource,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<Resource> {
  const validId = UuidSchema.parse(resourceId);
  const validated = ShareResourceSchema.parse(input);
  return apiFetch(`/api/v1/resources/${encodeURIComponent(validId)}/share`, {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: ResourceItemSchema,
    signal,
  });
}

export async function deleteResource(
  resourceId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<DeleteResourceResponse> {
  const validId = UuidSchema.parse(resourceId);
  return apiFetch(`/api/v1/resources/${encodeURIComponent(validId)}`, {
    method: 'DELETE',
    csrfToken: resolveCsrfToken(csrfToken),
    schema: DeleteResourceResponseSchema,
    signal,
  });
}

export async function listResourceNotes(
  resourceId: string,
  signal?: AbortSignal,
): Promise<PrivateNoteListResponse> {
  const validId = UuidSchema.parse(resourceId);
  return apiFetch(`/api/v1/resources/${encodeURIComponent(validId)}/notes`, {
    schema: PrivateNoteListResponseSchema,
    signal,
  });
}

export async function createResourceNote(
  resourceId: string,
  input: ResourceNoteCreateInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<PrivateNote> {
  const validId = UuidSchema.parse(resourceId);
  const validated = ResourceNoteCreateInputSchema.parse(input);
  return apiFetch(`/api/v1/resources/${encodeURIComponent(validId)}/notes`, {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: PrivateNoteSchema,
    signal,
  });
}

export async function updateNote(
  noteId: string,
  input: PrivateNoteUpdateInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<PrivateNote> {
  const validId = UuidSchema.parse(noteId);
  const validated = PrivateNoteUpdateInputSchema.parse(input);
  return apiFetch(`/api/v1/notes/${encodeURIComponent(validId)}`, {
    method: 'PATCH',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: PrivateNoteSchema,
    signal,
  });
}

export async function deleteNote(
  noteId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<DeleteNoteResponse> {
  const validId = UuidSchema.parse(noteId);
  return apiFetch(`/api/v1/notes/${encodeURIComponent(validId)}`, {
    method: 'DELETE',
    csrfToken: resolveCsrfToken(csrfToken),
    schema: DeleteNoteResponseSchema,
    signal,
  });
}

export const RESOURCE_LIFECYCLE_LABELS: Record<ResourceLifecycle, string> = {
  pending_upload: 'Pending upload',
  scanning: 'Scanning',
  processing: 'Processing',
  ready: 'Ready',
  rejected: 'Rejected',
  deleted: 'Deleted',
};

export const RESOURCE_KIND_LABELS: Record<ResourceKind, string> = {
  pdf: 'PDF document',
  link: 'External link',
  image: 'Image',
};
