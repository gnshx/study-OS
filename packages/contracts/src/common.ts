import { z } from './zod.js';

export const UuidSchema = z.string().uuid().openapi({ format: 'uuid' });
export type Uuid = z.infer<typeof UuidSchema>;

export const IsoDateTimeSchema = z
  .string()
  .datetime({ offset: true })
  .openapi({ format: 'date-time', example: '2026-12-19T09:00:00Z' });
export type IsoDateTime = z.infer<typeof IsoDateTimeSchema>;

export const ScopeSchema = z.enum(['personal', 'space']).openapi('Scope');
export type Scope = z.infer<typeof ScopeSchema>;

export const FocusScopeSchema = z.enum(['personal', 'space', 'mission']).openapi('FocusScope');
export type FocusScope = z.infer<typeof FocusScopeSchema>;

export const HttpUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine(
    (value) => {
      try {
        const parsed = new URL(value);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return false;
        }
        return parsed.username === '' && parsed.password === '';
      } catch {
        return false;
      }
    },
    { message: 'URL must use http or https scheme without embedded credentials' },
  )
  .openapi({ format: 'uri', example: 'https://example.edu/notes/lecture-1' });
export type HttpUrl = z.infer<typeof HttpUrlSchema>;

export const ErrorCodeSchema = z
  .enum([
    'BAD_REQUEST',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'NOT_FOUND',
    'CONFLICT',
    'VERSION_CONFLICT',
    'PAYLOAD_TOO_LARGE',
    'INVALID_STATE',
    'SCOPE_MISMATCH',
    'RATE_LIMITED',
    'QUOTA_EXCEEDED',
    'SERVICE_UNAVAILABLE',
    'INTERNAL_ERROR',
    'CSRF_INVALID',
    'IDEMPOTENCY_CONFLICT',
  ])
  .openapi('ErrorCode');
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ErrorEnvelopeSchema = z
  .object({
    error: z
      .object({
        code: ErrorCodeSchema,
        message: z.string().min(1).max(500),
        requestId: z.string().min(1).max(128),
        details: z.record(z.string(), z.unknown()).optional(),
      })
      .strict(),
  })
  .strict()
  .openapi('ErrorEnvelope');
export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;

export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 100;

export const PaginationQuerySchema = z
  .object({
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_PAGE_LIMIT)
      .default(DEFAULT_PAGE_LIMIT),
  })
  .openapi('PaginationQuery');
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

export function createPaginatedResponseSchema<T extends z.ZodTypeAny>(itemSchema: T) {
  return z
    .object({
      data: z.array(itemSchema),
      nextCursor: z.string().min(1).nullable(),
    })
    .strict();
}

export const IdempotencyKeySchema = z
  .string()
  .trim()
  .min(8)
  .max(128)
  .regex(/^[A-Za-z0-9._:-]+$/, 'Idempotency-Key contains invalid characters')
  .openapi('IdempotencyKey');
export type IdempotencyKey = z.infer<typeof IdempotencyKeySchema>;

export const HealthResponseSchema = z
  .object({
    status: z.enum(['ok', 'degraded']),
    service: z.string().min(1),
    version: z.string().min(1),
    timestamp: IsoDateTimeSchema,
    checks: z.record(z.string(), z.enum(['ok', 'error', 'skipped'])).optional(),
  })
  .strict()
  .openapi('HealthResponse');
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
