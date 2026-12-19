import type {
  FocusScope,
  FocusSessionState,
  MissionStatus,
  TaskProgressState,
} from '@studyos/contracts';
import {
  Archive,
  CalendarClock,
  CheckCircle2,
  Circle,
  CircleDashed,
  Clock,
  Lock,
  PauseCircle,
  PlayCircle,
  Target,
  Users,
  XCircle,
} from 'lucide-react';
import { cn } from '@/components/ui';
import { FOCUS_SCOPE_LABELS, FOCUS_STATE_LABELS } from '@/lib/focus';
import { MISSION_STATUS_LABELS, TASK_STATE_LABELS } from '@/lib/missions';

export function MissionStatusBadge({
  status,
  className,
}: {
  status: MissionStatus;
  className?: string;
}) {
  const styles: Record<MissionStatus, string> = {
    draft: 'border-line bg-panel-alt text-ink-muted',
    active: 'border-accent/45 bg-accent/10 text-ink',
    completed: 'border-ok/45 bg-ok/10 text-ink',
    archived: 'border-line bg-canvas text-ink-muted',
  };

  const Icon =
    status === 'active'
      ? PlayCircle
      : status === 'completed'
        ? CheckCircle2
        : status === 'archived'
          ? Archive
          : CircleDashed;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[12px] leading-[16px] font-medium whitespace-nowrap',
        styles[status],
        className,
      )}
    >
      <Icon
        className={cn(
          'h-3.5 w-3.5 shrink-0',
          status === 'active'
            ? 'text-accent'
            : status === 'completed'
              ? 'text-ok'
              : 'text-ink-muted',
        )}
        aria-hidden="true"
      />
      <span>{MISSION_STATUS_LABELS[status]}</span>
    </span>
  );
}

export function TaskStateBadge({
  state,
  className,
}: {
  state: TaskProgressState;
  className?: string;
}) {
  const styles: Record<TaskProgressState, string> = {
    todo: 'border-line bg-canvas text-ink-muted',
    in_progress: 'border-warn/50 bg-warn/10 text-ink',
    done: 'border-ok/45 bg-ok/10 text-ink',
  };

  const Icon =
    state === 'done'
      ? CheckCircle2
      : state === 'in_progress'
        ? Clock
        : Circle;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[12px] leading-[16px] font-medium whitespace-nowrap',
        styles[state],
        className,
      )}
    >
      <Icon
        className={cn(
          'h-3.5 w-3.5 shrink-0',
          state === 'done'
            ? 'text-ok'
            : state === 'in_progress'
              ? 'text-warn'
              : 'text-ink-muted',
        )}
        aria-hidden="true"
      />
      <span>{TASK_STATE_LABELS[state]}</span>
    </span>
  );
}

export function FocusStateBadge({
  state,
  className,
}: {
  state: FocusSessionState;
  className?: string;
}) {
  const styles: Record<FocusSessionState, string> = {
    scheduled: 'border-line bg-panel-alt text-ink',
    running: 'border-accent/50 bg-accent/10 text-ink',
    paused: 'border-warn/50 bg-warn/10 text-ink',
    completed: 'border-ok/45 bg-ok/10 text-ink',
    cancelled: 'border-line bg-canvas text-ink-muted',
  };

  const Icon =
    state === 'running'
      ? PlayCircle
      : state === 'paused'
        ? PauseCircle
        : state === 'completed'
          ? CheckCircle2
          : state === 'cancelled'
            ? XCircle
            : CalendarClock;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[12px] leading-[16px] font-medium whitespace-nowrap',
        styles[state],
        className,
      )}
    >
      <Icon
        className={cn(
          'h-3.5 w-3.5 shrink-0',
          state === 'running'
            ? 'text-accent'
            : state === 'paused'
              ? 'text-warn'
              : state === 'completed'
                ? 'text-ok'
                : 'text-ink-muted',
        )}
        aria-hidden="true"
      />
      <span>{FOCUS_STATE_LABELS[state]}</span>
    </span>
  );
}

export function FocusScopeBadge({
  scope,
  className,
}: {
  scope: FocusScope;
  className?: string;
}) {
  const Icon =
    scope === 'personal' ? Lock : scope === 'mission' ? Target : Users;

  return (
    <span
      data-scope={scope}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12px] leading-[16px] font-medium whitespace-nowrap',
        scope === 'personal'
          ? 'border-line bg-panel-alt text-ink'
          : 'border-accent/40 bg-accent/10 text-ink',
        className,
      )}
    >
      <Icon
        className={cn(
          'h-3.5 w-3.5 shrink-0',
          scope === 'personal' ? 'text-ink-muted' : 'text-accent',
        )}
        aria-hidden="true"
      />
      <span>{FOCUS_SCOPE_LABELS[scope]}</span>
    </span>
  );
}
