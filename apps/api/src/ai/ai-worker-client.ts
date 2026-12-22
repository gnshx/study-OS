import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv, Logger } from '@studyos/config';
import { z } from '@studyos/contracts';
import { AppError } from '../common/app-error.js';
import { API_ENV, API_LOGGER } from '../config/tokens.js';

export const EXPECTED_EMBEDDING_DIM = 384;
export const MAX_EMBED_BATCH_SIZE = 128;
const AI_WORKER_TIMEOUT_MS = 15_000;

export const WorkerPageMetadataSchema = z.object({
  pageNumber: z.number().int().min(1),
  charCount: z.number().int().min(0),
});

export const WorkerChunkSchema = z.object({
  chunkIndex: z.number().int().min(0),
  pageStart: z.number().int().min(1),
  pageEnd: z.number().int().min(1),
  charStart: z.number().int().min(0),
  charEnd: z.number().int().min(0),
  heading: z.string().nullable(),
  text: z.string(),
  tokenCount: z.number().int().min(0),
  fingerprint: z.string().min(1),
});
export type WorkerChunk = z.infer<typeof WorkerChunkSchema>;

export const ParseAndChunkResponseSchema = z.object({
  filename: z.string().min(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  sizeBytes: z.number().int().min(0),
  pageCount: z.number().int().min(0),
  pages: z.array(WorkerPageMetadataSchema),
  chunks: z.array(WorkerChunkSchema),
});
export type ParseAndChunkResponse = z.infer<typeof ParseAndChunkResponseSchema>;

export const EmbedResponseSchema = z.object({
  modelId: z.string().min(1).max(128),
  dim: z.number().int().min(1),
  vectors: z.array(z.array(z.number().finite())),
});
export type EmbedResponse = z.infer<typeof EmbedResponseSchema>;

export interface AuthorizedChunkInput {
  chunkId: string;
  resourceId: string;
  versionId: string;
  pageStart: number;
  pageEnd: number;
  text: string;
  heading?: string | null;
}

export const VerifyCitationSchema = z.object({
  ordinal: z.number().int().min(1),
  resourceId: z.string().min(1),
  versionId: z.string().min(1),
  chunkId: z.string().min(1),
  pageStart: z.number().int().min(1),
  pageEnd: z.number().int().min(1),
  excerpt: z.string(),
  excerptHash: z.string().regex(/^[a-f0-9]{64}$/),
});
export type VerifyCitation = z.infer<typeof VerifyCitationSchema>;

export const VerifyAnswerResponseSchema = z.object({
  status: z.enum(['grounded', 'abstained']),
  answer: z.string(),
  citations: z.array(VerifyCitationSchema),
  reason: z.string(),
  supportRatio: z.number().finite(),
});
export type VerifyAnswerResponse = z.infer<typeof VerifyAnswerResponseSchema>;

export interface GenerateAnswerInput {
  question: string;
  authorizedChunks: AuthorizedChunkInput[];
  minSupportRatio?: number;
}

export const GenerateAnswerResponseSchema = z.object({
  provider: z.enum(['local', 'openai_compat']),
  modelId: z.string().min(1).max(128),
  status: z.enum(['grounded', 'abstained']),
  answer: z.string(),
  citations: z.array(VerifyCitationSchema),
  reason: z.string(),
  supportRatio: z.number().finite(),
});
export type GenerateAnswerResponse = z.infer<typeof GenerateAnswerResponseSchema>;

export const StudioKindSchema = z.enum([
  'summary',
  'flashcards',
  'quiz',
  'mind_map',
  'study_guide',
]);
export type StudioKind = z.infer<typeof StudioKindSchema>;

export interface GenerateStudioArtifactInput {
  kind: StudioKind;
  title: string;
  authorizedChunks: AuthorizedChunkInput[];
}

export const GenerateStudioArtifactResponseSchema = z.object({
  provider: z.enum(['local', 'openai_compat']),
  modelId: z.string().min(1).max(128),
  kind: StudioKindSchema,
  status: z.string().min(1).max(64),
  content: z.record(z.string(), z.unknown()),
});
export type GenerateStudioArtifactResponse = z.infer<typeof GenerateStudioArtifactResponseSchema>;

const WorkerErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string().min(1).max(64),
    message: z.string().min(1).max(300),
  }),
});

export class AiWorkerParseRejectedError extends Error {
  public readonly code: string;
  public readonly httpStatus: number;
  public readonly safeMessage: string;

  public constructor(code: string, httpStatus: number, safeMessage: string) {
    super(safeMessage);
    this.name = 'AiWorkerParseRejectedError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.safeMessage = safeMessage;
  }
}

export interface AiWorkerClientLike {
  parseAndChunk(filename: string, bytes: Uint8Array): Promise<ParseAndChunkResponse>;
  embed(texts: string[]): Promise<EmbedResponse>;
  verifyAnswer(
    rawStatus: 'grounded' | 'abstained',
    answerText: string,
    citedChunkIds: string[],
    authorizedChunks: AuthorizedChunkInput[],
  ): Promise<VerifyAnswerResponse>;
  generateAnswer(input: GenerateAnswerInput): Promise<GenerateAnswerResponse>;
  generateStudioArtifact(
    input: GenerateStudioArtifactInput,
  ): Promise<GenerateStudioArtifactResponse>;
}

@Injectable()
export class AiWorkerClient implements AiWorkerClientLike {
  private readonly baseUrl: string | null;
  private readonly serviceToken: string | null;
  private readonly logger: Logger;

  public constructor(
    @Inject(API_ENV) env: ApiEnv,
    @Inject(API_LOGGER) logger: Logger,
  ) {
    this.baseUrl = env.AI_WORKER_URL ? env.AI_WORKER_URL.replace(/\/+$/, '') : null;
    this.serviceToken =
      typeof env.INTERNAL_SERVICE_TOKEN === 'string' && env.INTERNAL_SERVICE_TOKEN.trim().length > 0
        ? env.INTERNAL_SERVICE_TOKEN.trim()
        : null;
    this.logger = logger;
  }

  public async parseAndChunk(filename: string, bytes: Uint8Array): Promise<ParseAndChunkResponse> {
    const contentBase64 = Buffer.from(bytes).toString('base64');
    const response = await this.postJson('/internal/v1/parse-and-chunk', {
      filename,
      contentBase64,
    });

    if (response.status === 400 || response.status === 413 || response.status === 422) {
      const parsedError = WorkerErrorEnvelopeSchema.safeParse(response.body);
      const code = parsedError.success ? parsedError.data.error.code : 'PDF_REJECTED';
      const safeMessage = parsedError.success
        ? parsedError.data.error.message
        : 'PDF could not be parsed safely.';
      throw new AiWorkerParseRejectedError(code, response.status, safeMessage);
    }

    if (!response.ok) {
      this.logger.warn('ai_worker_parse_unavailable', { status: response.status });
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'AI worker service is unavailable');
    }

    const parsed = ParseAndChunkResponseSchema.safeParse(response.body);
    if (!parsed.success) {
      this.logger.warn('ai_worker_parse_invalid_response', {
        issueCount: parsed.error.issues.length,
      });
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'AI worker service is unavailable');
    }

    return parsed.data;
  }

  public async embed(texts: string[]): Promise<EmbedResponse> {
    if (texts.length === 0 || texts.length > MAX_EMBED_BATCH_SIZE) {
      throw new AppError(400, 'BAD_REQUEST', `Embed batch size must be between 1 and ${MAX_EMBED_BATCH_SIZE}`);
    }

    const response = await this.postJson('/internal/v1/embed', { texts });
    if (!response.ok) {
      this.logger.warn('ai_worker_embed_unavailable', { status: response.status });
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'AI worker service is unavailable');
    }

    const parsed = EmbedResponseSchema.safeParse(response.body);
    if (
      !parsed.success ||
      parsed.data.dim !== EXPECTED_EMBEDDING_DIM ||
      parsed.data.vectors.length !== texts.length ||
      parsed.data.vectors.some((vec) => vec.length !== EXPECTED_EMBEDDING_DIM)
    ) {
      this.logger.warn('ai_worker_embed_invalid_response', {
        ok: parsed.success,
      });
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'AI worker service is unavailable');
    }

    return parsed.data;
  }

  public async verifyAnswer(
    rawStatus: 'grounded' | 'abstained',
    answerText: string,
    citedChunkIds: string[],
    authorizedChunks: AuthorizedChunkInput[],
  ): Promise<VerifyAnswerResponse> {
    const response = await this.postJson('/internal/v1/verify-answer', {
      rawStatus,
      answerText,
      citedChunkIds,
      authorizedChunks,
    });

    if (!response.ok) {
      this.logger.warn('ai_worker_verify_unavailable', { status: response.status });
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'AI worker service is unavailable');
    }

    const parsed = VerifyAnswerResponseSchema.safeParse(response.body);
    if (!parsed.success) {
      this.logger.warn('ai_worker_verify_invalid_response', {
        issueCount: parsed.error.issues.length,
      });
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'AI worker service is unavailable');
    }

    return parsed.data;
  }

  public async generateAnswer(input: GenerateAnswerInput): Promise<GenerateAnswerResponse> {
    const body: Record<string, unknown> = {
      question: input.question,
      authorizedChunks: input.authorizedChunks,
    };
    if (input.minSupportRatio !== undefined) {
      body.minSupportRatio = input.minSupportRatio;
    }

    const response = await this.postJson('/internal/v1/generate-answer', body);

    if (!response.ok) {
      this.logger.warn('ai_worker_generate_unavailable', { status: response.status });
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'AI worker service is unavailable');
    }

    const parsed = GenerateAnswerResponseSchema.safeParse(response.body);
    if (!parsed.success) {
      this.logger.warn('ai_worker_generate_invalid_response', {
        issueCount: parsed.error.issues.length,
      });
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'AI worker service is unavailable');
    }

    return parsed.data;
  }

  public async generateStudioArtifact(
    input: GenerateStudioArtifactInput,
  ): Promise<GenerateStudioArtifactResponse> {
    const response = await this.postJson('/internal/v1/generate-studio', {
      kind: input.kind,
      title: input.title,
      authorizedChunks: input.authorizedChunks,
    });

    if (!response.ok) {
      this.logger.warn('ai_worker_studio_unavailable', { status: response.status });
      throw new AppError(502, 'SERVICE_UNAVAILABLE', 'AI worker studio generation failed');
    }

    const parsed = GenerateStudioArtifactResponseSchema.safeParse(response.body);
    if (!parsed.success) {
      this.logger.warn('ai_worker_studio_invalid_response', {
        issueCount: parsed.error.issues.length,
      });
      throw new AppError(502, 'SERVICE_UNAVAILABLE', 'AI worker returned invalid studio payload');
    }

    return parsed.data;
  }

  private async postJson(
    path: string,
    payload: Record<string, unknown>,
  ): Promise<{ ok: boolean; status: number; body: unknown }> {
    if (this.baseUrl === null || this.serviceToken === null) {
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'AI worker service is not configured');
    }

    const url = `${this.baseUrl}${path}`;
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'X-Internal-Service-Token': this.serviceToken,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(AI_WORKER_TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.warn('ai_worker_request_failed', {
        path,
        errorName: error instanceof Error ? error.name : typeof error,
      });
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'AI worker service is unavailable');
    }

    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }

    return { ok: res.ok, status: res.status, body };
  }
}
