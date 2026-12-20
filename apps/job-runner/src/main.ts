import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger, type JobRunnerEnv, type Logger, parseJobRunnerEnv } from '@studyos/config';
import { type ConnectionOptions, type Job, Queue, UnrecoverableError, Worker } from 'bullmq';
import { Pool } from 'pg';
import { AiWorkerClient } from './ai-worker-client.js';
import { createJobHandlers, type JobHandlerDeps } from './handlers.js';
import { computeBackoffMs, reapExpiredFinalAttemptJobs } from './lease.js';
import {
  claimUnpublishedOutboxBatch,
  markOutboxPublished,
  recordOutboxAttemptFailure,
} from './outbox.js';

export const STUDYOS_JOBS_QUEUE_NAME = 'studyos-jobs';
const DEFAULT_OUTBOX_BATCH_SIZE = 50;

export interface OutboxDispatchPayload {
  outboxId: string;
  type: string;
  aggregateType: string;
  aggregateId: string;
  scope: string;
  version: string | null;
  payloadMinimal: Record<string, unknown>;
}

export type OutboxJobHandler = (job: Job<OutboxDispatchPayload>) => Promise<void>;

export interface JobRunnerOptions {
  handlers?: Partial<Record<string, OutboxJobHandler>>;
  workerId?: string;
  loadObjectBytes?: JobHandlerDeps['loadObjectBytes'];
  onPurgeStorageKey?: JobHandlerDeps['onPurgeStorageKey'];
  writeExportBundle?: JobHandlerDeps['writeExportBundle'];
}

export interface JobRunnerHandle {
  queue: Queue<OutboxDispatchPayload>;
  worker: Worker<OutboxDispatchPayload>;
  aiWorkerClient: AiWorkerClient | null;
  pollOnce(): Promise<number>;
  stop(): Promise<void>;
}

function getSafeErrorMeta(error: unknown): Record<string, unknown> {
  const errorName = error instanceof Error ? error.name : typeof error;
  const code =
    error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      ? error.code
      : undefined;
  return code !== undefined ? { errorName, code } : { errorName };
}

export function parseRedisConnectionOptions(redisUrl: string): ConnectionOptions {
  const parsed = new URL(redisUrl);
  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    throw new Error('REDIS_URL must use redis or rediss protocol');
  }

  const dbSegment = parsed.pathname.replace(/^\//, '').trim();
  const db = dbSegment.length > 0 ? Number.parseInt(dbSegment, 10) : 0;

  return {
    host: parsed.hostname,
    port: parsed.port.length > 0 ? Number.parseInt(parsed.port, 10) : 6379,
    ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    db: Number.isInteger(db) && db >= 0 ? db : 0,
    maxRetriesPerRequest: null,
    ...(parsed.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}

function getSafeErrorCode(error: unknown, fallback = 'OUTBOX_ENQUEUE_FAILED'): string {
  if (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    typeof error.code === 'string' &&
    error.code.trim().length > 0
  ) {
    return error.code;
  }
  return fallback;
}

export async function pollOutboxOnce(
  pool: Pool,
  queue: Queue<OutboxDispatchPayload>,
  logger: Logger,
  batchSize = DEFAULT_OUTBOX_BATCH_SIZE,
): Promise<number> {
  // Claim rows in a short DB transaction (bumping next_attempt_at as a claim lease)
  // so no PostgreSQL connection or lock is held while talking to Redis.
  const client = await pool.connect();
  let batch;
  try {
    await client.query('BEGIN');
    batch = await claimUnpublishedOutboxBatch(client, batchSize);
    await client.query('COMMIT');
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      logger.error('outbox_rollback_failed', getSafeErrorMeta(rollbackError));
    }
    throw error;
  } finally {
    client.release();
  }

  let publishedCount = 0;

  for (const row of batch) {
    const payload: OutboxDispatchPayload = {
      outboxId: row.id,
      type: row.type,
      aggregateType: row.aggregate_type,
      aggregateId: row.aggregate_id,
      scope: row.scope,
      version: row.version,
      payloadMinimal: row.payload_minimal,
    };

    try {
      await queue.add(row.type, payload, {
        jobId: row.id,
        attempts: Math.max(1, row.max_attempts),
        backoff: { type: 'custom' },
        removeOnComplete: 1000,
        removeOnFail: 1000,
      });
    } catch (enqueueError) {
      const errorCode = getSafeErrorCode(enqueueError, 'OUTBOX_ENQUEUE_FAILED');
      const backoffMs = computeBackoffMs(row.attempts + 1);
      try {
        await recordOutboxAttemptFailure(pool, row.id, errorCode, backoffMs);
      } catch (recordError) {
        logger.error('outbox_record_failure_error', {
          outboxId: row.id,
          ...getSafeErrorMeta(recordError),
        });
      }
      logger.warn('outbox_enqueue_failed', {
        outboxId: row.id,
        eventType: row.type,
        attemptsNext: row.attempts + 1,
        backoffMs,
        ...getSafeErrorMeta(enqueueError),
      });
      continue;
    }

    try {
      await markOutboxPublished(pool, [row.id]);
      publishedCount += 1;
    } catch (markError) {
      logger.error('outbox_mark_published_failed', {
        outboxId: row.id,
        eventType: row.type,
        ...getSafeErrorMeta(markError),
      });
    }
  }

  return publishedCount;
}

export function createJobRunner(
  env: JobRunnerEnv = parseJobRunnerEnv(process.env),
  logger: Logger = createLogger('job-runner', { level: env.LOG_LEVEL }),
  options: JobRunnerOptions = {},
): JobRunnerHandle {
  const workerId =
    options.workerId ?? `job-runner-${hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
  const pool = new Pool({
    connectionString: env.DATABASE_URL,
    max: Math.max(4, env.WORKER_CONCURRENCY + 2),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
  pool.on('error', (error) => {
    logger.error('job_runner_pool_idle_error', getSafeErrorMeta(error));
  });

  const connection = parseRedisConnectionOptions(env.REDIS_URL);
  const queue = new Queue<OutboxDispatchPayload>(STUDYOS_JOBS_QUEUE_NAME, { connection });
  queue.on('error', (error) => {
    logger.error('job_queue_error', getSafeErrorMeta(error));
  });

  const aiWorkerClient =
    env.AI_WORKER_URL !== undefined && env.INTERNAL_SERVICE_TOKEN !== undefined
      ? new AiWorkerClient({
          baseUrl: env.AI_WORKER_URL,
          internalServiceToken: env.INTERNAL_SERVICE_TOKEN,
          nodeEnv: env.NODE_ENV,
        })
      : null;

  const builtInHandlers = createJobHandlers({
    pool,
    aiWorkerClient,
    workerId,
    leaseSeconds: env.JOB_LEASE_SECONDS,
    logger,
    loadObjectBytes: options.loadObjectBytes,
    onPurgeStorageKey: options.onPurgeStorageKey,
    writeExportBundle: options.writeExportBundle,
  });
  const handlers: Partial<Record<string, OutboxJobHandler>> = {
    ...builtInHandlers,
    ...(options.handlers ?? {}),
  };

  const worker = new Worker<OutboxDispatchPayload>(
    STUDYOS_JOBS_QUEUE_NAME,
    async (job: Job<OutboxDispatchPayload>) => {
      const handler = Object.hasOwn(handlers, job.name) ? handlers[job.name] : undefined;
      if (!handler) {
        logger.error('job_handler_missing', {
          jobId: job.id ?? null,
          name: job.name,
          outboxId: job.data.outboxId,
          aggregateType: job.data.aggregateType,
        });
        throw new UnrecoverableError('JOB_HANDLER_NOT_IMPLEMENTED');
      }
      logger.info('job_dequeued', {
        jobId: job.id ?? null,
        name: job.name,
        outboxId: job.data.outboxId,
        aggregateType: job.data.aggregateType,
        attemptsMade: job.attemptsMade,
      });
      await handler(job);
    },
    {
      connection,
      concurrency: env.WORKER_CONCURRENCY,
      settings: {
        backoffStrategy: (attemptsMade: number) => computeBackoffMs(attemptsMade),
      },
    },
  );

  worker.on('error', (error) => {
    logger.error('job_worker_error', getSafeErrorMeta(error));
  });

  worker.on('failed', (job, error) => {
    logger.warn('job_worker_failed', {
      jobId: job?.id ?? null,
      name: job?.name ?? null,
      attemptsMade: job?.attemptsMade ?? 0,
      ...getSafeErrorMeta(error),
    });
  });

  let stopping = false;
  let pollTimer: NodeJS.Timeout | null = null;
  let inFlightPoll: Promise<void> | null = null;

  const scheduleNextPoll = (delayMs: number): void => {
    if (stopping) {
      return;
    }
    pollTimer = setTimeout(() => {
      inFlightPoll = (async () => {
        try {
          const reapedIds = await reapExpiredFinalAttemptJobs(pool);
          if (reapedIds.length > 0) {
            logger.warn('jobs_reaped_final_attempt_expired', { count: reapedIds.length });
          }
        } catch (error) {
          logger.error('job_reap_error', getSafeErrorMeta(error));
        }

        try {
          const published = await pollOutboxOnce(pool, queue, logger);
          if (published > 0) {
            logger.info('outbox_batch_published', { count: published });
          }
        } catch (error) {
          logger.error('outbox_poll_error', getSafeErrorMeta(error));
        } finally {
          inFlightPoll = null;
          scheduleNextPoll(env.OUTBOX_POLL_INTERVAL_MS);
        }
      })();
    }, delayMs);
    pollTimer.unref?.();
  };

  scheduleNextPoll(env.OUTBOX_POLL_INTERVAL_MS);

  const stop = async (): Promise<void> => {
    if (stopping) {
      return;
    }
    stopping = true;
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (inFlightPoll !== null) {
      await inFlightPoll;
    }
    await worker.close();
    await queue.close();
    await pool.end();
    logger.info('job_runner_stopped');
  };

  return {
    queue,
    worker,
    aiWorkerClient,
    pollOnce: () => pollOutboxOnce(pool, queue, logger),
    stop,
  };
}

async function bootstrap(): Promise<void> {
  const env = parseJobRunnerEnv(process.env);
  const logger = createLogger('job-runner', { level: env.LOG_LEVEL });
  const runner = createJobRunner(env, logger);

  logger.info('job_runner_started', {
    nodeEnv: env.NODE_ENV,
    queue: STUDYOS_JOBS_QUEUE_NAME,
    concurrency: env.WORKER_CONCURRENCY,
    outboxPollIntervalMs: env.OUTBOX_POLL_INTERVAL_MS,
    aiWorkerConfigured: runner.aiWorkerClient !== null,
  });

  const handleSignal = (signal: NodeJS.Signals): void => {
    logger.info('job_runner_signal_received', { signal });
    void runner.stop().catch((error: unknown) => {
      logger.error('job_runner_shutdown_error', getSafeErrorMeta(error));
      process.exitCode = 1;
    });
  };

  process.once('SIGINT', handleSignal);
  process.once('SIGTERM', handleSignal);
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  return resolve(entry) === fileURLToPath(import.meta.url);
}

if (isDirectExecution()) {
  bootstrap().catch((error: unknown) => {
    const logger = createLogger('job-runner', { level: 'error' });
    logger.error('job_runner_bootstrap_failed', getSafeErrorMeta(error));
    process.exitCode = 1;
  });
}
