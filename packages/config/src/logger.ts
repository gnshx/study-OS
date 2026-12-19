import type { LogLevel } from './env.js';

export const REDACTION_MASK = '[REDACTED]';

const LOG_LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEYS_NORMALIZED = new Set([
  'authorization',
  'cookie',
  'setcookie',
  'token',
  'secret',
  'password',
  'email',
  'signedurl',
  'presignedurl',
  'uploadurl',
  'readurl',
  'internalservicetoken',
  'csrftoken',
  'identitytoken',
  'bodytext',
  'rawprompt',
  'prompt',
  'content',
  'excerpt',
  'providertoken',
  'xamzsignature',
]);

const URL_IN_TEXT_REGEX = /https?:\/\/[^\s"'<>]+/gi;
const SENSITIVE_QUERY_PARAM_REGEX =
  /(?:^|[?&])[^=&#]*(?:signature|token|key|secret|credential)[^=&#]*=/i;
const MAX_REDACTION_DEPTH = 12;

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  service: string;
  msg: string;
  [key: string]: unknown;
}

export interface LoggerOptions {
  level?: LogLevel;
  write?: (line: string, level: LogLevel) => void;
  now?: () => Date;
  base?: Record<string, unknown>;
}

export interface Logger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
  child(bindings: Record<string, unknown>): Logger;
}

export function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[-_]/g, '');
  return SENSITIVE_KEYS_NORMALIZED.has(normalized);
}

export function sanitizeString(value: string): string {
  return value.replace(URL_IN_TEXT_REGEX, (match) => {
    const queryIndex = match.indexOf('?');
    if (queryIndex === -1) {
      return match;
    }
    const queryAndHash = match.slice(queryIndex);
    const hashIndex = queryAndHash.indexOf('#');
    const query = hashIndex === -1 ? queryAndHash : queryAndHash.slice(0, hashIndex);
    if (SENSITIVE_QUERY_PARAM_REGEX.test(query)) {
      return match.slice(0, queryIndex);
    }
    return match;
  });
}

function redactInternal(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (depth > MAX_REDACTION_DEPTH) {
    return '[MaxDepth]';
  }
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return sanitizeString(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'symbol' || typeof value === 'function') {
    return `[${typeof value}]`;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value !== 'object') {
    return String(value);
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);

  if (value instanceof Error) {
    const serialized: Record<string, unknown> = {
      name: value.name,
      message: sanitizeString(value.message),
    };
    if (value.stack !== undefined) {
      serialized.stack = sanitizeString(value.stack);
    }
    const record = value as unknown as Record<string, unknown>;
    if (typeof record.code === 'string' || typeof record.code === 'number') {
      serialized.code = record.code;
    }
    return serialized;
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactInternal(item, seen, depth + 1));
  }

  const output: Record<string, unknown> = {};
  for (const [key, entryValue] of Object.entries(value)) {
    if (isSensitiveKey(key)) {
      output[key] = REDACTION_MASK;
    } else {
      output[key] = redactInternal(entryValue, seen, depth + 1);
    }
  }
  return output;
}

export function redactValue(value: unknown): unknown {
  return redactInternal(value, new WeakSet<object>(), 0);
}

function defaultWrite(line: string, level: LogLevel): void {
  const stream = level === 'error' ? process.stderr : process.stdout;
  stream.write(`${line}\n`);
}

function buildLogger(
  serviceName: string,
  minLevel: LogLevel,
  write: (line: string, level: LogLevel) => void,
  now: () => Date,
  bindings: Record<string, unknown>,
): Logger {
  const emit = (level: LogLevel, msg: string, meta?: Record<string, unknown>): void => {
    if (LOG_LEVEL_WEIGHT[level] < LOG_LEVEL_WEIGHT[minLevel]) {
      return;
    }
    const safeMeta =
      meta !== undefined ? (redactValue(meta) as Record<string, unknown>) : undefined;
    const entry: LogEntry = {
      ...bindings,
      ...(safeMeta ?? {}),
      timestamp: now().toISOString(),
      level,
      service: serviceName,
      msg: sanitizeString(msg),
    };
    write(JSON.stringify(entry), level);
  };

  return {
    debug(msg, meta) {
      emit('debug', msg, meta);
    },
    info(msg, meta) {
      emit('info', msg, meta);
    },
    warn(msg, meta) {
      emit('warn', msg, meta);
    },
    error(msg, meta) {
      emit('error', msg, meta);
    },
    child(childBindings) {
      const redactedChild = redactValue(childBindings) as Record<string, unknown>;
      return buildLogger(serviceName, minLevel, write, now, {
        ...bindings,
        ...redactedChild,
      });
    },
  };
}

export function createLogger(serviceName: string, options: LoggerOptions = {}): Logger {
  const level = options.level ?? 'info';
  const write = options.write ?? defaultWrite;
  const now = options.now ?? (() => new Date());
  const baseBindings =
    options.base !== undefined ? (redactValue(options.base) as Record<string, unknown>) : {};
  return buildLogger(serviceName, level, write, now, baseBindings);
}
