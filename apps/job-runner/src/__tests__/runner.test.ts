import type { QueryResult } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import {
  AiWorkerClient,
  AiWorkerClientError,
  INTERNAL_SERVICE_TOKEN_HEADER,
} from '../ai-worker-client.js';
import type { Queryable } from '../db-client.js';
import {
  claimJobLease,
  computeBackoffMs,
  extendJobLease,
  finishJobWithFence,
  reapExpiredFinalAttemptJobs,
} from '../lease.js';
import {
  claimUnpublishedOutboxBatch,
  markOutboxPublished,
  recordOutboxAttemptFailure,
} from '../outbox.js';

function createMockClient(result: Partial<QueryResult>) {
  const query = vi.fn().mockResolvedValue({
    rows: [],
    rowCount: 0,
    command: '',
    oid: 0,
    fields: [],
    ...result,
  });
  return { client: { query } as unknown as Queryable, query };
}

describe('computeBackoffMs', () => {
  it('applies bounded exponential backoff with injectable jitter', () => {
    expect(computeBackoffMs(1, 500, 10_000, () => 0)).toBe(250);
    expect(computeBackoffMs(1, 500, 10_000, () => 1)).toBe(500);
    expect(computeBackoffMs(3, 500, 10_000, () => 1)).toBe(2000);
    expect(computeBackoffMs(10, 500, 4_000, () => 1)).toBe(4_000);
    expect(computeBackoffMs(10, 500, 4_000, () => 0)).toBe(2_000);
  });

  it('rejects invalid bounds and clamps out-of-range random values', () => {
    expect(() => computeBackoffMs(1, 0, 1000)).toThrow(RangeError);
    expect(() => computeBackoffMs(1, 1000, 500)).toThrow(RangeError);
    expect(computeBackoffMs(1, 100, 1000, () => 99)).toBe(100);
    expect(computeBackoffMs(1, 100, 1000, () => -5)).toBe(50);
  });
});

describe('job lease and fencing helpers', () => {
  it('claimJobLease uses FOR UPDATE SKIP LOCKED and increments attempt', async () => {
    const jobRow = {
      id: '00000000-0000-4000-8000-000000000010',
      type: 'ingest',
      requested_by: '00000000-0000-4000-8000-000000000001',
      input_refs: {},
      state: 'running',
      attempt: 1,
      max_attempts: 3,
      lease_until: new Date(),
      worker_id: 'worker-1',
      error_code: null,
      reserved_cost_units: 0,
      dedupe_key: null,
      created_at: new Date(),
      updated_at: new Date(),
      finished_at: null,
    };
    const { client, query } = createMockClient({ rows: [jobRow], rowCount: 1 });

    const claimed = await claimJobLease(client, 'worker-1', 60);
    expect(claimed?.id).toBe(jobRow.id);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('FOR UPDATE SKIP LOCKED');
    expect(sql).toContain('attempt = j.attempt + 1');
    expect(params).toEqual(['worker-1', 60]);
  });

  it('extendJobLease enforces id + worker_id + attempt + running + unexpired lease fence', async () => {
    const { client, query } = createMockClient({ rowCount: 0 });
    const extended = await extendJobLease(client, 'job-1', 'worker-stale', 1, 60);
    expect(extended).toBe(false);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('id = $1');
    expect(sql).toContain('worker_id = $2');
    expect(sql).toContain('attempt = $3');
    expect(sql).toContain("state = 'running'");
    expect(sql).toContain('lease_until > now()');
    expect(params).toEqual(['job-1', 'worker-stale', 1, 60]);
  });

  it('finishJobWithFence returns false on stale worker mismatch and sanitizes error codes', async () => {
    const stale = createMockClient({ rowCount: 0 });
    await expect(
      finishJobWithFence(stale.client, 'job-1', 'worker-stale', 1, { status: 'succeeded' }),
    ).resolves.toBe(false);
    const [succeededSql] = stale.query.mock.calls[0] as [string];
    expect(succeededSql).toContain('id = $1');
    expect(succeededSql).toContain('worker_id = $2');
    expect(succeededSql).toContain('attempt = $3');
    expect(succeededSql).toContain("state = 'running'");

    const retry = createMockClient({ rowCount: 1 });
    await expect(
      finishJobWithFence(retry.client, 'job-1', 'worker-2', 2, {
        status: 'retry',
        errorCode: 'raw secret leak: bad!',
      }),
    ).resolves.toBe(true);
    const [retrySql, retryParams] = retry.query.mock.calls[0] as [string, unknown[]];
    expect(retrySql).toContain("state = 'queued'");
    expect(retrySql).toContain("state = 'running'");
    expect(retrySql).toContain('attempt < max_attempts');
    expect(retryParams).toEqual(['job-1', 'worker-2', 2, 'JOB_FAILED']);

    const failed = createMockClient({ rowCount: 0 });
    await expect(
      finishJobWithFence(failed.client, 'job-1', 'worker-2', 2, {
        status: 'failed',
        errorCode: 'AI_WORKER_TIMEOUT',
      }),
    ).resolves.toBe(false);
    const [, failedParams] = failed.query.mock.calls[0] as [string, unknown[]];
    expect(failedParams).toEqual(['job-1', 'worker-2', 2, 'AI_WORKER_TIMEOUT']);
  });

  it('reapExpiredFinalAttemptJobs marks expired final-attempt jobs failed and releases reserved usage_ledger', async () => {
    const { client, query } = createMockClient({
      rows: [{ id: 'job-expired-1' }],
      rowCount: 1,
    });
    await expect(reapExpiredFinalAttemptJobs(client, 25)).resolves.toEqual(['job-expired-1']);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('attempt >= max_attempts');
    expect(sql).toContain('lease_until < now()');
    expect(sql).toContain('FOR UPDATE SKIP LOCKED');
    expect(sql).toContain("UPDATE usage_ledger");
    expect(sql).toContain("status = 'released'");
    expect(params).toEqual([25]);

    await expect(reapExpiredFinalAttemptJobs(client, 0)).rejects.toThrow(RangeError);
  });
});

describe('outbox helpers', () => {
  it('claims unpublished, non-dead-lettered, due rows with FOR UPDATE SKIP LOCKED and claim lease', async () => {
    const row = {
      id: '00000000-0000-4000-8000-000000000020',
      type: 'resource.uploaded',
      aggregate_type: 'resource',
      aggregate_id: '00000000-0000-4000-8000-000000000021',
      scope: 'personal:user-1',
      version: '1',
      payload_minimal: {},
      created_at: new Date(),
      published_at: null,
      attempts: 0,
      max_attempts: 5,
      next_attempt_at: new Date(),
      dead_lettered_at: null,
      last_error_code: null,
    };
    const { client, query } = createMockClient({ rows: [row], rowCount: 1 });

    const batch = await claimUnpublishedOutboxBatch(client, 25, 45);
    expect(batch).toEqual([row]);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('WHERE published_at IS NULL');
    expect(sql).toContain('dead_lettered_at IS NULL');
    expect(sql).toContain('attempts < max_attempts');
    expect(sql).toContain('next_attempt_at <= now()');
    expect(sql).toContain('FOR UPDATE SKIP LOCKED');
    expect(params).toEqual([25, 45]);
  });

  it('marks batches published and short-circuits empty arrays', async () => {
    const empty = createMockClient({ rowCount: 0 });
    await expect(markOutboxPublished(empty.client, [])).resolves.toBe(0);
    expect(empty.query).not.toHaveBeenCalled();

    const nonEmpty = createMockClient({ rowCount: 2 });
    await expect(
      markOutboxPublished(nonEmpty.client, ['id-1', 'id-2']),
    ).resolves.toBe(2);
    const [sql, params] = nonEmpty.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('SET published_at = now()');
    expect(params).toEqual([['id-1', 'id-2']]);
  });

  it('records outbox attempt failure with sanitized error code, backoff, and DLQ transition', async () => {
    const { client, query } = createMockClient({ rowCount: 1 });
    await expect(
      recordOutboxAttemptFailure(client, 'id-1', 'redis down: secret!', 2500),
    ).resolves.toBe(true);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('attempts = attempts + 1');
    expect(sql).toContain('WHEN attempts + 1 >= max_attempts THEN now()');
    expect(sql).toContain('last_error_code = $2');
    expect(params).toEqual(['id-1', 'OUTBOX_ENQUEUE_FAILED', 2500]);
  });
});

describe('AiWorkerClient', () => {
  const SECRET_TOKEN = 'internal-token-super-secret-value-123456';

  it('sends X-Internal-Service-Token and timeout signal on internal endpoints', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ modelId: 'det-hash-384', dim: 384, vectors: [[0.1, 0.2]] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const client = new AiWorkerClient({
      baseUrl: 'http://127.0.0.1:8000/?foo=bar#frag',
      internalServiceToken: SECRET_TOKEN,
      timeoutMs: 2500,
      nodeEnv: 'development',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const out = await client.embed({ texts: ['hello world'] });
    expect(out.modelId).toBe('det-hash-384');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:8000/internal/v1/embed');
    expect(init.redirect).toBe('error');
    expect((init.headers as Record<string, string>)[INTERNAL_SERVICE_TOKEN_HEADER]).toBe(
      SECRET_TOKEN,
    );
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('requires https in staging/production and rejects embedded credentials', () => {
    expect(
      () =>
        new AiWorkerClient({
          baseUrl: 'http://ai-worker.internal:8090',
          internalServiceToken: SECRET_TOKEN,
          nodeEnv: 'production',
        }),
    ).toThrow(/https/);

    expect(
      () =>
        new AiWorkerClient({
          baseUrl: 'https://user:pass@ai-worker.internal:8090',
          internalServiceToken: SECRET_TOKEN,
          nodeEnv: 'production',
        }),
    ).toThrow(/credentials/);

    const prodClient = new AiWorkerClient({
      baseUrl: 'https://ai-worker.internal/prefix/?token=drop#hash',
      internalServiceToken: SECRET_TOKEN,
      nodeEnv: 'production',
      fetchImpl: vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            status: 'ok',
            service: 'studyos-ai-worker',
            embeddingModelId: 'det-hash-384',
            embeddingDim: 384,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ) as unknown as typeof fetch,
    });
    expect(prodClient).toBeInstanceOf(AiWorkerClient);
  });

  it('omits internal token on /healthz', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 'ok',
          service: 'studyos-ai-worker',
          embeddingModelId: 'det-hash-384',
          embeddingDim: 384,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const client = new AiWorkerClient({
      baseUrl: 'http://127.0.0.1:8000',
      internalServiceToken: SECRET_TOKEN,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await client.healthz();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:8000/healthz');
    expect((init.headers as Record<string, string>)[INTERNAL_SERVICE_TOKEN_HEADER]).toBeUndefined();
  });

  it('redacts error responses, timeouts, and network failures without leaking secrets or payloads', async () => {
    const httpErrFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 'INVALID_PDF',
            message: `sensitive document snippet ${SECRET_TOKEN}`,
          },
        }),
        { status: 422, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const client = new AiWorkerClient({
      baseUrl: 'http://127.0.0.1:8000',
      internalServiceToken: SECRET_TOKEN,
      fetchImpl: httpErrFetch as unknown as typeof fetch,
    });

    try {
      await client.parseAndChunk({
        filename: 'secret.pdf',
        contentBase64: 'JVBERi0xLjQK',
      });
      expect.unreachable('Expected AiWorkerClientError');
    } catch (error) {
      expect(error).toBeInstanceOf(AiWorkerClientError);
      const workerError = error as AiWorkerClientError;
      expect(workerError.status).toBe(422);
      expect(workerError.code).toBe('INVALID_PDF');
      expect(workerError.message).not.toContain(SECRET_TOKEN);
      expect(workerError.message).not.toContain('sensitive document snippet');
    }

    const timeoutError = new Error(`timed out sending ${SECRET_TOKEN}`);
    timeoutError.name = 'TimeoutError';
    const timeoutFetch = vi.fn().mockRejectedValue(timeoutError);
    const timeoutClient = new AiWorkerClient({
      baseUrl: 'http://127.0.0.1:8000',
      internalServiceToken: SECRET_TOKEN,
      fetchImpl: timeoutFetch as unknown as typeof fetch,
    });
    await expect(timeoutClient.embed({ texts: ['secret prompt'] })).rejects.toMatchObject({
      code: 'AI_WORKER_TIMEOUT',
      status: null,
    });

    const netFetch = vi.fn().mockRejectedValue(new Error(`ECONNREFUSED ${SECRET_TOKEN}`));
    const netClient = new AiWorkerClient({
      baseUrl: 'http://127.0.0.1:8000',
      internalServiceToken: SECRET_TOKEN,
      fetchImpl: netFetch as unknown as typeof fetch,
    });
    try {
      await netClient.verifyAnswer({
        rawStatus: 'grounded',
        answerText: 'private answer text',
        citedChunkIds: ['c1'],
        authorizedChunks: [],
      });
      expect.unreachable('Expected AiWorkerClientError');
    } catch (error) {
      const workerError = error as AiWorkerClientError;
      expect(workerError.code).toBe('AI_WORKER_UNAVAILABLE');
      expect(workerError.message).not.toContain(SECRET_TOKEN);
      expect(workerError.message).not.toContain('private answer text');
    }
  });
});
