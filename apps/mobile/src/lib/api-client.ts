import * as SecureStore from "expo-secure-store";

declare const process: { env: Record<string, string | undefined> };

const TOKEN_KEY = "studyos.access_token";
const DEFAULT_API_URL = "http://10.0.2.2:4000/api/v1";

export function getApiBaseUrl(): string {
  const raw = process.env.EXPO_PUBLIC_API_URL?.trim();
  return (raw && raw.length > 0 ? raw : DEFAULT_API_URL).replace(/\/+$/, "");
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

export const clearSessionTokens = clearStoredToken;

export class MobileApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "MobileApiError";
  }
}

export async function apiRequest<T>(
  path: string,
  options: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown; idempotencyKey?: string } = {},
): Promise<T> {
  const method = options.method ?? "GET";
  const token = await getStoredToken();
  const headers: Record<string, string> = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  const res = await fetch(`${getApiBaseUrl()}${path.startsWith("/") ? path : `/${path}`}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (res.status === 401) {
    await clearStoredToken();
  }

  const text = await res.text();
  const payload = text.length > 0 ? (JSON.parse(text) as Record<string, unknown>) : null;
  if (!res.ok) {
    const err = payload?.error as { code?: string; message?: string } | undefined;
    throw new MobileApiError(res.status, err?.code ?? "REQUEST_FAILED", err?.message ?? `HTTP ${res.status}`);
  }
  return payload as T;
}
