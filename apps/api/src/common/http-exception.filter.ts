import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Inject,
} from '@nestjs/common';
import { type Logger, redactValue, sanitizeString } from '@studyos/config';
import { type ErrorEnvelope, ErrorEnvelopeSchema } from '@studyos/contracts';
import type { Request, Response } from 'express';
import { API_LOGGER } from '../config/tokens.js';
import { AppError, httpStatusToErrorCode, toWireErrorCode } from './app-error.js';
import { REQUEST_ID_HEADER, resolveRequestId } from './request-context.js';

const MAX_ERROR_MESSAGE_LENGTH = 500;
const GENERIC_SERVER_ERROR_MESSAGE = 'Internal server error';

function sanitizeMessage(raw: string, fallback: string): string {
  const cleaned = sanitizeString(raw).trim();
  if (cleaned.length === 0) {
    return fallback;
  }
  return cleaned.slice(0, MAX_ERROR_MESSAGE_LENGTH);
}

function sanitizeDetails(raw: Record<string, unknown>): Record<string, unknown> {
  const redacted = redactValue(raw);
  if (redacted !== null && typeof redacted === 'object' && !Array.isArray(redacted)) {
    return redacted as Record<string, unknown>;
  }
  return {};
}

function extractHttpExceptionMessage(exception: HttpException, status: number): string {
  if (status >= 500) {
    return GENERIC_SERVER_ERROR_MESSAGE;
  }
  const body = exception.getResponse();
  if (typeof body === 'string') {
    return sanitizeMessage(body, exception.message);
  }
  if (body !== null && typeof body === 'object') {
    const record = body as Record<string, unknown>;
    if (typeof record.message === 'string') {
      return sanitizeMessage(record.message, exception.message);
    }
    if (Array.isArray(record.message)) {
      const joined = record.message
        .filter((item): item is string => typeof item === 'string')
        .join('; ');
      return sanitizeMessage(joined, exception.message);
    }
  }
  return sanitizeMessage(exception.message, 'Request failed');
}

function classifyBodyParserError(
  exception: unknown,
): { status: number; code: 'PAYLOAD_TOO_LARGE' | 'BAD_REQUEST'; message: string } | null {
  if (exception === null || typeof exception !== 'object') {
    return null;
  }
  const record = exception as {
    type?: unknown;
    status?: unknown;
    statusCode?: unknown;
    name?: unknown;
  };
  const errType = typeof record.type === 'string' ? record.type : '';
  const errStatus =
    typeof record.status === 'number'
      ? record.status
      : typeof record.statusCode === 'number'
        ? record.statusCode
        : undefined;

  if (errType === 'entity.too.large' || errStatus === 413 || record.name === 'PayloadTooLargeError') {
    return {
      status: HttpStatus.PAYLOAD_TOO_LARGE,
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Request payload too large',
    };
  }

  if (
    errType === 'entity.parse.failed' ||
    (exception instanceof SyntaxError && errStatus === 400)
  ) {
    return {
      status: HttpStatus.BAD_REQUEST,
      code: 'BAD_REQUEST',
      message: 'Malformed JSON request body',
    };
  }

  if (
    errStatus === 400 &&
    (errType === 'charset.unsupported' ||
      errType === 'encoding.unsupported' ||
      errType === 'request.aborted')
  ) {
    return {
      status: HttpStatus.BAD_REQUEST,
      code: 'BAD_REQUEST',
      message: 'Invalid request body',
    };
  }

  return null;
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  public constructor(@Inject(API_LOGGER) private readonly logger: Logger) {}

  public catch(exception: unknown, host: ArgumentsHost): void {
    const httpCtx = host.switchToHttp();
    const req = httpCtx.getRequest<Request>();
    const res = httpCtx.getResponse<Response>();

    const requestId =
      typeof req.requestId === 'string' && req.requestId.length > 0
        ? req.requestId
        : resolveRequestId(req.headers['x-request-id']);

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let envelope: ErrorEnvelope;

    if (exception instanceof AppError) {
      status = exception.status;
      const wireCode = toWireErrorCode(exception.code);
      const safeMessage =
        status >= 500
          ? GENERIC_SERVER_ERROR_MESSAGE
          : sanitizeMessage(exception.message, 'Request failed');

      let safeDetails: Record<string, unknown> | undefined;
      if (exception.details !== undefined) {
        safeDetails = sanitizeDetails(exception.details);
      }
      if (exception.code === 'VALIDATION_ERROR') {
        safeDetails = {
          ...(safeDetails ?? {}),
          validationCode: 'VALIDATION_ERROR',
        };
      }
      if (exception.code === 'ACCOUNT_DISABLED') {
        safeDetails = {
          ...(safeDetails ?? {}),
          reason: 'ACCOUNT_DISABLED',
        };
      }

      envelope = ErrorEnvelopeSchema.parse({
        error: {
          code: wireCode,
          message: safeMessage,
          requestId,
          ...(safeDetails !== undefined ? { details: safeDetails } : {}),
        },
      });
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      envelope = ErrorEnvelopeSchema.parse({
        error: {
          code: httpStatusToErrorCode(status),
          message: extractHttpExceptionMessage(exception, status),
          requestId,
        },
      });
    } else {
      const parserError = classifyBodyParserError(exception);
      if (parserError !== null) {
        status = parserError.status;
        envelope = ErrorEnvelopeSchema.parse({
          error: {
            code: parserError.code,
            message: parserError.message,
            requestId,
          },
        });
      } else {
        const errorName = exception instanceof Error ? exception.name : typeof exception;
        this.logger.error('unhandled_http_exception', {
          requestId,
          status,
          errorName,
        });
        envelope = ErrorEnvelopeSchema.parse({
          error: {
            code: 'INTERNAL_ERROR',
            message: GENERIC_SERVER_ERROR_MESSAGE,
            requestId,
          },
        });
      }
    }

    if (status >= 500 && exception instanceof AppError) {
      this.logger.error('app_error_server_failure', {
        requestId,
        status,
        code: exception.code,
      });
    }

    if (!res.headersSent) {
      res.setHeader(REQUEST_ID_HEADER, requestId);
    }
    res.status(status).json(envelope);
  }
}
