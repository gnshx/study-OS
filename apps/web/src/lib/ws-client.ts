'use client';

import { WsEventSchema, type WsEvent, type WsEventScope } from '@studyos/contracts';
import { useEffect, useRef, useState } from 'react';
import { getApiBaseUrl } from './api-client';

export const WS_PATH = '/ws/v1';
export const WS_BASE_RECONNECT_MS = 1000;
export const WS_MAX_RECONNECT_MS = 30_000;

export type WsConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

/**
 * Builds the WebSocket endpoint URL from the API base URL.
 * Converts `http:` -> `ws:` and `https:` -> `wss:`, and strictly omits query
 * parameters so authentication tokens are never placed in the URL.
 */
export function buildWsUrl(apiBaseUrl?: string): string {
  const raw = (apiBaseUrl?.trim() || getApiBaseUrl()).replace(/\/+$/, '');
  try {
    const parsed = new URL(raw);
    const protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    const basePath = parsed.pathname.replace(/\/+$/, '');
    return `${protocol}//${parsed.host}${basePath}${WS_PATH}`;
  } catch {
    const stripped = (raw.split('?')[0] ?? raw).split('#')[0] ?? raw;
    const normalized = stripped.replace(/\/+$/, '');
    if (normalized.startsWith('https://')) {
      return `wss://${normalized.slice('https://'.length)}${WS_PATH}`;
    }
    if (normalized.startsWith('http://')) {
      return `ws://${normalized.slice('http://'.length)}${WS_PATH}`;
    }
    if (normalized.startsWith('wss://') || normalized.startsWith('ws://')) {
      return `${normalized}${WS_PATH}`;
    }
    return `ws://${normalized}${WS_PATH}`;
  }
}

/**
 * Computes capped exponential backoff delay for WebSocket reconnection.
 */
export function computeReconnectDelayMs(
  attempt: number,
  baseMs = WS_BASE_RECONNECT_MS,
  maxMs = WS_MAX_RECONNECT_MS,
): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  return Math.min(maxMs, baseMs * 2 ** safeAttempt);
}

export interface UseWsSubscriptionOptions {
  scopes: readonly WsEventScope[];
  enabled?: boolean;
  onEvent?: (event: WsEvent) => void;
  onReconnect?: () => void;
}

/**
 * Resilient WebSocket hook using cookie-based authentication.
 * Subscribes to authorized scopes, validates incoming envelopes with Zod,
 * reconnects with exponential backoff, and triggers `onReconnect` so callers
 * refetch authoritative state via HTTP to heal any sequence gaps.
 */
export function useWsSubscription({
  scopes,
  enabled = true,
  onEvent,
  onReconnect,
}: UseWsSubscriptionOptions): WsConnectionStatus {
  const [status, setStatus] = useState<WsConnectionStatus>('idle');
  const onEventRef = useRef(onEvent);
  const onReconnectRef = useRef(onReconnect);
  const scopesKey = scopes.map((scope) => `${scope.kind}:${scope.id}`).join('|');

  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    onReconnectRef.current = onReconnect;
  }, [onReconnect]);

  useEffect(() => {
    if (!enabled || scopesKey.length === 0 || typeof window === 'undefined') {
      setStatus('idle');
      return;
    }

    if (typeof WebSocket === 'undefined') {
      setStatus('disconnected');
      return;
    }

    const activeScopes: WsEventScope[] = scopesKey
      .split('|')
      .map((entry) => {
        const sep = entry.indexOf(':');
        return {
          kind: entry.slice(0, sep) as WsEventScope['kind'],
          id: entry.slice(sep + 1),
        };
      });

    let cancelled = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;
    let hasConnectedOnce = false;

    const clearTimer = (): void => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const connect = (): void => {
      if (cancelled) {
        return;
      }
      setStatus(hasConnectedOnce ? 'reconnecting' : 'connecting');

      let ws: WebSocket;
      try {
        ws = new WebSocket(buildWsUrl());
      } catch {
        setStatus('disconnected');
        const delay = computeReconnectDelayMs(attempt);
        attempt += 1;
        reconnectTimer = window.setTimeout(connect, delay);
        return;
      }
      socket = ws;

      ws.addEventListener('open', () => {
        if (cancelled) {
          ws.close();
          return;
        }
        const wasReconnect = hasConnectedOnce;
        hasConnectedOnce = true;
        attempt = 0;
        setStatus('connected');

        for (const scope of activeScopes) {
          try {
            ws.send(JSON.stringify({ type: 'subscribe', scope }));
          } catch {
            // Reconnect handler will recover on socket drop.
          }
        }

        if (wasReconnect) {
          onReconnectRef.current?.();
        }
      });

      ws.addEventListener('message', (messageEvent) => {
        if (cancelled || typeof messageEvent.data !== 'string') {
          return;
        }
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(messageEvent.data);
        } catch {
          return;
        }
        const validated = WsEventSchema.safeParse(parsedJson);
        if (validated.success) {
          onEventRef.current?.(validated.data);
        }
      });

      ws.addEventListener('error', () => {
        // Close event handles reconnect scheduling.
      });

      ws.addEventListener('close', () => {
        if (cancelled) {
          return;
        }
        setStatus(hasConnectedOnce ? 'reconnecting' : 'disconnected');
        const delay = computeReconnectDelayMs(attempt);
        attempt += 1;
        clearTimer();
        reconnectTimer = window.setTimeout(connect, delay);
      });
    };

    connect();

    return () => {
      cancelled = true;
      clearTimer();
      if (socket) {
        try {
          socket.close(1000, 'cleanup');
        } catch {
          // Ignore close errors during teardown.
        }
        socket = null;
      }
    };
  }, [enabled, scopesKey]);

  return status;
}
