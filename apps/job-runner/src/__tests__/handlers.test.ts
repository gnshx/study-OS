import { createLogger } from '@studyos/config';
import type { Job } from 'bullmq';
import type { Pool, QueryResult } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import type { AiWorkerClient } from '../ai-worker-client.js';
import {
  createJobHandlers,
  handleAiAnswerJob,
  handleDeleteJob,
  handleExportJob,
  handleIngestJob,
  type JobHandlerDeps,
  resolveDbJobId,
} from '../handlers.js';
import type { JobLeaseRow } from '../lease.js';
import type { OutboxDispatchPayload } from '../main.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222';
const JOB_ID = '33333333-3333-4333-8333-333333333333';
const RESOURCE_ID = '44444444-4444-4444-8444-444444444444';
const VERSION_ID = '55555555-5555-4555-8555-555555555555';
const THREAD_ID = '66666666-6666-4666-8666-666666666666';
const NOTEBOOK_ID = '77777777-7777-4777-8777-777777777777';
const CHUNK_ID = '88888888-8888-4888-8888-888888888888';
const DATA_REQUEST_ID = '99999999-9999-4999-8999-999999999999';

function makeResult(result: Partial<QueryResult> = {}): QueryResult {
  return {
    rows: [],
    rowCount: 0,
    command: '',
    oid: 0,
    fields: [],
    ...result,
  } as QueryResult;
}

function makePool(
  handler: (sql: string, params?: readonly unknown[]) => QueryResult | Promise<QueryResult>,
): { pool: Pool; calls: Array<{ sql: string; params?: readonly unknown[] }> } {
  const calls: Array<{ sql: string; params?: readonly unknown[] }> = [];
  const query = vi.fn(async (sql: string, params?: readonly unknown[]) => {
    calls.push({ sql, params });
    return handler(sql, params);
  });
  const release = vi.fn();
  const pool = {
    query,
    connect: vi.fn(async () => ({ query, release })),
  } as unknown as Pool;
  return { pool, calls };
}

function makeClaimedJob(overrides: Partial<JobLeaseRow>): JobLeaseRow {
  return {
    id: JOB_ID,
    type: 'ingest',
    requested_by: USER_ID,
    input_refs: {},
    state: 'running',
    attempt: 1,
    max_attempts: 3,
    lease_until: new Date(Date.now() + 60_000),
    worker_id: 'worker-test',
    error_code: null,
    reserved_cost_units: 1,
    dedupe_key: null,
    created_at: new Date(),
    updated_at: new Date(),
    finished_at: null,
    ...overrides,
  };
}

function silentLogger() {
  return createLogger('job-runner-test', { level: 'error', write: () => undefined });
}

describe('resolveDbJobId', () => {
  it('resolves jobId from payloadMinimal or aggregateId when aggregateType=job', () => {
    const base: OutboxDispatchPayload = {
      outboxId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      type: 'export',
      aggregateType: 'data_request',
      aggregateId: DATA_REQUEST_ID,
      scope: `personal:${USER_ID}`,
      version: '1',
      payloadMinimal: { jobId: JOB_ID },
    };
    expect(resolveDbJobId(base)).toBe(JOB_ID);
    expect(
      resolveDbJobId({
        ...base,
        aggregateType: 'job',
        aggregateId: JOB_ID,
        payloadMinimal: {},
      }),
    ).toBe(JOB_ID);
    expect(
      resolveDbJobId({
        ...base,
        payloadMinimal: { jobId: 'not-a-uuid' },
      }),
    ).toBeNull();
  });
});

describe('handleIngestJob', () => {
  it('loads PDF bytes, parses/embeds via worker, fences commit, and marks version + resource ready', async () => {
    const { pool, calls } = makePool((sql) => {
      if (sql.includes('FROM resources r') && sql.includes('JOIN resource_versions')) {
        return makeResult({
          rows: [
            {
              resource_id: RESOURCE_ID,
              title: 'lecture-1',
              lifecycle: 'processing',
              deleted_at: null,
              version_id: VERSION_ID,
              storage_key: 'personal/u1/v1.pdf',
              mime: 'application/pdf',
            },
          ],
          rowCount: 1,
        });
      }
      if (sql.includes('FOR UPDATE')) {
        return makeResult({
          rows: [{ id: RESOURCE_ID, lifecycle: 'processing', deleted_at: null }],
          rowCount: 1,
        });
      }
      if (sql.includes("SET state = 'succeeded'")) {
        return makeResult({ rowCount: 1 });
      }
      return makeResult({ rowCount: 1 });
    });

    const parseAndChunk = vi.fn().mockResolvedValue({
      filename: 'lecture-1.pdf',
      sha256: 'a'.repeat(64),
      sizeBytes: 16,
      pageCount: 2,
      pages: [{ pageNumber: 1, charCount: 40 }],
      chunks: [
        {
          chunkIndex: 0,
          pageStart: 1,
          pageEnd: 1,
          charStart: 0,
          charEnd: 40,
          heading: 'Intro',
          text: 'Gradient descent minimizes differentiable loss functions.',
          tokenCount: 7,
          fingerprint: 'f'.repeat(64),
        },
      ],
    });
    const embed = vi.fn().mockResolvedValue({
      modelId: 'det-hash-384-v1',
      dim: 384,
      vectors: [[0.1, 0.2, 0.3]],
    });

    const deps: JobHandlerDeps = {
      pool,
      aiWorkerClient: { parseAndChunk, embed } as unknown as AiWorkerClient,
      workerId: 'worker-test',
      leaseSeconds: 60,
      logger: silentLogger(),
      loadObjectBytes: vi.fn().mockResolvedValue(Buffer.from('%PDF-1.4\nhello world')),
    };

    const claimed = makeClaimedJob({
      type: 'ingest',
      input_refs: { resourceId: RESOURCE_ID, versionId: VERSION_ID },
    });

    await handleIngestJob(deps, claimed, () => false);

    expect(parseAndChunk).toHaveBeenCalledOnce();
    expect(embed).toHaveBeenCalledWith({
      texts: ['Gradient descent minimizes differentiable loss functions.'],
    });
    expect(calls.some((c) => c.sql.includes('INSERT INTO resource_chunks'))).toBe(true);
    expect(calls.some((c) => c.sql.includes("SET lifecycle = 'ready'"))).toBe(true);
    expect(calls.some((c) => c.sql.includes('deleted_at IS NULL'))).toBe(true);
  });

  it('fails closed when object loader is unconfigured', async () => {
    const { pool } = makePool(() => makeResult());
    const deps: JobHandlerDeps = {
      pool,
      aiWorkerClient: {} as AiWorkerClient,
      workerId: 'worker-test',
      leaseSeconds: 60,
      logger: silentLogger(),
    };
    const claimed = makeClaimedJob({
      type: 'ingest',
      input_refs: { resourceId: RESOURCE_ID, versionId: VERSION_ID },
    });
    await expect(handleIngestJob(deps, claimed, () => false)).rejects.toMatchObject({
      code: 'OBJECT_LOADER_UNCONFIGURED',
    });
  });

  it('aborts commit when job fence is lost', async () => {
    const { pool, calls } = makePool((sql) => {
      if (sql.includes('FROM resources r') && sql.includes('JOIN resource_versions')) {
        return makeResult({
          rows: [
            {
              resource_id: RESOURCE_ID,
              title: 'lecture-1',
              lifecycle: 'processing',
              deleted_at: null,
              version_id: VERSION_ID,
              storage_key: 'personal/u1/v1.pdf',
              mime: 'application/pdf',
            },
          ],
          rowCount: 1,
        });
      }
      if (sql.includes('FOR UPDATE')) {
        return makeResult({
          rows: [{ id: RESOURCE_ID, lifecycle: 'processing', deleted_at: null }],
          rowCount: 1,
        });
      }
      if (sql.includes("SET state = 'succeeded'")) {
        return makeResult({ rowCount: 0 });
      }
      return makeResult({ rowCount: 1 });
    });

    const deps: JobHandlerDeps = {
      pool,
      aiWorkerClient: {
        parseAndChunk: vi.fn().mockResolvedValue({
          filename: 'lecture-1.pdf',
          sha256: 'a'.repeat(64),
          sizeBytes: 12,
          pageCount: 1,
          pages: [],
          chunks: [
            {
              chunkIndex: 0,
              pageStart: 1,
              pageEnd: 1,
              charStart: 0,
              charEnd: 20,
              heading: null,
              text: 'Sample chunk text.',
              tokenCount: 3,
              fingerprint: 'b'.repeat(64),
            },
          ],
        }),
        embed: vi.fn().mockResolvedValue({
          modelId: 'det-hash-384-v1',
          dim: 384,
          vectors: [[0.5, 0.5]],
        }),
      } as unknown as AiWorkerClient,
      workerId: 'worker-stale',
      leaseSeconds: 60,
      logger: silentLogger(),
      loadObjectBytes: vi.fn().mockResolvedValue(Buffer.from('%PDF-1.4\nbody')),
    };

    const claimed = makeClaimedJob({
      type: 'ingest',
      input_refs: { resourceId: RESOURCE_ID, versionId: VERSION_ID },
    });

    await expect(handleIngestJob(deps, claimed, () => false)).rejects.toMatchObject({
      code: 'LEASE_LOST',
    });
    expect(calls.some((c) => c.sql.includes('INSERT INTO resource_chunks'))).toBe(false);
    expect(calls.some((c) => c.sql.includes('ROLLBACK'))).toBe(true);
  });
});

describe('handleAiAnswerJob', () => {
  it('runs hybrid retrieval, calls worker generateAnswer, persists dynamic modelId/citations, and settles usage_ledger', async () => {
    const { pool, calls } = makePool((sql) => {
      if (sql.includes('FROM ai_threads')) {
        return makeResult({
          rows: [{ id: THREAD_ID, owner_id: USER_ID, notebook_id: NOTEBOOK_ID, purpose: 'qa' }],
          rowCount: 1,
        });
      }
      if (sql.includes('FROM notebook_resources')) {
        return makeResult({ rows: [{ version_id: VERSION_ID }], rowCount: 1 });
      }
      if (sql.includes('FROM resource_chunks')) {
        return makeResult({
          rows: [
            {
              chunk_id: CHUNK_ID,
              resource_id: RESOURCE_ID,
              version_id: VERSION_ID,
              page_start: 2,
              page_end: 2,
              heading: 'Optimization',
              text: 'Gradient descent updates weights opposite the gradient vector.',
              chunk_index: 0,
            },
          ],
          rowCount: 1,
        });
      }
      if (sql.includes("SET state = 'succeeded'")) {
        return makeResult({ rowCount: 1 });
      }
      if (sql.includes('SELECT id FROM ai_messages WHERE job_id')) {
        return makeResult({ rows: [], rowCount: 0 });
      }
      if (sql.includes('INSERT INTO ai_messages')) {
        return makeResult({ rows: [{ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }], rowCount: 1 });
      }
      return makeResult({ rowCount: 1 });
    });

    const generateAnswer = vi.fn().mockResolvedValue({
      provider: 'openai_compat',
      modelId: 'gpt-4o-mini-2026-01',
      promptVersion: 'v2-grounded',
      status: 'grounded',
      answer: 'Gradient descent updates weights opposite the gradient vector. [1]',
      citations: [
        {
          ordinal: 1,
          resourceId: RESOURCE_ID,
          versionId: VERSION_ID,
          chunkId: CHUNK_ID,
          pageStart: 2,
          pageEnd: 2,
          excerpt: 'Gradient descent updates weights opposite the gradient vector.',
          excerptHash: 'c'.repeat(64),
        },
      ],
      reason: 'VERIFIED',
      supportRatio: 1,
    });

    const deps: JobHandlerDeps = {
      pool,
      aiWorkerClient: {
        embed: vi.fn().mockResolvedValue({
          modelId: 'det-hash-384-v1',
          dim: 384,
          vectors: [[0.2, 0.4]],
        }),
        generateAnswer,
      } as unknown as AiWorkerClient,
      workerId: 'worker-test',
      leaseSeconds: 60,
      logger: silentLogger(),
    };

    const claimed = makeClaimedJob({
      type: 'ai_answer',
      input_refs: { threadId: THREAD_ID, question: 'How does gradient descent update weights?' },
    });

    await handleAiAnswerJob(deps, claimed, () => false);

    expect(generateAnswer).toHaveBeenCalledOnce();
    expect(generateAnswer).toHaveBeenCalledWith({
      question: 'How does gradient descent update weights?',
      authorizedChunks: [
        expect.objectContaining({
          chunkId: CHUNK_ID,
          resourceId: RESOURCE_ID,
          versionId: VERSION_ID,
        }),
      ],
    });
    const insertMsgCall = calls.find((c) => c.sql.includes('INSERT INTO ai_messages'));
    expect(insertMsgCall).toBeDefined();
    expect(insertMsgCall?.params).toEqual([
      THREAD_ID,
      'Gradient descent updates weights opposite the gradient vector. [1]',
      'grounded',
      'gpt-4o-mini-2026-01',
      'v2-grounded',
      JOB_ID,
    ]);
    expect(calls.some((c) => c.sql.includes('INSERT INTO ai_citations'))).toBe(true);
    expect(calls.some((c) => c.sql.includes("SET status = 'settled'"))).toBe(true);
  });

  it('abstains fail-closed if worker cites an unauthorized chunkId', async () => {
    const { pool, calls } = makePool((sql) => {
      if (sql.includes('FROM ai_threads')) {
        return makeResult({
          rows: [{ id: THREAD_ID, owner_id: USER_ID, notebook_id: NOTEBOOK_ID, purpose: 'qa' }],
          rowCount: 1,
        });
      }
      if (sql.includes('FROM notebook_resources')) {
        return makeResult({ rows: [{ version_id: VERSION_ID }], rowCount: 1 });
      }
      if (sql.includes('FROM resource_chunks')) {
        return makeResult({
          rows: [
            {
              chunk_id: CHUNK_ID,
              resource_id: RESOURCE_ID,
              version_id: VERSION_ID,
              page_start: 1,
              page_end: 1,
              heading: null,
              text: 'Authorized source chunk.',
              chunk_index: 0,
            },
          ],
          rowCount: 1,
        });
      }
      if (sql.includes("SET state = 'succeeded'")) {
        return makeResult({ rowCount: 1 });
      }
      if (sql.includes('SELECT id FROM ai_messages WHERE job_id')) {
        return makeResult({ rows: [], rowCount: 0 });
      }
      if (sql.includes('INSERT INTO ai_messages')) {
        return makeResult({ rows: [{ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' }], rowCount: 1 });
      }
      return makeResult({ rowCount: 1 });
    });

    const deps: JobHandlerDeps = {
      pool,
      aiWorkerClient: {
        embed: vi.fn().mockResolvedValue({
          modelId: 'det-hash-384-v1',
          dim: 384,
          vectors: [[0.1, 0.2]],
        }),
        generateAnswer: vi.fn().mockResolvedValue({
          provider: 'openai_compat',
          modelId: 'custom-model-x',
          status: 'grounded',
          answer: 'Unverified claim [1]',
          citations: [
            {
              ordinal: 1,
              resourceId: RESOURCE_ID,
              versionId: VERSION_ID,
              chunkId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
              pageStart: 1,
              pageEnd: 1,
              excerpt: 'Unauthorized chunk',
              excerptHash: 'd'.repeat(64),
            },
          ],
          reason: 'VERIFIED',
          supportRatio: 1,
        }),
      } as unknown as AiWorkerClient,
      workerId: 'worker-test',
      leaseSeconds: 60,
      logger: silentLogger(),
    };

    await handleAiAnswerJob(
      deps,
      makeClaimedJob({ type: 'ai_answer', input_refs: { threadId: THREAD_ID, question: 'Test?' } }),
      () => false,
    );

    const insertMsgCall = calls.find((c) => c.sql.includes('INSERT INTO ai_messages'));
    expect(insertMsgCall?.params?.[2]).toBe('abstained');
    expect(insertMsgCall?.params?.[3]).toBe('custom-model-x');
    expect(insertMsgCall?.params?.[4]).toBe('v1');
    expect(calls.some((c) => c.sql.includes('INSERT INTO ai_citations'))).toBe(false);
  });

  it('releases reserved usage_ledger when ai_answer fails permanently', async () => {
    const { pool, calls } = makePool((sql) => {
      if (sql.includes('WITH candidate AS')) {
        return makeResult({
          rows: [
            makeClaimedJob({
              type: 'ai_answer',
              input_refs: { threadId: THREAD_ID, question: 'Will fail' },
            }),
          ],
          rowCount: 1,
        });
      }
      if (sql.includes('FROM ai_threads')) {
        return makeResult({ rows: [], rowCount: 0 });
      }
      if (sql.includes("SET state = 'failed'")) {
        return makeResult({ rowCount: 1 });
      }
      return makeResult({ rowCount: 1 });
    });

    const handlers = createJobHandlers({
      pool,
      aiWorkerClient: {
        embed: vi.fn(),
        verifyAnswer: vi.fn(),
      } as unknown as AiWorkerClient,
      workerId: 'worker-test',
      leaseSeconds: 60,
      logger: silentLogger(),
    });

    const job = {
      id: JOB_ID,
      name: 'ai_answer',
      data: {
        outboxId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        type: 'ai_answer',
        aggregateType: 'job',
        aggregateId: JOB_ID,
        scope: `personal:${USER_ID}`,
        version: '1',
        payloadMinimal: { jobId: JOB_ID },
      },
      attemptsMade: 0,
    } as unknown as Job<OutboxDispatchPayload>;

    await expect(handlers.ai_answer(job)).rejects.toThrow('THREAD_NOT_FOUND');
    expect(calls.some((c) => c.sql.includes("SET state = 'failed'"))).toBe(true);
    expect(calls.some((c) => c.sql.includes("SET status = 'released'"))).toBe(true);
  });
});

describe('handleExportJob', () => {
  it('writes optional export bundle metadata and marks data_request complete with 24h expiry', async () => {
    const { pool, calls } = makePool((sql) => {
      if (sql.includes('FROM data_requests')) {
        return makeResult({
          rows: [{ id: DATA_REQUEST_ID, user_id: USER_ID, type: 'export', state: 'pending' }],
          rowCount: 1,
        });
      }
      if (sql.includes('mission_count')) {
        return makeResult({
          rows: [{ mission_count: '2', note_count: '3', memory_count: '1', resource_count: '4' }],
          rowCount: 1,
        });
      }
      if (sql.includes("SET state = 'succeeded'")) {
        return makeResult({ rowCount: 1 });
      }
      return makeResult({ rowCount: 1 });
    });

    const writeExportBundle = vi.fn().mockResolvedValue('exports/u1/req1.json');
    const deps: JobHandlerDeps = {
      pool,
      aiWorkerClient: null,
      workerId: 'worker-test',
      leaseSeconds: 60,
      logger: silentLogger(),
      writeExportBundle,
    };

    await handleExportJob(
      deps,
      makeClaimedJob({ type: 'export', input_refs: { dataRequestId: DATA_REQUEST_ID } }),
      () => false,
    );

    expect(writeExportBundle).toHaveBeenCalledWith(
      DATA_REQUEST_ID,
      USER_ID,
      expect.objectContaining({
        dataRequestId: DATA_REQUEST_ID,
        counts: { missions: 2, notes: 3, buddyMemory: 1, personalResources: 4 },
      }),
    );
    expect(calls.some((c) => c.sql.includes("interval '24 hours'"))).toBe(true);
    expect(calls.some((c) => c.sql.includes("SET state = 'complete'"))).toBe(true);
  });
});

describe('handleDeleteJob', () => {
  it('purges personal records, anonymizes user, and invokes onPurgeStorageKey hook post-commit', async () => {
    const { pool, calls } = makePool((sql) => {
      if (sql.includes('FROM users WHERE id = $1 FOR UPDATE')) {
        return makeResult({ rows: [{ id: USER_ID, status: 'deleting' }], rowCount: 1 });
      }
      if (sql.includes("SET state = 'succeeded'")) {
        return makeResult({ rowCount: 1 });
      }
      if (sql.includes('SELECT DISTINCT rv.storage_key')) {
        return makeResult({ rows: [{ storage_key: 'personal/u1/doc.pdf' }], rowCount: 1 });
      }
      return makeResult({ rowCount: 1 });
    });

    const onPurgeStorageKey = vi.fn().mockResolvedValue(undefined);
    const deps: JobHandlerDeps = {
      pool,
      aiWorkerClient: null,
      workerId: 'worker-test',
      leaseSeconds: 60,
      logger: silentLogger(),
      onPurgeStorageKey,
    };

    await handleDeleteJob(
      deps,
      makeClaimedJob({
        type: 'delete',
        input_refs: { userId: USER_ID, dataRequestId: DATA_REQUEST_ID },
      }),
      () => false,
    );

    expect(calls.some((c) => c.sql.includes('DELETE FROM buddy_memory'))).toBe(true);
    expect(calls.some((c) => c.sql.includes('DELETE FROM private_notes'))).toBe(true);
    expect(calls.some((c) => c.sql.includes('DELETE FROM push_devices'))).toBe(true);
    expect(calls.some((c) => c.sql.includes("external_subject = 'deleted-' || id::text"))).toBe(
      true,
    );
    expect(onPurgeStorageKey).toHaveBeenCalledWith('personal/u1/doc.pdf');
  });

  it('rejects cross-user delete job scope mismatch', async () => {
    const { pool } = makePool(() => makeResult());
    const deps: JobHandlerDeps = {
      pool,
      aiWorkerClient: null,
      workerId: 'worker-test',
      leaseSeconds: 60,
      logger: silentLogger(),
    };
    await expect(
      handleDeleteJob(
        deps,
        makeClaimedJob({ type: 'delete', requested_by: USER_ID, input_refs: { userId: OTHER_USER_ID } }),
        () => false,
      ),
    ).rejects.toMatchObject({ code: 'SCOPE_MISMATCH' });
  });
});
