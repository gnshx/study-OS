import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  MAX_PDF_BYTES,
  type PrivateNoteCreate,
  type Resource,
  type ResourceLifecycle,
  type ResourceLinkCreate,
  ResourceSchema,
  type ResourceUploadRequest,
  type ShareResource,
  z,
} from '@studyos/contracts';
import type { PoolClient } from 'pg';
import {
  AiWorkerParseRejectedError,
  type AiWorkerClientLike,
  EXPECTED_EMBEDDING_DIM,
  MAX_EMBED_BATCH_SIZE,
} from '../ai/ai-worker-client.js';
import { computeSha256Hex, formatVectorLiteral } from '../ai/rag-utils.js';
import { AppError } from '../common/app-error.js';
import { AI_WORKER_CLIENT, DATABASE_SERVICE, STORAGE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import { TelemetryService } from '../safety/telemetry.service.js';
import {
  DEFAULT_READ_URL_TTL_SECONDS,
  DEFAULT_UPLOAD_URL_TTL_SECONDS,
  MAX_READ_URL_TTL_SECONDS,
  type StorageAdapter,
} from './storage.service.js';

const PDF_MAGIC_BYTES = Buffer.from('%PDF-', 'ascii');

export const PrivateNotePatchSchema = z
  .object({
    body: z.string().trim().min(1).max(20000).optional(),
    pageNumber: z.number().int().min(1).max(5000).nullable().optional(),
    expectedVersion: z.number().int().min(1).optional(),
  })
  .strict()
  .refine((data) => data.body !== undefined || data.pageNumber !== undefined, {
    message: 'At least one field (body or pageNumber) must be provided',
  });
export type PrivateNotePatch = z.infer<typeof PrivateNotePatchSchema>;

export interface ResourceVersionSummary {
  id: string;
  resourceId: string;
  versionNum: number;
  mime: string;
  sizeBytes: number;
  sha256: string | null;
  state: ResourceLifecycle;
  pageCount: number | null;
  extractionModel: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ResourceDetail extends Resource {
  sourceProvenanceResourceId: string | null;
  version: ResourceVersionSummary | null;
}

export interface PrivateNoteView {
  id: string;
  authorId: string;
  resourceId: string | null;
  pageNumber: number | null;
  missionId: string | null;
  body: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface UploadInitResponse {
  resource: Resource;
  versionId: string;
  uploadUrl: string;
  expiresInSeconds: number;
}

export interface CompleteUploadResponse {
  resource: Resource;
  version: ResourceVersionSummary;
  chunkCount: number;
  jobId: string;
}

interface ResourceRow {
  id: string;
  uploader_id: string;
  scope: 'personal' | 'space';
  space_id: string | null;
  source_provenance_resource_id: string | null;
  title: string;
  kind: 'pdf' | 'link' | 'image';
  source_url: string | null;
  lifecycle: ResourceLifecycle;
  current_version_id: string | null;
  deleted_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface ResourceAccessRow extends ResourceRow {
  space_role: string | null;
  is_active_space_member: boolean;
}

interface ResourceVersionRow {
  id: string;
  resource_id: string;
  version_num: number;
  storage_key: string | null;
  mime: string;
  size_bytes: string | number;
  sha256: string | null;
  state: ResourceLifecycle;
  page_count: number | null;
  extraction_model: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface PrivateNoteRow {
  id: string;
  author_id: string;
  resource_id: string | null;
  page_number: number | null;
  mission_id: string | null;
  body: string;
  version: number;
  created_at: Date | string;
  updated_at: Date | string;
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

function toNullableIso(value: Date | string | null): string | null {
  return value === null ? null : toIso(value);
}

function mapResource(row: ResourceRow): Resource {
  return ResourceSchema.parse({
    id: row.id,
    uploaderId: row.uploader_id,
    scope: row.scope,
    spaceId: row.space_id,
    title: row.title,
    kind: row.kind,
    sourceUrl: row.source_url,
    lifecycle: row.lifecycle,
    currentVersionId: row.current_version_id,
    deletedAt: toNullableIso(row.deleted_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
}

function mapVersionSummary(row: ResourceVersionRow): ResourceVersionSummary {
  return {
    id: row.id,
    resourceId: row.resource_id,
    versionNum: row.version_num,
    mime: row.mime,
    sizeBytes: Number(row.size_bytes),
    sha256: row.sha256,
    state: row.state,
    pageCount: row.page_count,
    extractionModel: row.extraction_model,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapPrivateNote(row: PrivateNoteRow): PrivateNoteView {
  return {
    id: row.id,
    authorId: row.author_id,
    resourceId: row.resource_id,
    pageNumber: row.page_number,
    missionId: row.mission_id,
    body: row.body,
    version: row.version,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function sanitizePdfFilename(rawTitle: string): string {
  const cleaned = rawTitle
    .replace(/[\\/\0\r\n]+/g, ' ')
    .replace(/[^a-zA-Z0-9._ -]+/g, '')
    .trim()
    .slice(0, 120);
  if (cleaned.length === 0) {
    return 'document.pdf';
  }
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

function outboxScopeForResource(row: Pick<ResourceRow, 'scope' | 'uploader_id' | 'space_id'>): string {
  if (row.scope === 'space' && row.space_id !== null) {
    return `space:${row.space_id}`;
  }
  return `personal:${row.uploader_id}`;
}

function canReadResource(row: ResourceAccessRow, actorId: string): boolean {
  if (row.deleted_at !== null || row.lifecycle === 'deleted') {
    return false;
  }
  if (row.scope === 'personal') {
    return row.uploader_id === actorId;
  }
  return row.is_active_space_member;
}

@Injectable()
export class LibraryService {
  public constructor(
    @Inject(DATABASE_SERVICE) private readonly database: DatabaseService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageAdapter,
    @Inject(AI_WORKER_CLIENT) private readonly aiWorkerClient: AiWorkerClientLike,
    @Inject(TelemetryService) private readonly telemetry: TelemetryService,
  ) {}

  public async initUpload(
    actorId: string,
    input: ResourceUploadRequest,
  ): Promise<UploadInitResponse> {
    if (input.scope === 'space') {
      await this.assertActiveSpaceMember(this.database, input.spaceId!, actorId);
    }

    const resourceId = randomUUID();
    const versionId = randomUUID();
    const storageKey = `quarantine/${resourceId}/${versionId}.pdf`;
    const expiresInSeconds = DEFAULT_UPLOAD_URL_TTL_SECONDS;

    // Presign before inserting so storage outages leave no orphaned pending_upload rows.
    const uploadUrl = await this.storage.createUploadUrl(
      storageKey,
      input.mime,
      expiresInSeconds,
    );

    const resourceRow = await this.database.withTransaction(async (client) => {
      if (input.scope === 'space') {
        await this.assertActiveSpaceMember(client, input.spaceId!, actorId);
      }

      const insertedResource = await client.query<ResourceRow>(
        `INSERT INTO resources (
           id, uploader_id, scope, space_id, title, kind, source_url, lifecycle, current_version_id
         ) VALUES ($1, $2, $3, $4, $5, 'pdf', NULL, 'pending_upload', NULL)
         RETURNING id, uploader_id, scope, space_id, source_provenance_resource_id, title, kind,
                   source_url, lifecycle, current_version_id, deleted_at, created_at, updated_at`,
        [resourceId, actorId, input.scope, input.spaceId, input.title],
      );
      const rRow = insertedResource.rows[0];
      if (!rRow) {
        throw new AppError(500, 'INTERNAL_ERROR', 'Failed to create resource');
      }

      await client.query(
        `INSERT INTO resource_versions (
           id, resource_id, version_num, storage_key, mime, size_bytes, sha256, state
         ) VALUES ($1, $2, 1, $3, $4, $5, NULL, 'pending_upload')`,
        [versionId, resourceId, storageKey, input.mime, input.declaredSizeBytes],
      );

      return rRow;
    });

    return {
      resource: mapResource(resourceRow),
      versionId,
      uploadUrl,
      expiresInSeconds,
    };
  }

  public async completeUpload(
    actorId: string,
    resourceId: string,
  ): Promise<CompleteUploadResponse> {
    const jobId = randomUUID();
    const context = await this.database.withTransaction(async (client) => {
      const resource = await this.fetchResourceWithAccessForUpdate(client, resourceId, actorId);
      if (!resource || !canReadResource(resource, actorId) || resource.uploader_id !== actorId) {
        throw new AppError(404, 'NOT_FOUND', 'Resource not found');
      }
      if (resource.kind !== 'pdf') {
        throw new AppError(422, 'INVALID_STATE', 'Only PDF resources support upload completion');
      }
      if (resource.lifecycle !== 'pending_upload') {
        throw new AppError(422, 'INVALID_STATE', 'Resource upload cannot be completed in its current state');
      }

      const verRes = await client.query<ResourceVersionRow>(
        `SELECT id, resource_id, version_num, storage_key, mime, size_bytes, sha256,
                state, page_count, extraction_model, created_at, updated_at
         FROM resource_versions
         WHERE resource_id = $1
         ORDER BY version_num DESC
         LIMIT 1
         FOR UPDATE`,
        [resourceId],
      );
      const version = verRes.rows[0];
      if (!version || version.storage_key === null || version.state !== 'pending_upload') {
        throw new AppError(422, 'INVALID_STATE', 'Resource version is not awaiting upload');
      }

      // Atomically claim the upload inside the first transaction to block concurrent duplicates.
      const claimRes = await client.query<{ id: string }>(
        `UPDATE resources
         SET lifecycle = 'scanning', updated_at = now()
         WHERE id = $1 AND lifecycle = 'pending_upload' AND deleted_at IS NULL
         RETURNING id`,
        [resource.id],
      );
      if (!claimRes.rows[0]) {
        throw new AppError(409, 'CONFLICT', 'Resource upload is already being processed');
      }
      await client.query(
        `UPDATE resource_versions
         SET state = 'scanning', updated_at = now()
         WHERE id = $1 AND state = 'pending_upload'`,
        [version.id],
      );
      await client.query(
        `INSERT INTO jobs (
           id, type, requested_by, input_refs, state, attempt, max_attempts
         ) VALUES ($1, 'ingest', $2, $3::jsonb, 'running', 1, 3)`,
        [
          jobId,
          actorId,
          JSON.stringify({ resourceId: resource.id, versionId: version.id }),
        ],
      );

      return { resource, version };
    });

    const storageKey = context.version.storage_key!;
    let bytes: Buffer;
    try {
      bytes = await this.storage.getObjectBytes(storageKey, MAX_PDF_BYTES);
    } catch (error) {
      if (error instanceof AppError && error.status === 413) {
        await this.markJobAndUploadRejected(
          jobId,
          context.resource.id,
          context.version.id,
          'FILE_TOO_LARGE',
        );
        await this.storage.deleteObject(storageKey).catch(() => {});
      } else {
        await this.revertUploadAfterWorkerOutage(jobId, context.resource.id, context.version.id);
      }
      throw error;
    }

    if (bytes.byteLength === 0) {
      await this.markJobAndUploadRejected(
        jobId,
        context.resource.id,
        context.version.id,
        'EMPTY_FILE',
        0,
        computeSha256Hex(bytes),
      );
      await this.storage.deleteObject(storageKey).catch(() => {});
      throw new AppError(422, 'INVALID_STATE', 'Uploaded file is empty', {
        errorCode: 'EMPTY_FILE',
      });
    }

    const sha256 = computeSha256Hex(bytes);
    const declaredSizeBytes = Number(context.version.size_bytes);
    if (bytes.byteLength !== declaredSizeBytes) {
      await this.markJobAndUploadRejected(
        jobId,
        context.resource.id,
        context.version.id,
        'SIZE_MISMATCH',
        bytes.byteLength,
        sha256,
      );
      await this.storage.deleteObject(storageKey).catch(() => {});
      throw new AppError(422, 'INVALID_STATE', 'Uploaded file size does not match declaredSizeBytes', {
        errorCode: 'SIZE_MISMATCH',
        declaredSizeBytes,
        actualSizeBytes: bytes.byteLength,
      });
    }

    if (
      bytes.byteLength < PDF_MAGIC_BYTES.byteLength ||
      !bytes.subarray(0, PDF_MAGIC_BYTES.byteLength).equals(PDF_MAGIC_BYTES)
    ) {
      await this.markJobAndUploadRejected(
        jobId,
        context.resource.id,
        context.version.id,
        'INVALID_PDF_MAGIC',
        bytes.byteLength,
        sha256,
      );
      await this.storage.deleteObject(storageKey).catch(() => {});
      throw new AppError(422, 'INVALID_STATE', 'Uploaded file does not have a valid PDF header', {
        errorCode: 'INVALID_PDF_MAGIC',
      });
    }

    await this.database.withTransaction(async (client) => {
      await client.query(
        `UPDATE resources
         SET lifecycle = 'processing', updated_at = now()
         WHERE id = $1 AND deleted_at IS NULL AND lifecycle = 'scanning'`,
        [context.resource.id],
      );
      await client.query(
        `UPDATE resource_versions
         SET state = 'processing', size_bytes = $2, sha256 = $3, updated_at = now()
         WHERE id = $1 AND state = 'scanning'`,
        [context.version.id, bytes.byteLength, sha256],
      );
    });

    const filename = sanitizePdfFilename(context.resource.title);
    let parsed;
    try {
      parsed = await this.aiWorkerClient.parseAndChunk(filename, bytes);
    } catch (error) {
      if (error instanceof AiWorkerParseRejectedError) {
        await this.markJobAndUploadRejected(
          jobId,
          context.resource.id,
          context.version.id,
          error.code,
          bytes.byteLength,
          sha256,
        );
        await this.storage.deleteObject(storageKey).catch(() => {});
        throw new AppError(
          error.httpStatus === 413 ? 413 : 422,
          error.httpStatus === 413 ? 'PAYLOAD_TOO_LARGE' : 'INVALID_STATE',
          error.safeMessage,
          { errorCode: error.code },
        );
      }
      await this.revertUploadAfterWorkerOutage(jobId, context.resource.id, context.version.id);
      throw error;
    }

    let embeddingModelId = 'none';
    const allVectors: number[][] = [];
    if (parsed.chunks.length > 0) {
      try {
        for (let offset = 0; offset < parsed.chunks.length; offset += MAX_EMBED_BATCH_SIZE) {
          const batch = parsed.chunks.slice(offset, offset + MAX_EMBED_BATCH_SIZE);
          const embedded = await this.aiWorkerClient.embed(batch.map((c) => c.text));
          if (
            embedded.dim !== EXPECTED_EMBEDDING_DIM ||
            embedded.vectors.length !== batch.length
          ) {
            throw new AppError(503, 'SERVICE_UNAVAILABLE', 'AI worker returned invalid embeddings');
          }
          embeddingModelId = embedded.modelId;
          allVectors.push(...embedded.vectors);
        }
      } catch (error) {
        await this.revertUploadAfterWorkerOutage(jobId, context.resource.id, context.version.id);
        throw error;
      }
    }

    const persisted = await this.database.withTransaction(async (client) => {
      const liveCheck = await client.query<{ id: string; deleted_at: Date | string | null; lifecycle: string }>(
        `SELECT id, deleted_at, lifecycle FROM resources WHERE id = $1 FOR UPDATE`,
        [context.resource.id],
      );
      const liveRow = liveCheck.rows[0];
      if (!liveRow || liveRow.deleted_at !== null || liveRow.lifecycle === 'deleted') {
        await client.query(
          `UPDATE jobs SET state = 'failed', error_code = 'RESOURCE_DELETED', finished_at = now(), updated_at = now()
           WHERE id = $1`,
          [jobId],
        );
        return null;
      }

      for (let i = 0; i < parsed.chunks.length; i += 1) {
        const chunk = parsed.chunks[i]!;
        const vector = allVectors[i]!;
        const vectorLiteral = formatVectorLiteral(vector);

        await client.query(
          `INSERT INTO resource_chunks (
             version_id, chunk_index, page_start, page_end, char_start, char_end,
             heading, text, embedding, embedding_model_id
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::vector, $10)`,
          [
            context.version.id,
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

      const verUpdate = await client.query<ResourceVersionRow>(
        `UPDATE resource_versions
         SET state = 'ready',
             size_bytes = $2,
             sha256 = $3,
             page_count = $4,
             extraction_model = $5,
             updated_at = now()
         WHERE id = $1 AND state <> 'deleted'
         RETURNING id, resource_id, version_num, storage_key, mime, size_bytes, sha256,
                   state, page_count, extraction_model, created_at, updated_at`,
        [context.version.id, bytes.byteLength, sha256, parsed.pageCount, embeddingModelId],
      );
      const updatedVersion = verUpdate.rows[0];
      if (!updatedVersion) {
        throw new AppError(409, 'CONFLICT', 'Resource was deleted during upload processing');
      }

      const resUpdate = await client.query<ResourceRow>(
        `UPDATE resources
         SET lifecycle = 'ready',
             current_version_id = $2,
             updated_at = now()
         WHERE id = $1 AND deleted_at IS NULL AND lifecycle <> 'deleted'
         RETURNING id, uploader_id, scope, space_id, source_provenance_resource_id, title, kind,
                   source_url, lifecycle, current_version_id, deleted_at, created_at, updated_at`,
        [context.resource.id, context.version.id],
      );
      const updatedResource = resUpdate.rows[0];
      if (!updatedResource) {
        throw new AppError(409, 'CONFLICT', 'Resource was deleted during upload processing');
      }

      await client.query(
        `UPDATE jobs
         SET state = 'succeeded', finished_at = now(), updated_at = now()
         WHERE id = $1`,
        [jobId],
      );

      await client.query(
        `INSERT INTO outbox (type, aggregate_type, aggregate_id, scope, payload_minimal)
         VALUES ('resource.updated', 'resource', $1, $2, $3::jsonb)`,
        [
          updatedResource.id,
          outboxScopeForResource(updatedResource),
          JSON.stringify({
            resourceId: updatedResource.id,
            versionId: updatedVersion.id,
            lifecycle: 'ready',
            chunkCount: parsed.chunks.length,
          }),
        ],
      );

      return {
        resource: mapResource(updatedResource),
        version: mapVersionSummary(updatedVersion),
        chunkCount: parsed.chunks.length,
        jobId,
      };
    });

    if (persisted === null) {
      await this.storage.deleteObject(storageKey).catch(() => {});
      throw new AppError(409, 'CONFLICT', 'Resource was deleted during upload processing');
    }

    await this.telemetry
      .recordEvent(actorId, 'resource_ready', { scope: persisted.resource.scope })
      .catch(() => {});
    return persisted;
  }

  public async createLink(actorId: string, input: ResourceLinkCreate): Promise<Resource> {
    if (input.scope === 'space') {
      await this.assertActiveSpaceMember(this.database, input.spaceId!, actorId);
    }

    const inserted = await this.database.query<ResourceRow>(
      `INSERT INTO resources (
         uploader_id, scope, space_id, title, kind, source_url, lifecycle, current_version_id
       ) VALUES ($1, $2, $3, $4, 'link', $5, 'ready', NULL)
       RETURNING id, uploader_id, scope, space_id, source_provenance_resource_id, title, kind,
                 source_url, lifecycle, current_version_id, deleted_at, created_at, updated_at`,
      [actorId, input.scope, input.spaceId, input.title, input.url],
    );
    const row = inserted.rows[0];
    if (!row) {
      throw new AppError(500, 'INTERNAL_ERROR', 'Failed to create link resource');
    }
    return mapResource(row);
  }

  public async listResources(
    actorId: string,
    filters: { scope?: 'personal' | 'space'; spaceId?: string; lifecycle?: ResourceLifecycle },
  ): Promise<{ data: ResourceDetail[] }> {
    if (filters.spaceId !== undefined) {
      await this.assertActiveSpaceMember(this.database, filters.spaceId, actorId);
    }

    const conditions: string[] = [
      'r.deleted_at IS NULL',
      `r.lifecycle <> 'deleted'`,
      `(
         (r.scope = 'personal' AND r.uploader_id = $1)
         OR (
           r.scope = 'space'
           AND EXISTS (
             SELECT 1 FROM space_members sm
             WHERE sm.space_id = r.space_id AND sm.user_id = $1 AND sm.status = 'active'
           )
         )
       )`,
    ];
    const params: unknown[] = [actorId];

    if (filters.scope !== undefined) {
      params.push(filters.scope);
      conditions.push(`r.scope = $${params.length}`);
    }
    if (filters.spaceId !== undefined) {
      params.push(filters.spaceId);
      conditions.push(`r.space_id = $${params.length}`);
    }
    if (filters.lifecycle !== undefined) {
      params.push(filters.lifecycle);
      conditions.push(`r.lifecycle = $${params.length}`);
    }

    const res = await this.database.query<ResourceRow>(
      `SELECT r.id, r.uploader_id, r.scope, r.space_id, r.source_provenance_resource_id, r.title,
              r.kind, r.source_url, r.lifecycle, r.current_version_id, r.deleted_at,
              r.created_at, r.updated_at
       FROM resources r
       WHERE ${conditions.join(' AND ')}
       ORDER BY r.updated_at DESC, r.created_at DESC`,
      params,
    );

    return {
      data: res.rows.map((row) => ({
        ...mapResource(row),
        sourceProvenanceResourceId: row.source_provenance_resource_id,
        version: null,
      })),
    };
  }

  public async getResource(actorId: string, resourceId: string): Promise<ResourceDetail> {
    const resource = await this.fetchResourceWithAccess(this.database, resourceId, actorId);
    if (!resource || !canReadResource(resource, actorId)) {
      throw new AppError(404, 'NOT_FOUND', 'Resource not found');
    }

    let version: ResourceVersionSummary | null = null;
    if (resource.current_version_id !== null) {
      const verRes = await this.database.query<ResourceVersionRow>(
        `SELECT id, resource_id, version_num, storage_key, mime, size_bytes, sha256,
                state, page_count, extraction_model, created_at, updated_at
         FROM resource_versions
         WHERE id = $1
         LIMIT 1`,
        [resource.current_version_id],
      );
      if (verRes.rows[0]) {
        version = mapVersionSummary(verRes.rows[0]);
      }
    } else {
      const verRes = await this.database.query<ResourceVersionRow>(
        `SELECT id, resource_id, version_num, storage_key, mime, size_bytes, sha256,
                state, page_count, extraction_model, created_at, updated_at
         FROM resource_versions
         WHERE resource_id = $1
         ORDER BY version_num DESC
         LIMIT 1`,
        [resource.id],
      );
      if (verRes.rows[0]) {
        version = mapVersionSummary(verRes.rows[0]);
      }
    }

    return {
      ...mapResource(resource),
      sourceProvenanceResourceId: resource.source_provenance_resource_id,
      version,
    };
  }

  public async createReadUrl(
    actorId: string,
    resourceId: string,
  ): Promise<{ url: string; expiresInSeconds: number }> {
    const resource = await this.fetchResourceWithAccess(this.database, resourceId, actorId);
    if (!resource || !canReadResource(resource, actorId)) {
      throw new AppError(404, 'NOT_FOUND', 'Resource not found');
    }
    if (resource.kind !== 'pdf' || resource.lifecycle !== 'ready' || resource.current_version_id === null) {
      throw new AppError(422, 'INVALID_STATE', 'Read URL is only available for ready PDF resources');
    }

    const verRes = await this.database.query<{ storage_key: string | null; state: string }>(
      `SELECT storage_key, state
       FROM resource_versions
       WHERE id = $1
       LIMIT 1`,
      [resource.current_version_id],
    );
    const version = verRes.rows[0];
    if (!version || version.storage_key === null || version.state !== 'ready') {
      throw new AppError(422, 'INVALID_STATE', 'Resource version is not ready for reading');
    }

    const expiresInSeconds = Math.min(DEFAULT_READ_URL_TTL_SECONDS, MAX_READ_URL_TTL_SECONDS);
    const url = await this.storage.createReadUrl(version.storage_key, expiresInSeconds);
    return { url, expiresInSeconds };
  }

  public async shareResource(
    actorId: string,
    resourceId: string,
    input: ShareResource,
  ): Promise<ResourceDetail> {
    const orig = await this.fetchResourceWithAccess(this.database, resourceId, actorId);
    if (!orig || orig.deleted_at !== null || orig.lifecycle === 'deleted') {
      throw new AppError(404, 'NOT_FOUND', 'Resource not found');
    }
    if (orig.uploader_id !== actorId) {
      throw new AppError(404, 'NOT_FOUND', 'Resource not found');
    }
    if (orig.scope !== 'personal') {
      throw new AppError(422, 'INVALID_STATE', 'Only personal resources can be copied to a space');
    }
    if (orig.lifecycle !== 'ready') {
      throw new AppError(422, 'INVALID_STATE', 'Only ready resources can be shared');
    }

    await this.assertActiveSpaceMember(this.database, input.destinationSpaceId, actorId);

    let srcVersion: ResourceVersionRow | null = null;
    if (orig.current_version_id !== null) {
      const verRes = await this.database.query<ResourceVersionRow>(
        `SELECT id, resource_id, version_num, storage_key, mime, size_bytes, sha256,
                state, page_count, extraction_model, created_at, updated_at
         FROM resource_versions
         WHERE id = $1 AND state = 'ready'
         LIMIT 1`,
        [orig.current_version_id],
      );
      srcVersion = verRes.rows[0] ?? null;
    }

    const newResourceId = randomUUID();
    const newVersionId = randomUUID();
    const extension = orig.kind === 'pdf' ? 'pdf' : 'bin';
    const destKey = `spaces/${input.destinationSpaceId}/${newResourceId}/${newVersionId}.${extension}`;

    let copiedObject = false;
    if (srcVersion !== null && srcVersion.storage_key !== null) {
      await this.storage.copyObject(srcVersion.storage_key, destKey);
      copiedObject = true;
    }

    try {
      return await this.database.withTransaction(async (client) => {
        await this.assertActiveSpaceMember(client, input.destinationSpaceId, actorId);

        const insertedRes = await client.query<ResourceRow>(
          `INSERT INTO resources (
             id, uploader_id, scope, space_id, source_provenance_resource_id,
             title, kind, source_url, lifecycle, current_version_id
           ) VALUES ($1, $2, 'space', $3, $4, $5, $6, $7, 'ready', NULL)
           RETURNING id, uploader_id, scope, space_id, source_provenance_resource_id, title, kind,
                     source_url, lifecycle, current_version_id, deleted_at, created_at, updated_at`,
          [
            newResourceId,
            actorId,
            input.destinationSpaceId,
            orig.id,
            input.title ?? orig.title,
            orig.kind,
            orig.source_url,
          ],
        );
        let newResource = insertedRes.rows[0];
        if (!newResource) {
          throw new AppError(500, 'INTERNAL_ERROR', 'Failed to share resource');
        }

        let newVersion: ResourceVersionSummary | null = null;
        if (srcVersion !== null) {
          const insertedVer = await client.query<ResourceVersionRow>(
            `INSERT INTO resource_versions (
               id, resource_id, version_num, storage_key, mime, size_bytes,
               sha256, state, page_count, extraction_model
             ) VALUES ($1, $2, 1, $3, $4, $5, $6, 'ready', $7, $8)
             RETURNING id, resource_id, version_num, storage_key, mime, size_bytes, sha256,
                       state, page_count, extraction_model, created_at, updated_at`,
            [
              newVersionId,
              newResourceId,
              copiedObject ? destKey : null,
              srcVersion.mime,
              Number(srcVersion.size_bytes),
              srcVersion.sha256,
              srcVersion.page_count,
              srcVersion.extraction_model,
            ],
          );
          const vRow = insertedVer.rows[0];
          if (!vRow) {
            throw new AppError(500, 'INTERNAL_ERROR', 'Failed to copy resource version');
          }
          newVersion = mapVersionSummary(vRow);

          await client.query(
            `INSERT INTO resource_chunks (
               version_id, chunk_index, page_start, page_end, char_start, char_end,
               heading, text, embedding, embedding_model_id
             )
             SELECT $1, chunk_index, page_start, page_end, char_start, char_end,
                    heading, text, embedding, embedding_model_id
             FROM resource_chunks
             WHERE version_id = $2`,
            [newVersionId, srcVersion.id],
          );

          const linked = await client.query<ResourceRow>(
            `UPDATE resources
             SET current_version_id = $2, updated_at = now()
             WHERE id = $1
             RETURNING id, uploader_id, scope, space_id, source_provenance_resource_id, title, kind,
                       source_url, lifecycle, current_version_id, deleted_at, created_at, updated_at`,
            [newResourceId, newVersionId],
          );
          if (linked.rows[0]) {
            newResource = linked.rows[0];
          }
        }

        await client.query(
          `INSERT INTO outbox (type, aggregate_type, aggregate_id, scope, payload_minimal)
           VALUES ('resource.created', 'resource', $1, $2, $3::jsonb)`,
          [
            newResourceId,
            `space:${input.destinationSpaceId}`,
            JSON.stringify({
              resourceId: newResourceId,
              scope: 'space',
              spaceId: input.destinationSpaceId,
              sourceProvenanceResourceId: orig.id,
            }),
          ],
        );

        return {
          ...mapResource(newResource),
          sourceProvenanceResourceId: newResource.source_provenance_resource_id,
          version: newVersion,
        };
      });
    } catch (error) {
      if (copiedObject) {
        await this.storage.deleteObject(destKey).catch(() => {});
      }
      throw error;
    }
  }

  public async deleteResource(
    actorId: string,
    resourceId: string,
  ): Promise<{ id: string; lifecycle: 'deleted'; deletedAt: string }> {
    const outcome = await this.database.withTransaction(async (client) => {
      const resource = await this.fetchResourceWithAccessForUpdate(client, resourceId, actorId);
      if (!resource || !canReadResource(resource, actorId)) {
        throw new AppError(404, 'NOT_FOUND', 'Resource not found');
      }

      const isUploader = resource.uploader_id === actorId;
      const isSpacePrivileged =
        resource.scope === 'space' &&
        (resource.space_role === 'owner' ||
          resource.space_role === 'admin' ||
          resource.space_role === 'moderator');

      if (!isUploader && !isSpacePrivileged) {
        throw new AppError(403, 'FORBIDDEN', 'Only the uploader or a space moderator can delete this resource');
      }

      const keysRes = await client.query<{ storage_key: string | null }>(
        `SELECT storage_key FROM resource_versions WHERE resource_id = $1 AND storage_key IS NOT NULL`,
        [resourceId],
      );

      const updated = await client.query<{ id: string; deleted_at: Date | string }>(
        `UPDATE resources
         SET lifecycle = 'deleted', deleted_at = now(), updated_at = now()
         WHERE id = $1
         RETURNING id, deleted_at`,
        [resourceId],
      );
      await client.query(
        `UPDATE resource_versions
         SET state = 'deleted', updated_at = now()
         WHERE resource_id = $1`,
        [resourceId],
      );
      await client.query(
        `INSERT INTO outbox (type, aggregate_type, aggregate_id, scope, payload_minimal)
         VALUES ('resource.updated', 'resource', $1, $2, $3::jsonb)`,
        [
          resourceId,
          outboxScopeForResource(resource),
          JSON.stringify({ resourceId, lifecycle: 'deleted' }),
        ],
      );

      const deletedRow = updated.rows[0]!;
      return {
        response: {
          id: deletedRow.id,
          lifecycle: 'deleted' as const,
          deletedAt: toIso(deletedRow.deleted_at),
        },
        storageKeys: keysRes.rows
          .map((row) => row.storage_key)
          .filter((key): key is string => typeof key === 'string' && key.length > 0),
      };
    });

    for (const storageKey of outcome.storageKeys) {
      await this.storage.deleteObject(storageKey).catch(() => {});
    }

    return outcome.response;
  }

  public async listNotes(
    actorId: string,
    resourceId: string,
  ): Promise<{ data: PrivateNoteView[] }> {
    const resource = await this.fetchResourceWithAccess(this.database, resourceId, actorId);
    if (!resource || !canReadResource(resource, actorId)) {
      throw new AppError(404, 'NOT_FOUND', 'Resource not found');
    }

    const res = await this.database.query<PrivateNoteRow>(
      `SELECT id, author_id, resource_id, page_number, mission_id, body, version,
              created_at, updated_at
       FROM private_notes
       WHERE author_id = $1 AND resource_id = $2
       ORDER BY page_number ASC NULLS LAST, created_at ASC`,
      [actorId, resourceId],
    );

    return { data: res.rows.map(mapPrivateNote) };
  }

  public async createNote(
    actorId: string,
    resourceId: string,
    input: PrivateNoteCreate,
  ): Promise<PrivateNoteView> {
    if (input.resourceId !== undefined && input.resourceId !== null && input.resourceId !== resourceId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'resourceId in body must match URL parameter');
    }

    const resource = await this.fetchResourceWithAccess(this.database, resourceId, actorId);
    if (!resource || !canReadResource(resource, actorId)) {
      throw new AppError(404, 'NOT_FOUND', 'Resource not found');
    }

    if (input.missionId !== undefined && input.missionId !== null) {
      await this.assertMissionAccess(this.database, input.missionId, actorId);
    }

    const inserted = await this.database.query<PrivateNoteRow>(
      `INSERT INTO private_notes (
         author_id, resource_id, page_number, mission_id, body, version
       ) VALUES ($1, $2, $3, $4, $5, 1)
       RETURNING id, author_id, resource_id, page_number, mission_id, body, version,
                 created_at, updated_at`,
      [actorId, resourceId, input.pageNumber ?? null, input.missionId ?? null, input.body],
    );
    const row = inserted.rows[0];
    if (!row) {
      throw new AppError(500, 'INTERNAL_ERROR', 'Failed to create private note');
    }
    return mapPrivateNote(row);
  }

  public async updateNote(
    actorId: string,
    noteId: string,
    input: PrivateNotePatch,
  ): Promise<PrivateNoteView> {
    return this.database.withTransaction(async (client) => {
      const existing = await client.query<PrivateNoteRow>(
        `SELECT id, author_id, resource_id, page_number, mission_id, body, version,
                created_at, updated_at
         FROM private_notes
         WHERE id = $1 AND author_id = $2
         FOR UPDATE`,
        [noteId, actorId],
      );
      const row = existing.rows[0];
      if (!row) {
        throw new AppError(404, 'NOT_FOUND', 'Note not found');
      }

      if (input.expectedVersion !== undefined && row.version !== input.expectedVersion) {
        throw new AppError(409, 'VERSION_CONFLICT', 'Note version conflict', {
          currentVersion: row.version,
        });
      }

      const nextBody = input.body ?? row.body;
      const nextPageNumber = input.pageNumber !== undefined ? input.pageNumber : row.page_number;

      const updated = await client.query<PrivateNoteRow>(
        `UPDATE private_notes
         SET body = $2,
             page_number = $3,
             version = version + 1,
             updated_at = now()
         WHERE id = $1
         RETURNING id, author_id, resource_id, page_number, mission_id, body, version,
                   created_at, updated_at`,
        [noteId, nextBody, nextPageNumber],
      );
      return mapPrivateNote(updated.rows[0]!);
    });
  }

  public async deleteNote(
    actorId: string,
    noteId: string,
  ): Promise<{ id: string; deleted: true }> {
    const res = await this.database.query<{ id: string }>(
      `DELETE FROM private_notes
       WHERE id = $1 AND author_id = $2
       RETURNING id`,
      [noteId, actorId],
    );
    if (!res.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Note not found');
    }
    return { id: res.rows[0].id, deleted: true };
  }

  private async fetchResourceWithAccess(
    executor: Pick<DatabaseService, 'query'>,
    resourceId: string,
    actorId: string,
  ): Promise<ResourceAccessRow | null> {
    const res = await executor.query<ResourceAccessRow>(
      `SELECT r.id, r.uploader_id, r.scope, r.space_id, r.source_provenance_resource_id, r.title,
              r.kind, r.source_url, r.lifecycle, r.current_version_id, r.deleted_at,
              r.created_at, r.updated_at,
              sm.role AS space_role,
              (sm.status = 'active') AS is_active_space_member
       FROM resources r
       LEFT JOIN space_members sm
         ON sm.space_id = r.space_id AND sm.user_id = $2 AND sm.status = 'active'
       WHERE r.id = $1
       LIMIT 1`,
      [resourceId, actorId],
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    return { ...row, is_active_space_member: Boolean(row.is_active_space_member) };
  }

  private async fetchResourceWithAccessForUpdate(
    client: PoolClient,
    resourceId: string,
    actorId: string,
  ): Promise<ResourceAccessRow | null> {
    const res = await client.query<ResourceAccessRow>(
      `SELECT r.id, r.uploader_id, r.scope, r.space_id, r.source_provenance_resource_id, r.title,
              r.kind, r.source_url, r.lifecycle, r.current_version_id, r.deleted_at,
              r.created_at, r.updated_at,
              sm.role AS space_role,
              (sm.status = 'active') AS is_active_space_member
       FROM resources r
       LEFT JOIN space_members sm
         ON sm.space_id = r.space_id AND sm.user_id = $2 AND sm.status = 'active'
       WHERE r.id = $1
       FOR UPDATE OF r`,
      [resourceId, actorId],
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    return { ...row, is_active_space_member: Boolean(row.is_active_space_member) };
  }

  private async markJobAndUploadRejected(
    jobId: string,
    resourceId: string,
    versionId: string,
    errorCode: string,
    sizeBytes?: number | null,
    sha256?: string | null,
  ): Promise<void> {
    await this.database.withTransaction(async (client) => {
      await client.query(
        `UPDATE resources
         SET lifecycle = 'rejected', updated_at = now()
         WHERE id = $1 AND deleted_at IS NULL AND lifecycle <> 'deleted'`,
        [resourceId],
      );
      await client.query(
        `UPDATE resource_versions
         SET state = 'rejected',
             size_bytes = COALESCE($2, size_bytes),
             sha256 = COALESCE($3, sha256),
             updated_at = now()
         WHERE id = $1 AND state <> 'deleted'`,
        [versionId, sizeBytes ?? null, sha256 ?? null],
      );
      await client.query(
        `UPDATE jobs SET state = 'failed', error_code = $2, finished_at = now(), updated_at = now() WHERE id = $1`,
        [jobId, errorCode.slice(0, 80)],
      );
    });
  }

  private async revertUploadAfterWorkerOutage(
    jobId: string,
    resourceId: string,
    versionId: string,
  ): Promise<void> {
    await this.database.withTransaction(async (client) => {
      await client.query(
        `UPDATE resources
         SET lifecycle = 'pending_upload', updated_at = now()
         WHERE id = $1 AND deleted_at IS NULL AND lifecycle IN ('scanning', 'processing')`,
        [resourceId],
      );
      await client.query(
        `UPDATE resource_versions
         SET state = 'pending_upload', updated_at = now()
         WHERE id = $1 AND state IN ('scanning', 'processing')`,
        [versionId],
      );
      await client.query(
        `UPDATE jobs SET state = 'failed', error_code = 'WORKER_UNAVAILABLE', finished_at = now(), updated_at = now() WHERE id = $1`,
        [jobId],
      );
    });
  }

  private async assertActiveSpaceMember(
    executor: {
      query<R extends { exists: boolean }>(
        text: string,
        values?: unknown[],
      ): Promise<{ rows: R[] }>;
    },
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

  private async assertMissionAccess(
    executor: Pick<DatabaseService, 'query'>,
    missionId: string,
    actorId: string,
  ): Promise<void> {
    const res = await executor.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM missions m
         WHERE m.id = $1
           AND (
             (m.scope = 'personal' AND (
               m.owner_id = $2
               OR EXISTS (
                 SELECT 1 FROM mission_members mm
                 WHERE mm.mission_id = m.id AND mm.user_id = $2 AND mm.status = 'active'
               )
             ))
             OR (
               m.scope = 'space'
               AND EXISTS (
                 SELECT 1 FROM space_members sm
                 WHERE sm.space_id = m.space_id AND sm.user_id = $2 AND sm.status = 'active'
               )
               AND (
                 m.owner_id = $2
                 OR EXISTS (
                   SELECT 1 FROM mission_members mm
                   WHERE mm.mission_id = m.id AND mm.user_id = $2 AND mm.status = 'active'
                 )
               )
             )
           )
       ) AS exists`,
      [missionId, actorId],
    );
    if (!res.rows[0]?.exists) {
      throw new AppError(404, 'NOT_FOUND', 'Mission not found');
    }
  }
}
