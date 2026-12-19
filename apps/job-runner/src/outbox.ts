import type { Queryable } from './db-client.js';

export const MAX_OUTBOX_BATCH_SIZE = 500;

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
}

export const CLAIM_UNPUBLISHED_OUTBOX_SQL = `
  SELECT
    id,
    type,
    aggregate_type,
    aggregate_id,
    scope,
    version,
    payload_minimal,
    created_at,
    published_at,
    attempts
  FROM outbox
  WHERE published_at IS NULL
  ORDER BY created_at ASC
  LIMIT $1
  FOR UPDATE SKIP LOCKED
`;

export const MARK_OUTBOX_PUBLISHED_SQL = `
  UPDATE outbox
  SET published_at = now()
  WHERE id = ANY($1::uuid[])
    AND published_at IS NULL
`;

export const RECORD_OUTBOX_ATTEMPT_FAILURE_SQL = `
  UPDATE outbox
  SET attempts = attempts + 1
  WHERE id = $1
    AND published_at IS NULL
`;

export async function claimUnpublishedOutboxBatch(
  client: Queryable,
  limit: number,
): Promise<OutboxRow[]> {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_OUTBOX_BATCH_SIZE) {
    throw new RangeError(`Outbox batch limit must be an integer between 1 and ${MAX_OUTBOX_BATCH_SIZE}`);
  }
  const result = await client.query<OutboxRow>(CLAIM_UNPUBLISHED_OUTBOX_SQL, [limit]);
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
): Promise<boolean> {
  const result = await client.query(RECORD_OUTBOX_ATTEMPT_FAILURE_SQL, [id]);
  return (result.rowCount ?? 0) === 1;
}
