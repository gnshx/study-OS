import {
  type DynamicModule,
  Inject,
  Injectable,
  Module,
  type OnModuleDestroy,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { type ApiEnv, createLogger, type Logger } from '@studyos/config';
import { Redis } from 'ioredis';
import { AuthController } from './auth/auth.controller.js';
import { AuthGuard } from './auth/auth.guard.js';
import { AuthService } from './auth/auth.service.js';
import {
  type AuthVerifier,
  UnconfiguredOidcAuthVerifier,
} from './auth/auth-verifier.interface.js';
import { DevFixtureAuthVerifier } from './auth/dev-fixture-verifier.js';
import { HttpExceptionFilter } from './common/http-exception.filter.js';
import {
  API_ENV,
  API_LOGGER,
  AUTH_VERIFIER,
  DATABASE_SERVICE,
  REDIS_HEALTH,
  type RedisHealthChecker,
} from './config/tokens.js';
import { DatabaseService } from './database/database.service.js';
import { FocusController } from './focus/focus.controller.js';
import { FocusService } from './focus/focus.service.js';
import { HealthController } from './health/health.controller.js';
import { MeController } from './me/me.controller.js';
import { MeService } from './me/me.service.js';
import {
  MilestonesController,
  MissionsController,
  TasksController,
} from './missions/missions.controller.js';
import { MissionsService } from './missions/missions.service.js';
import { PlannerController } from './planner/planner.controller.js';
import { PlannerService } from './planner/planner.service.js';
import { TopicsController } from './topics/topics.controller.js';

export interface AppModuleOptions {
  env: ApiEnv;
  logger?: Logger;
  database?: DatabaseService;
  redisHealth?: RedisHealthChecker;
  authVerifier?: AuthVerifier;
}

export function createRedisHealthClient(redisUrl: string, logger: Logger): RedisHealthChecker {
  const client = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableReadyCheck: false,
    connectTimeout: 3_000,
  });

  client.on('error', (error: Error) => {
    logger.warn('redis_health_client_error', { errorName: error.name });
  });

  return {
    async ping(): Promise<string> {
      return client.ping();
    },
    async quit(): Promise<string> {
      return client.quit();
    },
    disconnect(): void {
      client.disconnect();
    },
  };
}

export function createDefaultAuthVerifier(env: ApiEnv): AuthVerifier {
  if (env.AUTH_MODE === 'dev_fixture') {
    const secret = process.env.DEV_FIXTURE_AUTH_SECRET ?? '';
    return new DevFixtureAuthVerifier({
      nodeEnv: env.NODE_ENV,
      secret,
    });
  }
  return new UnconfiguredOidcAuthVerifier();
}

@Injectable()
class RedisHealthLifecycle implements OnModuleDestroy {
  private closed = false;

  public constructor(@Inject(REDIS_HEALTH) private readonly redisHealth: RedisHealthChecker) {}

  public async onModuleDestroy(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    try {
      if (typeof this.redisHealth.quit === 'function') {
        await this.redisHealth.quit();
      } else {
        this.redisHealth.disconnect?.();
      }
    } catch {
      this.redisHealth.disconnect?.();
    }
  }
}

@Module({})
export class AppModule {
  public static register(options: AppModuleOptions): DynamicModule {
    const logger = options.logger ?? createLogger('api', { level: options.env.LOG_LEVEL });
    const redisHealthProvider =
      options.redisHealth !== undefined
        ? { provide: REDIS_HEALTH, useValue: options.redisHealth }
        : {
            provide: REDIS_HEALTH,
            useFactory: (env: ApiEnv, appLogger: Logger): RedisHealthChecker =>
              createRedisHealthClient(env.REDIS_URL, appLogger),
            inject: [API_ENV, API_LOGGER],
          };

    const databaseProvider =
      options.database !== undefined
        ? { provide: DATABASE_SERVICE, useValue: options.database }
        : { provide: DATABASE_SERVICE, useClass: DatabaseService };

    const authVerifierProvider =
      options.authVerifier !== undefined
        ? { provide: AUTH_VERIFIER, useValue: options.authVerifier }
        : {
            provide: AUTH_VERIFIER,
            useFactory: (env: ApiEnv): AuthVerifier => createDefaultAuthVerifier(env),
            inject: [API_ENV],
          };

    return {
      module: AppModule,
      controllers: [
        HealthController,
        AuthController,
        TopicsController,
        MeController,
        MissionsController,
        MilestonesController,
        TasksController,
        PlannerController,
        FocusController,
      ],
      providers: [
        { provide: API_ENV, useValue: options.env },
        { provide: API_LOGGER, useValue: logger },
        databaseProvider,
        redisHealthProvider,
        authVerifierProvider,
        AuthService,
        MeService,
        MissionsService,
        FocusService,
        PlannerService,
        RedisHealthLifecycle,
        HttpExceptionFilter,
        { provide: APP_FILTER, useExisting: HttpExceptionFilter },
        { provide: APP_GUARD, useClass: AuthGuard },
      ],
      exports: [API_ENV, API_LOGGER, DATABASE_SERVICE, REDIS_HEALTH, AUTH_VERIFIER],
    };
  }
}
