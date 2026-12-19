import { z } from 'zod';

export const NodeEnvSchema = z.enum(['development', 'test', 'staging', 'production']);
export type NodeEnv = z.infer<typeof NodeEnvSchema>;

export const AuthModeSchema = z.enum(['dev_fixture', 'oidc']);
export type AuthMode = z.infer<typeof AuthModeSchema>;

export const LogLevelSchema = z.enum(['debug', 'info', 'warn', 'error']);
export type LogLevel = z.infer<typeof LogLevelSchema>;

export type RawEnv = Record<string, string | undefined>;

const MIN_INTERNAL_SERVICE_TOKEN_LENGTH = 24;

function hasAllowedProtocol(value: string, protocols: readonly string[]): boolean {
  try {
    const parsed = new URL(value);
    return protocols.includes(parsed.protocol);
  } catch {
    return false;
  }
}

function createUrlSchema(protocols: readonly string[], label: string): z.ZodType<string> {
  return z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .refine((value) => hasAllowedProtocol(value, protocols), {
      message: `${label} must be a valid URL using one of: ${protocols.join(', ')}`,
    });
}

const booleanStringSchema = z.preprocess((val) => {
  if (typeof val === 'boolean') {
    return val;
  }
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    if (lower === 'true' || lower === '1') {
      return true;
    }
    if (lower === 'false' || lower === '0') {
      return false;
    }
  }
  return val;
}, z.boolean());

const portSchema = z.coerce.number().int().min(1).max(65535);
const postgresUrlSchema = createUrlSchema(['postgres:', 'postgresql:'], 'DATABASE_URL');
const redisUrlSchema = createUrlSchema(['redis:', 'rediss:'], 'REDIS_URL');
const s3EndpointSchema = createUrlSchema(['http:', 'https:'], 'S3_ENDPOINT');
const httpUrlSchema = (label: string): z.ZodType<string> =>
  createUrlSchema(['http:', 'https:'], label);
const wsUrlSchema = (label: string): z.ZodType<string> =>
  createUrlSchema(['ws:', 'wss:'], label);

const s3BucketSchema = z
  .string()
  .trim()
  .min(3, 'S3_BUCKET must be at least 3 characters')
  .max(63, 'S3_BUCKET must be at most 63 characters')
  .regex(/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/, 'S3_BUCKET must be a valid bucket name');

const corsOriginSchema = z
  .string()
  .trim()
  .min(1, 'CORS_ORIGIN is required')
  .refine(
    (value) => {
      const entries = value.split(',').map((entry) => entry.trim());
      if (entries.length === 0 || entries.some((entry) => entry.length === 0)) {
        return false;
      }
      return entries.every((entry) => entry === '*' || hasAllowedProtocol(entry, ['http:', 'https:']));
    },
    {
      message: 'CORS_ORIGIN must be an http(s) origin or comma-separated list of http(s) origins',
    },
  );

function isStrictEnvironment(nodeEnv: NodeEnv): boolean {
  return nodeEnv === 'staging' || nodeEnv === 'production';
}

function enforceServiceSecurityInvariants(
  data: {
    NODE_ENV: NodeEnv;
    AUTH_MODE: AuthMode;
    CORS_ORIGIN: string;
    INTERNAL_SERVICE_TOKEN?: string;
  },
  ctx: z.RefinementCtx,
): void {
  if (!isStrictEnvironment(data.NODE_ENV)) {
    return;
  }

  if (data.AUTH_MODE === 'dev_fixture') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['AUTH_MODE'],
      message: `AUTH_MODE=dev_fixture is forbidden when NODE_ENV=${data.NODE_ENV}`,
    });
  }

  const token = data.INTERNAL_SERVICE_TOKEN?.trim() ?? '';
  if (token.length < MIN_INTERNAL_SERVICE_TOKEN_LENGTH) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['INTERNAL_SERVICE_TOKEN'],
      message: `INTERNAL_SERVICE_TOKEN must be at least ${MIN_INTERNAL_SERVICE_TOKEN_LENGTH} characters when NODE_ENV=${data.NODE_ENV}`,
    });
  }

  const origins = data.CORS_ORIGIN.split(',').map((entry) => entry.trim());
  if (origins.includes('*')) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['CORS_ORIGIN'],
      message: `CORS_ORIGIN wildcard '*' is forbidden when NODE_ENV=${data.NODE_ENV}`,
    });
  }
}

const internalServiceTokenSchema = z
  .string()
  .min(1)
  .refine((value) => value === value.trim(), {
    message: 'INTERNAL_SERVICE_TOKEN must not contain leading or trailing whitespace',
  })
  .optional();

export const ApiEnvSchema = z
  .object({
    NODE_ENV: NodeEnvSchema.default('production'),
    PORT: portSchema.default(4000),
    HOST: z.string().trim().min(1).default('0.0.0.0'),
    LOG_LEVEL: LogLevelSchema.default('info'),
    AUTH_MODE: AuthModeSchema.default('oidc'),
    DATABASE_URL: postgresUrlSchema,
    REDIS_URL: redisUrlSchema,
    S3_ENDPOINT: s3EndpointSchema,
    S3_BUCKET: s3BucketSchema,
    S3_REGION: z.string().trim().min(1).default('us-east-1'),
    S3_ACCESS_KEY_ID: z.string().trim().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().trim().min(1).optional(),
    S3_FORCE_PATH_STYLE: booleanStringSchema.default(true),
    S3_PRESIGN_TTL_SECONDS: z.coerce.number().int().min(10).max(300).default(60),
    CORS_ORIGIN: corsOriginSchema,
    INTERNAL_SERVICE_TOKEN: internalServiceTokenSchema,
    AI_WORKER_URL: httpUrlSchema('AI_WORKER_URL').optional(),
    OIDC_ISSUER: httpUrlSchema('OIDC_ISSUER').optional(),
    OIDC_AUDIENCE: z.string().trim().min(1).optional(),
    OIDC_JWKS_URI: httpUrlSchema('OIDC_JWKS_URI').optional(),
    SESSION_COOKIE_NAME: z.string().trim().min(1).default('studyos_session'),
    CSRF_COOKIE_NAME: z.string().trim().min(1).default('studyos_csrf'),
    WS_HEARTBEAT_SECONDS: z.coerce.number().int().min(5).max(120).default(25),
    PRESENCE_TTL_SECONDS: z.coerce.number().int().min(15).max(300).default(60),
  })
  .superRefine(enforceServiceSecurityInvariants);

export type ApiEnv = z.infer<typeof ApiEnvSchema>;

export const JobRunnerEnvSchema = z
  .object({
    NODE_ENV: NodeEnvSchema.default('production'),
    LOG_LEVEL: LogLevelSchema.default('info'),
    AUTH_MODE: AuthModeSchema.default('oidc'),
    DATABASE_URL: postgresUrlSchema,
    REDIS_URL: redisUrlSchema,
    S3_ENDPOINT: s3EndpointSchema,
    S3_BUCKET: s3BucketSchema,
    S3_REGION: z.string().trim().min(1).default('us-east-1'),
    S3_ACCESS_KEY_ID: z.string().trim().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().trim().min(1).optional(),
    S3_FORCE_PATH_STYLE: booleanStringSchema.default(true),
    CORS_ORIGIN: corsOriginSchema,
    INTERNAL_SERVICE_TOKEN: internalServiceTokenSchema,
    AI_WORKER_URL: httpUrlSchema('AI_WORKER_URL').optional(),
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(2),
    OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(100).max(60000).default(1000),
    JOB_LEASE_SECONDS: z.coerce.number().int().min(10).max(600).default(60),
    JOB_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  })
  .superRefine(enforceServiceSecurityInvariants);

export type JobRunnerEnv = z.infer<typeof JobRunnerEnvSchema>;

export const WebEnvSchema = z
  .object({
    NODE_ENV: NodeEnvSchema.default('production'),
    NEXT_PUBLIC_API_URL: httpUrlSchema('NEXT_PUBLIC_API_URL'),
    NEXT_PUBLIC_WS_URL: wsUrlSchema('NEXT_PUBLIC_WS_URL').optional(),
    NEXT_PUBLIC_APP_URL: httpUrlSchema('NEXT_PUBLIC_APP_URL').optional(),
    NEXT_PUBLIC_AUTH_MODE: AuthModeSchema.default('oidc'),
  })
  .superRefine((data, ctx) => {
    if (isStrictEnvironment(data.NODE_ENV) && data.NEXT_PUBLIC_AUTH_MODE === 'dev_fixture') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['NEXT_PUBLIC_AUTH_MODE'],
        message: `NEXT_PUBLIC_AUTH_MODE=dev_fixture is forbidden when NODE_ENV=${data.NODE_ENV}`,
      });
    }
  });

export type WebEnv = z.infer<typeof WebEnvSchema>;

export interface EnvIssueSummary {
  path: string;
  message: string;
}

export class EnvValidationError extends Error {
  public readonly scope: string;
  public readonly issues: readonly EnvIssueSummary[];

  public constructor(scope: string, error: z.ZodError) {
    const issues = error.issues.map((issue) => ({
      path: issue.path.length > 0 ? issue.path.join('.') : '<root>',
      message: issue.message,
    }));
    const formatted = issues.map((issue) => `  - ${issue.path}: ${issue.message}`).join('\n');
    super(`Invalid ${scope} environment configuration:\n${formatted}`);
    this.name = 'EnvValidationError';
    this.scope = scope;
    this.issues = issues;
  }
}

function parseWithSchema<S extends z.ZodTypeAny>(scope: string, schema: S, raw: RawEnv): z.output<S> {
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new EnvValidationError(scope, result.error);
  }
  return result.data;
}

export function parseApiEnv(raw: RawEnv = process.env): ApiEnv {
  return parseWithSchema('api', ApiEnvSchema, raw);
}

export function parseJobRunnerEnv(raw: RawEnv = process.env): JobRunnerEnv {
  return parseWithSchema('job-runner', JobRunnerEnvSchema, raw);
}

export function parseWebEnv(raw: RawEnv = process.env): WebEnv {
  return parseWithSchema('web', WebEnvSchema, raw);
}
