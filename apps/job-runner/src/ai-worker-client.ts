export const INTERNAL_SERVICE_TOKEN_HEADER = 'X-Internal-Service-Token';
export const DEFAULT_AI_WORKER_TIMEOUT_MS = 15_000;

const SAFE_ERROR_CODE_REGEX = /^[A-Z0-9_]{1,64}$/;

export interface AiWorkerHealthResponse {
  status: 'ok';
  service: string;
  embeddingModelId: string;
  embeddingDim: number;
}

export interface ParseAndChunkInput {
  filename: string;
  contentBase64: string;
  chunkTargetTokens?: number;
  chunkOverlapTokens?: number;
}

export interface ParsedPageMetadata {
  pageNumber: number;
  charCount: number;
}

export interface ParsedChunk {
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  charStart: number;
  charEnd: number;
  heading: string | null;
  text: string;
  tokenCount: number;
  fingerprint: string;
}

export interface ParseAndChunkOutput {
  filename: string;
  sha256: string;
  sizeBytes: number;
  pageCount: number;
  pages: ParsedPageMetadata[];
  chunks: ParsedChunk[];
}

export interface EmbedInput {
  texts: string[];
}

export interface EmbedOutput {
  modelId: string;
  dim: number;
  vectors: number[][];
}

export interface AuthorizedChunkInput {
  chunkId: string;
  resourceId: string;
  versionId: string;
  pageStart: number;
  pageEnd: number;
  text: string;
  heading?: string | null;
}

export interface VerifyAnswerInput {
  rawStatus: string;
  answerText: string;
  citedChunkIds: string[];
  authorizedChunks: AuthorizedChunkInput[];
  minSupportRatio?: number;
}

export interface VerifiedCitation {
  ordinal: number;
  resourceId: string;
  versionId: string;
  chunkId: string;
  pageStart: number;
  pageEnd: number;
  excerpt: string;
  excerptHash: string;
}

export interface VerifyAnswerOutput {
  status: 'grounded' | 'abstained';
  answer: string;
  citations: VerifiedCitation[];
  reason: string;
  supportRatio: number;
}

export interface GenerateAnswerInput {
  question: string;
  authorizedChunks: AuthorizedChunkInput[];
  minSupportRatio?: number;
}

export interface GenerateAnswerOutput {
  provider: 'local' | 'openai_compat';
  modelId: string;
  promptVersion?: string;
  status: 'grounded' | 'abstained';
  answer: string;
  citations: VerifiedCitation[];
  reason: string;
  supportRatio: number;
}

export class AiWorkerClientError extends Error {
  public readonly status: number | null;
  public readonly code: string;

  public constructor(status: number | null, code: string, message: string) {
    super(message);
    this.name = 'AiWorkerClientError';
    this.status = status;
    this.code = code;
  }
}

export interface AiWorkerClientOptions {
  baseUrl: string;
  internalServiceToken: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  nodeEnv?: string;
}

function isStrictNodeEnv(nodeEnv: string | undefined): boolean {
  return nodeEnv === 'production' || nodeEnv === 'staging';
}

function normalizeBaseUrl(rawUrl: string, nodeEnv: string | undefined): string {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('AiWorkerClient baseUrl must use http or https protocol');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('AiWorkerClient baseUrl must not include embedded credentials');
  }
  if (isStrictNodeEnv(nodeEnv) && parsed.protocol !== 'https:') {
    throw new Error('AiWorkerClient baseUrl must use https protocol in staging and production');
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

async function extractSafeWorkerErrorCode(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (body !== null && typeof body === 'object' && 'error' in body) {
      const errorObj = (body as { error?: unknown }).error;
      if (errorObj !== null && typeof errorObj === 'object' && 'code' in errorObj) {
        const rawCode = (errorObj as { code?: unknown }).code;
        if (typeof rawCode === 'string' && SAFE_ERROR_CODE_REGEX.test(rawCode)) {
          return rawCode;
        }
      }
    }
  } catch {
    // Ignore non-JSON error payloads to avoid surfacing raw content.
  }
  return 'AI_WORKER_HTTP_ERROR';
}

function isTimeoutError(error: unknown): boolean {
  if (error instanceof Error) {
    return error.name === 'TimeoutError' || error.name === 'AbortError';
  }
  return false;
}

export class AiWorkerClient {
  private readonly baseUrl: string;
  private readonly internalServiceToken: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  public constructor(options: AiWorkerClientOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl, options.nodeEnv ?? process.env.NODE_ENV);
    if (typeof options.internalServiceToken !== 'string' || options.internalServiceToken.trim().length === 0) {
      throw new Error('AiWorkerClient internalServiceToken is required');
    }
    const timeoutMs = options.timeoutMs ?? DEFAULT_AI_WORKER_TIMEOUT_MS;
    if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 300_000) {
      throw new RangeError('AiWorkerClient timeoutMs must be an integer between 100 and 300000');
    }
    this.internalServiceToken = options.internalServiceToken;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  public async healthz(): Promise<AiWorkerHealthResponse> {
    return this.request<AiWorkerHealthResponse>('GET', '/healthz', {
      authenticated: false,
    });
  }

  public async parseAndChunk(input: ParseAndChunkInput): Promise<ParseAndChunkOutput> {
    return this.request<ParseAndChunkOutput>('POST', '/internal/v1/parse-and-chunk', {
      authenticated: true,
      body: input,
    });
  }

  public async embed(input: EmbedInput): Promise<EmbedOutput> {
    return this.request<EmbedOutput>('POST', '/internal/v1/embed', {
      authenticated: true,
      body: input,
    });
  }

  public async verifyAnswer(input: VerifyAnswerInput): Promise<VerifyAnswerOutput> {
    return this.request<VerifyAnswerOutput>('POST', '/internal/v1/verify-answer', {
      authenticated: true,
      body: input,
    });
  }

  public async generateAnswer(input: GenerateAnswerInput): Promise<GenerateAnswerOutput> {
    return this.request<GenerateAnswerOutput>('POST', '/internal/v1/generate-answer', {
      authenticated: true,
      body: input,
    });
  }

  private async request<TResponse>(
    method: 'GET' | 'POST',
    path: string,
    options: { authenticated: boolean; body?: unknown },
  ): Promise<TResponse> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (options.authenticated) {
      headers[INTERNAL_SERVICE_TOKEN_HEADER] = this.internalServiceToken;
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      if (isTimeoutError(error)) {
        throw new AiWorkerClientError(
          null,
          'AI_WORKER_TIMEOUT',
          'AI worker request timed out',
        );
      }
      throw new AiWorkerClientError(
        null,
        'AI_WORKER_UNAVAILABLE',
        'AI worker request failed',
      );
    }

    if (!response.ok) {
      const code = await extractSafeWorkerErrorCode(response);
      throw new AiWorkerClientError(
        response.status,
        code,
        `AI worker returned status ${response.status} (${code})`,
      );
    }

    try {
      return (await response.json()) as TResponse;
    } catch {
      throw new AiWorkerClientError(
        response.status,
        'AI_WORKER_INVALID_RESPONSE',
        'AI worker returned an invalid JSON response',
      );
    }
  }
}
