import { randomUUID } from 'node:crypto';
import type { Logger } from '@studyos/config';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

export const REQUEST_ID_HEADER = 'X-Request-Id';
export const REQUEST_ID_REGEX = /^[a-zA-Z0-9._-]{8,64}$/;

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
    }
  }
}

export function resolveRequestId(rawHeader: string | string[] | undefined): string {
  if (typeof rawHeader === 'string') {
    const trimmed = rawHeader.trim();
    if (REQUEST_ID_REGEX.test(trimmed)) {
      return trimmed;
    }
  }
  return randomUUID();
}

export function extractPathWithoutQuery(req: Pick<Request, 'path' | 'originalUrl'>): string {
  if (typeof req.path === 'string' && req.path.length > 0) {
    return req.path;
  }
  const rawUrl = typeof req.originalUrl === 'string' ? req.originalUrl : '/';
  const queryIndex = rawUrl.indexOf('?');
  const hashIndex = rawUrl.indexOf('#');
  let cutIndex = rawUrl.length;
  if (queryIndex !== -1 && queryIndex < cutIndex) {
    cutIndex = queryIndex;
  }
  if (hashIndex !== -1 && hashIndex < cutIndex) {
    cutIndex = hashIndex;
  }
  return rawUrl.slice(0, cutIndex) || '/';
}

export function createRequestContextMiddleware(logger: Logger): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const requestId = resolveRequestId(req.headers['x-request-id']);
    req.requestId = requestId;
    res.setHeader(REQUEST_ID_HEADER, requestId);

    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
      logger.info('http_request_completed', {
        requestId,
        method: req.method,
        path: extractPathWithoutQuery(req),
        status: res.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
      });
    });

    next();
  };
}
