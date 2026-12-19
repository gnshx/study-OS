'use client';

import {
  UuidSchema,
  type FocusCompletionSelfReport,
} from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Calendar, CheckCircle2, Save } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { FocusStateBadge } from '@/components/missions/status-badges';
import { AppShell } from '@/components/shell/app-shell';
import { AuthRequiredCard } from '@/components/shell/auth-required-card';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ErrorPanel,
  ScopePill,
  buttonVariants,
  cn,
} from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import {
  FOCUS_QUERY_KEYS,
  FocusReflectionClientSchema,
  MAX_REFLECTION_CHARS,
  SELF_REPORT_DESCRIPTIONS,
  SELF_REPORT_LABELS,
  formatClockSeconds,
  formatDurationSummary,
  getFocusSessionDetail,
  saveFocusReflection,
} from '@/lib/focus';
import { SESSION_QUERY_KEYS, getMe } from '@/lib/session';

const SELF_REPORT_OPTIONS: ReadonlyArray<FocusCompletionSelfReport> = [
  'completed_goal',
  'partial_progress',
  'blocked',
  'ended_early',
];

export interface SessionRecapClientProps {
  sessionId: string;
}

export function SessionRecapClient({ sessionId }: SessionRecapClientProps) {
  const queryClient = useQueryClient();
  const isValidSessionId = UuidSchema.safeParse(sessionId).success;

  const reflectionId = useId();
  const reflectionErrorId = useId();
  const counterId = useId();

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const detailQuery = useQuery({
    queryKey: FOCUS_QUERY_KEYS.detail(sessionId),
    queryFn: ({ signal }) => getFocusSessionDetail(sessionId, signal),
    enabled: meQuery.isSuccess && isValidSessionId,
    retry: false,
  });

  const [selfReport, setSelfReport] =
    useState<FocusCompletionSelfReport>('partial_progress');
  const [reflectionText, setReflectionText] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [saving, setSaving] = useState(false);

  const hydratedSessionIdRef = useRef<string | null>(null);

  useEffect(() => {
    const data = detailQuery.data;
    if (!data || hydratedSessionIdRef.current === data.session.id) {
      return;
    }
    hydratedSessionIdRef.current = data.session.id;
    if (data.myParticipant?.selfReport) {
      setSelfReport(data.myParticipant.selfReport);
    }
    setReflectionText(data.myParticipant?.reflectionPrivate ?? '');
  }, [detailQuery.data]);

  const isUnauthorized =
    (meQuery.error instanceof ApiError && meQuery.error.status === 401) ||
    (detailQuery.error instanceof ApiError && detailQuery.error.status === 401);

  const isNotFoundOrDenied =
    !isValidSessionId ||
    (detailQuery.error instanceof ApiError &&
      (detailQuery.error.status === 404 || detailQuery.error.status === 403));

  const session = detailQuery.data?.session;

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!session) {
      return;
    }
    setSaveError(null);
    setSavedSuccess(false);

    const normalizedReflection =
      reflectionText.trim().length > 0 ? reflectionText.trim() : null;

    const parsed = FocusReflectionClientSchema.safeParse({
      selfReport,
      reflectionPrivate: normalizedReflection,
    });
    if (!parsed.success) {
      setValidationError(
        parsed.error.issues[0]?.message ??
          `Reflection must be ${MAX_REFLECTION_CHARS} characters or fewer.`,
      );
      return;
    }

    setValidationError(null);
    setSaving(true);
    try {
      await saveFocusReflection(session.id, parsed.data);
      setSavedSuccess(true);
      await queryClient.invalidateQueries({
        queryKey: FOCUS_QUERY_KEYS.detail(session.id),
      });
    } catch (error) {
      setSaveError(
        error instanceof ApiError
          ? error.message
          : 'Could not save your reflection right now. Your text is still here — please try again.',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppShell
      activeNavKey="missions"
      user={meQuery.data?.user ?? null}
      displayName={meQuery.data?.profile.displayName ?? null}
    >
      {(meQuery.isPending ||
        (meQuery.isSuccess && isValidSessionId && detailQuery.isPending)) && (
        <div
          aria-busy="true"
          aria-label="Loading session recap"
          className="mx-auto max-w-2xl space-y-5"
        >
          <div className="h-9 w-48 animate-pulse rounded bg-panel-alt" />
          <div className="h-64 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
        </div>
      )}

      {isUnauthorized && <AuthRequiredCard />}

      {meQuery.isSuccess && isNotFoundOrDenied && (
        <Card className="mx-auto max-w-lg">
          <CardHeader>
            <CardTitle>Recap unavailable</CardTitle>
            <CardDescription>
              This focus session could not be found or you do not have access to
              view its recap.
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
              href="/planner"
              className={buttonVariants({ variant: 'secondary', size: 'md' })}
            >
              Open Planner
            </Link>
          </CardContent>
        </Card>
      )}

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
        detailQuery.isError &&
        !isUnauthorized &&
        !isNotFoundOrDenied && (
          <ErrorPanel
            title="Could not load session recap"
            message={
              detailQuery.error instanceof ApiError
                ? detailQuery.error.message
                : 'Unable to fetch this session recap right now.'
            }
            requestId={
              detailQuery.error instanceof ApiError
                ? detailQuery.error.requestId
                : undefined
            }
            onRetry={() => {
              void detailQuery.refetch();
            }}
          />
        )}

      {meQuery.isSuccess && session && (
        <div className="mx-auto max-w-2xl space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link
              href={
                session.missionId ? `/missions/${session.missionId}` : '/home'
              }
              className="inline-flex min-h-9 items-center gap-1.5 rounded-[var(--radius-sm)] text-[14px] leading-[20px] font-medium text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>
                {session.missionId ? 'Back to mission' : 'Back to Home'}
              </span>
            </Link>
            <ScopePill scope="personal" />
          </div>

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center gap-2">
                <FocusStateBadge state={session.state} />
                <span className="text-[12px] leading-[16px] text-ink-muted">
                  Session recap
                </span>
              </div>
              <h1 className="mt-2 text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
                {session.title}
              </h1>
              {session.goal && (
                <CardDescription className="text-[14px] leading-[22px]">
                  Goal: {session.goal}
                </CardDescription>
              )}
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-[var(--radius-sm)] border border-line bg-panel-alt p-4">
                <p className="text-[12px] leading-[16px] font-medium text-ink-muted">
                  Actual elapsed time
                </p>
                <p className="mt-1 text-[24px] leading-[32px] font-semibold text-ink tabular-nums">
                  {formatClockSeconds(session.accumulatedSeconds)}
                </p>
                <p className="mt-0.5 text-[12px] leading-[16px] text-ink-muted">
                  {formatDurationSummary(session.accumulatedSeconds)} recorded by
                  server
                </p>
              </div>
              <div className="rounded-[var(--radius-sm)] border border-line bg-canvas p-4">
                <p className="text-[12px] leading-[16px] font-medium text-ink-muted">
                  Planned duration
                </p>
                <p className="mt-1 text-[24px] leading-[32px] font-semibold text-ink tabular-nums">
                  {formatClockSeconds(session.durationSeconds)}
                </p>
                <p className="mt-0.5 text-[12px] leading-[16px] text-ink-muted">
                  {formatDurationSummary(session.durationSeconds)} planned
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-[20px] leading-[28px]">
                  Private reflection
                </CardTitle>
                <ScopePill scope="personal" />
              </div>
              <CardDescription>
                Your outcome rating and reflection are stored privately for you
                alone.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {savedSuccess && (
                <div
                  role="status"
                  className="mb-4 flex items-center gap-2 rounded-[var(--radius-sm)] border border-ok/45 bg-panel-alt px-4 py-3 text-[14px] leading-[20px] text-ink"
                >
                  <CheckCircle2
                    className="h-4 w-4 shrink-0 text-ok"
                    aria-hidden="true"
                  />
                  <span>Reflection saved privately (Only me).</span>
                </div>
              )}

              {saveError && (
                <div className="mb-4">
                  <ErrorPanel title="Could not save reflection" message={saveError} />
                </div>
              )}

              <form onSubmit={handleSubmit} noValidate className="space-y-5">
                <fieldset className="space-y-2.5">
                  <legend className="text-[14px] leading-[20px] font-medium text-ink">
                    How did this session go?
                  </legend>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {SELF_REPORT_OPTIONS.map((option) => {
                      const selected = selfReport === option;
                      const optionId = `self-report-${option}`;
                      return (
                        <label
                          key={option}
                          htmlFor={optionId}
                          className={cn(
                            'flex cursor-pointer items-start gap-3 rounded-[var(--radius-sm)] border p-3.5 transition-colors duration-[var(--duration-fast)] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent',
                            selected
                              ? 'border-accent bg-accent/10 text-ink'
                              : 'border-line bg-canvas text-ink hover:bg-panel-alt',
                          )}
                        >
                          <input
                            id={optionId}
                            type="radio"
                            name="selfReport"
                            value={option}
                            checked={selected}
                            onChange={() => setSelfReport(option)}
                            className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-primary)]"
                          />
                          <span>
                            <span className="block text-[14px] leading-[20px] font-medium text-ink">
                              {SELF_REPORT_LABELS[option]}
                            </span>
                            <span className="mt-0.5 block text-[12px] leading-[16px] text-ink-muted">
                              {SELF_REPORT_DESCRIPTIONS[option]}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor={reflectionId}
                      className="text-[14px] leading-[20px] font-medium text-ink"
                    >
                      Reflection notes (optional)
                    </label>
                    <span
                      id={counterId}
                      className={cn(
                        'text-[12px] leading-[16px] tabular-nums',
                        reflectionText.length > MAX_REFLECTION_CHARS
                          ? 'font-medium text-err'
                          : 'text-ink-muted',
                      )}
                    >
                      {reflectionText.length} / {MAX_REFLECTION_CHARS}
                    </span>
                  </div>
                  <textarea
                    id={reflectionId}
                    rows={5}
                    maxLength={MAX_REFLECTION_CHARS}
                    value={reflectionText}
                    onChange={(event) => {
                      setReflectionText(event.target.value);
                      if (validationError) {
                        setValidationError(null);
                      }
                      if (savedSuccess) {
                        setSavedSuccess(false);
                      }
                    }}
                    aria-invalid={Boolean(validationError)}
                    aria-describedby={
                      validationError
                        ? `${counterId} ${reflectionErrorId}`
                        : counterId
                    }
                    className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  />
                  {validationError && (
                    <p
                      id={reflectionErrorId}
                      role="alert"
                      className="mt-1 text-[12px] leading-[16px] font-medium text-err"
                    >
                      {validationError}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={
                        session.missionId
                          ? `/missions/${session.missionId}`
                          : '/home'
                      }
                      className={buttonVariants({
                        variant: 'secondary',
                        size: 'md',
                      })}
                    >
                      {session.missionId ? 'Return to mission' : 'Go to Home'}
                    </Link>
                    <Link
                      href="/planner"
                      className={buttonVariants({
                        variant: 'tertiary',
                        size: 'md',
                      })}
                    >
                      <Calendar className="h-4 w-4" aria-hidden="true" />
                      <span>Planner</span>
                    </Link>
                  </div>

                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    loading={saving}
                  >
                    <Save className="h-4 w-4" aria-hidden="true" />
                    <span>Save reflection</span>
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}
    </AppShell>
  );
}
