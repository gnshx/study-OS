import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  type AiMessageCreate,
  type AiThreadCreate,
  type AiThreadPurpose,
  type AnswerStatus,
  type Citation,
  type GroundedAnswer,
  GroundedAnswerSchema,
  type NotebookCreate,
  NotebookCreateSchema,
  UuidSchema,
  z,
} from '@studyos/contracts';
import type { PoolClient } from 'pg';
import { AppError } from '../common/app-error.js';
import { AI_WORKER_CLIENT, DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import { type AiWorkerClientLike, EXPECTED_EMBEDDING_DIM } from './ai-worker-client.js';
import { TelemetryService } from '../safety/telemetry.service.js';
import {
  ABSTENTION_MESSAGE,
  computeSha256Hex,
  countWords,
  extractContentTokens,
  formatVectorLiteral,
  MAX_EXCERPT_CHARS,
  reciprocalRankFuse,
  reconstructExcerpt,
  type RetrievalChunk,
} from './rag-utils.js';

export const DAILY_AI_QUERY_LIMIT = 20;
export const AI_QUERY_RESERVE_UNITS = 10;
export const AI_ANSWER_MODEL_ID = 'extractive-local-v1';
export const AI_ANSWER_PROMPT_VERSION = 'extractive-v1';
export const UNAVAILABLE_ANSWER_PLACEHOLDER =
  'This answer is unavailable because one or more cited sources have been removed or are no longer accessible.';

// DB check constraint limits notebooks.title to 160 chars (contract allows 200).
export const NotebookCreateApiSchema = NotebookCreateSchema.refine(
  (data: NotebookCreate) => data.title.length <= 160,
  {
    message: 'Notebook title must be at most 160 characters',
    path: ['title'],
  },
);
export type NotebookCreateApi = z.infer<typeof NotebookCreateApiSchema>;

export const NotebookResourcesPutSchema = z
  .object({
    resourceIds: z.array(UuidSchema).max(50),
    expectedVersion: z.number().int().min(1),
  })
  .strict();
export type NotebookResourcesPut = z.infer<typeof NotebookResourcesPutSchema>;

export interface NotebookView {
  id: string;
  ownerId: string;
  scope: 'personal' | 'space';
  spaceId: string | null;
  title: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface NotebookAttachedResource {
  id: string;
  scope: 'personal' | 'space';
  spaceId: string | null;
  title: string;
  kind: 'pdf' | 'link' | 'image';
  lifecycle: string;
  pinnedVersionId: string | null;
  currentVersionId: string | null;
}

export interface AiThreadView {
  id: string;
  ownerId: string;
  notebookId: string | null;
  purpose: AiThreadPurpose;
  createdAt: string;
  updatedAt: string;
}

export interface NotebookDetail extends NotebookView {
  resources: NotebookAttachedResource[];
  threads: AiThreadView[];
}

export interface ThreadCitationView {
  ordinal: number;
  resourceId: string | null;
  versionId: string;
  chunkId: string;
  pageStart: number | null;
  pageEnd: number | null;
  excerpt?: string;
  citationUnavailable: boolean;
}

export interface ThreadMessageView {
  id: string;
  threadId: string;
  role: 'user' | 'assistant';
  content: string;
  answerStatus: AnswerStatus | null;
  modelId: string | null;
  jobId: string | null;
  citations: ThreadCitationView[];
  createdAt: string;
}

export interface AiMessageAnswerResponse extends GroundedAnswer {
  messageId: string;
  jobId: string;
  modelId: string;
  remainingDailyQueries: number;
}

interface NotebookRow {
  id: string;
  owner_id: string;
  scope: 'personal' | 'space';
  space_id: string | null;
  title: string;
  version: number;
  created_at: Date | string;
  updated_at: Date | string;
}

interface NotebookAccessRow extends NotebookRow {
  space_role: string | null;
  is_active_space_member: boolean;
}

interface ThreadRow {
  id: string;
  owner_id: string;
  notebook_id: string | null;
  purpose: AiThreadPurpose;
  created_at: Date | string;
  updated_at: Date | string;
}

interface RetrievalChunkRow {
  chunk_id: string;
  resource_id: string;
  version_id: string;
  page_start: number | null;
  page_end: number | null;
  heading: string | null;
  text: string;
  chunk_index: number;
}

interface ResourceCheckRow {
  id: string;
  uploader_id: string;
  scope: 'personal' | 'space';
  space_id: string | null;
  lifecycle: string;
  current_version_id: string | null;
  deleted_at: Date | string | null;
  is_active_space_member: boolean;
}

interface ThreadMessageRow {
  id: string;
  thread_id: string;
  role: 'user' | 'assistant';
  content: string;
  answer_status: AnswerStatus | null;
  model_id: string | null;
  job_id: string | null;
  created_at: Date | string;
}

interface ThreadCitationJoinRow {
  message_id: string;
  ordinal: number;
  chunk_id: string;
  version_id: string;
  resource_id: string | null;
  page_start: number | null;
  page_end: number | null;
  chunk_text: string | null;
  is_available: boolean;
}

function toIso(value: Date | string): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    throw new AppError(500, 'INTERNAL_ERROR', 'Invalid timestamp in database');
  }
  return new Date(parsed).toISOString();
}

function mapNotebook(row: NotebookRow): NotebookView {
  return {
    id: row.id,
    ownerId: row.owner_id,
    scope: row.scope,
    spaceId: row.space_id,
    title: row.title,
    version: row.version,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapThread(row: ThreadRow): AiThreadView {
  return {
    id: row.id,
    ownerId: row.owner_id,
    notebookId: row.notebook_id,
    purpose: row.purpose,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function canReadNotebook(row: NotebookAccessRow, actorId: string): boolean {
  if (row.scope === 'personal') {
    return row.owner_id === actorId;
  }
  return row.is_active_space_member;
}

function formatPageRange(pageStart: number | null, pageEnd: number | null): string | null {
  if (pageStart === null && pageEnd === null) {
    return null;
  }
  const start = pageStart ?? pageEnd!;
  const end = pageEnd ?? start;
  return start === end ? `${start}` : `${start}-${end}`;
}

@Injectable()
export class AiService {
  public constructor(
    @Inject(DATABASE_SERVICE) private readonly database: DatabaseService,
    @Inject(AI_WORKER_CLIENT) private readonly aiWorkerClient: AiWorkerClientLike,
    @Inject(TelemetryService) private readonly telemetry: TelemetryService,
  ) {}

  public async listNotebooks(actorId: string): Promise<{ data: NotebookView[] }> {
    const res = await this.database.query<NotebookRow>(
      `SELECT n.id, n.owner_id, n.scope, n.space_id, n.title, n.version, n.created_at, n.updated_at
       FROM notebooks n
       WHERE (n.scope = 'personal' AND n.owner_id = $1)
          OR (
            n.scope = 'space'
            AND EXISTS (
              SELECT 1 FROM space_members sm
              WHERE sm.space_id = n.space_id AND sm.user_id = $1 AND sm.status = 'active'
            )
          )
       ORDER BY n.updated_at DESC, n.created_at DESC`,
      [actorId],
    );
    return { data: res.rows.map(mapNotebook) };
  }

  public async createNotebook(actorId: string, input: NotebookCreateApi): Promise<NotebookView> {
    if (input.scope === 'space') {
      await this.assertActiveSpaceMember(this.database, input.spaceId!, actorId);
    }

    const res = await this.database.query<NotebookRow>(
      `INSERT INTO notebooks (owner_id, scope, space_id, title, version)
       VALUES ($1, $2, $3, $4, 1)
       RETURNING id, owner_id, scope, space_id, title, version, created_at, updated_at`,
      [actorId, input.scope, input.spaceId, input.title],
    );
    const row = res.rows[0];
    if (!row) {
      throw new AppError(500, 'INTERNAL_ERROR', 'Failed to create notebook');
    }
    return mapNotebook(row);
  }

  public async getNotebookDetail(actorId: string, notebookId: string): Promise<NotebookDetail> {
    const notebook = await this.fetchNotebookWithAccess(this.database, notebookId, actorId);
    if (!notebook || !canReadNotebook(notebook, actorId)) {
      throw new AppError(404, 'NOT_FOUND', 'Notebook not found');
    }

    const resourcesRes = await this.database.query<{
      id: string;
      scope: 'personal' | 'space';
      space_id: string | null;
      title: string;
      kind: 'pdf' | 'link' | 'image';
      lifecycle: string;
      pinned_version_id: string | null;
      current_version_id: string | null;
    }>(
      `SELECT r.id, r.scope, r.space_id, r.title, r.kind, r.lifecycle,
              nr.pinned_version_id, r.current_version_id
       FROM notebook_resources nr
       JOIN resources r ON r.id = nr.resource_id
       WHERE nr.notebook_id = $1
         AND r.deleted_at IS NULL
         AND r.lifecycle = 'ready'
         AND (
           (r.scope = 'personal' AND r.uploader_id = $2)
           OR (
             r.scope = 'space'
             AND EXISTS (
               SELECT 1 FROM space_members sm
               WHERE sm.space_id = r.space_id AND sm.user_id = $2 AND sm.status = 'active'
             )
           )
         )
         AND ($3 = 'personal' OR (r.scope = 'space' AND r.space_id = $4))
       ORDER BY nr.created_at ASC`,
      [notebookId, actorId, notebook.scope, notebook.space_id],
    );

    const threadsRes = await this.database.query<ThreadRow>(
      `SELECT id, owner_id, notebook_id, purpose, created_at, updated_at
       FROM ai_threads
       WHERE notebook_id = $1 AND owner_id = $2
       ORDER BY created_at DESC`,
      [notebookId, actorId],
    );

    return {
      ...mapNotebook(notebook),
      resources: resourcesRes.rows.map((r) => ({
        id: r.id,
        scope: r.scope,
        spaceId: r.space_id,
        title: r.title,
        kind: r.kind,
        lifecycle: r.lifecycle,
        pinnedVersionId: r.pinned_version_id,
        currentVersionId: r.current_version_id,
      })),
      threads: threadsRes.rows.map(mapThread),
    };
  }

  public async setNotebookResources(
    actorId: string,
    notebookId: string,
    input: NotebookResourcesPut,
  ): Promise<NotebookDetail> {
    const uniqueResourceIds = [...new Set(input.resourceIds)];

    await this.database.withTransaction(async (client) => {
      const notebook = await this.fetchNotebookWithAccessForUpdate(client, notebookId, actorId);
      if (!notebook || !canReadNotebook(notebook, actorId)) {
        throw new AppError(404, 'NOT_FOUND', 'Notebook not found');
      }

      const canEdit =
        notebook.owner_id === actorId ||
        (notebook.scope === 'space' &&
          (notebook.space_role === 'owner' ||
            notebook.space_role === 'admin' ||
            notebook.space_role === 'moderator'));
      if (!canEdit) {
        throw new AppError(403, 'FORBIDDEN', 'Only the notebook owner or a space moderator can edit notebook sources');
      }

      if (notebook.version !== input.expectedVersion) {
        throw new AppError(409, 'VERSION_CONFLICT', 'Notebook version conflict', {
          currentVersion: notebook.version,
        });
      }

      const versionByResource = new Map<string, string | null>();
      if (uniqueResourceIds.length > 0) {
        const resCheck = await client.query<ResourceCheckRow>(
          `SELECT r.id, r.uploader_id, r.scope, r.space_id, r.lifecycle, r.current_version_id,
                  r.deleted_at,
                  EXISTS (
                    SELECT 1 FROM space_members sm
                    WHERE sm.space_id = r.space_id AND sm.user_id = $2 AND sm.status = 'active'
                  ) AS is_active_space_member
           FROM resources r
           WHERE r.id = ANY($1::uuid[])`,
          [uniqueResourceIds, actorId],
        );

        const rowById = new Map<string, ResourceCheckRow>();
        for (const row of resCheck.rows) {
          rowById.set(row.id, { ...row, is_active_space_member: Boolean(row.is_active_space_member) });
        }

        for (const resourceId of uniqueResourceIds) {
          const row = rowById.get(resourceId);
          if (!row || row.deleted_at !== null || row.lifecycle === 'deleted') {
            throw new AppError(404, 'NOT_FOUND', 'One or more resources were not found');
          }

          const hasAccess =
            row.scope === 'personal' ? row.uploader_id === actorId : row.is_active_space_member;
          if (!hasAccess) {
            throw new AppError(404, 'NOT_FOUND', 'One or more resources were not found');
          }

          if (notebook.scope === 'space') {
            if (row.scope !== 'space' || row.space_id !== notebook.space_id) {
              throw new AppError(
                422,
                'INVALID_STATE',
                'Space notebooks can only attach ready resources belonging to the same space; use copy-on-share first',
              );
            }
          }

          if (row.lifecycle !== 'ready') {
            throw new AppError(
              422,
              'INVALID_STATE',
              'Only ready resources can be attached to a notebook',
            );
          }

          versionByResource.set(resourceId, row.current_version_id);
        }
      }

      await client.query(`DELETE FROM notebook_resources WHERE notebook_id = $1`, [notebookId]);

      for (const resourceId of uniqueResourceIds) {
        await client.query(
          `INSERT INTO notebook_resources (notebook_id, resource_id, pinned_version_id, added_by)
           VALUES ($1, $2, $3, $4)`,
          [notebookId, resourceId, versionByResource.get(resourceId) ?? null, actorId],
        );
      }

      await client.query(
        `UPDATE notebooks
         SET version = version + 1, updated_at = now()
         WHERE id = $1`,
        [notebookId],
      );
    });

    return this.getNotebookDetail(actorId, notebookId);
  }

  public async createThread(
    actorId: string,
    notebookId: string,
    input: AiThreadCreate,
  ): Promise<AiThreadView> {
    if (input.notebookId !== null && input.notebookId !== notebookId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'notebookId in body must match URL parameter');
    }

    const notebook = await this.fetchNotebookWithAccess(this.database, notebookId, actorId);
    if (!notebook || !canReadNotebook(notebook, actorId)) {
      throw new AppError(404, 'NOT_FOUND', 'Notebook not found');
    }

    const res = await this.database.query<ThreadRow>(
      `INSERT INTO ai_threads (owner_id, notebook_id, purpose)
       VALUES ($1, $2, $3)
       RETURNING id, owner_id, notebook_id, purpose, created_at, updated_at`,
      [actorId, notebookId, input.purpose],
    );
    const row = res.rows[0];
    if (!row) {
      throw new AppError(500, 'INTERNAL_ERROR', 'Failed to create AI thread');
    }
    return mapThread(row);
  }

  public async listThreadMessages(
    actorId: string,
    threadId: string,
  ): Promise<{ data: ThreadMessageView[] }> {
    const threadRes = await this.database.query<ThreadRow>(
      `SELECT id, owner_id, notebook_id, purpose, created_at, updated_at
       FROM ai_threads
       WHERE id = $1 AND owner_id = $2
       LIMIT 1`,
      [threadId, actorId],
    );
    if (!threadRes.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Thread not found');
    }

    const messagesRes = await this.database.query<ThreadMessageRow>(
      `SELECT id, thread_id, role, content, answer_status, model_id, job_id, created_at
       FROM ai_messages
       WHERE thread_id = $1
       ORDER BY created_at ASC, CASE WHEN role = 'user' THEN 0 ELSE 1 END ASC, id ASC`,
      [threadId],
    );

    const citationsRes = await this.database.query<ThreadCitationJoinRow>(
      `SELECT c.message_id,
              c.ordinal,
              c.chunk_id,
              c.version_id,
              COALESCE(r.id, rv.resource_id) AS resource_id,
              rc.page_start,
              rc.page_end,
              rc.text AS chunk_text,
              (
                r.id IS NOT NULL
                AND r.deleted_at IS NULL
                AND r.lifecycle = 'ready'
                AND rv.state = 'ready'
                AND (
                  (r.scope = 'personal' AND r.uploader_id = $2)
                  OR (
                    r.scope = 'space'
                    AND EXISTS (
                      SELECT 1 FROM space_members sm
                      WHERE sm.space_id = r.space_id AND sm.user_id = $2 AND sm.status = 'active'
                    )
                  )
                )
                AND (
                  n.id IS NULL
                  OR n.scope = 'personal'
                  OR (n.scope = 'space' AND r.scope = 'space' AND r.space_id = n.space_id)
                )
              ) AS is_available
       FROM ai_citations c
       JOIN ai_messages m ON m.id = c.message_id
       JOIN ai_threads t ON t.id = m.thread_id
       LEFT JOIN notebooks n ON n.id = t.notebook_id
       LEFT JOIN resource_versions rv ON rv.id = c.version_id
       LEFT JOIN resources r ON r.id = rv.resource_id
       LEFT JOIN resource_chunks rc ON rc.id = c.chunk_id
       WHERE m.thread_id = $1
       ORDER BY c.ordinal ASC`,
      [threadId, actorId],
    );

    const contentByMessageId = new Map<string, string>();
    for (const msg of messagesRes.rows) {
      contentByMessageId.set(msg.id, msg.content);
    }

    const citationsByMessage = new Map<string, ThreadCitationView[]>();
    const hasUnavailableCitation = new Set<string>();
    for (const row of citationsRes.rows) {
      const list = citationsByMessage.get(row.message_id) ?? [];
      if (Boolean(row.is_available) && row.resource_id !== null && row.chunk_text !== null) {
        const answerText = contentByMessageId.get(row.message_id) ?? '';
        const excerpt = reconstructExcerpt(
          row.chunk_text,
          extractContentTokens(answerText),
          MAX_EXCERPT_CHARS,
        );
        list.push({
          ordinal: row.ordinal,
          resourceId: row.resource_id,
          versionId: row.version_id,
          chunkId: row.chunk_id,
          pageStart: row.page_start,
          pageEnd: row.page_end,
          excerpt,
          citationUnavailable: false,
        });
      } else {
        hasUnavailableCitation.add(row.message_id);
        list.push({
          ordinal: row.ordinal,
          resourceId: row.resource_id,
          versionId: row.version_id,
          chunkId: row.chunk_id,
          pageStart: null,
          pageEnd: null,
          citationUnavailable: true,
        });
      }
      citationsByMessage.set(row.message_id, list);
    }

    return {
      data: messagesRes.rows.map((msg) => ({
        id: msg.id,
        threadId: msg.thread_id,
        role: msg.role,
        content:
          msg.role === 'assistant' && hasUnavailableCitation.has(msg.id)
            ? UNAVAILABLE_ANSWER_PLACEHOLDER
            : msg.content,
        answerStatus: msg.answer_status,
        modelId: msg.model_id,
        jobId: msg.job_id,
        citations: citationsByMessage.get(msg.id) ?? [],
        createdAt: toIso(msg.created_at),
      })),
    };
  }

  public async postThreadMessage(
    actorId: string,
    threadId: string,
    input: AiMessageCreate,
  ): Promise<AiMessageAnswerResponse> {
    const reservation = await this.database.withTransaction(async (client) => {
      // Lock the user row to serialize daily quota accounting per user.
      await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [actorId]);

      const threadRes = await client.query<ThreadRow>(
        `SELECT id, owner_id, notebook_id, purpose, created_at, updated_at
         FROM ai_threads
         WHERE id = $1 AND owner_id = $2
         LIMIT 1`,
        [threadId, actorId],
      );
      const thread = threadRes.rows[0];
      if (!thread) {
        throw new AppError(404, 'NOT_FOUND', 'Thread not found');
      }

      const usageRes = await client.query<{ used_count: string | number }>(
        `SELECT COUNT(*)::int AS used_count
         FROM usage_ledger
         WHERE user_id = $1
           AND operation = 'ai_answer'
           AND status IN ('reserved', 'settled')
           AND created_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')`,
        [actorId],
      );
      const usedToday = Number(usageRes.rows[0]?.used_count ?? 0);
      if (usedToday >= DAILY_AI_QUERY_LIMIT) {
        throw new AppError(
          429,
          'RATE_LIMITED',
          `Daily AI query quota exceeded (${DAILY_AI_QUERY_LIMIT} per UTC day)`,
        );
      }

      const jobId = randomUUID();
      await client.query(
        `INSERT INTO jobs (
           id, type, requested_by, input_refs, state, attempt, max_attempts, reserved_cost_units
         ) VALUES ($1, 'ai_answer', $2, $3::jsonb, 'running', 1, 1, $4)`,
        [
          jobId,
          actorId,
          JSON.stringify({ threadId: thread.id, notebookId: thread.notebook_id }),
          AI_QUERY_RESERVE_UNITS,
        ],
      );

      await client.query(
        `INSERT INTO usage_ledger (
           user_id, job_id, provider_model, operation, reserved_units, actual_units, status
         ) VALUES ($1, $2, $3, 'ai_answer', $4, 0, 'reserved')`,
        [actorId, jobId, AI_ANSWER_MODEL_ID, AI_QUERY_RESERVE_UNITS],
      );

      return {
        thread,
        jobId,
        remainingDailyQueries: Math.max(0, DAILY_AI_QUERY_LIMIT - (usedToday + 1)),
      };
    });

    try {
      const allowedVersionIds = await this.resolveAuthorizedVersionIds(
        actorId,
        reservation.thread.notebook_id,
        input.sourceVersionIds,
      );

      let finalStatus: 'grounded' | 'abstained' = 'abstained';
      let finalAnswer = ABSTENTION_MESSAGE;
      let finalCitations: Citation[] = [];
      let citationHashes = new Map<string, string>();
      let inputTokens = countWords(input.content);
      let recordedModelId = AI_ANSWER_MODEL_ID;
      let recordedPromptVersion = AI_ANSWER_PROMPT_VERSION;

      if (allowedVersionIds.length > 0) {
        const embedded = await this.aiWorkerClient.embed([input.content]);
        if (embedded.dim !== EXPECTED_EMBEDDING_DIM || embedded.vectors.length !== 1) {
          throw new AppError(503, 'SERVICE_UNAVAILABLE', 'AI worker returned invalid query embedding');
        }
        const queryVectorLiteral = formatVectorLiteral(embedded.vectors[0]!);

        const [lexicalRes, vectorRes] = await Promise.all([
          this.database.query<RetrievalChunkRow>(
            `SELECT rc.id AS chunk_id,
                    rv.resource_id,
                    rc.version_id,
                    rc.page_start,
                    rc.page_end,
                    rc.heading,
                    rc.text,
                    rc.chunk_index
             FROM resource_chunks rc
             JOIN resource_versions rv ON rv.id = rc.version_id
             WHERE rc.version_id = ANY($1::uuid[])
               AND rc.embedding_model_id = $2
               AND rc.text_search @@ plainto_tsquery('english', $3)
             ORDER BY ts_rank_cd(rc.text_search, plainto_tsquery('english', $3)) DESC, rc.chunk_index ASC
             LIMIT 30`,
            [allowedVersionIds, embedded.modelId, input.content],
          ),
          this.database.query<RetrievalChunkRow>(
            `SELECT rc.id AS chunk_id,
                    rv.resource_id,
                    rc.version_id,
                    rc.page_start,
                    rc.page_end,
                    rc.heading,
                    rc.text,
                    rc.chunk_index
             FROM resource_chunks rc
             JOIN resource_versions rv ON rv.id = rc.version_id
             WHERE rc.version_id = ANY($1::uuid[])
               AND rc.embedding_model_id = $2
             ORDER BY rc.embedding <=> $3::vector ASC, rc.chunk_index ASC
             LIMIT 30`,
            [allowedVersionIds, embedded.modelId, queryVectorLiteral],
          ),
        ]);

        const toChunk = (row: RetrievalChunkRow): RetrievalChunk => ({
          chunkId: row.chunk_id,
          resourceId: row.resource_id,
          versionId: row.version_id,
          pageStart: row.page_start,
          pageEnd: row.page_end,
          heading: row.heading,
          text: row.text,
          chunkIndex: row.chunk_index,
        });

        const fused = reciprocalRankFuse(
          lexicalRes.rows.map(toChunk),
          vectorRes.rows.map(toChunk),
        );

        const authorizedById = new Map<string, RetrievalChunk>();
        for (const chunk of fused) {
          authorizedById.set(chunk.chunkId, chunk);
          inputTokens += countWords(chunk.text);
        }

        if (fused.length > 0) {
          try {
            const generated = await this.aiWorkerClient.generateAnswer({
              question: input.content,
              authorizedChunks: fused.map((chunk) => ({
                chunkId: chunk.chunkId,
                resourceId: chunk.resourceId,
                versionId: chunk.versionId,
                pageStart: chunk.pageStart ?? 1,
                pageEnd: chunk.pageEnd ?? chunk.pageStart ?? 1,
                text: chunk.text,
                heading: chunk.heading,
              })),
            });

            recordedModelId = generated.modelId.slice(0, 128);
            recordedPromptVersion =
              generated.provider === 'openai_compat' ? 'openai-compat-v1' : AI_ANSWER_PROMPT_VERSION;

            // Defense in depth: reconstruct citation excerpts strictly from Postgres chunks.
            if (generated.status === 'grounded' && generated.citations.length > 0) {
              const answerTokens = extractContentTokens(generated.answer);
              const rebuilt: Citation[] = [];
              const hashes = new Map<string, string>();
              let allAuthorized = true;

              for (let i = 0; i < generated.citations.length; i += 1) {
                const cit = generated.citations[i]!;
                const dbChunk = authorizedById.get(cit.chunkId);
                if (!dbChunk || dbChunk.versionId !== cit.versionId || dbChunk.resourceId !== cit.resourceId) {
                  allAuthorized = false;
                  break;
                }
                const excerpt = reconstructExcerpt(dbChunk.text, answerTokens, MAX_EXCERPT_CHARS);
                const excerptHash = computeSha256Hex(excerpt);
                rebuilt.push({
                  ordinal: i + 1,
                  resourceId: dbChunk.resourceId,
                  versionId: dbChunk.versionId,
                  chunkId: dbChunk.chunkId,
                  pageStart: dbChunk.pageStart,
                  pageEnd: dbChunk.pageEnd,
                  excerpt,
                });
                hashes.set(dbChunk.chunkId, excerptHash);
              }

              if (allAuthorized && rebuilt.length > 0) {
                finalStatus = 'grounded';
                finalAnswer = generated.answer;
                finalCitations = rebuilt;
                citationHashes = hashes;
              }
            }
          } catch {
            // Fail closed to abstention if the AI worker generation call fails or times out.
            finalStatus = 'abstained';
            finalAnswer = ABSTENTION_MESSAGE;
            finalCitations = [];
            citationHashes = new Map<string, string>();
          }
        }
      }

      const validated = GroundedAnswerSchema.parse({
        status: finalStatus,
        answer: finalAnswer,
        citations: finalCitations,
      });

      const userTimeMs = Date.now();
      const userTimeIso = new Date(userTimeMs).toISOString();
      const assistantTimeIso = new Date(userTimeMs + 1).toISOString();
      const outputTokens = countWords(validated.answer);
      const actualUnits = validated.status === 'grounded' ? 1 : 0;

      const assistantMessageId = await this.database.withTransaction(async (client) => {
        await client.query(
          `INSERT INTO ai_messages (thread_id, role, content, created_at)
           VALUES ($1, 'user', $2, $3::timestamptz)`,
          [threadId, input.content, userTimeIso],
        );

        const assistantRes = await client.query<{ id: string }>(
          `INSERT INTO ai_messages (
             thread_id, role, content, answer_status, model_id, prompt_version, job_id, created_at
           ) VALUES ($1, 'assistant', $2, $3, $4, $5, $6, $7::timestamptz)
           RETURNING id`,
          [
            threadId,
            validated.answer,
            validated.status,
            recordedModelId,
            recordedPromptVersion,
            reservation.jobId,
            assistantTimeIso,
          ],
        );
        const msgId = assistantRes.rows[0]!.id;

        for (const cit of validated.citations) {
          const excerptHash = citationHashes.get(cit.chunkId) ?? computeSha256Hex(cit.excerpt);
          await client.query(
            `INSERT INTO ai_citations (
               message_id, chunk_id, version_id, page_range, excerpt_hash, ordinal
             ) VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              msgId,
              cit.chunkId,
              cit.versionId,
              formatPageRange(cit.pageStart, cit.pageEnd),
              excerptHash,
              cit.ordinal,
            ],
          );
        }

        await client.query(`UPDATE ai_threads SET updated_at = now() WHERE id = $1`, [threadId]);
        await client.query(
          `UPDATE jobs SET state = 'succeeded', finished_at = now(), updated_at = now() WHERE id = $1`,
          [reservation.jobId],
        );
        await client.query(
          `UPDATE usage_ledger
           SET status = 'settled',
               input_tokens = $2,
               output_tokens = $3,
               actual_units = $4,
               updated_at = now()
           WHERE job_id = $1`,
          [reservation.jobId, inputTokens, outputTokens, actualUnits],
        );

        return msgId;
      });

      await this.telemetry
        .recordEvent(
          actorId,
          validated.status === 'grounded' ? 'answer_grounded' : 'answer_abstained',
        )
        .catch(() => {});

      return {
        ...validated,
        messageId: assistantMessageId,
        jobId: reservation.jobId,
        modelId: recordedModelId,
        remainingDailyQueries: reservation.remainingDailyQueries,
      };
    } catch (error) {
      await this.releaseFailedQuery(reservation.jobId);
      throw error;
    }
  }

  private async resolveAuthorizedVersionIds(
    actorId: string,
    notebookId: string | null,
    sourceVersionIds?: readonly string[],
  ): Promise<string[]> {
    if (notebookId === null) {
      return [];
    }
    if (sourceVersionIds !== undefined && sourceVersionIds.length === 0) {
      return [];
    }

    const params: unknown[] = [notebookId, actorId];
    let versionFilterSql = '';
    if (sourceVersionIds !== undefined && sourceVersionIds.length > 0) {
      params.push([...new Set(sourceVersionIds)]);
      versionFilterSql = `AND rv.id = ANY($${params.length}::uuid[])`;
    }

    const res = await this.database.query<{ version_id: string }>(
      `SELECT DISTINCT rv.id AS version_id
       FROM notebook_resources nr
       JOIN notebooks n ON n.id = nr.notebook_id
       JOIN resources r ON r.id = nr.resource_id
       JOIN resource_versions rv ON rv.id = COALESCE(nr.pinned_version_id, r.current_version_id)
       WHERE nr.notebook_id = $1
         AND r.lifecycle = 'ready'
         AND r.deleted_at IS NULL
         AND rv.state = 'ready'
         AND (
           (n.scope = 'personal' AND n.owner_id = $2)
           OR (
             n.scope = 'space'
             AND EXISTS (
               SELECT 1 FROM space_members smn
               WHERE smn.space_id = n.space_id AND smn.user_id = $2 AND smn.status = 'active'
             )
           )
         )
         AND (
           (r.scope = 'personal' AND r.uploader_id = $2)
           OR (
             r.scope = 'space'
             AND EXISTS (
               SELECT 1 FROM space_members smr
               WHERE smr.space_id = r.space_id AND smr.user_id = $2 AND smr.status = 'active'
             )
           )
         )
         AND (
           n.scope = 'personal'
           OR (n.scope = 'space' AND r.scope = 'space' AND r.space_id = n.space_id)
         )
         ${versionFilterSql}`,
      params,
    );

    return res.rows.map((r) => r.version_id);
  }

  private async releaseFailedQuery(jobId: string): Promise<void> {
    try {
      await this.database.withTransaction(async (client) => {
        await client.query(
          `UPDATE jobs
           SET state = 'failed', error_code = 'SERVICE_UNAVAILABLE', finished_at = now(), updated_at = now()
           WHERE id = $1 AND state = 'running'`,
          [jobId],
        );
        await client.query(
          `UPDATE usage_ledger
           SET status = 'released', actual_units = 0, updated_at = now()
           WHERE job_id = $1 AND status = 'reserved'`,
          [jobId],
        );
      });
    } catch {
      // Best-effort release; never mask original error.
    }
  }

  private async fetchNotebookWithAccess(
    executor: Pick<DatabaseService, 'query'>,
    notebookId: string,
    actorId: string,
  ): Promise<NotebookAccessRow | null> {
    const res = await executor.query<NotebookAccessRow>(
      `SELECT n.id, n.owner_id, n.scope, n.space_id, n.title, n.version, n.created_at, n.updated_at,
              sm.role AS space_role,
              (sm.status = 'active') AS is_active_space_member
       FROM notebooks n
       LEFT JOIN space_members sm
         ON sm.space_id = n.space_id AND sm.user_id = $2 AND sm.status = 'active'
       WHERE n.id = $1
       LIMIT 1`,
      [notebookId, actorId],
    );
    const row = res.rows[0];
    return row ? { ...row, is_active_space_member: Boolean(row.is_active_space_member) } : null;
  }

  private async fetchNotebookWithAccessForUpdate(
    client: PoolClient,
    notebookId: string,
    actorId: string,
  ): Promise<NotebookAccessRow | null> {
    const res = await client.query<NotebookAccessRow>(
      `SELECT n.id, n.owner_id, n.scope, n.space_id, n.title, n.version, n.created_at, n.updated_at,
              sm.role AS space_role,
              (sm.status = 'active') AS is_active_space_member
       FROM notebooks n
       LEFT JOIN space_members sm
         ON sm.space_id = n.space_id AND sm.user_id = $2 AND sm.status = 'active'
       WHERE n.id = $1
       FOR UPDATE OF n`,
      [notebookId, actorId],
    );
    const row = res.rows[0];
    return row ? { ...row, is_active_space_member: Boolean(row.is_active_space_member) } : null;
  }

  private async assertActiveSpaceMember(
    executor: Pick<DatabaseService, 'query'>,
    spaceId: string,
    actorId: string,
  ): Promise<void> {
    const res = await executor.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM space_members
         WHERE space_id = $1 AND user_id = $2 AND status = 'active'
       ) AS exists`,
      [spaceId, actorId],
    );
    if (!res.rows[0]?.exists) {
      throw new AppError(404, 'NOT_FOUND', 'Space not found');
    }
  }
}
