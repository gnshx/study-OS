import { HealthResponseSchema, z } from '@studyos/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  CSRF_HEADER_NAME,
  apiFetch,
  readCsrfTokenFromCookie,
} from '@/lib/api-client';

function getCapturedRequest(
  fetchMock: ReturnType<typeof vi.fn>,
): { url: string; init: RequestInit } {
  const firstCall = fetchMock.mock.calls[0];
  if (!firstCall) {
    throw new Error('Expected fetch to have been called');
  }
  const url = String(firstCall[0]);
  const init = (firstCall[1] ?? {}) as RequestInit;
  return { url, init };
}

describe('readCsrfTokenFromCookie', () => {
  it('reads exact studyos_csrf cookie and decodes URI components', () => {
    const cookie =
      'other_studyos_csrf=wrong; session=abc; studyos_csrf=token%2F123%3D; theme=dark';
    expect(readCsrfTokenFromCookie(cookie)).toBe('token/123=');
  });

  it('returns undefined when cookie is missing or empty', () => {
    expect(readCsrfTokenFromCookie('session=abc')).toBeUndefined();
    expect(readCsrfTokenFromCookie('studyos_csrf=')).toBeUndefined();
    expect(readCsrfTokenFromCookie('')).toBeUndefined();
  });
});

describe('apiFetch', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('always sends credentials: include and validates a valid JSON response', async () => {
    const payload = {
      status: 'ok' as const,
      service: 'studyos-api',
      version: '0.1.0',
      timestamp: '2026-12-19T09:00:00Z',
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await apiFetch('/api/v1/health', {
      baseUrl: 'http://localhost:4000/',
      schema: HealthResponseSchema,
    });

    expect(result).toEqual(payload);
    const { url, init } = getCapturedRequest(fetchMock);
    expect(url).toBe('http://localhost:4000/api/v1/health');
    expect(init.credentials).toBe('include');
    expect(init.method).toBe('GET');
  });

  it('rejects cross-origin baseUrl overrides', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      apiFetch('/api/v1/health', {
        baseUrl: 'https://attacker.example.test/',
        schema: HealthResponseSchema,
      }),
    ).rejects.toMatchObject({
      status: 400,
      code: 'BAD_REQUEST',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['GET', 'HEAD', 'OPTIONS'])(
    'does not attach X-CSRF-Token on safe method %s',
    async (method) => {
      vi.stubGlobal('document', { cookie: 'studyos_csrf=cookie-token' });
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      vi.stubGlobal('fetch', fetchMock);

      await apiFetch('/api/v1/check', {
        method,
        csrfToken: 'explicit-token',
        schema: z.object({ ok: z.boolean() }),
      });

      const { init } = getCapturedRequest(fetchMock);
      const headers = new Headers(init.headers);
      expect(headers.get(CSRF_HEADER_NAME)).toBeNull();
      expect(init.credentials).toBe('include');
    },
  );

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'attaches explicit X-CSRF-Token on mutating method %s',
    async (method) => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      vi.stubGlobal('fetch', fetchMock);

      await apiFetch('/api/v1/items', {
        method,
        body: { title: 'Notes' },
        csrfToken: 'explicit-csrf-token',
        schema: z.object({ ok: z.boolean() }),
      });

      const { init } = getCapturedRequest(fetchMock);
      const headers = new Headers(init.headers);
      expect(headers.get(CSRF_HEADER_NAME)).toBe('explicit-csrf-token');
      expect(headers.get('Content-Type')).toBe('application/json');
      expect(init.credentials).toBe('include');
      expect(init.body).toBe(JSON.stringify({ title: 'Notes' }));
    },
  );

  it('reads X-CSRF-Token from studyos_csrf cookie on mutating requests when not passed', async () => {
    vi.stubGlobal('document', { cookie: 'studyos_csrf=browser-csrf-42' });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await apiFetch('/api/v1/items', {
      method: 'POST',
      body: { title: 'Chapter 1' },
      schema: z.object({ ok: z.boolean() }),
    });

    const { init } = getCapturedRequest(fetchMock);
    const headers = new Headers(init.headers);
    expect(headers.get(CSRF_HEADER_NAME)).toBe('browser-csrf-42');
  });

  it('maps ErrorEnvelope responses into typed ApiError', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 'CSRF_INVALID',
            message: 'CSRF token missing or invalid',
            requestId: 'req-12345',
            details: { header: 'X-CSRF-Token' },
          },
        }),
        {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    let caught: unknown;
    try {
      await apiFetch('/api/v1/items', {
        method: 'POST',
        schema: z.object({ ok: z.boolean() }),
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    const apiErr = caught as ApiError;
    expect(apiErr.status).toBe(403);
    expect(apiErr.code).toBe('CSRF_INVALID');
    expect(apiErr.message).toBe('CSRF token missing or invalid');
    expect(apiErr.requestId).toBe('req-12345');
    expect(apiErr.details).toEqual({ header: 'X-CSRF-Token' });
  });

  it('handles non-JSON error responses safely without leaking raw HTML', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('<html><body>Bad Gateway</body></html>', {
        status: 502,
        statusText: 'Bad Gateway',
        headers: {
          'Content-Type': 'text/html',
          'x-request-id': 'edge-99',
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    let caught: unknown;
    try {
      await apiFetch('/api/v1/health', { schema: HealthResponseSchema });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    const apiErr = caught as ApiError;
    expect(apiErr.status).toBe(502);
    expect(apiErr.code).toBe('INTERNAL_ERROR');
    expect(apiErr.message).toBe('HTTP 502: Bad Gateway');
    expect(apiErr.requestId).toBe('edge-99');
  });

  it('wraps network errors in ApiError with status 0 and NETWORK_ERROR', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchMock);

    let caught: unknown;
    try {
      await apiFetch('/api/v1/health', { schema: HealthResponseSchema });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    const apiErr = caught as ApiError;
    expect(apiErr.status).toBe(0);
    expect(apiErr.code).toBe('NETWORK_ERROR');
    expect(apiErr.message).toBe('Failed to fetch');
    expect(apiErr.requestId).toBe('client');
  });

  it('throws ApiError with INVALID_RESPONSE on Zod validation mismatch', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ status: 'ok', service: 'api' }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-bad-shape',
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    let caught: unknown;
    try {
      await apiFetch('/api/v1/health', { schema: HealthResponseSchema });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    const apiErr = caught as ApiError;
    expect(apiErr.status).toBe(200);
    expect(apiErr.code).toBe('INVALID_RESPONSE');
    expect(apiErr.requestId).toBe('req-bad-shape');
    expect(apiErr.details).toHaveProperty('issues');
  });
});
