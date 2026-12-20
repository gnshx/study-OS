import { createHash } from 'node:crypto';
import type { Logger } from '@studyos/config';
import { type Job, UnrecoverableError } from 'bullmq';
import type { Pool, PoolClient } from 'pg';
import {
  type AiWorkerClient,
  AiWorkerClientError,
  type AuthorizedChunkInput,
} from './ai-worker-client.js';
import type { Queryable } from './db-client.js';
import {
  claimJobLeaseById,
  extendJobLease,
  finishJobWithFence,
  type JobLeaseRow,
  type JobType,
  releaseReservedUsageLedger,
  sanitizeJobErrorCode,
} from './lease.js';
import type { OutboxDispatchPayload, OutboxJobHandler } from './main.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PDF_MAGIC_BYTES = Buffer.from('%PDF-', 'ascii');
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_EMBED_BATCH_SIZE = 64;
const RRF_K = 60;
const MAX_CONTEXT_CHUNKS = 6;
const MAX_CONTEXT_WORD_BUDGET = 6000;
const ABSTENTION_MESSAGE =
  "I don't have enough verified evidence in the selected sources to answer that question.";
const CONTROL_CHARS_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
const ANGLE_BRACKETS_RE = /[<>]/g;
const SENTENCE_SPLIT_RE = /(?<=[.!?])\s+|\n+/;
const TOKEN_RE = /[\p{L}\p{N}]+/gu;
const STOPWORDS = new Set([
  'a', 'about', 'after', 'all', 'also', 'an', 'and', 'any', 'are', 'as', 'at',
  'be', 'because', 'been', 'before', 'being', 'between', 'both', 'but', 'by',
  'can', 'could', 'did', 'do', 'does', 'done', 'each', 'for', 'from', 'had',
  'has', 'have', 'having', 'he', 'her', 'here', 'his', 'how', 'if', 'in',
  'into', 'is', 'it', 'its', 'just', 'may', 'might', 'more', 'most', 'must',
  'no', 'not', 'of', 'on', 'only', 'or', 'other', 'our', 'out', 'over',
  'should', 'so', 'some', 'such', 'than', 'that', 'the', 'their', 'them',
  'then', 'there', 'these', 'they', 'this', 'those', 'through', 'to', 'under',
  'up', 'use', 'used', 'using', 'very', 'was', 'we', 'were', 'what', 'when',
  'where', 'which', 'while', 'who', 'will', 'with', 'would', 'you', 'your',
]);

export interface JobHandlerDeps {
  pool: Pool;
  aiWorkerClient: AiWorkerClient | null;
  workerId: string;
  leaseSeconds: number;
  logger: Logger;
  loadObjectBytes?: (storageKey: string) => Promise<Uint8Array>;
  onPurgeStorageKey?: (storageKey: string) => Promise<void>;
  writeExportBundle?: (
    dataRequestId: string,
    userId: string,
    metadata: Record<string, unknown>,
  ) => Promise<string | null>;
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

interface RankedChunk extends RetrievalChunkRow {
  rrfScore: number;
  lexicalRank: number | null;
  vectorRank: number | null;
}

class PermanentJobError extends Error {
  public readonly code: string;

  public constructor(code: string, message: string) {
    super(message);
    this.name = 'PermanentJobError';
    this.code = sanitizeJobErrorCode(code);
  }
}

class RetryableJobError extends Error {
  public readonly code: string;

  public constructor(code: string, message: string) {
    super(message);
    this.name = 'RetryableJobError';
    this.code = sanitizeJobErrorCode(code);
  }
}

function asUuid(value: unknown): string | null {
  if (typeof value === 'string' && UUID_REGEX.test(value.trim())) {
    return value.trim();
  }
  return null;
}

function asUuidArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const uuids: string[] = [];
  for (const item of value) {
    const parsed = asUuid(item);
    if (parsed !== null) {
      uuids.push(parsed);
    }
  }
  return uuids.length > 0 ? uuids : undefined;
}

export function resolveDbJobId(payload: OutboxDispatchPayload): string | null {
  const fromPayload = asUuid(payload.payloadMinimal.jobId);
  if (fromPayload !== null) {
    return fromPayload;
  }
  if (payload.aggregateType === 'job') {
    return asUuid(payload.aggregateId);
  }
  return null;
}

export function computeSha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

export function formatVectorLiteral(vector: readonly number[]): string {
  for (const value of vector) {
    if (!Number.isFinite(value)) {
      throw new PermanentJobError('INVALID_EMBEDDING', 'Embedding contains non-finite value');
    }
  }
  return `[${vector.join(',')}]`;
}

function extractTokens(text: string): Set<string> {
  const matches = text.toLowerCase().match(TOKEN_RE) ?? [];
  const result = new Set<string>();
  for (const token of matches) {
    if (token.length >= 2 && !STOPWORDS.has(token)) {
      result.add(token);
    }
  }
  return result;
}

function countOverlap(a: Set<string>, b: Set<string>): number {
  let overlap = 0;
  for (const token of a) {
    if (b.has(token)) {
      overlap += 1;
    }
  }
  return overlap;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
}

export function reciprocalRankFuse(
  lexicalRows: readonly RetrievalChunkRow[],
  vectorRows: readonly RetrievalChunkRow[],
): RankedChunk[] {
  const byId = new Map<string, RankedChunk>();
  lexicalRows.forEach((row, index) => {
    const rank = index + 1;
    const score = 1 / (RRF_K + rank);
    const existing = byId.get(row.chunk_id);
    if (existing) {
      existing.rrfScore += score;
      existing.lexicalRank = existing.lexicalRank ?? rank;
    } else {
      byId.set(row.chunk_id, { ...row, rrfScore: score, lexicalRank: rank, vectorRank: null });
    }
  });
  vectorRows.forEach((row, index) => {
    const rank = index + 1;
    const score = 1 / (RRF_K + rank);
    const existing = byId.get(row.chunk_id);
    if (existing) {
      existing.rrfScore += score;
      existing.vectorRank = existing.vectorRank ?? rank;
    } else {
      byId.set(row.chunk_id, { ...row, rrfScore: score, lexicalRank: null, vectorRank: rank });
    }
  });

  const sorted = [...byId.values()].sort((a, b) => {
    if (b.rrfScore !== a.rrfScore) {
      return b.rrfScore - a.rrfScore;
    }
    return a.chunk_id.localeCompare(b.chunk_id);
  });

  const selected: RankedChunk[] = [];
  let usedWords = 0;
  for (const candidate of sorted) {
    if (selected.length >= MAX_CONTEXT_CHUNKS) {
      break;
    }
    const words = countWords(candidate.text);
    if (selected.length > 0 && usedWords + words > MAX_CONTEXT_WORD_BUDGET) {
      continue;
    }
    selected.push(candidate);
    usedWords += words;
  }
  return selected;
}

function buildExtractiveDraft(
  question: string,
  chunks: readonly RankedChunk[],
): { rawStatus: 'grounded' | 'abstained'; answerText: string; citedChunkIds: string[] } {
  const qTokens = extractTokens(question);
  if (qTokens.size === 0 || chunks.length === 0) {
    return { rawStatus: 'abstained', answerText: ABSTENTION_MESSAGE, citedChunkIds: [] };
  }

  let best: { chunkId: string; sentence: string; overlap: number; rrfScore: number } | null = null;
  for (const chunk of chunks) {
    const cleaned = chunk.text.replace(CONTROL_CHARS_RE, '').trim();
    for (const sentence of cleaned.split(SENTENCE_SPLIT_RE).map((s) => s.trim()).filter(Boolean)) {
      const overlap = countOverlap(qTokens, extractTokens(sentence));
      if (overlap === 0) {
        continue;
      }
      if (
        best === null ||
        overlap > best.overlap ||
        (overlap === best.overlap && chunk.rrfScore > best.rrfScore)
      ) {
        best = { chunkId: chunk.chunk_id, sentence, overlap, rrfScore: chunk.rrfScore };
      }
    }
  }

  const minMatched = qTokens.size >= 3 ? 2 : 1;
  if (best === null || best.overlap < minMatched || best.overlap / qTokens.size < 0.5) {
    return { rawStatus: 'abstained', answerText: ABSTENTION_MESSAGE, citedChunkIds: [] };
  }

  const safeSentence = best.sentence.replace(ANGLE_BRACKETS_RE, '').slice(0, 800).trim();
  return {
    rawStatus: 'grounded',
    answerText: `${safeSentence} [1]`,
    citedChunkIds: [best.chunkId],
  };
}

function formatPageRange(pageStart: number | null, pageEnd: number | null): string | null {
  if (pageStart === null && pageEnd === null) {
    return null;
  }
  const start = pageStart ?? pageEnd!;
  const end = pageEnd ?? start;
  return start === end ? `${start}` : `${start}-${end}`;
}

async function withTransaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors during unwind; original error takes precedence.
    }
    throw error;
  } finally {
    client.release();
  }
}

function classifyError(error: unknown): { code: string; retryable: boolean } {
  if (error instanceof PermanentJobError) {
    return { code: error.code, retryable: false };
  }
  if (error instanceof RetryableJobError) {
    return { code: error.code, retryable: true };
  }
  if (error instanceof AiWorkerClientError) {
    const retryable =
      error.code === 'AI_WORKER_TIMEOUT' ||
      error.code === 'AI_WORKER_UNAVAILABLE' ||
      (error.status !== null && error.status >= 500);
    return { code: sanitizeJobErrorCode(error.code), retryable };
  }
  return { code: 'JOB_FAILED', retryable: true };
}

async function executeLeasedJob(
  deps: JobHandlerDeps,
  expectedType: JobType,
  dbJobId: string,
  runner: (claimed: JobLeaseRow, isLeaseLost: () => boolean) => Promise<void>,
): Promise<void> {
  const claimed = await withTransaction(deps.pool, (client) =>
    claimJobLeaseById(client, dbJobId, deps.workerId, deps.leaseSeconds),
  );

  if (claimed === null) {
    deps.logger.info('job_claim_skipped', { jobId: dbJobId, expectedType });
    return;
  }

  if (claimed.type !== expectedType) {
    await withTransaction(deps.pool, async (client) => {
      await finishJobWithFence(client, claimed.id, deps.workerId, claimed.attempt, {
        status: 'failed',
        errorCode: 'JOB_TYPE_MISMATCH',
      });
      await releaseReservedUsageLedger(client, claimed.id);
    });
    throw new UnrecoverableError('JOB_TYPE_MISMATCH');
  }

  let leaseLost = false;
  const renewEveryMs = Math.max(1000, Math.floor((deps.leaseSeconds * 1000) / 3));
  const timer = setInterval(() => {
    void extendJobLease(
      deps.pool,
      claimed.id,
      deps.workerId,
      claimed.attempt,
      deps.leaseSeconds,
    )
      .then((extended) => {
        if (!extended) {
          leaseLost = true;
          deps.logger.warn('job_lease_lost', { jobId: claimed.id, attempt: claimed.attempt });
        }
      })
      .catch(() => {
        deps.logger.warn('job_lease_extend_error', { jobId: claimed.id, attempt: claimed.attempt });
      });
  }, renewEveryMs);
  timer.unref?.();

  try {
    await runner(claimed, () => leaseLost);
  } catch (error) {
    const classified = classifyError(error);
    const shouldRetry = classified.retryable && claimed.attempt < claimed.max_attempts;

    await withTransaction(deps.pool, async (client) => {
      const updated = await finishJobWithFence(client, claimed.id, deps.workerId, claimed.attempt, {
        status: shouldRetry ? 'retry' : 'failed',
        errorCode: classified.code,
      });
      if (updated && !shouldRetry) {
        await releaseReservedUsageLedger(client, claimed.id);
      }
    });

    if (shouldRetry) {
      throw new Error(classified.code);
    }
    throw new UnrecoverableError(classified.code);
  } finally {
    clearInterval(timer);
  }
}

export async function handleIngestJob(
  deps: JobHandlerDeps,
  claimed: JobLeaseRow,
  isLeaseLost: () => boolean,
): Promise<void> {
  const resourceId = asUuid(claimed.input_refs.resourceId);
  const versionId = asUuid(claimed.input_refs.versionId);
  if (resourceId === null || versionId === null) {
    throw new PermanentJobError('INVALID_JOB_REF', 'Missing resourceId or versionId');
  }
  if (!deps.aiWorkerClient) {
    throw new PermanentJobError('AI_WORKER_NOT_CONFIGURED', 'AI worker client is not configured');
  }
  if (!deps.loadObjectBytes) {
    throw new PermanentJobError(
      'OBJECT_LOADER_UNCONFIGURED',
      'Object storage byte loader is not configured',
    );
  }

  const lookup = await deps.pool.query<{
    resource_id: string;
    title: string;
    lifecycle: string;
    deleted_at: Date | null;
    version_id: string;
    storage_key: string | null;
    mime: string;
  }>(
    `SELECT r.id AS resource_id, r.title, r.lifecycle, r.deleted_at,
            rv.id AS version_id, rv.storage_key, rv.mime
     FROM resources r
     JOIN resource_versions rv ON rv.resource_id = r.id
     WHERE r.id = $1 AND rv.id = $2
     LIMIT 1`,
    [resourceId, versionId],
  );
  const target = lookup.rows[0];
  if (!target || target.deleted_at !== null || target.lifecycle === 'deleted') {
    throw new PermanentJobError('RESOURCE_DELETED', 'Resource no longer available for ingest');
  }
  if (!target.storage_key) {
    throw new PermanentJobError('MISSING_STORAGE_KEY', 'Resource version has no storage key');
  }

  const rawBytes = await deps.loadObjectBytes(target.storage_key);
  const buffer = Buffer.from(rawBytes);
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_PDF_BYTES) {
    throw new PermanentJobError('FILE_TOO_LARGE', 'Resource exceeds PDF size bounds');
  }
  if (
    buffer.byteLength < PDF_MAGIC_BYTES.byteLength ||
    !buffer.subarray(0, PDF_MAGIC_BYTES.byteLength).equals(PDF_MAGIC_BYTES)
  ) {
    throw new PermanentJobError('INVALID_PDF', 'Uploaded object is not a valid PDF');
  }

  const sha256 = computeSha256Hex(buffer);
  const parsed = await deps.aiWorkerClient.parseAndChunk({
    filename: target.title.endsWith('.pdf') ? target.title : `${target.title}.pdf`,
    contentBase64: buffer.toString('base64'),
  });

  if (parsed.chunks.length === 0) {
    throw new PermanentJobError('NO_EXTRACTABLE_TEXT', 'PDF contained no extractable text');
  }

  const vectors: number[][] = [];
  let embeddingModelId = '';
  for (let i = 0; i < parsed.chunks.length; i += MAX_EMBED_BATCH_SIZE) {
    if (isLeaseLost()) {
      throw new RetryableJobError('LEASE_LOST', 'Job lease lost during embedding');
    }
    const batch = parsed.chunks.slice(i, i + MAX_EMBED_BATCH_SIZE);
    const embedded = await deps.aiWorkerClient.embed({
      texts: batch.map((chunk) => chunk.text),
    });
    if (embedded.vectors.length !== batch.length) {
      throw new PermanentJobError('INVALID_EMBEDDING', 'Embedding batch count mismatch');
    }
    embeddingModelId = embedded.modelId;
    vectors.push(...embedded.vectors);
  }

  if (isLeaseLost()) {
    throw new RetryableJobError('LEASE_LOST', 'Job lease lost before ingest commit');
  }

  await withTransaction(deps.pool, async (client) => {
    const lockRes = await client.query<{ id: string; lifecycle: string; deleted_at: Date | null }>(
      `SELECT id, lifecycle, deleted_at FROM resources WHERE id = $1 FOR UPDATE`,
      [resourceId],
    );
    const locked = lockRes.rows[0];
    if (!locked || locked.deleted_at !== null || locked.lifecycle === 'deleted') {
      throw new PermanentJobError('RESOURCE_DELETED', 'Resource deleted during ingest');
    }

    const fenced = await finishJobWithFence(client, claimed.id, deps.workerId, claimed.attempt, {
      status: 'succeeded',
    });
    if (!fenced) {
      throw new RetryableJobError('LEASE_LOST', 'Job fence lost before ingest commit');
    }

    await client.query(
      `DELETE FROM resource_chunks WHERE version_id = $1 AND embedding_model_id = $2`,
      [versionId, embeddingModelId],
    );

    for (let i = 0; i < parsed.chunks.length; i += 1) {
      const chunk = parsed.chunks[i]!;
      const vectorLiteral = formatVectorLiteral(vectors[i]!);
      await client.query(
        `INSERT INTO resource_chunks (
           version_id, chunk_index, page_start, page_end, char_start, char_end,
           heading, text, embedding, embedding_model_id
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::vector, $10)`,
        [
          versionId,
          chunk.chunkIndex,
          chunk.pageStart,
          chunk.pageEnd,
          chunk.charStart,
          chunk.charEnd,
          chunk.heading,
          chunk.text,
          vectorLiteral,
          embeddingModelId,
        ],
      );
    }

    await client.query(
      `UPDATE resource_versions
       SET state = 'ready',
           sha256 = $2,
           size_bytes = $3,
           page_count = $4,
           extraction_model = $5,
           updated_at = now()
       WHERE id = $1`,
      [versionId, sha256, buffer.byteLength, parsed.pageCount, embeddingModelId],
    );

    await client.query(
      `UPDATE resources
       SET lifecycle = 'ready',
           current_version_id = $2,
           updated_at = now()
       WHERE id = $1
         AND deleted_at IS NULL
         AND lifecycle <> 'deleted'`,
      [resourceId, versionId],
    );
  });
}

export async function handleAiAnswerJob(
  deps: JobHandlerDeps,
  claimed: JobLeaseRow,
  isLeaseLost: () => boolean,
): Promise<void> {
  const threadId = asUuid(claimed.input_refs.threadId);
  if (threadId === null) {
    throw new PermanentJobError('INVALID_JOB_REF', 'Missing threadId');
  }
  if (!deps.aiWorkerClient) {
    throw new PermanentJobError('AI_WORKER_NOT_CONFIGURED', 'AI worker client is not configured');
  }

  const threadRes = await deps.pool.query<{
    id: string;
    owner_id: string;
    notebook_id: string | null;
    purpose: 'qa' | 'buddy';
  }>(
    `SELECT id, owner_id, notebook_id, purpose
     FROM ai_threads
     WHERE id = $1 AND owner_id = $2
     LIMIT 1`,
    [threadId, claimed.requested_by],
  );
  const thread = threadRes.rows[0];
  if (!thread) {
    throw new PermanentJobError('THREAD_NOT_FOUND', 'Thread not found for requesting user');
  }
  if (thread.purpose === 'qa' && thread.notebook_id === null) {
    throw new PermanentJobError('INVALID_THREAD', 'Q&A thread missing notebook');
  }

  let question =
    typeof claimed.input_refs.question === 'string' ? claimed.input_refs.question.trim() : '';
  if (question.length === 0) {
    const userMessageId = asUuid(claimed.input_refs.userMessageId);
    if (userMessageId !== null) {
      const msgRes = await deps.pool.query<{ content: string }>(
        `SELECT content FROM ai_messages WHERE id = $1 AND thread_id = $2 AND role = 'user' LIMIT 1`,
        [userMessageId, threadId],
      );
      question = msgRes.rows[0]?.content.trim() ?? '';
    }
  }
  if (question.length === 0) {
    throw new PermanentJobError('MISSING_QUESTION', 'AI answer job missing question text');
  }

  const requestedVersionIds = asUuidArray(claimed.input_refs.sourceVersionIds);
  const versionsRes =
    thread.notebook_id === null
      ? { rows: [] as Array<{ version_id: string }> }
      : await deps.pool.query<{ version_id: string }>(
          `SELECT DISTINCT COALESCE(nr.pinned_version_id, r.current_version_id) AS version_id
           FROM notebook_resources nr
           JOIN resources r ON r.id = nr.resource_id
           LEFT JOIN space_members sm
             ON sm.space_id = r.space_id
            AND sm.user_id = $2
            AND sm.status = 'active'
           WHERE nr.notebook_id = $1
             AND r.deleted_at IS NULL
             AND r.lifecycle = 'ready'
             AND COALESCE(nr.pinned_version_id, r.current_version_id) IS NOT NULL
             AND (
               (r.scope = 'personal' AND r.uploader_id = $2)
               OR (r.scope = 'space' AND sm.user_id IS NOT NULL)
             )`,
          [thread.notebook_id, claimed.requested_by],
        );

  let allowedVersionIds = versionsRes.rows.map((row) => row.version_id);
  if (requestedVersionIds !== undefined) {
    const requestedSet = new Set(requestedVersionIds);
    allowedVersionIds = allowedVersionIds.filter((id) => requestedSet.has(id));
  }

  const embedded = await deps.aiWorkerClient.embed({ texts: [question] });
  const queryVector = embedded.vectors[0];
  if (!queryVector) {
    throw new PermanentJobError('INVALID_EMBEDDING', 'Question embedding missing');
  }
  const queryVectorLiteral = formatVectorLiteral(queryVector);

  let ranked: RankedChunk[] = [];
  if (allowedVersionIds.length > 0) {
    const [lexicalRes, vectorRes] = await Promise.all([
      deps.pool.query<RetrievalChunkRow>(
        `SELECT rc.id AS chunk_id, rv.resource_id, rc.version_id,
                rc.page_start, rc.page_end, rc.heading, rc.text, rc.chunk_index
         FROM resource_chunks rc
         JOIN resource_versions rv ON rv.id = rc.version_id
         WHERE rc.version_id = ANY($1::uuid[])
           AND rc.embedding_model_id = $2
           AND rc.text_search @@ plainto_tsquery('english', $3)
         ORDER BY ts_rank_cd(rc.text_search, plainto_tsquery('english', $3)) DESC, rc.chunk_index ASC
         LIMIT 30`,
        [allowedVersionIds, embedded.modelId, question],
      ),
      deps.pool.query<RetrievalChunkRow>(
        `SELECT rc.id AS chunk_id, rv.resource_id, rc.version_id,
                rc.page_start, rc.page_end, rc.heading, rc.text, rc.chunk_index
         FROM resource_chunks rc
         JOIN resource_versions rv ON rv.id = rc.version_id
         WHERE rc.version_id = ANY($1::uuid[])
           AND rc.embedding_model_id = $2
         ORDER BY rc.embedding <=> $3::vector ASC, rc.chunk_index ASC
         LIMIT 30`,
        [allowedVersionIds, embedded.modelId, queryVectorLiteral],
      ),
    ]);
    ranked = reciprocalRankFuse(lexicalRes.rows, vectorRes.rows);
  }

  const draft = buildExtractiveDraft(question, ranked);
  const authorizedChunks: AuthorizedChunkInput[] = ranked.map((chunk) => ({
    chunkId: chunk.chunk_id,
    resourceId: chunk.resource_id,
    versionId: chunk.version_id,
    pageStart: chunk.page_start ?? 1,
    pageEnd: chunk.page_end ?? chunk.page_start ?? 1,
    text: chunk.text,
    heading: chunk.heading,
  }));

  const verified = await deps.aiWorkerClient.verifyAnswer({
    rawStatus: draft.rawStatus,
    answerText: draft.answerText,
    citedChunkIds: draft.citedChunkIds,
    authorizedChunks,
  });

  if (isLeaseLost()) {
    throw new RetryableJobError('LEASE_LOST', 'Job lease lost before answer commit');
  }

  await withTransaction(deps.pool, async (client) => {
    const fenced = await finishJobWithFence(client, claimed.id, deps.workerId, claimed.attempt, {
      status: 'succeeded',
    });
    if (!fenced) {
      throw new RetryableJobError('LEASE_LOST', 'Job fence lost before answer commit');
    }

    const existingMsg = await client.query<{ id: string }>(
      `SELECT id FROM ai_messages WHERE job_id = $1 LIMIT 1`,
      [claimed.id],
    );
    if (!existingMsg.rows[0]) {
      const insertMsg = await client.query<{ id: string }>(
        `INSERT INTO ai_messages (
           thread_id, role, content, answer_status, model_id, prompt_version, job_id
         )
         VALUES ($1, 'assistant', $2, $3, 'extractive-local-v1', 'v1', $4)
         RETURNING id`,
        [threadId, verified.answer, verified.status, claimed.id],
      );
      const messageId = insertMsg.rows[0]!.id;
      for (const citation of verified.citations) {
        await client.query(
          `INSERT INTO ai_citations (
             message_id, chunk_id, version_id, page_range, excerpt_hash, ordinal
           )
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            messageId,
            citation.chunkId,
            citation.versionId,
            formatPageRange(citation.pageStart, citation.pageEnd),
            citation.excerptHash,
            citation.ordinal,
          ],
        );
      }
    }

    await client.query(
      `UPDATE usage_ledger
       SET status = 'settled',
           output_tokens = $2,
           actual_units = GREATEST(1, reserved_units),
           updated_at = now()
       WHERE job_id = $1
         AND status = 'reserved'`,
      [claimed.id, countWords(verified.answer)],
    );
  });
}

export async function handleExportJob(
  deps: JobHandlerDeps,
  claimed: JobLeaseRow,
  isLeaseLost: () => boolean,
): Promise<void> {
  const dataRequestId = asUuid(claimed.input_refs.dataRequestId);
  if (dataRequestId === null) {
    throw new PermanentJobError('INVALID_JOB_REF', 'Missing dataRequestId');
  }

  const reqRes = await deps.pool.query<{ id: string; user_id: string; type: string; state: string }>(
    `SELECT id, user_id, type, state
     FROM data_requests
     WHERE id = $1 AND user_id = $2 AND type = 'export'
     LIMIT 1`,
    [dataRequestId, claimed.requested_by],
  );
  const dataReq = reqRes.rows[0];
  if (!dataReq) {
    throw new PermanentJobError('DATA_REQUEST_NOT_FOUND', 'Export request not found');
  }
  if (dataReq.state === 'complete') {
    await withTransaction(deps.pool, async (client) => {
      await finishJobWithFence(client, claimed.id, deps.workerId, claimed.attempt, {
        status: 'succeeded',
      });
    });
    return;
  }

  const countsRes = await deps.pool.query<{
    mission_count: string;
    note_count: string;
    memory_count: string;
    resource_count: string;
  }>(
    `SELECT
       (SELECT count(*)::text FROM missions WHERE owner_id = $1 AND scope = 'personal') AS mission_count,
       (SELECT count(*)::text FROM private_notes WHERE author_id = $1) AS note_count,
       (SELECT count(*)::text FROM buddy_memory WHERE user_id = $1) AS memory_count,
       (SELECT count(*)::text FROM resources WHERE uploader_id = $1 AND scope = 'personal' AND deleted_at IS NULL) AS resource_count`,
    [claimed.requested_by],
  );
  const counts = countsRes.rows[0] ?? {
    mission_count: '0',
    note_count: '0',
    memory_count: '0',
    resource_count: '0',
  };

  let exportObjectKey: string | null = null;
  if (deps.writeExportBundle) {
    exportObjectKey = await deps.writeExportBundle(dataRequestId, claimed.requested_by, {
      dataRequestId,
      generatedAt: new Date().toISOString(),
      counts: {
        missions: Number.parseInt(counts.mission_count, 10),
        notes: Number.parseInt(counts.note_count, 10),
        buddyMemory: Number.parseInt(counts.memory_count, 10),
        personalResources: Number.parseInt(counts.resource_count, 10),
      },
    });
  }

  if (isLeaseLost()) {
    throw new RetryableJobError('LEASE_LOST', 'Job lease lost before export completion');
  }

  await withTransaction(deps.pool, async (client) => {
    const fenced = await finishJobWithFence(client, claimed.id, deps.workerId, claimed.attempt, {
      status: 'succeeded',
    });
    if (!fenced) {
      throw new RetryableJobError('LEASE_LOST', 'Job fence lost before export completion');
    }

    await client.query(
      `UPDATE data_requests
       SET state = 'complete',
           completion_at = now(),
           expires_at = now() + interval '24 hours',
           export_object_key = COALESCE($2, export_object_key),
           updated_at = now()
       WHERE id = $1
         AND user_id = $3
         AND type = 'export'`,
      [dataRequestId, exportObjectKey, claimed.requested_by],
    );
  });
}

export async function handleDeleteJob(
  deps: JobHandlerDeps,
  claimed: JobLeaseRow,
  isLeaseLost: () => boolean,
): Promise<void> {
  const userId = asUuid(claimed.input_refs.userId) ?? claimed.requested_by;
  if (userId !== claimed.requested_by) {
    throw new PermanentJobError('SCOPE_MISMATCH', 'Delete job user mismatch');
  }
  const dataRequestId = asUuid(claimed.input_refs.dataRequestId);

  const storageKeysToPurge = await withTransaction(deps.pool, async (client) => {
    const userRes = await client.query<{ id: string; status: string }>(
      `SELECT id, status FROM users WHERE id = $1 FOR UPDATE`,
      [userId],
    );
    const user = userRes.rows[0];
    if (!user) {
      throw new PermanentJobError('USER_NOT_FOUND', 'User not found');
    }
    if (user.status !== 'deleting' && user.status !== 'deleted') {
      throw new PermanentJobError('INVALID_STATE', 'User is not marked for deletion');
    }

    if (isLeaseLost()) {
      throw new RetryableJobError('LEASE_LOST', 'Job lease lost before delete purge');
    }

    const fenced = await finishJobWithFence(client, claimed.id, deps.workerId, claimed.attempt, {
      status: 'succeeded',
    });
    if (!fenced) {
      throw new RetryableJobError('LEASE_LOST', 'Job fence lost before delete purge');
    }

    const keysRes = await client.query<{ storage_key: string }>(
      `SELECT DISTINCT rv.storage_key
       FROM resource_versions rv
       JOIN resources r ON r.id = rv.resource_id
       WHERE r.uploader_id = $1
         AND r.scope = 'personal'
         AND rv.storage_key IS NOT NULL`,
      [userId],
    );

    const purgeTableQueries: Array<Queryable extends never ? never : [string, unknown[]]> = [
      ['DELETE FROM buddy_memory WHERE user_id = $1', [userId]],
      ['DELETE FROM private_notes WHERE author_id = $1', [userId]],
      ['DELETE FROM profile_goals WHERE user_id = $1', [userId]],
      ['DELETE FROM availability_windows WHERE user_id = $1', [userId]],
      ['DELETE FROM profile_topics WHERE user_id = $1', [userId]],
      ['DELETE FROM profile_languages WHERE user_id = $1', [userId]],
      ['DELETE FROM notifications WHERE user_id = $1', [userId]],
      ['DELETE FROM push_devices WHERE user_id = $1', [userId]],
      ['DELETE FROM ai_threads WHERE owner_id = $1', [userId]],
      ["DELETE FROM notebooks WHERE owner_id = $1 AND scope = 'personal'", [userId]],
      ["DELETE FROM missions WHERE owner_id = $1 AND scope = 'personal'", [userId]],
    ];

    for (const [sql, params] of purgeTableQueries) {
      await client.query(sql, params);
    }

    await client.query(
      `UPDATE resource_versions rv
       SET state = 'deleted', updated_at = now()
       FROM resources r
       WHERE rv.resource_id = r.id
         AND r.uploader_id = $1
         AND r.scope = 'personal'
         AND rv.state <> 'deleted'`,
      [userId],
    );

    await client.query(
      `UPDATE resources
       SET lifecycle = 'deleted',
           deleted_at = COALESCE(deleted_at, now()),
           updated_at = now()
       WHERE uploader_id = $1
         AND scope = 'personal'
         AND lifecycle <> 'deleted'`,
      [userId],
    );

    await client.query(
      `UPDATE users
       SET status = 'deleted',
           deleted_at = COALESCE(deleted_at, now()),
           normalized_email = NULL,
           email_verified = false,
           external_subject = 'deleted-' || id::text,
           updated_at = now()
       WHERE id = $1`,
      [userId],
    );

    if (dataRequestId !== null) {
      await client.query(
        `UPDATE data_requests
         SET state = 'complete',
             completion_at = now(),
             updated_at = now()
         WHERE id = $1
           AND user_id = $2
           AND type = 'delete'`,
        [dataRequestId, userId],
      );
    }

    return keysRes.rows.map((row) => row.storage_key);
  });

  if (deps.onPurgeStorageKey) {
    for (const key of storageKeysToPurge) {
      try {
        await deps.onPurgeStorageKey(key);
      } catch {
        deps.logger.warn('delete_job_storage_purge_failed', { jobId: claimed.id });
      }
    }
  }
}

export function createJobHandlers(deps: JobHandlerDeps): Record<JobType, OutboxJobHandler> {
  const wrap = (
    expectedType: JobType,
    runner: (claimed: JobLeaseRow, isLeaseLost: () => boolean) => Promise<void>,
  ): OutboxJobHandler => {
    return async (job: Job<OutboxDispatchPayload>) => {
      const dbJobId = resolveDbJobId(job.data);
      if (dbJobId === null) {
        throw new UnrecoverableError('INVALID_JOB_REF');
      }
      await executeLeasedJob(deps, expectedType, dbJobId, runner);
    };
  };

  return {
    ingest: wrap('ingest', (claimed, isLeaseLost) => handleIngestJob(deps, claimed, isLeaseLost)),
    ai_answer: wrap('ai_answer', (claimed, isLeaseLost) =>
      handleAiAnswerJob(deps, claimed, isLeaseLost),
    ),
    export: wrap('export', (claimed, isLeaseLost) => handleExportJob(deps, claimed, isLeaseLost)),
    delete: wrap('delete', (claimed, isLeaseLost) => handleDeleteJob(deps, claimed, isLeaseLost)),
  };
}
