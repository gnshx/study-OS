import type { PipeTransform } from '@nestjs/common';
import type { ZodType, ZodTypeDef } from 'zod';
import { AppError } from './app-error.js';

export interface ValidationIssueSummary {
  path: string;
  code: string;
  message: string;
}

const MAX_INSPECTION_DEPTH = 32;

function assertNoNullBytes(value: unknown, seen: WeakSet<object>, depth: number): void {
  if (typeof value === 'string') {
    if (value.includes('\u0000')) {
      throw new AppError(400, 'BAD_REQUEST', 'Null bytes are not allowed');
    }
    return;
  }
  if (value === null || typeof value !== 'object') {
    return;
  }
  if (value instanceof Date || value instanceof Buffer || value instanceof Uint8Array) {
    return;
  }
  if (depth >= MAX_INSPECTION_DEPTH) {
    throw new AppError(400, 'BAD_REQUEST', 'Request payload nesting is too deep');
  }
  if (seen.has(value)) {
    return;
  }
  seen.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      assertNoNullBytes(item, seen, depth + 1);
    }
    return;
  }

  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (key.includes('\u0000')) {
      throw new AppError(400, 'BAD_REQUEST', 'Null bytes are not allowed');
    }
    assertNoNullBytes(entry, seen, depth + 1);
  }
}

export class ZodValidationPipe<TOutput = unknown> implements PipeTransform<unknown, TOutput> {
  public constructor(private readonly schema: ZodType<TOutput, ZodTypeDef, unknown>) {}

  public transform(value: unknown): TOutput {
    assertNoNullBytes(value, new WeakSet<object>(), 0);

    const result = this.schema.safeParse(value);
    if (result.success) {
      return result.data;
    }

    const issues: ValidationIssueSummary[] = result.error.issues.map((issue) => ({
      path: issue.path.length > 0 ? issue.path.join('.') : '<root>',
      code: issue.code,
      message: issue.message.slice(0, 200),
    }));

    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', { issues });
  }
}
