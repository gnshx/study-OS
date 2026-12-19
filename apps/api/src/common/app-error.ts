import type { ErrorCode } from '@studyos/contracts';

export type AppErrorCode = ErrorCode | 'VALIDATION_ERROR' | 'ACCOUNT_DISABLED';

export class AppError extends Error {
  public readonly status: number;
  public readonly code: AppErrorCode;
  public readonly details?: Record<string, unknown>;

  public constructor(
    status: number,
    code: AppErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function toWireErrorCode(code: AppErrorCode): ErrorCode {
  if (code === 'VALIDATION_ERROR') {
    return 'BAD_REQUEST';
  }
  if (code === 'ACCOUNT_DISABLED') {
    return 'FORBIDDEN';
  }
  return code;
}

export function httpStatusToErrorCode(status: number): ErrorCode {
  switch (status) {
    case 400:
    case 422:
      return 'BAD_REQUEST';
    case 401:
      return 'UNAUTHORIZED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 413:
      return 'PAYLOAD_TOO_LARGE';
    case 429:
      return 'RATE_LIMITED';
    case 503:
      return 'SERVICE_UNAVAILABLE';
    default:
      return status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST';
  }
}
