import { Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { UuidSchema } from '@studyos/contracts';
import type { Request } from 'express';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import { toIsoString } from '../me/profile-mappers.js';

export interface JobStatusView {
  id: string;
  type: 'ingest' | 'ai_answer' | 'export' | 'delete';
  state: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  attempt: number;
  maxAttempts: number;
  errorCode: string | null;
  reservedCostUnits: number;
  inputRefs: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

interface JobRow {
  id: string;
  type: 'ingest' | 'ai_answer' | 'export' | 'delete';
  state: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  attempt: number;
  max_attempts: number;
  error_code: string | null;
  reserved_cost_units: number;
  input_refs: Record<string, unknown>;
  created_at: Date | string;
  updated_at: Date | string;
  finished_at: Date | string | null;
}

function requireActor(req: Request): Actor {
  if (!req.actor) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.actor;
}

function mapJobRow(row: JobRow): JobStatusView {
  return {
    id: row.id,
    type: row.type,
    state: row.state,
    attempt: row.attempt,
    maxAttempts: row.max_attempts,
    errorCode: row.error_code,
    reservedCostUnits: row.reserved_cost_units,
    inputRefs: row.input_refs ?? {},
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
    finishedAt: row.finished_at ? toIsoString(row.finished_at) : null,
  };
}

@Controller('jobs')
export class JobsController {
  public constructor(@Inject(DATABASE_SERVICE) private readonly database: DatabaseService) {}

  @Get(':id')
  public async getJob(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) jobId: string,
  ): Promise<JobStatusView> {
    const actor = requireActor(req);
    const res = await this.database.query<JobRow>(
      `SELECT id, type, state, attempt, max_attempts, error_code, reserved_cost_units,
              input_refs, created_at, updated_at, finished_at
       FROM jobs
       WHERE id = $1 AND requested_by = $2
       LIMIT 1`,
      [jobId, actor.userId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new AppError(404, 'NOT_FOUND', 'Job not found');
    }
    return mapJobRow(row);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  public async cancelJob(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) jobId: string,
  ): Promise<JobStatusView & { releasedUsage: boolean }> {
    const actor = requireActor(req);
    return this.database.withTransaction(async (client) => {
      const existingRes = await client.query<JobRow>(
        `SELECT id, type, state, attempt, max_attempts, error_code, reserved_cost_units,
                input_refs, created_at, updated_at, finished_at
         FROM jobs
         WHERE id = $1 AND requested_by = $2
         FOR UPDATE`,
        [jobId, actor.userId],
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new AppError(404, 'NOT_FOUND', 'Job not found');
      }

      if (existing.state === 'cancelled') {
        return { ...mapJobRow(existing), releasedUsage: false };
      }

      if (existing.state !== 'queued' && existing.state !== 'running') {
        throw new AppError(422, 'INVALID_STATE', 'Only queued or running jobs can be cancelled');
      }

      const updatedRes = await client.query<JobRow>(
        `UPDATE jobs
         SET state = 'cancelled',
             finished_at = now(),
             updated_at = now()
         WHERE id = $1
         RETURNING id, type, state, attempt, max_attempts, error_code, reserved_cost_units,
                   input_refs, created_at, updated_at, finished_at`,
        [jobId],
      );

      const ledgerRes = await client.query(
        `UPDATE usage_ledger
         SET status = 'released',
             actual_units = 0,
             updated_at = now()
         WHERE job_id = $1 AND status = 'reserved'`,
        [jobId],
      );

      return {
        ...mapJobRow(updatedRes.rows[0]!),
        releasedUsage: (ledgerRes.rowCount ?? 0) > 0,
      };
    });
  }
}
