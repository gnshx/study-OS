import { createHash } from 'node:crypto';
import type { ErrorEnvelope } from '@studyos/contracts';
import type { NextFunction, Request, Response } from 'express';
import { GLOBAL_API_PREFIX } from '../config/tokens.js';
import { REQUEST_ID_HEADER, resolveRequestId } from './request-context.js';

export interface RateLimitRule {
  id: string;
  method: string;
  pathPattern: RegExp;
  maxRequests: number;
  windowMs: number;
  keyBy: 'ip' | 'ip_or_actor';
}

export const DEFAULT_RATE_LIMIT_RULES: readonly RateLimitRule[] = [
  {
    id: 'auth',
    method: 'POST',
    pathPattern: /^\/auth(?:\/|$)/,
    maxRequests: 60,
    windowMs: 60_000,
    keyBy: 'ip',
  },
  {
    id: 'space_join',
    method: 'POST',
    pathPattern: /^\/spaces\/[^/]+\/join\/?$/,
    maxRequests: 20,
    windowMs: 60_000,
    keyBy: 'ip_or_actor',
  },
  {
    id: 'reports',
    method: 'POST',
    pathPattern: /^\/reports\/?$/,
    maxRequests: 15,
    windowMs: 60_000,
    keyBy: 'ip_or_actor',
  },
  {
    id: 'resource_uploads',
    method: 'POST',
    pathPattern: /^\/resources\/uploads\/?$/,
    maxRequests: 20,
    windowMs: 60_000,
    keyBy: 'ip_or_actor',
  },
  {
    id: 'thread_messages',
    method: 'POST',
    pathPattern: /^\/threads\/[^/]+\/messages\/?$/,
    maxRequests: 30,
    windowMs: 60_000,
    keyBy: 'ip_or_actor',
  },
  {
    id: 'data_requests',
    method: 'POST',
    pathPattern: /^\/me\/data-requests\/?$/,
    maxRequests: 10,
    windowMs: 60_000,
    keyBy: 'ip_or_actor',
  },
];

export interface RateLimitCheckResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
}

export interface SlidingWindowRateLimiterOptions {
  rules?: readonly RateLimitRule[];
  cleanupIntervalMs?: number;
  maxBuckets?: number;
  now?: () => number;
}

const DEFAULT_CLEANUP_INTERVAL_MS = 60_000;
const DEFAULT_MAX_BUCKETS = 50_000;

function normalizeRequestPath(rawPath: string): string {
  const withoutQuery = rawPath.split('?', 1)[0] ?? '/';
  const apiPrefix = `/${GLOBAL_API_PREFIX}`;
  if (withoutQuery === apiPrefix) {
    return '/';
  }
  if (withoutQuery.startsWith(`${apiPrefix}/`)) {
    return withoutQuery.slice(apiPrefix.length);
  }
  return withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`;
}

function hashKeyPart(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 16);
}

function extractClientIp(req: Pick<Request, 'ip' | 'socket'>): string {
  if (typeof req.ip === 'string' && req.ip.trim().length > 0) {
    return req.ip.trim();
  }
  const remote = req.socket?.remoteAddress;
  if (typeof remote === 'string' && remote.trim().length > 0) {
    return remote.trim();
  }
  return 'unknown';
}

function extractActorDigest(
  req: Pick<Request, 'headers' | 'cookies'>,
  sessionCookieName: string,
): string | null {
  const authorization = req.headers.authorization;
  if (typeof authorization === 'string' && authorization.trim().length > 0) {
    return `b:${hashKeyPart(authorization.trim())}`;
  }
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const cookieToken = cookies?.[sessionCookieName];
  if (typeof cookieToken === 'string' && cookieToken.trim().length > 0) {
    return `c:${hashKeyPart(cookieToken.trim())}`;
  }
  return null;
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly rules: readonly RateLimitRule[];
  private readonly maxBuckets: number;
  private readonly nowFn: () => number;
  private readonly maxWindowMs: number;
  private cleanupTimer: NodeJS.Timeout | null = null;

  public constructor(options: SlidingWindowRateLimiterOptions = {}) {
    this.rules = options.rules ?? DEFAULT_RATE_LIMIT_RULES;
    this.maxBuckets = options.maxBuckets ?? DEFAULT_MAX_BUCKETS;
    this.nowFn = options.now ?? (() => Date.now());
    this.maxWindowMs = this.rules.reduce((max, rule) => Math.max(max, rule.windowMs), 60_000);

    const intervalMs = options.cleanupIntervalMs ?? DEFAULT_CLEANUP_INTERVAL_MS;
    if (intervalMs > 0) {
      this.cleanupTimer = setInterval(() => {
        this.prune();
      }, intervalMs);
      this.cleanupTimer.unref();
    }
  }

  public matchRule(method: string, rawPath: string): RateLimitRule | null {
    const upperMethod = method.toUpperCase();
    const path = normalizeRequestPath(rawPath);
    for (const rule of this.rules) {
      if (rule.method === upperMethod && rule.pathPattern.test(path)) {
        return rule;
      }
    }
    return null;
  }

  public consume(key: string, rule: RateLimitRule): RateLimitCheckResult {
    const now = this.nowFn();
    const cutoff = now - rule.windowMs;
    const existing = this.buckets.get(key);
    const active: number[] = [];

    if (existing !== undefined) {
      for (const ts of existing) {
        if (ts > cutoff) {
          active.push(ts);
        }
      }
    }

    if (active.length >= rule.maxRequests) {
      const oldest = active[0] ?? now;
      const retryAfterMs = Math.max(1_000, oldest + rule.windowMs - now);
      this.buckets.set(key, active);
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1_000),
        remaining: 0,
      };
    }

    if (existing === undefined && this.buckets.size >= this.maxBuckets) {
      this.prune();
      if (this.buckets.size >= this.maxBuckets) {
        const oldestKey = this.buckets.keys().next().value;
        if (typeof oldestKey === 'string') {
          this.buckets.delete(oldestKey);
        }
      }
    }

    active.push(now);
    this.buckets.set(key, active);
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, rule.maxRequests - active.length),
    };
  }

  public prune(): void {
    const cutoff = this.nowFn() - this.maxWindowMs;
    for (const [key, timestamps] of this.buckets) {
      const kept = timestamps.filter((ts) => ts > cutoff);
      if (kept.length === 0) {
        this.buckets.delete(key);
      } else if (kept.length !== timestamps.length) {
        this.buckets.set(key, kept);
      }
    }
  }

  public dispose(): void {
    if (this.cleanupTimer !== null) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.buckets.clear();
  }
}

export interface RateLimitMiddlewareHandle {
  middleware: (req: Request, res: Response, next: NextFunction) => void;
  limiter: SlidingWindowRateLimiter;
}

export function createRateLimitMiddleware(options: {
  sessionCookieName: string;
  rules?: readonly RateLimitRule[];
  cleanupIntervalMs?: number;
  now?: () => number;
}): RateLimitMiddlewareHandle {
  const limiter = new SlidingWindowRateLimiter({
    rules: options.rules,
    cleanupIntervalMs: options.cleanupIntervalMs,
    now: options.now,
  });

  const middleware = (req: Request, res: Response, next: NextFunction): void => {
    const rawPath = req.originalUrl || req.path || '/';
    const rule = limiter.matchRule(req.method, rawPath);
    if (rule === null) {
      next();
      return;
    }

    const ipKey = hashKeyPart(extractClientIp(req));
    const actorDigest =
      rule.keyBy === 'ip_or_actor' ? extractActorDigest(req, options.sessionCookieName) : null;
    const bucketKey = actorDigest !== null ? `${rule.id}:${ipKey}:${actorDigest}` : `${rule.id}:${ipKey}`;

    const result = limiter.consume(bucketKey, rule);
    if (!result.allowed) {
      const requestId =
        typeof req.requestId === 'string' && req.requestId.length > 0
          ? req.requestId
          : resolveRequestId(req.headers['x-request-id']);
      const envelope: ErrorEnvelope = {
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Please slow down and try again shortly.',
          requestId,
        },
      };
      res.setHeader(REQUEST_ID_HEADER, requestId);
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      res.status(429).json(envelope);
      return;
    }

    next();
  };

  return { middleware, limiter };
}
