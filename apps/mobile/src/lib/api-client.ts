import * as SecureStore from 'expo-secure-store';

declare const process: { env: Record<string, string | undefined> };

const TOKEN_KEY = 'studyos.access_token';
const CSRF_KEY = 'studyos.csrf_token';
const DEFAULT_API_URL = 'http://10.0.2.2:4000/api/v1';
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function getApiBaseUrl(): string {
  const raw = process.env.EXPO_PUBLIC_API_URL?.trim();
  return (raw && raw.length > 0 ? raw : DEFAULT_API_URL).replace(/\/+$/, '');
}

export async function getStoredToken(): Promise<string | null> {
  return SecureStore.getItemAsync(TOKEN_KEY);
}

export async function setStoredToken(token: string): Promise<void> {
  await SecureStore.setItemAsync(TOKEN_KEY, token);
}

export async function clearStoredToken(): Promise<void> {
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}

export async function getStoredCsrfToken(): Promise<string | null> {
  return SecureStore.getItemAsync(CSRF_KEY);
}

export async function setStoredCsrfToken(token: string): Promise<void> {
  await SecureStore.setItemAsync(CSRF_KEY, token);
}

export async function clearStoredCsrfToken(): Promise<void> {
  await SecureStore.deleteItemAsync(CSRF_KEY);
}

export async function clearSessionTokens(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(TOKEN_KEY),
    SecureStore.deleteItemAsync(CSRF_KEY),
  ]);
}

export function createIdempotencyKey(prefix = 'mob'): string {
  const rand = Math.random().toString(36).slice(2, 12);
  const stamp = Date.now().toString(36);
  return `${prefix}-${stamp}-${rand}`;
}

export class MobileApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'MobileApiError';
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  idempotencyKey?: string;
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  const [token, csrfToken] = await Promise.all([
    getStoredToken(),
    MUTATING_METHODS.has(method) ? getStoredCsrfToken() : Promise.resolve(null),
  ]);

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (csrfToken && MUTATING_METHODS.has(method)) headers['X-CSRF-Token'] = csrfToken;
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${getApiBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (res.status === 401) {
    await clearSessionTokens();
  }

  const text = await res.text();
  let payload: Record<string, unknown> | null = null;
  if (text.length > 0) {
    try {
      payload = JSON.parse(text) as Record<string, unknown>;
    } catch {
      payload = null;
    }
  }

  if (!res.ok) {
    const err = payload?.error as { code?: string; message?: string } | undefined;
    throw new MobileApiError(
      res.status,
      err?.code ?? 'REQUEST_FAILED',
      err?.message ?? `HTTP ${res.status}`,
    );
  }
  return payload as T;
}
