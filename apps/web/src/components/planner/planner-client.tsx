'use client';

import type { FocusSession } from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Plus,
  Target,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { FocusStateBadge, TaskStateBadge } from '@/components/missions/status-badges';
import { AppShell } from '@/components/shell/app-shell';
import { AuthRequiredCard } from '@/components/shell/auth-required-card';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorPanel,
  ScopePill,
  buttonVariants,
  cn,
} from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import {
  FOCUS_QUERY_KEYS,
  MAX_FOCUS_DURATION_SECONDS,
  MIN_FOCUS_DURATION_SECONDS,
  createFocusSession,
  formatDurationSummary,
} from '@/lib/focus';
import {
  MISSIONS_QUERY_KEYS,
  getPlanner,
  isoToLocalDateTimeInput,
  localDateTimeToIso,
  type PlannerTaskItem,
} from '@/lib/missions';
import {
  SESSION_QUERY_KEYS,
  detectBrowserTimezone,
  getMe,
} from '@/lib/session';

function toLocalDayKey(date: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }
}

function getMondayStart(anchor: Date): Date {
  const copy = new Date(
    anchor.getFullYear(),
    anchor.getMonth(),
    anchor.getDate(),
    0,
    0,
    0,
    0,
  );
  const weekday = copy.getDay(); // 0 = Sun, 1 = Mon, ...
  const daysFromMonday = weekday === 0 ? 6 : weekday - 1;
  copy.setDate(copy.getDate() - daysFromMonday);
  return copy;
}

function addCalendarDays(base: Date, days: number): Date {
  return new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() + days,
    0,
    0,
    0,
    0,
  );
}

function formatDayHeading(date: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone: timezone,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }).format(date);
  }
}

function formatLocalTime(iso: string, timezone: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return '';
  }
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone: timezone,
      hour: 'numeric',
      minute: '2-digit',
    }).format(parsed);
  } catch {
    return new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(parsed);
  }
}

function getDefaultStartInput(): string {
  const now = new Date();
  const rounded = new Date(now);
  rounded.setSeconds(0, 0);
  const remainder = rounded.getMinutes() % 15;
  rounded.setMinutes(rounded.getMinutes() + (15 - remainder));
  return isoToLocalDateTimeInput(rounded.toISOString());
}

export function PlannerClient() {
  const queryClient = useQueryClient();

  const titleId = useId();
  const titleErrorId = useId();
  const goalId = useId();
  const startId = useId();
  const startErrorId = useId();
  const durationId = useId();
  const durationErrorId = useId();

  const [mounted, setMounted] = useState(false);
  const [timezone, setTimezone] = useState('UTC');
  const [weekOffset, setWeekOffset] = useState(0);
  const [weekAnchor, setWeekAnchor] = useState<Date | null>(null);
  const [viewMode, setViewMode] = useState<'week' | 'day'>('week');
  const [selectedDayKey, setSelectedDayKey] = useState<string>('');

  const [sessionTitle, setSessionTitle] = useState('');
  const [sessionGoal, setSessionGoal] = useState('');
  const [plannedStartInput, setPlannedStartInput] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('25');
  const [titleError, setTitleError] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [durationError, setDurationError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const [scheduledSession, setScheduledSession] = useState<{
    id: string;
    title: string;
  } | null>(null);

  useEffect(() => {
    setTimezone(detectBrowserTimezone());
    setWeekAnchor(getMondayStart(new Date()));
    setPlannedStartInput(getDefaultStartInput());
    setMounted(true);
  }, []);

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const weekDays = useMemo(() => {
    if (!weekAnchor) {
      return [];
    }
    const start = addCalendarDays(weekAnchor, weekOffset * 7);
    return Array.from({ length: 7 }, (_, index) => {
      const date = addCalendarDays(start, index);
      return {
        date,
        dayKey: toLocalDayKey(date, timezone),
        label: formatDayHeading(date, timezone),
      };
    });
  }, [weekAnchor, weekOffset, timezone]);

  const queryRange = useMemo(() => {
    if (!weekAnchor) {
      return null;
    }
    const start = addCalendarDays(weekAnchor, weekOffset * 7);
    const end = addCalendarDays(start, 7);
    return {
      from: start.toISOString(),
      to: end.toISOString(),
      timezone,
    };
  }, [weekAnchor, weekOffset, timezone]);

  const plannerQuery = useQuery({
    queryKey: queryRange
      ? MISSIONS_QUERY_KEYS.planner(
          queryRange.from,
          queryRange.to,
          queryRange.timezone,
        )
      : ['planner', 'pending'],
    queryFn: ({ signal }) => {
      if (!queryRange) {
        throw new Error('Planner range not ready');
      }
      return getPlanner(queryRange, signal);
    },
    enabled: meQuery.isSuccess && mounted && queryRange !== null,
    retry: false,
  });

  const isUnauthorized =
    (meQuery.error instanceof ApiError && meQuery.error.status === 401) ||
    (plannerQuery.error instanceof ApiError &&
      plannerQuery.error.status === 401);

  const todayKey = mounted ? toLocalDayKey(new Date(), timezone) : '';
  const activeDayKey =
    selectedDayKey && weekDays.some((day) => day.dayKey === selectedDayKey)
      ? selectedDayKey
      : weekDays.some((day) => day.dayKey === todayKey)
        ? todayKey
        : (weekDays[0]?.dayKey ?? '');
  const visibleDays =
    viewMode === 'day'
      ? weekDays.filter((day) => day.dayKey === activeDayKey)
      : weekDays;
  const nowMs = Date.now();
  const overdueTasks = useMemo(
    () =>
      (plannerQuery.data?.tasks ?? []).filter(
        (task) =>
          task.dueAt !== null &&
          task.myState !== 'done' &&
          Date.parse(task.dueAt) < nowMs,
      ),
    [plannerQuery.data?.tasks, nowMs],
  );

  const { tasksByDay, sessionsByDay, overflowTasks, overflowSessions, totalItems } =
    useMemo(() => {
      const dayKeys = new Set(weekDays.map((day) => day.dayKey));
      const tMap = new Map<string, PlannerTaskItem[]>();
      const sMap = new Map<string, FocusSession[]>();
      const extraTasks: PlannerTaskItem[] = [];
      const extraSessions: FocusSession[] = [];

      const tasks = plannerQuery.data?.tasks ?? [];
      for (const task of tasks) {
        if (!task.dueAt) {
          extraTasks.push(task);
          continue;
        }
        const parsed = new Date(task.dueAt);
        const key = toLocalDayKey(parsed, timezone);
        if (dayKeys.has(key)) {
          const existing = tMap.get(key) ?? [];
          existing.push(task);
          tMap.set(key, existing);
        } else {
          extraTasks.push(task);
        }
      }

      const sessions = [...(plannerQuery.data?.sessions ?? [])].sort(
        (a, b) => Date.parse(a.plannedStartAt) - Date.parse(b.plannedStartAt),
      );
      for (const session of sessions) {
        const parsed = new Date(session.plannedStartAt);
        const key = toLocalDayKey(parsed, timezone);
        if (dayKeys.has(key)) {
          const existing = sMap.get(key) ?? [];
          existing.push(session);
          sMap.set(key, existing);
        } else {
          extraSessions.push(session);
        }
      }

      return {
        tasksByDay: tMap,
        sessionsByDay: sMap,
        overflowTasks: extraTasks,
        overflowSessions: extraSessions,
        totalItems: tasks.length + sessions.length,
      };
    }, [plannerQuery.data, timezone, weekDays]);

  async function handleScheduleSession(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setFormError(null);
    setScheduledSession(null);

    const trimmedTitle = sessionTitle.trim();
    if (trimmedTitle.length === 0) {
      setTitleError('Enter a title for the focus session.');
      return;
    }
    setTitleError(null);

    const plannedStartIso = localDateTimeToIso(plannedStartInput);
    if (!plannedStartIso) {
      setStartError('Choose a valid start date and time.');
      return;
    }
    setStartError(null);

    const parsedMinutes = Number(durationMinutes);
    const durationSeconds = Math.round(parsedMinutes * 60);
    if (
      !Number.isFinite(parsedMinutes) ||
      durationSeconds < MIN_FOCUS_DURATION_SECONDS ||
      durationSeconds > MAX_FOCUS_DURATION_SECONDS
    ) {
      setDurationError('Duration must be between 1 and 240 minutes.');
      return;
    }
    setDurationError(null);

    setScheduling(true);
    try {
      const created = await createFocusSession({
        scope: 'personal',
        spaceId: null,
        missionId: null,
        title: trimmedTitle,
        goal: sessionGoal.trim(),
        plannedStartAt: plannedStartIso,
        durationSeconds,
      });
      setSessionTitle('');
      setSessionGoal('');
      setScheduledSession({ id: created.id, title: created.title });
      await queryClient.invalidateQueries({ queryKey: ['planner'] });
      await queryClient.invalidateQueries({ queryKey: FOCUS_QUERY_KEYS.list });
    } catch (error) {
      setFormError(
        error instanceof ApiError
          ? error.message
          : 'Could not schedule this session right now.',
      );
    } finally {
      setScheduling(false);
    }
  }

  const weekRangeLabel =
    weekDays.length === 7
      ? `${weekDays[0]?.label ?? ''} – ${weekDays[6]?.label ?? ''}`
      : 'Loading week...';

  return (
    <AppShell
      activeNavKey="planner"
      user={meQuery.data?.user ?? null}
      displayName={meQuery.data?.profile.displayName ?? null}
    >
      {(meQuery.isPending ||
        !mounted ||
        (meQuery.isSuccess && plannerQuery.isPending)) && (
        <div
          aria-busy="true"
          aria-label="Loading planner agenda"
          className="space-y-6"
        >
          <div className="h-9 w-56 animate-pulse rounded bg-panel-alt" />
          <div className="grid gap-5 lg:grid-cols-3">
            <div className="h-96 animate-pulse rounded-[var(--radius-card)] bg-panel-alt lg:col-span-2" />
            <div className="h-80 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
          </div>
        </div>
      )}

      {isUnauthorized && <AuthRequiredCard />}

      {meQuery.isError && !isUnauthorized && (
        <ErrorPanel
          title="Could not load account"
          message={
            meQuery.error instanceof ApiError
              ? meQuery.error.message
              : 'Unable to reach StudyOS right now.'
          }
          onRetry={() => {
            void meQuery.refetch();
          }}
        />
      )}

      {meQuery.isSuccess &&
        mounted &&
        plannerQuery.isError &&
        !isUnauthorized && (
          <ErrorPanel
            title="Could not load planner"
            message={
              plannerQuery.error instanceof ApiError
                ? plannerQuery.error.message
                : 'Unable to load your weekly agenda right now.'
            }
            requestId={
              plannerQuery.error instanceof ApiError
                ? plannerQuery.error.requestId
                : undefined
            }
            onRetry={() => {
              void plannerQuery.refetch();
            }}
          />
        )}

      {meQuery.isSuccess && mounted && plannerQuery.isSuccess && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
                Planner
              </h1>
              <p className="mt-1 text-[14px] leading-[20px] text-ink-muted">
                Your 7-day agenda of due mission tasks and focus sessions in{' '}
                <span className="font-code text-[13px] text-ink">
                  {timezone}
                </span>
                .
              </p>
            </div>
            <ScopePill scope="personal" />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-line bg-panel px-4 py-3">
            <div className="flex items-center gap-2 text-[15px] leading-[22px] font-semibold text-ink">
              <Calendar
                className="h-4 w-4 text-accent"
                aria-hidden="true"
              />
              <span>{weekRangeLabel}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Planner view mode"
                className="inline-flex rounded-[var(--radius-sm)] border border-line bg-canvas p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={viewMode === 'day'}
                  onClick={() => setViewMode('day')}
                  className={cn(
                    'rounded-[var(--radius-sm)] px-2.5 py-1 text-[12px] font-medium transition-colors',
                    viewMode === 'day'
                      ? 'bg-accent text-on-accent'
                      : 'text-ink-muted hover:text-ink',
                  )}
                >
                  Day
                </button>
                <button
                  type="button"
                  aria-pressed={viewMode === 'week'}
                  onClick={() => setViewMode('week')}
                  className={cn(
                    'rounded-[var(--radius-sm)] px-2.5 py-1 text-[12px] font-medium transition-colors',
                    viewMode === 'week'
                      ? 'bg-accent text-on-accent'
                      : 'text-ink-muted hover:text-ink',
                  )}
                >
                  Week
                </button>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setWeekOffset((prev) => prev - 1)}
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                <span>Previous week</span>
              </Button>
              <Button
                variant="tertiary"
                size="sm"
                disabled={weekOffset === 0}
                onClick={() => setWeekOffset(0)}
              >
                This week
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setWeekOffset((prev) => prev + 1)}
              >
                <span>Next week</span>
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-3">
            <section
              aria-labelledby="agenda-heading"
              className="space-y-3 lg:col-span-2"
            >
              <h2 id="agenda-heading" className="sr-only">
                Weekly agenda
              </h2>

              {totalItems === 0 && (
                <EmptyState
                  icon={<Calendar className="h-5 w-5" />}
                  title="Nothing scheduled this week"
                  description="Schedule a solo focus session using the form on the right, or set due dates on mission tasks to see them in your agenda."
                  action={
                    <Link
                      href="/missions"
                      className={buttonVariants({
                        variant: 'secondary',
                        size: 'sm',
                      })}
                    >
                      Open Missions
                    </Link>
                  }
                />
              )}

              {viewMode === 'day' && weekDays.length > 0 && (
                <div
                  role="tablist"
                  aria-label="Choose day in current week"
                  className="flex flex-wrap gap-1.5"
                >
                  {weekDays.map((day) => {
                    const selected = day.dayKey === activeDayKey;
                    return (
                      <button
                        key={`pick-${day.dayKey}`}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => setSelectedDayKey(day.dayKey)}
                        className={cn(
                          'rounded-full border px-3 py-1 text-[12px] font-medium transition-colors',
                          selected
                            ? 'border-accent bg-accent text-on-accent'
                            : 'border-line bg-panel text-ink-muted hover:text-ink',
                        )}
                      >
                        {day.label}
                      </button>
                    );
                  })}
                </div>
              )}

              {overdueTasks.length > 0 && (
                <Card subtle className="border-warn/50">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-[15px] leading-[22px]">
                      Past due dates ({overdueTasks.length})
                    </CardTitle>
                    <CardDescription>
                      Tasks whose due date has passed and are still open — reschedule or continue whenever ready.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {overdueTasks.map((task) => (
                      <div
                        key={`past-due-${task.id}`}
                        className="flex flex-wrap items-center justify-between gap-2 text-[13px]"
                      >
                        <Link
                          href={`/missions/${task.missionId}`}
                          className="font-medium text-ink underline underline-offset-2 hover:text-accent"
                        >
                          {task.title} ({task.missionTitle})
                        </Link>
                        <TaskStateBadge state={task.myState ?? 'todo'} />
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}

              <ol className="space-y-3">
                {visibleDays.map((day) => {
                  const dayTasks = tasksByDay.get(day.dayKey) ?? [];
                  const daySessions = sessionsByDay.get(day.dayKey) ?? [];
                  const isToday = day.dayKey === todayKey;
                  const isEmpty = dayTasks.length === 0 && daySessions.length === 0;

                  return (
                    <li key={day.dayKey}>
                      <Card
                        className={cn(
                          isToday && 'border-accent/60',
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
                          <div className="flex items-center gap-2">
                            <h3 className="text-[15px] leading-[22px] font-semibold text-ink">
                              {day.label}
                            </h3>
                            {isToday && (
                              <span className="rounded-full border border-accent/45 bg-accent/10 px-2 py-0.5 text-[11px] leading-[16px] font-medium text-ink">
                                Today
                              </span>
                            )}
                          </div>
                          <span className="text-[12px] leading-[16px] text-ink-muted tabular-nums">
                            {dayTasks.length + daySessions.length}{' '}
                            {dayTasks.length + daySessions.length === 1
                              ? 'item'
                              : 'items'}
                          </span>
                        </div>

                        <div className="px-5 py-3">
                          {isEmpty ? (
                            <p className="py-1 text-[13px] leading-[19px] text-ink-muted">
                              Nothing scheduled
                            </p>
                          ) : (
                            <ul className="divide-y divide-line">
                              {daySessions.map((session) => {
                                const href =
                                  session.state === 'completed'
                                    ? `/sessions/${session.id}/recap`
                                    : `/focus/${session.id}`;
                                return (
                                  <li
                                    key={`session-${session.id}`}
                                    className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <FocusStateBadge state={session.state} />
                                        <span className="inline-flex items-center gap-1 text-[12px] leading-[16px] text-ink-muted tabular-nums">
                                          <Clock
                                            className="h-3.5 w-3.5"
                                            aria-hidden="true"
                                          />
                                          <span>
                                            {formatLocalTime(
                                              session.plannedStartAt,
                                              timezone,
                                            )}{' '}
                                            ·{' '}
                                            {formatDurationSummary(
                                              session.durationSeconds,
                                            )}
                                          </span>
                                        </span>
                                      </div>
                                      <Link
                                        href={href}
                                        className="mt-1 inline-block rounded-[var(--radius-sm)] text-[14px] leading-[20px] font-medium text-ink hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                                      >
                                        {session.title}
                                      </Link>
                                    </div>
                                    <Link
                                      href={href}
                                      className={buttonVariants({
                                        variant: 'secondary',
                                        size: 'sm',
                                      })}
                                    >
                                      <span>
                                        {session.state === 'completed'
                                          ? 'View recap'
                                          : 'Open focus'}
                                      </span>
                                      <ArrowRight
                                        className="h-3.5 w-3.5"
                                        aria-hidden="true"
                                      />
                                    </Link>
                                  </li>
                                );
                              })}

                              {dayTasks.map((task) => (
                                <li
                                  key={`task-${task.id}`}
                                  className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <TaskStateBadge
                                        state={task.myState ?? 'todo'}
                                      />
                                      <span className="rounded-full border border-line bg-panel-alt px-2 py-0.5 text-[11px] leading-[16px] text-ink-muted">
                                        {task.required ? 'Required' : 'Optional'}
                                      </span>
                                      {task.dueAt !== null &&
                                        task.myState !== 'done' &&
                                        Date.parse(task.dueAt) < nowMs && (
                                          <span className="rounded-full border border-warn/50 bg-panel-alt px-2 py-0.5 text-[11px] leading-[16px] font-medium text-ink">
                                            Past due date
                                          </span>
                                        )}
                                    </div>
                                    <Link
                                      href={`/missions/${task.missionId}`}
                                      className="mt-1 inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] text-[14px] leading-[20px] font-medium text-ink hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                                    >
                                      <Target
                                        className="h-3.5 w-3.5 shrink-0 text-accent"
                                        aria-hidden="true"
                                      />
                                      <span>{task.title}</span>
                                    </Link>
                                    <p className="text-[12px] leading-[16px] text-ink-muted">
                                      Mission: {task.missionTitle}
                                    </p>
                                  </div>
                                  <Link
                                    href={`/missions/${task.missionId}`}
                                    className={buttonVariants({
                                      variant: 'tertiary',
                                      size: 'sm',
                                    })}
                                  >
                                    Open mission
                                  </Link>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </Card>
                    </li>
                  );
                })}
              </ol>

              {(overflowTasks.length > 0 || overflowSessions.length > 0) && (
                <Card subtle>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-[16px] leading-[24px]">
                      Other items in this range
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2 text-[14px] leading-[20px]">
                    {overflowSessions.map((session) => (
                      <div
                        key={`extra-session-${session.id}`}
                        className="flex flex-wrap items-center justify-between gap-2"
                      >
                        <Link
                          href={
                            session.state === 'completed'
                              ? `/sessions/${session.id}/recap`
                              : `/focus/${session.id}`
                          }
                          className="font-medium text-ink underline underline-offset-2 hover:text-accent"
                        >
                          {session.title}
                        </Link>
                        <FocusStateBadge state={session.state} />
                      </div>
                    ))}
                    {overflowTasks.map((task) => (
                      <div
                        key={`extra-task-${task.id}`}
                        className="flex flex-wrap items-center justify-between gap-2"
                      >
                        <Link
                          href={`/missions/${task.missionId}`}
                          className="font-medium text-ink underline underline-offset-2 hover:text-accent"
                        >
                          {task.title} ({task.missionTitle})
                        </Link>
                        <TaskStateBadge state={task.myState ?? 'todo'} />
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}
            </section>

            <section aria-labelledby="schedule-session-heading">
              <Card>
                <CardHeader>
                  <CardTitle
                    id="schedule-session-heading"
                    className="text-[18px] leading-[26px]"
                  >
                    Schedule solo session
                  </CardTitle>
                  <CardDescription>
                    Plan a private FocusOS block in your browser timezone.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {scheduledSession && (
                    <div
                      role="status"
                      className="mb-4 flex flex-col gap-2 rounded-[var(--radius-sm)] border border-ok/45 bg-panel-alt p-3 text-[13px] leading-[18px] text-ink"
                    >
                      <div className="flex items-center gap-2 font-medium">
                        <CheckCircle2
                          className="h-4 w-4 shrink-0 text-ok"
                          aria-hidden="true"
                        />
                        <span>Scheduled &ldquo;{scheduledSession.title}&rdquo;.</span>
                      </div>
                      <Link
                        href={`/focus/${scheduledSession.id}`}
                        className="inline-flex items-center gap-1 font-medium text-accent underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      >
                        <span>Open FocusOS workspace</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </div>
                  )}

                  {formError && (
                    <div
                      role="alert"
                      className="mb-4 rounded-[var(--radius-sm)] border border-err/50 bg-panel-alt p-3 text-[13px] leading-[18px] text-err"
                    >
                      {formError}
                    </div>
                  )}

                  <form
                    onSubmit={handleScheduleSession}
                    noValidate
                    className="space-y-4"
                  >
                    <div>
                      <label
                        htmlFor={titleId}
                        className="block text-[13px] leading-[18px] font-medium text-ink"
                      >
                        Session title <span className="text-err">*</span>
                      </label>
                      <input
                        id={titleId}
                        type="text"
                        required
                        maxLength={160}
                        value={sessionTitle}
                        onChange={(event) => {
                          setSessionTitle(event.target.value);
                          if (titleError) {
                            setTitleError(null);
                          }
                        }}
                        aria-invalid={Boolean(titleError)}
                        aria-describedby={titleError ? titleErrorId : undefined}
                        className="mt-1 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                      {titleError && (
                        <p
                          id={titleErrorId}
                          role="alert"
                          className="mt-1 text-[12px] leading-[16px] font-medium text-err"
                        >
                          {titleError}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor={goalId}
                        className="block text-[13px] leading-[18px] font-medium text-ink"
                      >
                        Session goal (optional)
                      </label>
                      <input
                        id={goalId}
                        type="text"
                        maxLength={500}
                        value={sessionGoal}
                        onChange={(event) => setSessionGoal(event.target.value)}
                        className="mt-1 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor={startId}
                        className="block text-[13px] leading-[18px] font-medium text-ink"
                      >
                        Start date &amp; time <span className="text-err">*</span>
                      </label>
                      <input
                        id={startId}
                        type="datetime-local"
                        required
                        value={plannedStartInput}
                        onChange={(event) => {
                          setPlannedStartInput(event.target.value);
                          if (startError) {
                            setStartError(null);
                          }
                        }}
                        aria-invalid={Boolean(startError)}
                        aria-describedby={startError ? startErrorId : undefined}
                        className="mt-1 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                      {startError && (
                        <p
                          id={startErrorId}
                          role="alert"
                          className="mt-1 text-[12px] leading-[16px] font-medium text-err"
                        >
                          {startError}
                        </p>
                      )}
                    </div>

                    <div className="space-y-2">
                      <label
                        htmlFor={durationId}
                        className="block text-[13px] leading-[18px] font-medium text-ink"
                      >
                        Duration (minutes)
                      </label>
                      <div className="flex items-center gap-2">
                        <Button
                          variant={durationMinutes === '25' ? 'primary' : 'secondary'}
                          size="sm"
                          onClick={() => {
                            setDurationMinutes('25');
                            setDurationError(null);
                          }}
                        >
                          25 min
                        </Button>
                        <Button
                          variant={durationMinutes === '50' ? 'primary' : 'secondary'}
                          size="sm"
                          onClick={() => {
                            setDurationMinutes('50');
                            setDurationError(null);
                          }}
                        >
                          50 min
                        </Button>
                      </div>
                      <input
                        id={durationId}
                        type="number"
                        min={1}
                        max={240}
                        step={1}
                        value={durationMinutes}
                        onChange={(event) => {
                          setDurationMinutes(event.target.value);
                          if (durationError) {
                            setDurationError(null);
                          }
                        }}
                        aria-invalid={Boolean(durationError)}
                        aria-describedby={
                          durationError ? durationErrorId : undefined
                        }
                        className="min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                      {durationError && (
                        <p
                          id={durationErrorId}
                          role="alert"
                          className="text-[12px] leading-[16px] font-medium text-err"
                        >
                          {durationError}
                        </p>
                      )}
                    </div>

                    <Button
                      type="submit"
                      variant="primary"
                      size="md"
                      loading={scheduling}
                      className="w-full"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      <span>Schedule session</span>
                    </Button>
                  </form>
                </CardContent>
              </Card>
            </section>
          </div>
        </div>
      )}
    </AppShell>
  );
}
