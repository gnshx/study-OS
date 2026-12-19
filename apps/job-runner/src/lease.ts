import type { Queryable } from './db-client.js';

export type JobType = 'ingest' | 'ai_answer' | 'export' | 'delete';
export type JobState = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface JobLeaseRow {
  id: string;
  type: JobType;
  requested_by: string;
  input_refs: Record<string, unknown>;
  state: JobState;
  attempt: number;
  max_attempts: number;
  lease_until: Date | null;
  worker_id: string | null;
  error_code: string | null;
  reserved_cost_units: number;
  dedupe_key: string | null;
  created_at: Date;
  updated_at: Date;
  finished_at: Date | null;
}

export type JobOutcome =
  | { status: 'succeeded' }
  | { status: 'retry'; errorCode: string }
  | { status: 'failed'; errorCode: string };

const SAFE_ERROR_CODE_REGEX = /^[A-Z0-9_]{1,64}$/;

export function sanitizeJobErrorCode(rawCode: string): string {
  const normalized = rawCode.trim().toUpperCase();
  if (SAFE_ERROR_CODE_REGEX.test(normalized)) {
    return normalized;
  }
  return 'JOB_FAILED';
}

export const CLAIM_JOB_LEASE_SQL = `
  WITH candidate AS (
    SELECT id
    FROM jobs
    WHERE (
      state = 'queued'
      OR (state = 'running' AND lease_until IS NOT NULL AND lease_until < now())
    )
      AND attempt < max_attempts
    ORDER BY created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE jobs AS j
  SET state = 'running',
      worker_id = $1,
      attempt = j.attempt + 1,
      lease_until = now() + ($2::integer * interval '1 second'),
      updated_at = now()
  FROM candidate
  WHERE j.id = candidate.id
  RETURNING
    j.id,
    j.type,
    j.requested_by,
    j.input_refs,
    j.state,
    j.attempt,
    j.max_attempts,
    j.lease_until,
    j.worker_id,
    j.error_code,
    j.reserved_cost_units,
    j.dedupe_key,
    j.created_at,
    j.updated_at,
    j.finished_at
`;

export const EXTEND_JOB_LEASE_SQL = `
  UPDATE jobs
  SET lease_until = now() + ($4::integer * interval '1 second'),
      updated_at = now()
  WHERE id = $1
    AND worker_id = $2
    AND attempt = $3
    AND state = 'running'
`;

export const FINISH_JOB_SUCCEEDED_SQL = `
  UPDATE jobs
  SET state = 'succeeded',
      lease_until = NULL,
      error_code = NULL,
      finished_at = now(),
      updated_at = now()
  WHERE id = $1
    AND worker_id = $2
    AND attempt = $3
    AND state = 'running'
`;

export const FINISH_JOB_RETRY_SQL = `
  UPDATE jobs
  SET state = 'queued',
      worker_id = NULL,
      lease_until = NULL,
      error_code = $4,
      updated_at = now()
  WHERE id = $1
    AND worker_id = $2
    AND attempt = $3
    AND state = 'running'
`;

export const FINISH_JOB_FAILED_SQL = `
  UPDATE jobs
  SET state = 'failed',
      lease_until = NULL,
      error_code = $4,
      finished_at = now(),
      updated_at = now()
  WHERE id = $1
    AND worker_id = $2
    AND attempt = $3
    AND state = 'running'
`;

export function computeBackoffMs(
  attempt: number,
  baseMs = 500,
  maxMs = 30_000,
  randomFn: () => number = Math.random,
): number {
  if (!Number.isFinite(baseMs) || baseMs <= 0) {
    throw new RangeError('baseMs must be a positive finite number');
  }
  if (!Number.isFinite(maxMs) || maxMs < baseMs) {
    throw new RangeError('maxMs must be a finite number greater than or equal to baseMs');
  }
  const safeAttempt = Number.isFinite(attempt) ? Math.max(1, Math.floor(attempt)) : 1;
  const exponential = Math.min(maxMs, baseMs * 2 ** (safeAttempt - 1));
  const rawRandom = randomFn();
  const clampedRandom = Number.isFinite(rawRandom) ? Math.min(1, Math.max(0, rawRandom)) : 0.5;
  const jitterFactor = 0.5 + 0.5 * clampedRandom;
  return Math.min(maxMs, Math.max(0, Math.round(exponential * jitterFactor)));
}

function assertPositiveLeaseSeconds(leaseSeconds: number): void {
  if (!Number.isInteger(leaseSeconds) || leaseSeconds < 1 || leaseSeconds > 3600) {
    throw new RangeError('leaseSeconds must be an integer between 1 and 3600');
  }
}

export async function claimJobLease(
  client: Queryable,
  workerId: string,
  leaseSeconds: number,
): Promise<JobLeaseRow | null> {
  if (workerId.trim().length === 0) {
    throw new RangeError('workerId must be a non-empty string');
  }
  assertPositiveLeaseSeconds(leaseSeconds);
  const result = await client.query<JobLeaseRow>(CLAIM_JOB_LEASE_SQL, [workerId, leaseSeconds]);
  return result.rows[0] ?? null;
}

export async function extendJobLease(
  client: Queryable,
  jobId: string,
  workerId: string,
  attempt: number,
  leaseSeconds: number,
): Promise<boolean> {
  assertPositiveLeaseSeconds(leaseSeconds);
  const result = await client.query(EXTEND_JOB_LEASE_SQL, [
    jobId,
    workerId,
    attempt,
    leaseSeconds,
  ]);
  return (result.rowCount ?? 0) === 1;
}

export async function finishJobWithFence(
  client: Queryable,
  jobId: string,
  workerId: string,
  attempt: number,
  outcome: JobOutcome,
): Promise<boolean> {
  if (outcome.status === 'succeeded') {
    const result = await client.query(FINISH_JOB_SUCCEEDED_SQL, [jobId, workerId, attempt]);
    return (result.rowCount ?? 0) === 1;
  }

  const safeCode = sanitizeJobErrorCode(outcome.errorCode);
  if (outcome.status === 'retry') {
    const result = await client.query(FINISH_JOB_RETRY_SQL, [jobId, workerId, attempt, safeCode]);
    return (result.rowCount ?? 0) === 1;
  }

  const result = await client.query(FINISH_JOB_FAILED_SQL, [jobId, workerId, attempt, safeCode]);
  return (result.rowCount ?? 0) === 1;
}
