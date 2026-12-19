import { ErrorEnvelopeSchema, type ErrorCode } from '@studyos/contracts';
import type { z } from 'zod';

export const DEFAULT_API_BASE_URL = 'http://localhost:4000';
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

let unauthorizedHandler: (() => void) | undefined;

export function registerUnauthorizedHandler(handler: (() => void) | undefined): void {
  unauthorizedHandler = handler;
}

function parseValidatedApiUrl(rawUrl: string, label: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`${label} must be a valid absolute URL.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${label} must use http: or https:.`);
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error(`${label} must not contain embedded credentials.`);
  }
  if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') {
    throw new Error(`${label} must use https: in production.`);
  }
  return parsed;
}

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (!configured) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('NEXT_PUBLIC_API_URL must be configured with https:// in production.');
    }
    return DEFAULT_API_BASE_URL;
  }
  const parsed = parseValidatedApiUrl(configured, 'NEXT_PUBLIC_API_URL');
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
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

export interface ApiFetchOptions<T, TInput = T>
  extends Omit<RequestInit, 'body' | 'credentials'> {
  schema: z.ZodType<T, z.ZodTypeDef, TInput>;
  body?: unknown;
  csrfToken?: string;
  baseUrl?: string;
}

export async function apiFetch<T, TInput = T>(
  path: string,
  options: ApiFetchOptions<T, TInput>,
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
  const defaultBase = getApiBaseUrl();
  let resolvedBase = defaultBase;
  if (baseUrl !== undefined && baseUrl.trim().length > 0) {
    const defaultOrigin = new URL(defaultBase).origin;
    let overrideParsed: URL;
    try {
      overrideParsed = parseValidatedApiUrl(baseUrl.trim(), 'baseUrl');
    } catch (error) {
      throw new ApiError(
        400,
        'BAD_REQUEST',
        error instanceof Error ? error.message : 'Invalid baseUrl override',
        'client',
      );
    }
    if (overrideParsed.origin !== defaultOrigin) {
      throw new ApiError(
        400,
        'BAD_REQUEST',
        'Cross-origin baseUrl override is not allowed',
        'client',
      );
    }
    resolvedBase = `${overrideParsed.origin}${overrideParsed.pathname.replace(/\/+$/, '')}`;
  }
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
    if (response.status === 401) {
      unauthorizedHandler?.();
    }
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
