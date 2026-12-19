import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';

export const ALLOWED_ANALYTICS_EVENTS = new Set([
  'signup_completed',
  'mission_created',
  'mission_joined',
  'connection_accepted',
  'focus_completed',
  'resource_ready',
  'answer_grounded',
  'answer_abstained',
  'block_created',
  'report_created',
  'report_resolved',
]);

const ALLOWED_DIMENSION_KEYS = new Set([
  'platform',
  'appVersion',
  'scope',
  'durationBucket',
  'reasonCategory',
]);

export function pseudonymizeSubject(userId: string, salt?: string): string {
  const effectiveSalt = salt ?? process.env.ANALYTICS_SALT ?? 'studyos-local-analytics-v1';
  return createHash('sha256').update(`${effectiveSalt}:${userId}`).digest('hex');
}

export function sanitizeAnalyticsDimensions(raw: Record<string, unknown> | undefined): Record<string, string | number | boolean> {
  if (!raw) {
    return {};
  }
  const safe: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!ALLOWED_DIMENSION_KEYS.has(key)) {
      continue;
    }
    if (typeof value === 'string') {
      const trimmed = value.trim().slice(0, 64);
      if (trimmed.length > 0 && !trimmed.includes('@') && !/^https?:\/\//i.test(trimmed)) {
        safe[key] = trimmed;
      }
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      safe[key] = value;
    } else if (typeof value === 'boolean') {
      safe[key] = value;
    }
  }
  return safe;
}

@Injectable()
export class TelemetryService {
  public constructor(@Inject(DATABASE_SERVICE) private readonly database: DatabaseService) {}

  public async recordEvent(
    userId: string,
    eventType: string,
    dimensions?: Record<string, unknown>,
  ): Promise<{ accepted: boolean }> {
    if (!ALLOWED_ANALYTICS_EVENTS.has(eventType)) {
      return { accepted: false };
    }
    const subject = pseudonymizeSubject(userId);
    const safeDims = sanitizeAnalyticsDimensions(dimensions);
    await this.database.query(
      `INSERT INTO analytics_events (subject_pseudonymous, event_type, safe_dimensions, schema_version)
       VALUES ($1, $2, $3::jsonb, 1)`,
      [subject, eventType, JSON.stringify(safeDims)],
    );
    return { accepted: true };
  }
}
