import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { AppError } from '../common/app-error.js';

export const DEFAULT_CSRF_COOKIE_NAME = 'studyos_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';
export const MUTATING_HTTP_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const MAX_CSRF_TOKEN_LENGTH = 256;

export function isMutatingMethod(method: string): boolean {
  return MUTATING_HTTP_METHODS.has(method.toUpperCase());
}

export function verifyCsrfDoubleSubmit(cookieValue: unknown, headerValue: unknown): boolean {
  if (typeof cookieValue !== 'string' || typeof headerValue !== 'string') {
    return false;
  }
  const cookieToken = cookieValue.trim();
  const headerToken = headerValue.trim();

  if (
    cookieToken.length === 0 ||
    cookieToken.length > MAX_CSRF_TOKEN_LENGTH ||
    headerToken.length === 0 ||
    headerToken.length > MAX_CSRF_TOKEN_LENGTH
  ) {
    return false;
  }

  const cookieBuf = Buffer.from(cookieToken, 'utf8');
  const headerBuf = Buffer.from(headerToken, 'utf8');
  if (cookieBuf.length !== headerBuf.length) {
    return false;
  }
  return timingSafeEqual(cookieBuf, headerBuf);
}

export function assertValidCsrf(
  req: Pick<Request, 'method' | 'cookies' | 'headers'>,
  csrfCookieName: string = DEFAULT_CSRF_COOKIE_NAME,
): void {
  if (!isMutatingMethod(req.method)) {
    return;
  }

  const cookies = req.cookies as Record<string, unknown> | undefined;
  const cookieToken = cookies?.[csrfCookieName];
  const headerToken = req.headers[CSRF_HEADER_NAME];

  if (!verifyCsrfDoubleSubmit(cookieToken, headerToken)) {
    throw new AppError(403, 'CSRF_INVALID', 'Invalid or missing CSRF token');
  }
}
