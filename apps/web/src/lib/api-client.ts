import { ErrorEnvelopeSchema, type ErrorCode } from '@studyos/contracts';
import type { z } from 'zod';

export const DEFAULT_API_BASE_URL = 'http://localhost:3001';
export const CSRF_COOKIE_NAME = 'studyos_csrf';
export const CSRF_HEADER_NAME = 'X-CSRF-Token';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export type ApiErrorCode = ErrorCode | 'NETWORK_ERROR' | 'INVALID_RESPONSE';

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly requestId: string;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    requestId: string,
    details?: Record<string, unknown>,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }
}

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  const raw = configured && configured.length > 0 ? configured : DEFAULT_API_BASE_URL;
  return raw.replace(/\/+$/, '');
}

export function readCsrfTokenFromCookie(cookieSource?: string): string | undefined {
  const rawCookie =
    cookieSource ?? (typeof document !== 'undefined' ? document.cookie : undefined);
  if (!rawCookie) {
    return undefined;
  }

  const prefix = `${CSRF_COOKIE_NAME}=`;
  const parts = rawCookie.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      const value = trimmed.slice(prefix.length);
      if (value.length === 0) {
        return undefined;
      }
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }

  return undefined;
}

function isMutatingMethod(method: string): boolean {
  return MUTATING_METHODS.has(method.toUpperCase());
}

function isRawBodyInit(value: unknown): value is BodyInit {
  return (
    typeof value === 'string' ||
    value instanceof FormData ||
    value instanceof Blob ||
    value instanceof URLSearchParams ||
    value instanceof ArrayBuffer ||
    ArrayBuffer.isView(value)
  );
}

function mapStatusToErrorCode(status: number): ErrorCode {
  switch (status) {
    case 400:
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
      return 'INTERNAL_ERROR';
  }
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

export interface ApiFetchOptions<T> extends Omit<RequestInit, 'body' | 'credentials'> {
  schema: z.ZodType<T>;
  body?: unknown;
  csrfToken?: string;
  baseUrl?: string;
}

export async function apiFetch<T>(
  path: string,
  options: ApiFetchOptions<T>,
): Promise<T> {
  const {
    schema,
    body,
    csrfToken,
    baseUrl,
    headers: rawHeaders,
    method: rawMethod = 'GET',
    ...rest
  } = options;

  const method = rawMethod.toUpperCase();
  const resolvedBase = (baseUrl?.trim() || getApiBaseUrl()).replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${resolvedBase}${normalizedPath}`;

  const headers = new Headers(rawHeaders);
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }

  let serializedBody: BodyInit | undefined;
  if (body !== undefined) {
    if (isRawBodyInit(body)) {
      serializedBody = body;
    } else {
      serializedBody = JSON.stringify(body);
      if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
    }
  }

  if (isMutatingMethod(method) && !headers.has(CSRF_HEADER_NAME)) {
    const resolvedCsrf = csrfToken ?? readCsrfTokenFromCookie();
    if (resolvedCsrf) {
      headers.set(CSRF_HEADER_NAME, resolvedCsrf);
    }
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...rest,
      method,
      headers,
      body: serializedBody,
      credentials: 'include',
    });
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    const message =
      error instanceof Error && error.message.length > 0
        ? error.message
        : 'Network request failed';
    throw new ApiError(0, 'NETWORK_ERROR', message, 'client', undefined, {
      cause: error,
    });
  }

  const headerRequestId = response.headers.get('x-request-id') ?? 'unknown';

  let parsedBody: unknown = undefined;
  let hasBody = false;
  let isJson = false;

  if (response.status !== 204 && response.status !== 205) {
    const text = await response.text();
    if (text.length > 0) {
      hasBody = true;
      try {
        parsedBody = JSON.parse(text);
        isJson = true;
      } catch {
        isJson = false;
      }
    }
  }

  if (!response.ok) {
    if (isJson) {
      const envelope = ErrorEnvelopeSchema.safeParse(parsedBody);
      if (envelope.success) {
        throw new ApiError(
          response.status,
          envelope.data.error.code,
          envelope.data.error.message,
          envelope.data.error.requestId,
          envelope.data.error.details,
        );
      }
    }

    const fallbackMessage = `HTTP ${response.status}: ${response.statusText || 'Request failed'}`;
    throw new ApiError(
      response.status,
      mapStatusToErrorCode(response.status),
      fallbackMessage,
      headerRequestId,
    );
  }

  if (hasBody && !isJson) {
    throw new ApiError(
      response.status,
      'INVALID_RESPONSE',
      'Expected a JSON response from the API',
      headerRequestId,
    );
  }

  const validated = schema.safeParse(parsedBody);
  if (!validated.success) {
    throw new ApiError(
      response.status,
      'INVALID_RESPONSE',
      'API response did not match the expected contract',
      headerRequestId,
      { issues: validated.error.issues },
    );
  }

  return validated.data;
}
