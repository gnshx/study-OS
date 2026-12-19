'use client';

import {
  UuidSchema,
  type FocusSession,
  type FocusSessionAction,
  type WsEvent,
} from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  NotebookPen,
  Pause,
  Play,
  RefreshCw,
  Square,
  UserMinus,
  UserPlus,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FocusScopeBadge, FocusStateBadge } from '@/components/missions/status-badges';
import { AuthRequiredCard } from '@/components/shell/auth-required-card';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ErrorPanel,
  ThemeToggle,
  buttonVariants,
} from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import {
  FOCUS_QUERY_KEYS,
  computeServerCalibratedRemainingSeconds,
  formatClockSeconds,
  formatDurationSummary,
  getFocusSessionDetail,
  joinFocusSession,
  leaveFocusSession,
  performFocusSessionAction,
} from '@/lib/focus';
import { SESSION_QUERY_KEYS, getMe } from '@/lib/session';
import { useWsSubscription } from '@/lib/ws-client';

export interface FocusWorkspaceClientProps {
  sessionId: string;
}

export function FocusWorkspaceClient({ sessionId }: FocusWorkspaceClientProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const isValidSessionId = UuidSchema.safeParse(sessionId).success;

  const sessionQuery = useQuery({
    queryKey: FOCUS_QUERY_KEYS.detail(sessionId),
    queryFn: ({ signal }) => getFocusSessionDetail(sessionId, signal),
    enabled: isValidSessionId,
    retry: false,
  });

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<
    FocusSessionAction['action'] | 'join' | 'leave' | null
  >(null);

  // Anchor timer rendering to serverTime + performance.now() monotonic offset.
  const serverTimeRef = useRef<string | null>(null);
  const perfAnchorRef = useRef<number>(0);
  const lastZeroRefetchKeyRef = useRef<string | null>(null);
  const lastZeroRefetchAtRef = useRef<number>(0);
  const previousStateRef = useRef<FocusSession['state'] | null>(null);

  const session = sessionQuery.data?.session;
  const myParticipant = sessionQuery.data?.myParticipant ?? null;
  const currentUserId = meQuery.data?.user.id ?? null;
  const isHost =
    session && currentUserId ? session.creatorId === currentUserId : false;
  const isSharedSession = Boolean(session && session.scope !== 'personal');
  const isJoinedParticipant =
    myParticipant !== null && myParticipant.completionState !== 'left';
  const canToggleSharedParticipation = Boolean(
    session &&
      isSharedSession &&
      currentUserId &&
      !isHost &&
      session.state !== 'completed' &&
      session.state !== 'cancelled',
  );

  const syncAnchorFromSession = useCallback((snapshot: FocusSession): void => {
    const nowPerf =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    serverTimeRef.current = snapshot.serverTime;
    perfAnchorRef.current = nowPerf;
    setRemainingSeconds(
      computeServerCalibratedRemainingSeconds(
        snapshot,
        snapshot.serverTime,
        nowPerf,
        nowPerf,
      ),
    );
  }, []);

  useEffect(() => {
    if (session) {
      syncAnchorFromSession(session);
    }
  }, [session, syncAnchorFromSession]);

  // Monitor browser online/offline state for honest FocusOS connection cues.
  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    setIsOnline(window.navigator.onLine);
    const handleOnline = () => {
      setIsOnline(true);
      if (isValidSessionId) {
        void sessionQuery.refetch();
      }
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [isValidSessionId, sessionQuery.refetch]);

  // Re-sync authoritative snapshot when tab regains visibility or focus.
  useEffect(() => {
    if (!isValidSessionId || typeof window === 'undefined') {
      return;
    }
    const handleFocus = () => {
      void sessionQuery.refetch();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void sessionQuery.refetch();
      }
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isValidSessionId, sessionQuery.refetch]);

  const handleWsEvent = useCallback(
    (event: WsEvent) => {
      if (
        event.type === 'session.updated' &&
        event.scope.kind === 'session' &&
        event.scope.id === sessionId
      ) {
        void sessionQuery.refetch();
      }
    },
    [sessionId, sessionQuery.refetch],
  );

  useWsSubscription({
    scopes: [{ kind: 'session', id: sessionId }],
    enabled: Boolean(isValidSessionId && meQuery.data && session),
    onEvent: handleWsEvent,
    onReconnect: () => {
      void sessionQuery.refetch();
    },
  });

  // Auto-navigate to recap only when a live session transitions to completed.
  useEffect(() => {
    if (!session) {
      return;
    }
    const prev = previousStateRef.current;
    previousStateRef.current = session.state;
    if (
      prev !== null &&
      prev !== 'completed' &&
      session.state === 'completed'
    ) {
      router.replace(`/sessions/${session.id}/recap`);
    }
  }, [router, session]);

  // Visual countdown tick anchored to monotonic server offset; never completes locally.
  useEffect(() => {
    if (!session || session.state !== 'running') {
      return;
    }
    const intervalId = window.setInterval(() => {
      const serverTime = serverTimeRef.current ?? session.serverTime;
      const nowPerf =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      const nextRemaining = computeServerCalibratedRemainingSeconds(
        session,
        serverTime,
        perfAnchorRef.current,
        nowPerf,
      );
      setRemainingSeconds(nextRemaining);

      if (nextRemaining === 0 && window.navigator.onLine) {
        const versionKey = `${session.id}:${session.version}`;
        const elapsedSinceLastRefetch = nowPerf - lastZeroRefetchAtRef.current;
        if (
          lastZeroRefetchKeyRef.current !== versionKey ||
          elapsedSinceLastRefetch > 2500
        ) {
          lastZeroRefetchKeyRef.current = versionKey;
          lastZeroRefetchAtRef.current = nowPerf;
          void sessionQuery.refetch();
        }
      }
    }, 500);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [session, sessionQuery.refetch]);

  async function handleAction(
    action: FocusSessionAction['action'],
  ): Promise<void> {
    if (!session) {
      return;
    }
    setActionError(null);
    setPendingAction(action);
    try {
      const updated = await performFocusSessionAction(session.id, {
        action,
        expectedVersion: session.version,
      });
      syncAnchorFromSession(updated);
      queryClient.setQueryData(FOCUS_QUERY_KEYS.detail(session.id), (prev) => {
        if (!prev || typeof prev !== 'object') {
          return { session: updated, myParticipant: null };
        }
        return { ...(prev as object), session: updated };
      });
      await queryClient.invalidateQueries({ queryKey: FOCUS_QUERY_KEYS.list });
      if (updated.state === 'completed') {
        router.push(`/sessions/${updated.id}/recap`);
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        await sessionQuery.refetch();
        setActionError(
          'This session changed on another tab or device. Latest server state has been loaded.',
        );
      } else {
        setActionError(
          error instanceof ApiError
            ? error.message
            : 'Could not update session state right now.',
        );
      }
    } finally {
      setPendingAction(null);
    }
  }

  async function handleMembershipAction(
    mode: 'join' | 'leave',
  ): Promise<void> {
    if (!session) {
      return;
    }
    setActionError(null);
    setPendingAction(mode);
    try {
      if (mode === 'join') {
        await joinFocusSession(session.id);
      } else {
        await leaveFocusSession(session.id);
      }
      await sessionQuery.refetch();
      await queryClient.invalidateQueries({ queryKey: FOCUS_QUERY_KEYS.list });
    } catch (error) {
      setActionError(
        error instanceof ApiError
          ? error.message
          : mode === 'join'
            ? 'Could not join this focus session right now.'
            : 'Could not leave this focus session right now.',
      );
    } finally {
      setPendingAction(null);
    }
  }

  const isUnauthorized =
    sessionQuery.error instanceof ApiError && sessionQuery.error.status === 401;
  const isNotFoundOrDenied =
    !isValidSessionId ||
    (sessionQuery.error instanceof ApiError &&
      (sessionQuery.error.status === 404 || sessionQuery.error.status === 403));

  const exitHref = session?.missionId
    ? `/missions/${session.missionId}`
    : '/home';
  const exitLabel = session?.missionId ? 'Exit Focus to mission' : 'Exit Focus';

  const elapsedSeconds = session
    ? Math.max(0, session.durationSeconds - remainingSeconds)
    : 0;
  const progressPercent =
    session && session.durationSeconds > 0
      ? Math.min(100, Math.round((elapsedSeconds / session.durationSeconds) * 100))
      : 0;

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      {/* Minimal distraction-free FocusOS header (02-UI-UX.md §6) */}
      <header className="sticky top-0 z-20 border-b border-line bg-panel/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 w-full max-w-[1280px] items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href={exitHref}
              className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-[var(--radius-sm)] border border-line bg-panel px-3 py-1.5 text-[14px] leading-[20px] font-medium text-ink transition-colors duration-[var(--duration-fast)] hover:bg-panel-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{exitLabel}</span>
            </Link>

            {session && (
              <div className="hidden min-w-0 items-center gap-2 sm:flex">
                <h1 className="truncate text-[16px] leading-[24px] font-semibold text-ink">
                  {session.title}
                </h1>
                <FocusScopeBadge scope={session.scope} />
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span
              className="hidden items-center gap-1.5 rounded-full border border-line bg-panel-alt px-2.5 py-1 text-[12px] leading-[16px] text-ink-muted md:inline-flex"
              aria-live="polite"
            >
              {isOnline ? (
                <>
                  <Wifi className="h-3.5 w-3.5 text-ok" aria-hidden="true" />
                  <span>Synced</span>
                </>
              ) : (
                <>
                  <WifiOff className="h-3.5 w-3.5 text-warn" aria-hidden="true" />
                  <span>Offline</span>
                </>
              )}
            </span>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main
        id="main-content"
        className="mx-auto flex w-full max-w-[1280px] flex-1 flex-col gap-5 px-4 py-6 sm:px-6"
      >
        {!isOnline && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-warn/55 bg-panel px-4 py-3 text-[14px] leading-[20px] text-ink"
          >
            <div className="flex items-center gap-2">
              <WifiOff
                className="h-4 w-4 shrink-0 text-warn"
                aria-hidden="true"
              />
              <span>
                You appear to be offline. Timer shows an estimated countdown;
                controls resume when reconnected.
              </span>
            </div>
          </div>
        )}

        {isValidSessionId && sessionQuery.isPending && (
          <div
            aria-busy="true"
            aria-label="Loading focus session"
            className="space-y-5"
          >
            <div className="h-52 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
            <div className="grid gap-5 lg:grid-cols-2">
              <div className="h-56 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
              <div className="h-56 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
            </div>
          </div>
        )}

        {isUnauthorized && <AuthRequiredCard />}

        {isNotFoundOrDenied && (
          <Card className="mx-auto my-8 max-w-lg">
            <CardHeader>
              <CardTitle>Focus session unavailable</CardTitle>
              <CardDescription>
                This focus session could not be found or you do not have access
                to open it.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-3">
              <Link
                href="/home"
                className={buttonVariants({ variant: 'primary', size: 'md' })}
              >
                Back to Home
              </Link>
              <Link
                href="/missions"
                className={buttonVariants({ variant: 'secondary', size: 'md' })}
              >
                Open Missions
              </Link>
            </CardContent>
          </Card>
        )}

        {isValidSessionId &&
          sessionQuery.isError &&
          !isUnauthorized &&
          !isNotFoundOrDenied && (
            <ErrorPanel
              title="Could not load focus session"
              message={
                sessionQuery.error instanceof ApiError
                  ? sessionQuery.error.message
                  : 'Unable to fetch this session snapshot right now.'
              }
              requestId={
                sessionQuery.error instanceof ApiError
                  ? sessionQuery.error.requestId
                  : undefined
              }
              onRetry={() => {
                void sessionQuery.refetch();
              }}
            />
          )}

        {session && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 sm:hidden">
              <h1 className="text-[20px] leading-[28px] font-semibold text-ink">
                {session.title}
              </h1>
              <FocusScopeBadge scope={session.scope} />
            </div>

            {actionError && (
              <ErrorPanel
                title="Could not update session"
                message={actionError}
                onRetry={() => {
                  void sessionQuery.refetch();
                }}
                retryLabel="Refresh snapshot"
              />
            )}

            {/* Primary Timer Panel */}
            <section aria-labelledby="focus-timer-heading">
              <Card>
                <CardContent className="flex flex-col items-center gap-5 px-6 py-8 text-center">
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <h2 id="focus-timer-heading" className="sr-only">
                      Session timer
                    </h2>
                    <FocusStateBadge state={session.state} />
                    <span className="rounded-full border border-line bg-panel-alt px-2.5 py-0.5 text-[12px] leading-[16px] text-ink-muted tabular-nums">
                      Planned: {formatDurationSummary(session.durationSeconds)}
                    </span>
                  </div>

                  <div
                    role="timer"
                    aria-live="off"
                    aria-label={`Time remaining: ${formatClockSeconds(remainingSeconds)}`}
                    className="font-ui text-[56px] leading-[64px] font-semibold tracking-tight text-ink tabular-nums sm:text-[72px] sm:leading-[80px]"
                  >
                    {formatClockSeconds(remainingSeconds)}
                  </div>

                  <div className="w-full max-w-md space-y-2">
                    <div
                      role="progressbar"
                      aria-label="Session elapsed progress"
                      aria-valuemin={0}
                      aria-valuemax={session.durationSeconds}
                      aria-valuenow={elapsedSeconds}
                      className="h-2 w-full overflow-hidden rounded-full bg-panel-alt"
                    >
                      <div
                        className="h-full rounded-full bg-accent transition-[width] duration-[var(--duration-normal)] motion-reduce:transition-none"
                        style={{ width: `${progressPercent}%` }}
                      />
                    </div>
                    <p className="text-[12px] leading-[16px] text-ink-muted tabular-nums">
                      Server-calibrated countdown · Accumulated:{' '}
                      {formatClockSeconds(session.accumulatedSeconds)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                    {canToggleSharedParticipation && (
                      isJoinedParticipant ? (
                        <Button
                          variant="secondary"
                          size="lg"
                          loading={pendingAction === 'leave'}
                          disabled={!isOnline || pendingAction !== null}
                          onClick={() => {
                            void handleMembershipAction('leave');
                          }}
                        >
                          <UserMinus className="h-4 w-4" aria-hidden="true" />
                          <span>Leave session</span>
                        </Button>
                      ) : (
                        <Button
                          variant="primary"
                          size="lg"
                          loading={pendingAction === 'join'}
                          disabled={!isOnline || pendingAction !== null}
                          onClick={() => {
                            void handleMembershipAction('join');
                          }}
                        >
                          <UserPlus className="h-4 w-4" aria-hidden="true" />
                          <span>Join session</span>
                        </Button>
                      )
                    )}

                    {session.state === 'scheduled' && (!isSharedSession || (!meQuery.isLoading && isHost)) && (
                      <>
                        <Button
                          variant="primary"
                          size="lg"
                          loading={pendingAction === 'start'}
                          disabled={!isOnline || pendingAction !== null}
                          onClick={() => {
                            void handleAction('start');
                          }}
                        >
                          <Play className="h-4 w-4" aria-hidden="true" />
                          <span>Start</span>
                        </Button>
                        <Button
                          variant="secondary"
                          size="lg"
                          loading={pendingAction === 'cancel'}
                          disabled={!isOnline || pendingAction !== null}
                          onClick={() => {
                            void handleAction('cancel');
                          }}
                        >
                          <XCircle className="h-4 w-4" aria-hidden="true" />
                          <span>Cancel</span>
                        </Button>
                      </>
                    )}

                    {session.state === 'running' && (!isSharedSession || (!meQuery.isLoading && isHost)) && (
                      <>
                        <Button
                          variant="primary"
                          size="lg"
                          loading={pendingAction === 'pause'}
                          disabled={!isOnline || pendingAction !== null}
                          onClick={() => {
                            void handleAction('pause');
                          }}
                        >
                          <Pause className="h-4 w-4" aria-hidden="true" />
                          <span>Pause</span>
                        </Button>
                        <Button
                          variant="secondary"
                          size="lg"
                          loading={pendingAction === 'finish'}
                          disabled={!isOnline || pendingAction !== null}
                          onClick={() => {
                            void handleAction('finish');
                          }}
                        >
                          <Square className="h-4 w-4" aria-hidden="true" />
                          <span>Finish early</span>
                        </Button>
                      </>
                    )}

                    {session.state === 'paused' && (!isSharedSession || (!meQuery.isLoading && isHost)) && (
                      <>
                        <Button
                          variant="primary"
                          size="lg"
                          loading={pendingAction === 'resume'}
                          disabled={!isOnline || pendingAction !== null}
                          onClick={() => {
                            void handleAction('resume');
                          }}
                        >
                          <Play className="h-4 w-4" aria-hidden="true" />
                          <span>Resume</span>
                        </Button>
                        <Button
                          variant="secondary"
                          size="lg"
                          loading={pendingAction === 'finish'}
                          disabled={!isOnline || pendingAction !== null}
                          onClick={() => {
                            void handleAction('finish');
                          }}
                        >
                          <Square className="h-4 w-4" aria-hidden="true" />
                          <span>Finish early</span>
                        </Button>
                      </>
                    )}

                    {session.state === 'completed' && (
                      <Link
                        href={`/sessions/${session.id}/recap`}
                        className={buttonVariants({
                          variant: 'primary',
                          size: 'lg',
                        })}
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>Open session recap</span>
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    )}

                    {session.state === 'cancelled' && (
                      <Link
                        href={exitHref}
                        className={buttonVariants({
                          variant: 'secondary',
                          size: 'lg',
                        })}
                      >
                        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                        <span>{exitLabel}</span>
                      </Link>
                    )}

                    {(session.state === 'running' ||
                      session.state === 'paused') && (
                      <Button
                        variant="tertiary"
                        size="md"
                        disabled={!isOnline || pendingAction !== null}
                        onClick={() => {
                          void sessionQuery.refetch();
                        }}
                      >
                        <RefreshCw className="h-4 w-4" aria-hidden="true" />
                        <span>Sync timer</span>
                      </Button>
                    )}

                    {canToggleSharedParticipation && (
                      <p className="w-full text-[12px] leading-[16px] text-ink-muted">
                        Leaving a shared session only removes you — the host timer
                        continues for other participants.
                      </p>
                    )}
                  </div>
                </CardContent>
              </Card>
            </section>

            {/* FocusOS Split Panes (02-UI-UX.md §6) */}
            <div className="grid gap-5 lg:grid-cols-2">
              <section aria-labelledby="reader-pane-heading">
                <Card subtle className="h-full">
                  <CardHeader>
                    <div className="flex items-center gap-2 text-[14px] leading-[20px] font-semibold text-ink">
                      <BookOpen
                        className="h-4 w-4 text-accent"
                        aria-hidden="true"
                      />
                      <h2 id="reader-pane-heading">Reader &amp; AI Q&amp;A</h2>
                    </div>
                    <CardDescription>
                      Open your private Library PDFs, personal notes, or
                      source-grounded Knowledge Notebooks alongside this focus
                      session.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="flex flex-wrap gap-2.5">
                      <a
                        href="/library"
                        target="_blank"
                        rel="noopener noreferrer"
                        className={buttonVariants({
                          variant: 'secondary',
                          size: 'sm',
                        })}
                      >
                        <BookOpen className="h-4 w-4" aria-hidden="true" />
                        <span>Open Library</span>
                      </a>
                      <a
                        href="/notebooks"
                        target="_blank"
                        rel="noopener noreferrer"
                        className={buttonVariants({
                          variant: 'primary',
                          size: 'sm',
                        })}
                      >
                        <NotebookPen className="h-4 w-4" aria-hidden="true" />
                        <span>Open Notebooks Q&amp;A</span>
                      </a>
                    </div>
                    <p className="rounded-[var(--radius-sm)] border border-dashed border-line bg-panel p-4 text-[13px] leading-[20px] text-ink-muted">
                      Links open in a new tab so your server-timed session and
                      Exit Focus control stay uninterrupted here.
                    </p>
                  </CardContent>
                </Card>
              </section>

              <section aria-labelledby="goal-pane-heading">
                <Card className="h-full">
                  <CardHeader>
                    <div className="flex items-center gap-2 text-[14px] leading-[20px] font-semibold text-ink">
                      <NotebookPen
                        className="h-4 w-4 text-accent"
                        aria-hidden="true"
                      />
                      <h2 id="goal-pane-heading">
                        Session goal &amp; scratchpad
                      </h2>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="rounded-[var(--radius-sm)] border border-line bg-panel-alt p-4">
                      <p className="text-[12px] leading-[16px] font-medium text-ink-muted">
                        Session goal
                      </p>
                      <p className="mt-1 text-[15px] leading-[22px] text-ink">
                        {session.goal && session.goal.trim().length > 0
                          ? session.goal
                          : 'No specific goal was entered for this session.'}
                      </p>
                    </div>

                    <div className="rounded-[var(--radius-sm)] border border-line bg-canvas p-4 text-[13px] leading-[20px] text-ink-muted">
                      Keep quick scratchpad notes locally, or open a resource in
                      your Library to save persistent private notes (Only me).
                      When this session ends, record your private reflection on
                      the recap screen.
                    </div>
                  </CardContent>
                </Card>
              </section>
            </div>
          </>
        )}
      </main>

      <footer className="border-t border-line bg-panel">
        <div className="mx-auto flex w-full max-w-[1280px] flex-wrap items-center justify-between gap-2 px-4 py-3 text-[12px] leading-[16px] text-ink-muted sm:px-6">
          <span className="truncate">
            {session?.goal && session.goal.trim().length > 0
              ? `Goal: ${session.goal}`
              : 'Distraction-quiet FocusOS mode'}
          </span>
          <span>
            {isOnline
              ? 'Connected · Completion is verified by the server'
              : 'Offline · Estimated countdown only'}{' '}
            · Reflection stays private on finish
          </span>
        </div>
      </footer>
    </div>
  );
}
