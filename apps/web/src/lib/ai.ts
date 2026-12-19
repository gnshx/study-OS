import {
  AiMessageCreateSchema,
  AiThreadCreateSchema,
  AiThreadPurposeSchema,
  AnswerStatusSchema,
  BuddyMemoryItemSchema,
  BuddyProposalSchema,
  BuddyProposalStatusSchema,
  CitationSchema,
  GroundedAnswerSchema,
  IsoDateTimeSchema,
  MAX_AI_MESSAGE_CHARS,
  NotebookCreateSchema as ContractNotebookCreateSchema,
  ResourceKindSchema,
  ScopeSchema,
  UuidSchema,
  type AiMessageCreate,
  type AiThreadCreate,
  type AnswerStatus,
  type BuddyMemoryItem,
  type BuddyProposal,
  type BuddyProposalStatus,
  type Citation,
  type GroundedAnswer,
  type NotebookCreate,
} from '@studyos/contracts';
import { z } from 'zod';
import { apiFetch } from './api-client';
import { OkResponseSchema } from './library';
import { getSessionCsrfToken } from './session';

// Live API / DB constraint caps notebook titles at 160 characters.
export const NotebookCreateSchema = ContractNotebookCreateSchema.refine(
  (data) => data.title.length <= 160,
  {
    message: 'Notebook title must be 160 characters or fewer.',
    path: ['title'],
  },
);

const BUDDY_MEMORY_KEY_RE = /^[A-Za-z0-9._:-]+$/;

export function validateBuddyMemoryKey(key: string): string {
  const trimmedKey = key.trim();
  if (trimmedKey.length === 0 || trimmedKey.length > 100) {
    throw new Error('Memory key must be between 1 and 100 characters.');
  }
  if (
    trimmedKey === '.' ||
    trimmedKey === '..' ||
    !BUDDY_MEMORY_KEY_RE.test(trimmedKey)
  ) {
    throw new Error(
      'Memory key may only contain letters, numbers, ".", "_", ":", or "-", and cannot be "." or "..".',
    );
  }
  return trimmedKey;
}

export {
  AiMessageCreateSchema,
  AiThreadCreateSchema,
  AnswerStatusSchema,
  BuddyMemoryItemSchema,
  BuddyProposalSchema,
  BuddyProposalStatusSchema,
  CitationSchema,
  GroundedAnswerSchema,
  MAX_AI_MESSAGE_CHARS,
};
export type {
  AiMessageCreate,
  AiThreadCreate,
  AnswerStatus,
  BuddyMemoryItem,
  BuddyProposal,
  BuddyProposalStatus,
  Citation,
  GroundedAnswer,
  NotebookCreate,
};

export const AI_QUERY_KEYS = {
  notebooks: ['ai', 'notebooks'] as const,
  notebookDetail: (notebookId: string) =>
    ['ai', 'notebooks', notebookId] as const,
  threadMessages: (threadId: string) =>
    ['ai', 'threads', threadId, 'messages'] as const,
  buddyMemory: ['ai', 'buddy', 'memory'] as const,
  buddyProposals: ['ai', 'buddy', 'proposals'] as const,
};

function hasValidNotebookScope(data: {
  scope: 'personal' | 'space';
  spaceId: string | null;
}): boolean {
  return data.scope === 'personal' ? data.spaceId === null : data.spaceId !== null;
}

export const NotebookSchema = z
  .object({
    id: UuidSchema,
    ownerId: UuidSchema,
    scope: ScopeSchema,
    spaceId: UuidSchema.nullable(),
    title: z.string().trim().min(1).max(200),
    version: z.number().int().min(1),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .refine(hasValidNotebookScope, {
    message:
      'spaceId must be null for personal notebooks and required for space notebooks',
    path: ['spaceId'],
  });
export type Notebook = z.infer<typeof NotebookSchema>;

export const NotebookSummarySchema = z
  .object({
    id: UuidSchema,
    ownerId: UuidSchema,
    scope: ScopeSchema,
    spaceId: UuidSchema.nullable(),
    title: z.string().trim().min(1).max(200),
    version: z.number().int().min(1),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
    resourceCount: z.number().int().min(0).optional(),
    sourceCount: z.number().int().min(0).optional(),
    threadCount: z.number().int().min(0).optional(),
  })
  .refine(hasValidNotebookScope, {
    message:
      'spaceId must be null for personal notebooks and required for space notebooks',
    path: ['spaceId'],
  });
export type NotebookSummary = z.infer<typeof NotebookSummarySchema>;

export function getNotebookSourceCount(
  notebook: Pick<NotebookSummary, 'resourceCount' | 'sourceCount'>,
): number | null {
  if (typeof notebook.resourceCount === 'number') {
    return notebook.resourceCount;
  }
  if (typeof notebook.sourceCount === 'number') {
    return notebook.sourceCount;
  }
  return null;
}

export const NotebookListResponseSchema = z.object({
  data: z.array(NotebookSummarySchema),
});
export type NotebookListResponse = z.infer<typeof NotebookListResponseSchema>;

export const NotebookAttachedResourceSchema = z.object({
  id: UuidSchema,
  scope: ScopeSchema,
  spaceId: UuidSchema.nullable(),
  title: z.string().trim().min(1).max(200),
  kind: ResourceKindSchema,
  lifecycle: z.string().min(1),
  pinnedVersionId: UuidSchema.nullable().optional(),
  currentVersionId: UuidSchema.nullable().optional(),
});
export type NotebookAttachedResource = z.infer<
  typeof NotebookAttachedResourceSchema
>;

export const AiThreadSchema = z.object({
  id: UuidSchema,
  ownerId: UuidSchema,
  notebookId: UuidSchema.nullable(),
  purpose: AiThreadPurposeSchema,
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type AiThread = z.infer<typeof AiThreadSchema>;

export interface NotebookDetailResponse {
  notebook: Notebook;
  resources: NotebookAttachedResource[];
  threads: AiThread[];
}

const FlatNotebookDetailSchema = z
  .object({
    id: UuidSchema,
    ownerId: UuidSchema,
    scope: ScopeSchema,
    spaceId: UuidSchema.nullable(),
    title: z.string().trim().min(1).max(200),
    version: z.number().int().min(1),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
    resources: z.array(NotebookAttachedResourceSchema),
    threads: z.array(AiThreadSchema),
  })
  .refine(hasValidNotebookScope, {
    message:
      'spaceId must be null for personal notebooks and required for space notebooks',
    path: ['spaceId'],
  });

const WrappedNotebookDetailSchema = z.object({
  notebook: NotebookSchema,
  resources: z.array(NotebookAttachedResourceSchema),
  threads: z.array(AiThreadSchema),
});

const RawNotebookDetailResponseSchema = z.union([
  WrappedNotebookDetailSchema,
  FlatNotebookDetailSchema,
]);

function normalizeNotebookDetail(
  payload: z.infer<typeof RawNotebookDetailResponseSchema>,
): NotebookDetailResponse {
  if ('notebook' in payload) {
    return payload;
  }
  const { resources, threads, ...notebook } = payload;
  return { notebook, resources, threads };
}

export const NotebookDetailResponseSchema =
  RawNotebookDetailResponseSchema.transform(normalizeNotebookDetail);

export const NotebookResourcesUpdateInputSchema = z
  .object({
    resourceIds: z.array(UuidSchema).max(50),
    expectedVersion: z.number().int().min(1),
  })
  .strict();
export type NotebookResourcesUpdateInput = z.infer<
  typeof NotebookResourcesUpdateInputSchema
>;

export interface NotebookResourcesUpdateResponse {
  notebook: Notebook;
  resourceIds: string[];
}

const RawNotebookResourcesUpdateResponseSchema = z.union([
  z.object({
    notebook: NotebookSchema,
    resourceIds: z.array(UuidSchema),
  }),
  FlatNotebookDetailSchema,
]);

function normalizeNotebookResourcesUpdate(
  payload: z.infer<typeof RawNotebookResourcesUpdateResponseSchema>,
): NotebookResourcesUpdateResponse {
  if ('notebook' in payload) {
    return payload;
  }
  const { resources, threads: _threads, ...notebook } = payload;
  return {
    notebook,
    resourceIds: resources.map((r) => r.id),
  };
}

export const NotebookResourcesUpdateResponseSchema =
  RawNotebookResourcesUpdateResponseSchema.transform(
    normalizeNotebookResourcesUpdate,
  );

export const ThreadCitationSchema = z.object({
  ordinal: z.number().int().min(1),
  resourceId: UuidSchema.nullable().optional(),
  versionId: UuidSchema.nullable().optional(),
  chunkId: UuidSchema.nullable().optional(),
  pageStart: z.number().int().min(1).nullable().optional(),
  pageEnd: z.number().int().min(1).nullable().optional(),
  excerpt: z.string().max(2000).optional(),
  citationUnavailable: z.boolean().optional(),
});
export type ThreadCitation = z.infer<typeof ThreadCitationSchema>;

export const ThreadMessageSchema = z.object({
  id: UuidSchema,
  threadId: UuidSchema,
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  answerStatus: AnswerStatusSchema.nullable().optional(),
  modelId: z.string().nullable().optional(),
  promptVersion: z.string().nullable().optional(),
  jobId: UuidSchema.nullable().optional(),
  createdAt: IsoDateTimeSchema,
  citations: z.array(ThreadCitationSchema).optional(),
});
export type ThreadMessage = z.infer<typeof ThreadMessageSchema>;

export const ThreadMessagesResponseSchema = z.object({
  data: z.array(ThreadMessageSchema),
});
export type ThreadMessagesResponse = z.infer<
  typeof ThreadMessagesResponseSchema
>;

export const PostThreadMessageResponseSchema = z.object({
  messageId: UuidSchema,
  jobId: UuidSchema.nullable().optional(),
  modelId: z.string().min(1),
  remainingDailyQueries: z.number().int().min(0),
  status: AnswerStatusSchema,
  answer: z.string().max(8000),
  citations: z.array(ThreadCitationSchema),
});
export type PostThreadMessageResponse = z.infer<
  typeof PostThreadMessageResponseSchema
>;

export const BuddyMemoryListResponseSchema = z.object({
  consentEnabled: z.boolean(),
  items: z.array(BuddyMemoryItemSchema),
});
export type BuddyMemoryListResponse = z.infer<
  typeof BuddyMemoryListResponseSchema
>;

export const BuddyMemoryUpsertInputSchema = z
  .object({
    valueJson: z.record(z.string(), z.unknown()),
    sourceRef: z.string().max(255).nullable().optional(),
    expiresAt: IsoDateTimeSchema.nullable().optional(),
  })
  .strict();
export type BuddyMemoryUpsertInput = z.infer<
  typeof BuddyMemoryUpsertInputSchema
>;

export const DeleteBuddyMemoryResponseSchema = z.union([
  OkResponseSchema,
  z.object({
    key: z.string(),
    deleted: z.boolean(),
  }),
]);
export type DeleteBuddyMemoryResponse = z.infer<
  typeof DeleteBuddyMemoryResponseSchema
>;

export const BuddyResultRefSchema = z
  .union([z.string().max(255), z.record(z.string(), z.unknown())])
  .nullable();
export type BuddyResultRef = z.infer<typeof BuddyResultRefSchema>;

export const BuddyProposalRecordSchema = z.object({
  id: UuidSchema,
  userId: UuidSchema,
  actionType: z.string().trim().min(1).max(100),
  inputJson: z.record(z.string(), z.unknown()),
  expectedVersion: z.number().int().min(0).nullable(),
  expiresAt: IsoDateTimeSchema,
  status: BuddyProposalStatusSchema,
  resultRef: BuddyResultRefSchema,
  createdAt: IsoDateTimeSchema.optional(),
  updatedAt: IsoDateTimeSchema.optional(),
});
export type BuddyProposalRecord = z.infer<typeof BuddyProposalRecordSchema>;

export const BuddySuggestionRequestSchema = z
  .object({
    prompt: z.string().trim().max(MAX_AI_MESSAGE_CHARS).optional(),
  })
  .strict();
export type BuddySuggestionRequest = z.infer<
  typeof BuddySuggestionRequestSchema
>;

export const BuddySuggestionResponseSchema = z.object({
  suggestionText: z.string(),
  rationale: z.string(),
  contextUsed: z.record(z.string(), z.unknown()),
  proposal: BuddyProposalRecordSchema.nullable(),
});
export type BuddySuggestionResponse = z.infer<
  typeof BuddySuggestionResponseSchema
>;

export const BuddyProposalsListResponseSchema = z.object({
  data: z.array(BuddyProposalRecordSchema),
});
export type BuddyProposalsListResponse = z.infer<
  typeof BuddyProposalsListResponseSchema
>;

export interface BuddyProposalConfirmResponse {
  proposal: BuddyProposalRecord;
  resultRef: BuddyResultRef;
  applied?: boolean;
  idempotentReplay?: boolean;
}

const RawBuddyProposalConfirmResponseSchema = z.union([
  z.object({
    proposal: BuddyProposalRecordSchema,
    applied: z.boolean(),
    idempotentReplay: z.boolean(),
    result: z.record(z.string(), z.unknown()),
  }),
  z.object({
    proposal: BuddyProposalRecordSchema,
    resultRef: BuddyResultRefSchema,
  }),
]);

function normalizeBuddyProposalConfirm(
  payload: z.infer<typeof RawBuddyProposalConfirmResponseSchema>,
): BuddyProposalConfirmResponse {
  if ('resultRef' in payload) {
    return {
      proposal: payload.proposal,
      resultRef: payload.resultRef,
    };
  }
  return {
    proposal: payload.proposal,
    resultRef: payload.result,
    applied: payload.applied,
    idempotentReplay: payload.idempotentReplay,
  };
}

export const BuddyProposalConfirmResponseSchema =
  RawBuddyProposalConfirmResponseSchema.transform(
    normalizeBuddyProposalConfirm,
  );

export interface BuddyProposalRejectResponse {
  proposal: BuddyProposalRecord;
}

const RawBuddyProposalRejectResponseSchema = z.union([
  z.object({
    proposal: BuddyProposalRecordSchema,
  }),
  BuddyProposalRecordSchema,
]);

function normalizeBuddyProposalReject(
  payload: z.infer<typeof RawBuddyProposalRejectResponseSchema>,
): BuddyProposalRejectResponse {
  if ('proposal' in payload) {
    return payload;
  }
  return { proposal: payload };
}

export const BuddyProposalRejectResponseSchema =
  RawBuddyProposalRejectResponseSchema.transform(normalizeBuddyProposalReject);

function resolveCsrfToken(explicit?: string): string | undefined {
  return explicit ?? getSessionCsrfToken();
}

export function buildCitationHref(
  citation: Pick<
    ThreadCitation,
    'resourceId' | 'pageStart' | 'citationUnavailable'
  >,
): string | null {
  if (citation.citationUnavailable) {
    return null;
  }
  const validResourceId = UuidSchema.safeParse(citation.resourceId);
  if (!validResourceId.success) {
    return null;
  }
  const basePath = `/resources/${encodeURIComponent(validResourceId.data)}`;
  if (
    typeof citation.pageStart === 'number' &&
    Number.isInteger(citation.pageStart) &&
    citation.pageStart >= 1
  ) {
    return `${basePath}?page=${citation.pageStart}#page=${citation.pageStart}`;
  }
  return basePath;
}

export function formatModelLabel(modelId: string | null | undefined): string {
  if (!modelId || modelId.trim().length === 0) {
    return 'Local cited retrieval';
  }
  if (modelId === 'extractive-local-v1') {
    return 'extractive-local-v1 — local cited retrieval';
  }
  return modelId;
}

export function formatCitationPageLabel(
  pageStart?: number | null,
  pageEnd?: number | null,
): string | null {
  if (
    typeof pageStart !== 'number' ||
    !Number.isInteger(pageStart) ||
    pageStart < 1
  ) {
    return null;
  }
  if (
    typeof pageEnd === 'number' &&
    Number.isInteger(pageEnd) &&
    pageEnd > pageStart
  ) {
    return `Pages ${pageStart}–${pageEnd}`;
  }
  return `Page ${pageStart}`;
}

export function resolveBuddyResultLink(
  actionType: string,
  resultRef: BuddyResultRef | undefined,
): { href: string; label: string } | null {
  if (!resultRef) {
    return null;
  }

  if (typeof resultRef === 'object') {
    const rawSessionId = resultRef.sessionId;
    if (
      typeof rawSessionId === 'string' &&
      UuidSchema.safeParse(rawSessionId).success
    ) {
      return { href: `/focus/${rawSessionId}`, label: 'Open focus session' };
    }
    const rawMissionId = resultRef.missionId;
    if (
      typeof rawMissionId === 'string' &&
      UuidSchema.safeParse(rawMissionId).success
    ) {
      return { href: `/missions/${rawMissionId}`, label: 'Open mission' };
    }
    const rawId = resultRef.id;
    const rawKind = typeof resultRef.type === 'string' ? resultRef.type : '';
    if (rawKind === 'task') {
      return { href: '/missions', label: 'View missions' };
    }
    if (typeof rawId === 'string' && UuidSchema.safeParse(rawId).success) {
      if (rawKind.includes('session') || actionType.includes('session')) {
        return { href: `/focus/${rawId}`, label: 'Open focus session' };
      }
      if (rawKind.includes('mission') || actionType.includes('mission')) {
        return { href: `/missions/${rawId}`, label: 'Open mission' };
      }
    }
    if (actionType.includes('task')) {
      return { href: '/missions', label: 'View missions' };
    }
    return null;
  }

  const trimmed = resultRef.trim();
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx !== -1) {
    const prefix = trimmed.slice(0, colonIdx).toLowerCase();
    const id = trimmed.slice(colonIdx + 1).trim();
    if (prefix.includes('task')) {
      return { href: '/missions', label: 'View missions' };
    }
    if (UuidSchema.safeParse(id).success) {
      if (prefix.includes('session') || prefix.includes('focus')) {
        return { href: `/focus/${id}`, label: 'Open focus session' };
      }
      if (prefix.includes('mission')) {
        return { href: `/missions/${id}`, label: 'Open mission' };
      }
    }
  }

  if (UuidSchema.safeParse(trimmed).success) {
    if (actionType.includes('session') || actionType.includes('focus')) {
      return { href: `/focus/${trimmed}`, label: 'Open focus session' };
    }
    if (actionType.includes('mission')) {
      return { href: `/missions/${trimmed}`, label: 'Open mission' };
    }
  }

  return null;
}

export async function listNotebooks(
  signal?: AbortSignal,
): Promise<NotebookListResponse> {
  return apiFetch('/api/v1/notebooks', {
    schema: NotebookListResponseSchema,
    signal,
  });
}

export async function createNotebook(
  input: NotebookCreate,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<Notebook> {
  const validated = NotebookCreateSchema.parse(input);
  return apiFetch('/api/v1/notebooks', {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: NotebookSchema,
    signal,
  });
}

export async function getNotebookDetail(
  notebookId: string,
  signal?: AbortSignal,
): Promise<NotebookDetailResponse> {
  const validId = UuidSchema.parse(notebookId);
  const raw = await apiFetch(
    `/api/v1/notebooks/${encodeURIComponent(validId)}`,
    {
      schema: RawNotebookDetailResponseSchema,
      signal,
    },
  );
  return normalizeNotebookDetail(raw);
}

export async function updateNotebookResources(
  notebookId: string,
  input: NotebookResourcesUpdateInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<NotebookResourcesUpdateResponse> {
  const validId = UuidSchema.parse(notebookId);
  const validated = NotebookResourcesUpdateInputSchema.parse(input);
  const raw = await apiFetch(
    `/api/v1/notebooks/${encodeURIComponent(validId)}/resources`,
    {
      method: 'PUT',
      body: validated,
      csrfToken: resolveCsrfToken(csrfToken),
      schema: RawNotebookResourcesUpdateResponseSchema,
      signal,
    },
  );
  return normalizeNotebookResourcesUpdate(raw);
}

export async function createNotebookThread(
  notebookId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<AiThread> {
  const validId = UuidSchema.parse(notebookId);
  const validated = AiThreadCreateSchema.parse({
    notebookId: validId,
    purpose: 'qa',
  });
  return apiFetch(`/api/v1/notebooks/${encodeURIComponent(validId)}/threads`, {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: AiThreadSchema,
    signal,
  });
}

export async function listThreadMessages(
  threadId: string,
  signal?: AbortSignal,
): Promise<ThreadMessagesResponse> {
  const validId = UuidSchema.parse(threadId);
  return apiFetch(`/api/v1/threads/${encodeURIComponent(validId)}/messages`, {
    schema: ThreadMessagesResponseSchema,
    signal,
  });
}

export async function postThreadMessage(
  threadId: string,
  input: AiMessageCreate,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<PostThreadMessageResponse> {
  const validId = UuidSchema.parse(threadId);
  const validated = AiMessageCreateSchema.parse(input);
  return apiFetch(`/api/v1/threads/${encodeURIComponent(validId)}/messages`, {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: PostThreadMessageResponseSchema,
    signal,
  });
}

export async function getBuddyMemory(
  signal?: AbortSignal,
): Promise<BuddyMemoryListResponse> {
  return apiFetch('/api/v1/buddy/memory', {
    schema: BuddyMemoryListResponseSchema,
    signal,
  });
}

export async function upsertBuddyMemory(
  key: string,
  input: BuddyMemoryUpsertInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<BuddyMemoryItem> {
  const validKey = validateBuddyMemoryKey(key);
  const validated = BuddyMemoryUpsertInputSchema.parse(input);
  return apiFetch(`/api/v1/buddy/memory/${encodeURIComponent(validKey)}`, {
    method: 'PATCH',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: BuddyMemoryItemSchema,
    signal,
  });
}

export async function deleteBuddyMemory(
  key: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<DeleteBuddyMemoryResponse> {
  const validKey = validateBuddyMemoryKey(key);
  return apiFetch(`/api/v1/buddy/memory/${encodeURIComponent(validKey)}`, {
    method: 'DELETE',
    csrfToken: resolveCsrfToken(csrfToken),
    schema: DeleteBuddyMemoryResponseSchema,
    signal,
  });
}

export async function requestBuddySuggestion(
  input: BuddySuggestionRequest = {},
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<BuddySuggestionResponse> {
  const validated = BuddySuggestionRequestSchema.parse(input);
  return apiFetch('/api/v1/buddy/suggestions', {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: BuddySuggestionResponseSchema,
    signal,
  });
}

export async function listBuddyProposals(
  signal?: AbortSignal,
): Promise<BuddyProposalsListResponse> {
  return apiFetch('/api/v1/buddy/proposals', {
    schema: BuddyProposalsListResponseSchema,
    signal,
  });
}

export async function confirmBuddyProposal(
  proposalId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<BuddyProposalConfirmResponse> {
  const validId = UuidSchema.parse(proposalId);
  const raw = await apiFetch(
    `/api/v1/buddy/proposals/${encodeURIComponent(validId)}/confirm`,
    {
      method: 'POST',
      csrfToken: resolveCsrfToken(csrfToken),
      schema: RawBuddyProposalConfirmResponseSchema,
      signal,
    },
  );
  return normalizeBuddyProposalConfirm(raw);
}

export async function rejectBuddyProposal(
  proposalId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<BuddyProposalRejectResponse> {
  const validId = UuidSchema.parse(proposalId);
  const raw = await apiFetch(
    `/api/v1/buddy/proposals/${encodeURIComponent(validId)}/reject`,
    {
      method: 'POST',
      csrfToken: resolveCsrfToken(csrfToken),
      schema: RawBuddyProposalRejectResponseSchema,
      signal,
    },
  );
  return normalizeBuddyProposalReject(raw);
}

export const BUDDY_PROPOSAL_STATUS_LABELS: Record<BuddyProposalStatus, string> = {
  proposed: 'Awaiting your confirmation',
  applied: 'Applied',
  rejected: 'Dismissed',
  expired: 'Expired',
};

export const ANSWER_STATUS_LABELS: Record<AnswerStatus, string> = {
  grounded: 'Grounded answer',
  abstained: 'Abstained — insufficient evidence',
  failed: 'Could not generate answer',
};
