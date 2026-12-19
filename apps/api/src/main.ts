import 'reflect-metadata';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { type ApiEnv, createLogger, type Logger, parseApiEnv } from '@studyos/config';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { AiWorkerClientLike } from './ai/ai-worker-client.js';
import { AppModule } from './app.module.js';
import type { AuthVerifier } from './auth/auth-verifier.interface.js';
import { createRateLimitMiddleware } from './common/rate-limiter.js';
import { createRequestContextMiddleware } from './common/request-context.js';
import { GLOBAL_API_PREFIX, type RedisHealthChecker } from './config/tokens.js';
import type { DatabaseService } from './database/database.service.js';
import type { Server as HttpServer } from 'node:http';
import type { StorageAdapter } from './library/storage.service.js';
import { WsGatewayService } from './realtime/ws-gateway.js';

export interface CreateAppOptions {
  env?: ApiEnv;
  logger?: Logger;
  database?: DatabaseService;
  redisHealth?: RedisHealthChecker;
  authVerifier?: AuthVerifier;
  storageService?: StorageAdapter;
  aiWorkerClient?: AiWorkerClientLike;
  disableRateLimit?: boolean;
}

export function parseCorsOrigins(rawCorsOrigin: string): string[] {
  const origins = rawCorsOrigin
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (origins.length === 0) {
    throw new Error('CORS_ORIGIN must specify at least one explicit origin');
  }
  if (origins.includes('*')) {
    throw new Error("CORS_ORIGIN wildcard '*' is not allowed when credentials are enabled");
  }
  return origins;
}

export async function createApp(options: CreateAppOptions = {}): Promise<INestApplication> {
  const env = options.env ?? parseApiEnv(process.env);
  const allowedOrigins = new Set(parseCorsOrigins(env.CORS_ORIGIN));
  const logger = options.logger ?? createLogger('api', { level: env.LOG_LEVEL });

  const app = await NestFactory.create(
    AppModule.register({
      env,
      logger,
      database: options.database,
      redisHealth: options.redisHealth,
      authVerifier: options.authVerifier,
      storageService: options.storageService,
      aiWorkerClient: options.aiWorkerClient,
    }),
    {
      logger: false,
      cors: false,
    },
  );

  app.setGlobalPrefix(GLOBAL_API_PREFIX);
  app.use(helmet());
  app.use(cookieParser());
  app.use(createRequestContextMiddleware(logger));

  const rateLimitHandle =
    options.disableRateLimit === true
      ? null
      : createRateLimitMiddleware({
          sessionCookieName: env.SESSION_COOKIE_NAME,
        });
  if (rateLimitHandle !== null) {
    app.use(rateLimitHandle.middleware);
  }

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (origin === undefined || allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-CSRF-Token',
      'X-Request-Id',
      'Idempotency-Key',
    ],
    exposedHeaders: ['X-Request-Id'],
  });

  app.enableShutdownHooks();
  const httpServer = app.getHttpServer() as HttpServer;
  if (rateLimitHandle !== null) {
    httpServer.on('close', () => {
      rateLimitHandle.limiter.dispose();
    });
  }
  const wsGateway = app.get(WsGatewayService);
  wsGateway.attachToServer(httpServer);

  return app;
}

async function bootstrap(): Promise<void> {
  const env = parseApiEnv(process.env);
  const logger = createLogger('api', { level: env.LOG_LEVEL });
  const app = await createApp({ env, logger });
  await app.listen(env.PORT, env.HOST);

  logger.info('api_started', {
    host: env.HOST,
    port: env.PORT,
    nodeEnv: env.NODE_ENV,
    authMode: env.AUTH_MODE,
    prefix: `/${GLOBAL_API_PREFIX}`,
  });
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
    const logger = createLogger('api', { level: 'error' });
    logger.error('api_bootstrap_failed', {
      errorName: error instanceof Error ? error.name : typeof error,
      message: error instanceof Error ? error.message : 'Unknown bootstrap failure',
    });
    process.exitCode = 1;
  });
}
