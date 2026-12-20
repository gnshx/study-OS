import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import { AppError } from './app-error.js';

const MAX_IDEMPOTENCY_KEY_LENGTH = 255;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const entry = (value as Record<string, unknown>)[key];
    if (entry !== undefined) {
      sorted[key] = canonicalizeValue(entry);
    }
  }
  return sorted;
}

export function hashIdempotencyPayload(payload: unknown): string {
  const serialized = JSON.stringify(canonicalizeValue(payload ?? null));
  return createHash('sha256').update(serialized, 'utf8').digest('hex');
}

export function extractIdempotencyKey(req: Pick<Request, 'headers'>): string | null {
  const raw = req.headers['idempotency-key'];
  if (raw === undefined) {
    return null;
  }
  if (typeof raw !== 'string') {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid Idempotency-Key header');
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > MAX_IDEMPOTENCY_KEY_LENGTH || CONTROL_CHAR_RE.test(trimmed)) {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid Idempotency-Key header');
  }
  return trimmed;
}

interface IdempotencyRow {
  request_hash: string;
  status: 'in_progress' | 'completed' | 'failed';
  response_status: number | null;
  response_ref: unknown;
}

export interface IdempotentExecutionResult<T> {
  body: T;
  status: number;
  replayed: boolean;
}

@Injectable()
export class IdempotencyService {
  public constructor(@Inject(DATABASE_SERVICE) private readonly database: DatabaseService) {}

  public async execute<T>(options: {
    actorId: string;
    operation: string;
    key: string | null;
    requestPayload: unknown;
    successStatus: number;
    res?: Response;
    handler: () => Promise<T>;
  }): Promise<IdempotentExecutionResult<T>> {
    if (options.key === null) {
      const body = await options.handler();
      return { body, status: options.successStatus, replayed: false };
    }

    const requestHash = hashIdempotencyPayload(options.requestPayload);
    const claim = await this.database.withTransaction(
      async (
        client,
      ): Promise<
        | { kind: 'claimed' }
        | { kind: 'replay'; status: number; body: T }
      > => {
        await client.query(
          `DELETE FROM idempotency_keys
           WHERE actor_id = $1 AND operation = $2 AND key = $3 AND expires_at <= now()`,
          [options.actorId, options.operation, options.key],
        );

        const inserted = await client.query<{ key: string }>(
          `INSERT INTO idempotency_keys (
             actor_id, operation, key, request_hash, status, expires_at
           ) VALUES ($1, $2, $3, $4, 'in_progress', now() + interval '24 hours')
           ON CONFLICT (actor_id, operation, key) DO NOTHING
           RETURNING key`,
          [options.actorId, options.operation, options.key, requestHash],
        );

        if (inserted.rows.length === 1) {
          return { kind: 'claimed' };
        }

        const existingRes = await client.query<IdempotencyRow>(
          `SELECT request_hash, status, response_status, response_ref
           FROM idempotency_keys
           WHERE actor_id = $1 AND operation = $2 AND key = $3
           FOR UPDATE`,
          [options.actorId, options.operation, options.key],
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(409, 'CONFLICT', 'Idempotency key state conflict; please retry');
        }
        if (existing.request_hash !== requestHash) {
          throw new AppError(
            409,
            'CONFLICT',
            'Idempotency-Key was already used with a different request payload',
          );
        }
        if (existing.status === 'completed') {
          return {
            kind: 'replay',
            status: existing.response_status ?? options.successStatus,
            body: existing.response_ref as T,
          };
        }
        if (existing.status === 'in_progress') {
          throw new AppError(
            409,
            'CONFLICT',
            'A request with this Idempotency-Key is already in progress',
          );
        }

        await client.query(
          `UPDATE idempotency_keys
           SET status = 'in_progress',
               response_status = NULL,
               response_ref = NULL,
               expires_at = now() + interval '24 hours'
           WHERE actor_id = $1 AND operation = $2 AND key = $3`,
          [options.actorId, options.operation, options.key],
        );
        return { kind: 'claimed' };
      },
    );

    if (claim.kind === 'replay') {
      options.res?.status(claim.status);
      return { body: claim.body, status: claim.status, replayed: true };
    }

    try {
      const body = await options.handler();
      await this.database.query(
        `UPDATE idempotency_keys
         SET status = 'completed',
             response_status = $4,
             response_ref = $5::jsonb
         WHERE actor_id = $1 AND operation = $2 AND key = $3`,
        [options.actorId, options.operation, options.key, options.successStatus, JSON.stringify(body ?? null)],
      );
      return { body, status: options.successStatus, replayed: false };
    } catch (error) {
      await this.database
        .query(
          `DELETE FROM idempotency_keys
           WHERE actor_id = $1 AND operation = $2 AND key = $3 AND status = 'in_progress'`,
          [options.actorId, options.operation, options.key],
        )
        .catch(() => {});
      throw error;
    }
  }
}
