import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { HealthResponse } from '@studyos/contracts';
import type { Response } from 'express';
import { Public } from '../auth/auth.guard.js';
import {
  API_VERSION,
  DATABASE_SERVICE,
  REDIS_HEALTH,
  type RedisHealthChecker,
} from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';

@Controller('health')
export class HealthController {
  public constructor(
    @Inject(DATABASE_SERVICE) private readonly database: DatabaseService,
    @Inject(REDIS_HEALTH) private readonly redisHealth: RedisHealthChecker,
  ) {}

  @Public()
  @Get()
  public async getHealth(@Res({ passthrough: true }) res: Response): Promise<HealthResponse> {
    const [databaseStatus, redisStatus] = await Promise.all([
      this.database.healthCheck(),
      this.checkRedis(),
    ]);

    const status: HealthResponse['status'] =
      databaseStatus === 'ok' && redisStatus === 'ok' ? 'ok' : 'degraded';

    res.status(databaseStatus === 'ok' ? 200 : 503);

    return {
      status,
      service: 'api',
      version: API_VERSION,
      timestamp: new Date().toISOString(),
      checks: {
        database: databaseStatus,
        redis: redisStatus,
      },
    };
  }

  private async checkRedis(): Promise<'ok' | 'error'> {
    try {
      const pong = await this.redisHealth.ping();
      return pong === 'PONG' ? 'ok' : 'error';
    } catch {
      return 'error';
    }
  }
}
