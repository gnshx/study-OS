'use client';

import type { MissionStatus } from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Calendar, CheckCircle2, Plus, Target } from 'lucide-react';
import Link from 'next/link';
import { useId, useState, type FormEvent } from 'react';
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
  MISSIONS_QUERY_KEYS,
  computeProgressPercent,
  createMission,
  formatShortDate,
  listMissions,
  localDateTimeToIso,
} from '@/lib/missions';
import { SESSION_QUERY_KEYS, getMe } from '@/lib/session';
import { MissionStatusBadge } from './status-badges';

type StatusFilter = 'all' | MissionStatus;

const STATUS_FILTERS: ReadonlyArray<{ key: StatusFilter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'draft', label: 'Draft' },
  { key: 'completed', label: 'Completed' },
  { key: 'archived', label: 'Archived' },
];

export function MissionsClient() {
  const queryClient = useQueryClient();

  const titleId = useId();
  const titleErrorId = useId();
  const outcomeId = useId();
  const descriptionId = useId();
  const dueAtId = useId();
  const dueAtErrorId = useId();

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const missionsQuery = useQuery({
    queryKey: MISSIONS_QUERY_KEYS.list,
    queryFn: ({ signal }) => listMissions(signal),
    enabled: meQuery.isSuccess,
    retry: false,
  });

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [title, setTitle] = useState('');
  const [outcome, setOutcome] = useState('');
  const [description, setDescription] = useState('');
  const [dueAtInput, setDueAtInput] = useState('');
  const [titleError, setTitleError] = useState<string | null>(null);
  const [dueAtError, setDueAtError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createdMission, setCreatedMission] = useState<{
    id: string;
    title: string;
  } | null>(null);

  const isUnauthorized =
    (meQuery.error instanceof ApiError && meQuery.error.status === 401) ||
    (missionsQuery.error instanceof ApiError &&
      missionsQuery.error.status === 401);

  const timezone = meQuery.data?.profile.timezone;
  const allMissions = missionsQuery.data?.data ?? [];
  const filteredMissions =
    statusFilter === 'all'
      ? allMissions
      : allMissions.filter((mission) => mission.status === statusFilter);

  async function handleCreateMission(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setFormError(null);
    setCreatedMission(null);

    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0) {
      setTitleError('Enter a title for your mission.');
      return;
    }
    if (trimmedTitle.length > 160) {
      setTitleError('Mission title must be 160 characters or fewer.');
      return;
    }
    setTitleError(null);

    let dueAtIso: string | null = null;
    if (dueAtInput.trim().length > 0) {
      const converted = localDateTimeToIso(dueAtInput);
      if (!converted) {
        setDueAtError('Enter a valid due date and time, or leave it blank.');
        return;
      }
      dueAtIso = converted;
    }
    setDueAtError(null);

    setCreating(true);
    try {
      const mission = await createMission({
        scope: 'personal',
        spaceId: null,
        title: trimmedTitle,
        outcome: outcome.trim(),
        description: description.trim(),
        ...(dueAtIso ? { dueAt: dueAtIso } : {}),
      });
      setTitle('');
      setOutcome('');
      setDescription('');
      setDueAtInput('');
      setCreatedMission({ id: mission.id, title: mission.title });
      await queryClient.invalidateQueries({
        queryKey: MISSIONS_QUERY_KEYS.list,
      });
    } catch (error) {
      setFormError(
        error instanceof ApiError
          ? error.message
          : 'Could not create this mission right now.',
      );
    } finally {
      setCreating(false);
    }
  }

  return (
    <AppShell
      activeNavKey="missions"
      user={meQuery.data?.user ?? null}
      displayName={meQuery.data?.profile.displayName ?? null}
    >
      {(meQuery.isPending || (meQuery.isSuccess && missionsQuery.isPending)) && (
        <div
          aria-busy="true"
          aria-label="Loading missions"
          className="space-y-6"
        >
          <div className="h-9 w-56 animate-pulse rounded bg-panel-alt" />
          <div className="grid gap-5 lg:grid-cols-3">
            <div className="h-44 animate-pulse rounded-[var(--radius-card)] bg-panel-alt lg:col-span-2" />
            <div className="h-72 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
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
          requestId={
            meQuery.error instanceof ApiError
              ? meQuery.error.requestId
              : undefined
          }
          onRetry={() => {
            void meQuery.refetch();
          }}
        />
      )}

      {meQuery.isSuccess && missionsQuery.isError && !isUnauthorized && (
        <ErrorPanel
          title="Could not load missions"
          message={
            missionsQuery.error instanceof ApiError
              ? missionsQuery.error.message
              : 'Unable to fetch your missions right now.'
          }
          requestId={
            missionsQuery.error instanceof ApiError
              ? missionsQuery.error.requestId
              : undefined
          }
          onRetry={() => {
            void missionsQuery.refetch();
          }}
        />
      )}

      {meQuery.isSuccess && missionsQuery.isSuccess && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
                Missions
              </h1>
              <p className="mt-1 text-[14px] leading-[20px] text-ink-muted">
                Organize study outcomes into milestones, tasks, and focused
                sessions. Personal missions stay private to you.
              </p>
            </div>
            <ScopePill scope="personal" />
          </div>

          <div className="grid gap-5 lg:grid-cols-3">
            <section
              aria-labelledby="missions-list-heading"
              className="space-y-4 lg:col-span-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2
                  id="missions-list-heading"
                  className="text-[20px] leading-[28px] font-semibold tracking-tight text-ink"
                >
                  Your missions
                </h2>
                <div
                  role="group"
                  aria-label="Filter missions by status"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {STATUS_FILTERS.map((filter) => {
                    const active = statusFilter === filter.key;
                    return (
                      <button
                        key={filter.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setStatusFilter(filter.key)}
                        className={cn(
                          'min-h-8 rounded-full border px-3 py-1 text-[12px] leading-[16px] font-medium transition-colors duration-[var(--duration-fast)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                          active
                            ? 'border-accent bg-accent text-on-accent'
                            : 'border-line bg-panel text-ink-muted hover:bg-panel-alt hover:text-ink',
                        )}
                      >
                        {filter.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {allMissions.length === 0 ? (
                <EmptyState
                  icon={<Target className="h-5 w-5" />}
                  title="No missions yet"
                  description="Create your first personal Learning Mission using the form on the right. No sample missions or simulated progress are shown here."
                  action={
                    <Link
                      href="/home"
                      className={buttonVariants({
                        variant: 'secondary',
                        size: 'sm',
                      })}
                    >
                      Back to Home
                    </Link>
                  }
                />
              ) : filteredMissions.length === 0 ? (
                <EmptyState
                  icon={<Target className="h-5 w-5" />}
                  title="No missions match this filter"
                  description="Switch back to All to see your other missions."
                  action={
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setStatusFilter('all')}
                    >
                      Show all missions
                    </Button>
                  }
                />
              ) : (
                <ul className="space-y-3">
                  {filteredMissions.map((mission) => {
                    const percent = computeProgressPercent(
                      mission.completedRequiredTasks,
                      mission.totalRequiredTasks,
                    );
                    return (
                      <li key={mission.id}>
                        <Card>
                          <div className="p-5">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <ScopePill scope={mission.scope} />
                                <MissionStatusBadge status={mission.status} />
                              </div>
                              <span className="inline-flex items-center gap-1.5 text-[12px] leading-[16px] text-ink-muted">
                                <Calendar
                                  className="h-3.5 w-3.5 shrink-0"
                                  aria-hidden="true"
                                />
                                <span>{formatShortDate(mission.dueAt, timezone)}</span>
                              </span>
                            </div>

                            <h3 className="mt-3 text-[18px] leading-[26px] font-semibold text-ink">
                              <Link
                                href={`/missions/${mission.id}`}
                                className="rounded-[var(--radius-sm)] hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                              >
                                {mission.title}
                              </Link>
                            </h3>

                            {mission.outcome && (
                              <p className="mt-1 text-[14px] leading-[20px] text-ink-muted">
                                {mission.outcome}
                              </p>
                            )}

                            <div className="mt-4 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] leading-[16px] text-ink-muted">
                                <span className="tabular-nums">
                                  {mission.totalRequiredTasks === 0
                                    ? 'No required tasks yet'
                                    : `${mission.completedRequiredTasks} of ${mission.totalRequiredTasks} required tasks done`}
                                </span>
                                {mission.totalRequiredTasks > 0 && (
                                  <span className="font-medium text-ink tabular-nums">
                                    {percent}%
                                  </span>
                                )}
                              </div>
                              <div
                                role="progressbar"
                                aria-label={`Progress for ${mission.title}`}
                                aria-valuemin={0}
                                aria-valuemax={Math.max(
                                  1,
                                  mission.totalRequiredTasks,
                                )}
                                aria-valuenow={mission.completedRequiredTasks}
                                className="h-2 w-full overflow-hidden rounded-full bg-panel-alt"
                              >
                                <div
                                  className="h-full rounded-full bg-accent transition-[width] duration-[var(--duration-normal)] motion-reduce:transition-none"
                                  style={{ width: `${percent}%` }}
                                />
                              </div>
                            </div>

                            <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
                              <Link
                                href={`/missions/${mission.id}`}
                                className={buttonVariants({
                                  variant: 'secondary',
                                  size: 'sm',
                                })}
                              >
                                <span>Open mission</span>
                                <ArrowRight
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                              </Link>
                            </div>
                          </div>
                        </Card>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section aria-labelledby="create-mission-heading">
              <Card>
                <CardHeader>
                  <CardTitle id="create-mission-heading" className="text-[18px] leading-[26px]">
                    Create personal mission
                  </CardTitle>
                  <CardDescription>
                    Personal missions default to Only me. Add milestones and
                    tasks once created.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {createdMission && (
                    <div
                      role="status"
                      className="mb-4 flex flex-col gap-2 rounded-[var(--radius-sm)] border border-ok/45 bg-panel-alt p-3 text-[13px] leading-[18px] text-ink"
                    >
                      <div className="flex items-center gap-2 font-medium">
                        <CheckCircle2
                          className="h-4 w-4 shrink-0 text-ok"
                          aria-hidden="true"
                        />
                        <span>Created &ldquo;{createdMission.title}&rdquo;.</span>
                      </div>
                      <Link
                        href={`/missions/${createdMission.id}`}
                        className="inline-flex items-center gap-1 font-medium text-accent underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      >
                        <span>Open mission to add milestones</span>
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
                    onSubmit={handleCreateMission}
                    noValidate
                    className="space-y-4"
                  >
                    <div>
                      <label
                        htmlFor={titleId}
                        className="block text-[13px] leading-[18px] font-medium text-ink"
                      >
                        Title <span className="text-err">*</span>
                      </label>
                      <input
                        id={titleId}
                        type="text"
                        required
                        maxLength={160}
                        value={title}
                        onChange={(event) => {
                          setTitle(event.target.value);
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
                        htmlFor={outcomeId}
                        className="block text-[13px] leading-[18px] font-medium text-ink"
                      >
                        Intended outcome
                      </label>
                      <input
                        id={outcomeId}
                        type="text"
                        maxLength={500}
                        value={outcome}
                        onChange={(event) => setOutcome(event.target.value)}
                        className="mt-1 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                      <p className="mt-1 text-[12px] leading-[16px] text-ink-muted">
                        Briefly state what completion looks like (max 500 chars).
                      </p>
                    </div>

                    <div>
                      <label
                        htmlFor={descriptionId}
                        className="block text-[13px] leading-[18px] font-medium text-ink"
                      >
                        Description (optional)
                      </label>
                      <textarea
                        id={descriptionId}
                        rows={3}
                        maxLength={2000}
                        value={description}
                        onChange={(event) => setDescription(event.target.value)}
                        className="mt-1 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor={dueAtId}
                        className="block text-[13px] leading-[18px] font-medium text-ink"
                      >
                        Target due date (optional)
                      </label>
                      <input
                        id={dueAtId}
                        type="datetime-local"
                        value={dueAtInput}
                        onChange={(event) => {
                          setDueAtInput(event.target.value);
                          if (dueAtError) {
                            setDueAtError(null);
                          }
                        }}
                        aria-invalid={Boolean(dueAtError)}
                        aria-describedby={dueAtError ? dueAtErrorId : undefined}
                        className="mt-1 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                      {dueAtError && (
                        <p
                          id={dueAtErrorId}
                          role="alert"
                          className="mt-1 text-[12px] leading-[16px] font-medium text-err"
                        >
                          {dueAtError}
                        </p>
                      )}
                    </div>

                    <Button
                      type="submit"
                      variant="primary"
                      size="md"
                      loading={creating}
                      className="w-full"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      <span>Create mission</span>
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
