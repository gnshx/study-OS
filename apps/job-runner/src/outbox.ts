import type { Queryable } from './db-client.js';

export const MAX_OUTBOX_BATCH_SIZE = 500;
export const DEFAULT_OUTBOX_CLAIM_LEASE_SECONDS = 30;
export const DEFAULT_OUTBOX_RETRY_BACKOFF_MS = 1000;
const MAX_OUTBOX_RETRY_BACKOFF_MS = 3_600_000;
const SAFE_ERROR_CODE_REGEX = /^[A-Z0-9_]{1,64}$/;

export function sanitizeOutboxErrorCode(rawCode: string): string {
  const normalized = rawCode.trim().toUpperCase();
  if (SAFE_ERROR_CODE_REGEX.test(normalized)) {
    return normalized;
  }
  return 'OUTBOX_ENQUEUE_FAILED';
}

export interface OutboxRow {
  id: string;
  type: string;
  aggregate_type: string;
  aggregate_id: string;
  scope: string;
  version: string | null;
  payload_minimal: Record<string, unknown>;
  created_at: Date;
  published_at: Date | null;
  attempts: number;
  max_attempts: number;
  next_attempt_at: Date;
  dead_lettered_at: Date | null;
  last_error_code: string | null;
}

export const CLAIM_UNPUBLISHED_OUTBOX_SQL = `
  WITH candidate AS (
    SELECT id
    FROM outbox
    WHERE published_at IS NULL
      AND dead_lettered_at IS NULL
      AND attempts < max_attempts
      AND next_attempt_at <= now()
    ORDER BY next_attempt_at ASC, created_at ASC
    LIMIT $1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE outbox AS o
  SET next_attempt_at = now() + ($2::integer * interval '1 second')
  FROM candidate
  WHERE o.id = candidate.id
  RETURNING
    o.id,
    o.type,
    o.aggregate_type,
    o.aggregate_id,
    o.scope,
    o.version,
    o.payload_minimal,
    o.created_at,
    o.published_at,
    o.attempts,
    o.max_attempts,
    o.next_attempt_at,
    o.dead_lettered_at,
    o.last_error_code
`;

export const MARK_OUTBOX_PUBLISHED_SQL = `
  UPDATE outbox
  SET published_at = now()
  WHERE id = ANY($1::uuid[])
    AND published_at IS NULL
`;

export const RECORD_OUTBOX_ATTEMPT_FAILURE_SQL = `
  UPDATE outbox
  SET attempts = attempts + 1,
      last_error_code = $2,
      dead_lettered_at = CASE
        WHEN attempts + 1 >= max_attempts THEN now()
        ELSE NULL
      END,
      next_attempt_at = CASE
        WHEN attempts + 1 >= max_attempts THEN next_attempt_at
        ELSE now() + ($3::integer * interval '1 millisecond')
      END
  WHERE id = $1
    AND published_at IS NULL
    AND dead_lettered_at IS NULL
`;

export async function claimUnpublishedOutboxBatch(
  client: Queryable,
  limit: number,
  leaseSeconds = DEFAULT_OUTBOX_CLAIM_LEASE_SECONDS,
): Promise<OutboxRow[]> {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_OUTBOX_BATCH_SIZE) {
    throw new RangeError(`Outbox batch limit must be an integer between 1 and ${MAX_OUTBOX_BATCH_SIZE}`);
  }
  if (!Number.isInteger(leaseSeconds) || leaseSeconds < 1 || leaseSeconds > 3600) {
    throw new RangeError('Outbox claim leaseSeconds must be an integer between 1 and 3600');
  }
  const result = await client.query<OutboxRow>(CLAIM_UNPUBLISHED_OUTBOX_SQL, [limit, leaseSeconds]);
  return result.rows;
}

export async function markOutboxPublished(
  client: Queryable,
  ids: readonly string[],
): Promise<number> {
  if (ids.length === 0) {
    return 0;
  }
  const result = await client.query(MARK_OUTBOX_PUBLISHED_SQL, [[...ids]]);
  return result.rowCount ?? 0;
}

export async function recordOutboxAttemptFailure(
  client: Queryable,
  id: string,
  errorCode = 'OUTBOX_ENQUEUE_FAILED',
  backoffMs = DEFAULT_OUTBOX_RETRY_BACKOFF_MS,
): Promise<boolean> {
  const safeCode = sanitizeOutboxErrorCode(errorCode);
  const safeBackoffMs = Number.isFinite(backoffMs)
    ? Math.min(MAX_OUTBOX_RETRY_BACKOFF_MS, Math.max(100, Math.round(backoffMs)))
    : DEFAULT_OUTBOX_RETRY_BACKOFF_MS;
  const result = await client.query(RECORD_OUTBOX_ATTEMPT_FAILURE_SQL, [
    id,
    safeCode,
    safeBackoffMs,
  ]);
  return (result.rowCount ?? 0) === 1;
}
