import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { ApiEnv, Logger } from '@studyos/config';
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import { API_ENV, API_LOGGER } from '../config/tokens.js';

export interface DatabasePoolLike {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>>;
  connect(): Promise<PoolClient>;
  end(): Promise<void>;
}

function getSafeErrorMeta(error: unknown): Record<string, unknown> {
  const errorName = error instanceof Error ? error.name : typeof error;
  const code =
    error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      ? error.code
      : undefined;
  return code !== undefined ? { errorName, code } : { errorName };
}

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly pool: DatabasePoolLike;
  private readonly logger: Logger;
  private closed = false;

  public constructor(
    @Inject(API_ENV) env: ApiEnv,
    @Inject(API_LOGGER) logger: Logger,
  ) {
    this.logger = logger;
    const pgPool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
    pgPool.on('error', (err) => {
      this.logger.error('database_pool_idle_error', getSafeErrorMeta(err));
    });
    this.pool = pgPool;
  }

  public static createWithPool(pool: DatabasePoolLike, logger: Logger): DatabaseService {
    const instance = Object.create(DatabaseService.prototype) as DatabaseService;
    Object.assign(instance, { pool, logger, closed: false });
    return instance;
  }

  public async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> {
    return this.pool.query<R>(text, values ? [...values] : undefined);
  }

  public async withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        this.logger.error('database_rollback_failed', getSafeErrorMeta(rollbackError));
      }
      throw error;
    } finally {
      client.release();
    }
  }

  public async healthCheck(): Promise<'ok' | 'error'> {
    try {
      await this.pool.query('SELECT 1');
      return 'ok';
    } catch (error) {
      this.logger.warn('database_health_check_failed', getSafeErrorMeta(error));
      return 'error';
    }
  }

  public async onModuleDestroy(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    await this.pool.end();
  }
}
