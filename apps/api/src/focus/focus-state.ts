import {
  type FocusCompletionSelfReport,
  type FocusSessionState,
} from '@studyos/contracts';
import { AppError } from '../common/app-error.js';

export type FocusAction = 'start' | 'pause' | 'resume' | 'finish' | 'cancel';
export type FocusEventType =
  | 'created'
  | 'started'
  | 'paused'
  | 'resumed'
  | 'completed'
  | 'cancelled'
  | 'expired';
export type DbSelfReport = 'completed' | 'partial' | 'blocked' | 'skipped';

export interface FocusStateSnapshot {
  state: FocusSessionState;
  durationSeconds: number;
  accumulatedSeconds: number;
  startedAt: string | null;
  runningSince: string | null;
  finishedAt: string | null;
  version: number;
}

export interface FocusTransition {
  nextState: FocusSessionState;
  accumulatedSeconds: number;
  startedAt: string | null;
  runningSince: string | null;
  finishedAt: string | null;
  version: number;
  eventType: Exclude<FocusEventType, 'created'>;
}

const SELF_REPORT_TO_DB: Record<FocusCompletionSelfReport, DbSelfReport> = {
  completed_goal: 'completed',
  partial_progress: 'partial',
  blocked: 'blocked',
  ended_early: 'skipped',
};

const DB_TO_SELF_REPORT: Record<DbSelfReport, FocusCompletionSelfReport> = {
  completed: 'completed_goal',
  partial: 'partial_progress',
  blocked: 'blocked',
  skipped: 'ended_early',
};

export function toDbSelfReport(value: FocusCompletionSelfReport): DbSelfReport {
  return SELF_REPORT_TO_DB[value];
}

export function fromDbSelfReport(value: string): FocusCompletionSelfReport {
  if (value in DB_TO_SELF_REPORT) {
    return DB_TO_SELF_REPORT[value as DbSelfReport];
  }
  throw new Error(`Unexpected DB self_report value: ${value}`);
}

export function computeElapsedSeconds(
  snapshot: Pick<
    FocusStateSnapshot,
    'state' | 'durationSeconds' | 'accumulatedSeconds' | 'runningSince'
  >,
  nowMs: number,
): number {
  let elapsed = snapshot.accumulatedSeconds;
  if (snapshot.state === 'running' && snapshot.runningSince !== null) {
    const runningSinceMs = Date.parse(snapshot.runningSince);
    if (Number.isFinite(runningSinceMs) && Number.isFinite(nowMs)) {
      elapsed += Math.max(0, (nowMs - runningSinceMs) / 1000);
    }
  }
  return Math.min(snapshot.durationSeconds, Math.max(0, elapsed));
}

export function computeExpiredTransition(
  snapshot: FocusStateSnapshot,
  nowMs: number,
): FocusTransition | null {
  if (snapshot.state !== 'running' || snapshot.runningSince === null) {
    return null;
  }
  const runningSinceMs = Date.parse(snapshot.runningSince);
  if (!Number.isFinite(runningSinceMs) || !Number.isFinite(nowMs)) {
    return null;
  }
  const remainingSeconds = Math.max(0, snapshot.durationSeconds - snapshot.accumulatedSeconds);
  const expiryMs = runningSinceMs + remainingSeconds * 1000;
  if (nowMs < expiryMs) {
    return null;
  }

  return {
    nextState: 'completed',
    accumulatedSeconds: snapshot.durationSeconds,
    startedAt: snapshot.startedAt,
    runningSince: null,
    finishedAt: new Date(expiryMs).toISOString(),
    version: snapshot.version + 1,
    eventType: 'expired',
  };
}

export function applyFocusAction(
  snapshot: FocusStateSnapshot,
  action: FocusAction,
  nowMs: number,
): FocusTransition {
  if (snapshot.state === 'completed' || snapshot.state === 'cancelled') {
    throw new AppError(
      422,
      'INVALID_STATE',
      `Cannot apply action '${action}' to a ${snapshot.state} session`,
      { state: snapshot.state, action },
    );
  }

  const nowIso = new Date(nowMs).toISOString();

  if (snapshot.state === 'scheduled') {
    if (action === 'start') {
      return {
        nextState: 'running',
        accumulatedSeconds: Math.min(snapshot.durationSeconds, Math.max(0, snapshot.accumulatedSeconds)),
        startedAt: nowIso,
        runningSince: nowIso,
        finishedAt: null,
        version: snapshot.version + 1,
        eventType: 'started',
      };
    }
    if (action === 'cancel') {
      return {
        nextState: 'cancelled',
        accumulatedSeconds: Math.min(snapshot.durationSeconds, Math.max(0, snapshot.accumulatedSeconds)),
        startedAt: snapshot.startedAt,
        runningSince: null,
        finishedAt: nowIso,
        version: snapshot.version + 1,
        eventType: 'cancelled',
      };
    }
  }

  if (snapshot.state === 'running') {
    if (action === 'pause') {
      const elapsedSeconds = Math.floor(computeElapsedSeconds(snapshot, nowMs));
      return {
        nextState: 'paused',
        accumulatedSeconds: elapsedSeconds,
        startedAt: snapshot.startedAt,
        runningSince: null,
        finishedAt: null,
        version: snapshot.version + 1,
        eventType: 'paused',
      };
    }
    if (action === 'finish') {
      const elapsedSeconds = Math.floor(computeElapsedSeconds(snapshot, nowMs));
      return {
        nextState: 'completed',
        accumulatedSeconds: elapsedSeconds,
        startedAt: snapshot.startedAt,
        runningSince: null,
        finishedAt: nowIso,
        version: snapshot.version + 1,
        eventType: 'completed',
      };
    }
  }

  if (snapshot.state === 'paused') {
    if (action === 'resume') {
      return {
        nextState: 'running',
        accumulatedSeconds: Math.min(snapshot.durationSeconds, Math.max(0, snapshot.accumulatedSeconds)),
        startedAt: snapshot.startedAt,
        runningSince: nowIso,
        finishedAt: null,
        version: snapshot.version + 1,
        eventType: 'resumed',
      };
    }
    if (action === 'finish') {
      const elapsedSeconds = Math.min(
        snapshot.durationSeconds,
        Math.max(0, snapshot.accumulatedSeconds),
      );
      return {
        nextState: 'completed',
        accumulatedSeconds: elapsedSeconds,
        startedAt: snapshot.startedAt,
        runningSince: null,
        finishedAt: nowIso,
        version: snapshot.version + 1,
        eventType: 'completed',
      };
    }
  }

  throw new AppError(
    422,
    'INVALID_STATE',
    `Cannot apply action '${action}' while session is '${snapshot.state}'`,
    { state: snapshot.state, action },
  );
}
