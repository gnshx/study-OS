import type { PipeTransform } from '@nestjs/common';
import type { ZodType, ZodTypeDef } from 'zod';
import { AppError } from './app-error.js';

export interface ValidationIssueSummary {
  path: string;
  code: string;
  message: string;
}

export class ZodValidationPipe<TOutput = unknown> implements PipeTransform<unknown, TOutput> {
  public constructor(private readonly schema: ZodType<TOutput, ZodTypeDef, unknown>) {}

  public transform(value: unknown): TOutput {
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
