'use client';

import type { GoalType, GoalVisibility } from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  BookOpen,
  Calendar,
  Clock,
  Lock,
  Play,
  Plus,
  ShieldCheck,
  Target,
  Trash2,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import {
  FocusStateBadge,
  MissionStatusBadge,
} from '@/components/missions/status-badges';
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
} from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import {
  FOCUS_QUERY_KEYS,
  createFocusSession,
  formatDurationSummary,
  listSessions,
} from '@/lib/focus';
import {
  LIBRARY_QUERY_KEYS,
  RESOURCE_LIFECYCLE_LABELS,
  listResources,
} from '@/lib/library';
import {
  MISSIONS_QUERY_KEYS,
  computeProgressPercent,
  formatShortDate,
  listMissions,
} from '@/lib/missions';
import {
  GOAL_TYPE_LABELS,
  GOAL_VISIBILITY_LABELS,
  SESSION_QUERY_KEYS,
  STUDY_STYLE_LABELS,
  createGoal,
  deleteGoal,
  getMe,
  getTopics,
} from '@/lib/session';

const GOAL_TYPE_OPTIONS: ReadonlyArray<GoalType> = [
  'exam_prep',
  'coursework',
  'skill_building',
  'research',
  'project',
  'other',
];

function formatSessionDateTime(iso: string, timezone?: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return '';
  }
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(parsed);
  } catch {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(parsed);
  }
}

export function HomeClient() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const titleId = useId();
  const titleErrorId = useId();
  const typeId = useId();
  const intentId = useId();
  const visibilityId = useId();

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const topicsQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.topics,
    queryFn: ({ signal }) => getTopics(signal),
    enabled: meQuery.isSuccess,
    retry: false,
  });

  const missionsQuery = useQuery({
    queryKey: MISSIONS_QUERY_KEYS.list,
    queryFn: ({ signal }) => listMissions(signal),
    enabled: meQuery.isSuccess,
    retry: false,
  });

  const sessionsQuery = useQuery({
    queryKey: FOCUS_QUERY_KEYS.list,
    queryFn: ({ signal }) => listSessions(signal),
    enabled: meQuery.isSuccess,
    retry: false,
  });

  const resourcesQuery = useQuery({
    queryKey: LIBRARY_QUERY_KEYS.resources,
    queryFn: ({ signal }) => listResources(signal),
    enabled: meQuery.isSuccess,
    retry: false,
  });

  const recentLibraryItems = (resourcesQuery.data?.data ?? [])
    .filter((item) => item.deletedAt === null && item.lifecycle !== 'deleted')
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, 4);

  const [goalType, setGoalType] = useState<GoalType>('coursework');
  const [goalTitle, setGoalTitle] = useState('');
  const [goalIntent, setGoalIntent] = useState('');
  const [goalVisibility, setGoalVisibility] = useState<GoalVisibility>('private');
  const [goalTitleError, setGoalTitleError] = useState<string | null>(null);
  const [goalActionError, setGoalActionError] = useState<string | null>(null);
  const [addingGoal, setAddingGoal] = useState(false);
  const [deletingGoalId, setDeletingGoalId] = useState<string | null>(null);

  const [startingSoloFocus, setStartingSoloFocus] = useState(false);
  const [focusLaunchError, setFocusLaunchError] = useState<string | null>(null);

  const isUnauthorized =
    meQuery.error instanceof ApiError && meQuery.error.status === 401;

  const topicLabelById = new Map<string, string>();
  for (const topic of topicsQuery.data?.data ?? []) {
    topicLabelById.set(topic.id, topic.label);
  }

  const timezone = meQuery.data?.profile.timezone;
  const activeMissions = (missionsQuery.data?.data ?? [])
    .filter((mission) => mission.status === 'active' || mission.status === 'draft')
    .slice(0, 4);
  const upcomingOrRecentSessions = [...(sessionsQuery.data?.data ?? [])]
    .sort((a, b) => Date.parse(b.plannedStartAt) - Date.parse(a.plannedStartAt))
    .slice(0, 4);

  async function handleQuickSoloFocus(): Promise<void> {
    setFocusLaunchError(null);
    setStartingSoloFocus(true);
    try {
      const session = await createFocusSession({
        scope: 'personal',
        spaceId: null,
        missionId: null,
        title: 'Solo focus session',
        goal: '',
        durationSeconds: 1500,
      });
      await queryClient.invalidateQueries({ queryKey: FOCUS_QUERY_KEYS.list });
      router.push(`/focus/${session.id}`);
    } catch (error) {
      setFocusLaunchError(
        error instanceof ApiError
          ? error.message
          : 'Could not start a solo focus session right now.',
      );
      setStartingSoloFocus(false);
    }
  }

  async function handleAddGoal(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setGoalActionError(null);
    const trimmedTitle = goalTitle.trim();
    if (trimmedTitle.length === 0) {
      setGoalTitleError('Enter a short title for your goal.');
      return;
    }
    if (trimmedTitle.length > 160) {
      setGoalTitleError('Goal title must be 160 characters or fewer.');
      return;
    }

    setGoalTitleError(null);
    setAddingGoal(true);
    try {
      const trimmedIntent = goalIntent.trim();
      await createGoal({
        goalType,
        title: trimmedTitle,
        intent: trimmedIntent.length > 0 ? trimmedIntent : undefined,
        visibility: goalVisibility,
      });
      setGoalTitle('');
      setGoalIntent('');
      setGoalVisibility('private');
      await queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEYS.me });
    } catch (error) {
      setGoalActionError(
        error instanceof ApiError
          ? error.message
          : 'Could not add this goal right now.',
      );
    } finally {
      setAddingGoal(false);
    }
  }

  async function handleDeleteGoal(goalId: string): Promise<void> {
    setGoalActionError(null);
    setDeletingGoalId(goalId);
    try {
      await deleteGoal(goalId);
      await queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEYS.me });
    } catch (error) {
      setGoalActionError(
        error instanceof ApiError
          ? error.message
          : 'Could not remove this goal right now.',
      );
    } finally {
      setDeletingGoalId(null);
    }
  }

  return (
    <AppShell
      activeNavKey="home"
      user={meQuery.data?.user ?? null}
      displayName={meQuery.data?.profile.displayName ?? null}
    >
      {meQuery.isPending && (
        <div
          aria-busy="true"
          aria-label="Loading workspace dashboard"
          className="space-y-6"
        >
          <div className="h-9 w-64 animate-pulse rounded bg-panel-alt" />
          <div className="grid gap-5 lg:grid-cols-3">
            <div className="h-44 animate-pulse rounded-[var(--radius-card)] bg-panel-alt lg:col-span-2" />
            <div className="h-44 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
          </div>
        </div>
      )}

      {isUnauthorized && <AuthRequiredCard />}

      {meQuery.isError && !isUnauthorized && (
        <ErrorPanel
          title="Could not load Home"
          message={
            meQuery.error instanceof ApiError
              ? meQuery.error.message
              : 'Unable to fetch your StudyOS dashboard right now.'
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

      {meQuery.isSuccess && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
                Welcome, {meQuery.data.profile.displayName}
              </h1>
              <p className="mt-1 text-[14px] leading-[20px] text-ink-muted">
                Your personal workspace in StudyOS. Everything here stays
                private unless you explicitly share it.
              </p>
            </div>
            <ScopePill scope="personal" />
          </div>

          {focusLaunchError && (
            <ErrorPanel
              title="Could not start focus session"
              message={focusLaunchError}
            />
          )}

          <div className="grid gap-5 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[12px] leading-[16px] font-medium text-ink-muted">
                    <Target className="h-4 w-4 text-accent" aria-hidden="true" />
                    <span>Next meaningful action</span>
                  </span>
                  <span className="rounded-full border border-line bg-panel-alt px-2.5 py-0.5 font-code text-[11px] leading-[16px] text-ink-muted">
                    {meQuery.data.user.onboardingComplete
                      ? 'Profile ready'
                      : 'Setup incomplete'}
                  </span>
                </div>
                <CardTitle className="mt-2 text-[20px] leading-[28px]">
                  {meQuery.data.user.onboardingComplete
                    ? 'Start a calm focus session or open a mission'
                    : 'Complete your profile setup'}
                </CardTitle>
                <CardDescription className="text-[14px] leading-[22px]">
                  {meQuery.data.user.onboardingComplete
                    ? 'Launch a distraction-free 25-minute solo FocusOS session calibrated to the server clock, or organize your milestones in Missions and Planner.'
                    : 'Add your preferred study style, topics, and timezone. All optional fields can be skipped and privacy remains private by default.'}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center gap-3">
                {meQuery.data.user.onboardingComplete ? (
                  <>
                    <Button
                      variant="primary"
                      size="md"
                      loading={startingSoloFocus}
                      onClick={() => {
                        void handleQuickSoloFocus();
                      }}
                    >
                      <Play className="h-4 w-4" aria-hidden="true" />
                      <span>Start 25-min solo focus</span>
                    </Button>
                    <Link
                      href="/missions"
                      className={buttonVariants({
                        variant: 'secondary',
                        size: 'md',
                      })}
                    >
                      <Target className="h-4 w-4" aria-hidden="true" />
                      <span>Open Missions</span>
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
                  </>
                ) : (
                  <>
                    <Link
                      href="/onboarding"
                      className={buttonVariants({
                        variant: 'primary',
                        size: 'md',
                      })}
                    >
                      <span>Complete onboarding</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                    <Button
                      variant="secondary"
                      size="md"
                      loading={startingSoloFocus}
                      onClick={() => {
                        void handleQuickSoloFocus();
                      }}
                    >
                      <Play className="h-4 w-4" aria-hidden="true" />
                      <span>Start 25-min solo focus</span>
                    </Button>
                  </>
                )}
              </CardContent>
            </Card>

            <Card subtle>
              <CardHeader>
                <div className="flex items-center gap-2 text-[14px] leading-[20px] font-semibold text-ink">
                  <ShieldCheck className="h-4 w-4 text-ok" aria-hidden="true" />
                  <span>Privacy &amp; profile readiness</span>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-[13px] leading-[19px]">
                <dl className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-muted">Visibility</dt>
                    <dd className="font-medium text-ink">
                      {meQuery.data.profile.discoverable
                        ? 'Discoverable (opt-in)'
                        : 'Only me (private)'}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-muted">Buddy memory</dt>
                    <dd className="font-medium text-ink">
                      {meQuery.data.preferences.memoryConsent ? 'On' : 'Off'}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-muted">Study style</dt>
                    <dd className="font-medium text-ink">
                      {STUDY_STYLE_LABELS[meQuery.data.profile.style]}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-muted">Timezone</dt>
                    <dd className="font-code text-[12px] text-ink">
                      {meQuery.data.profile.timezone}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-muted">Topics selected</dt>
                    <dd className="font-medium text-ink">
                      {meQuery.data.profile.topicIds.length}
                    </dd>
                  </div>
                </dl>

                {meQuery.data.profile.topicIds.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 border-t border-line pt-3">
                    {meQuery.data.profile.topicIds.map((topicId) => (
                      <span
                        key={topicId}
                        className="rounded-full border border-line bg-panel px-2.5 py-0.5 text-[12px] leading-[16px] text-ink"
                      >
                        {topicLabelById.get(topicId) ?? 'Topic'}
                      </span>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <section
              aria-labelledby="home-missions-heading"
              className="space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h2
                  id="home-missions-heading"
                  className="text-[20px] leading-[28px] font-semibold tracking-tight text-ink"
                >
                  Active missions
                </h2>
                <Link
                  href="/missions"
                  className="inline-flex items-center gap-1 text-[13px] leading-[18px] font-medium text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <span>View all</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>

              {missionsQuery.isPending && (
                <div className="h-32 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
              )}

              {missionsQuery.isError && (
                <ErrorPanel
                  title="Could not load missions"
                  message="Unable to load your active missions right now."
                  onRetry={() => {
                    void missionsQuery.refetch();
                  }}
                />
              )}

              {missionsQuery.isSuccess && activeMissions.length === 0 && (
                <EmptyState
                  icon={<Target className="h-5 w-5" />}
                  title="No active missions"
                  description="Create a Learning Mission to group milestones, required tasks, and focus sessions."
                  action={
                    <Link
                      href="/missions"
                      className={buttonVariants({
                        variant: 'secondary',
                        size: 'sm',
                      })}
                    >
                      Create mission
                    </Link>
                  }
                />
              )}

              {missionsQuery.isSuccess && activeMissions.length > 0 && (
                <ul className="space-y-3">
                  {activeMissions.map((mission) => {
                    const percent = computeProgressPercent(
                      mission.completedRequiredTasks,
                      mission.totalRequiredTasks,
                    );
                    return (
                      <li key={mission.id}>
                        <Card>
                          <div className="p-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <ScopePill scope={mission.scope} />
                                <MissionStatusBadge status={mission.status} />
                              </div>
                              <span className="text-[12px] leading-[16px] text-ink-muted">
                                {formatShortDate(mission.dueAt, timezone)}
                              </span>
                            </div>
                            <h3 className="mt-2.5 text-[16px] leading-[24px] font-semibold text-ink">
                              <Link
                                href={`/missions/${mission.id}`}
                                className="hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                              >
                                {mission.title}
                              </Link>
                            </h3>
                            <div className="mt-3 space-y-1.5">
                              <div className="flex items-center justify-between text-[12px] leading-[16px] text-ink-muted tabular-nums">
                                <span>
                                  {mission.totalRequiredTasks === 0
                                    ? 'No required tasks yet'
                                    : `${mission.completedRequiredTasks} / ${mission.totalRequiredTasks} required done`}
                                </span>
                                {mission.totalRequiredTasks > 0 && (
                                  <span className="font-medium text-ink">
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
                                className="h-1.5 w-full overflow-hidden rounded-full bg-panel-alt"
                              >
                                <div
                                  className="h-full rounded-full bg-accent transition-[width] duration-[var(--duration-normal)] motion-reduce:transition-none"
                                  style={{ width: `${percent}%` }}
                                />
                              </div>
                            </div>
                          </div>
                        </Card>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section
              aria-labelledby="home-sessions-heading"
              className="space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h2
                  id="home-sessions-heading"
                  className="text-[20px] leading-[28px] font-semibold tracking-tight text-ink"
                >
                  Focus sessions
                </h2>
                <Link
                  href="/planner"
                  className="inline-flex items-center gap-1 text-[13px] leading-[18px] font-medium text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <span>Open planner</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>

              {sessionsQuery.isPending && (
                <div className="h-32 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
              )}

              {sessionsQuery.isError && (
                <ErrorPanel
                  title="Could not load sessions"
                  message="Unable to load your focus sessions right now."
                  onRetry={() => {
                    void sessionsQuery.refetch();
                  }}
                />
              )}

              {sessionsQuery.isSuccess &&
                upcomingOrRecentSessions.length === 0 && (
                  <EmptyState
                    icon={<Clock className="h-5 w-5" />}
                    title="No focus sessions yet"
                    description="Start a 25-minute solo block above or schedule one in Planner."
                    action={
                      <Link
                        href="/planner"
                        className={buttonVariants({
                          variant: 'secondary',
                          size: 'sm',
                        })}
                      >
                        Schedule in Planner
                      </Link>
                    }
                  />
                )}

              {sessionsQuery.isSuccess &&
                upcomingOrRecentSessions.length > 0 && (
                  <ul className="space-y-3">
                    {upcomingOrRecentSessions.map((session) => {
                      const href =
                        session.state === 'completed'
                          ? `/sessions/${session.id}/recap`
                          : `/focus/${session.id}`;
                      return (
                        <li key={session.id}>
                          <Card>
                            <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <FocusStateBadge state={session.state} />
                                  <span className="text-[12px] leading-[16px] text-ink-muted tabular-nums">
                                    {formatDurationSummary(
                                      session.durationSeconds,
                                    )}
                                  </span>
                                </div>
                                <h3 className="mt-2 truncate text-[15px] leading-[22px] font-semibold text-ink">
                                  <Link
                                    href={href}
                                    className="hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                                  >
                                    {session.title}
                                  </Link>
                                </h3>
                                <p className="mt-0.5 text-[12px] leading-[16px] text-ink-muted">
                                  {formatSessionDateTime(
                                    session.plannedStartAt,
                                    timezone,
                                  )}
                                </p>
                              </div>
                              <Link
                                href={href}
                                className={buttonVariants({
                                  variant: 'secondary',
                                  size: 'sm',
                                })}
                              >
                                {session.state === 'completed' ? 'Recap' : 'Open'}
                              </Link>
                            </div>
                          </Card>
                        </li>
                      );
                    })}
                  </ul>
                )}
            </section>
          </div>

          <section aria-labelledby="recent-library-heading" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="recent-library-heading"
                className="text-[20px] leading-[28px] font-semibold tracking-tight text-ink"
              >
                Recent library items
              </h2>
              <Link
                href="/library"
                className="inline-flex items-center gap-1 text-[13px] font-medium text-accent hover:underline"
              >
                <span>Open Library</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            {resourcesQuery.isLoading ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="h-20 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
                <div className="h-20 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
              </div>
            ) : resourcesQuery.isError ? (
              <ErrorPanel
                title="Could not load library items"
                message="Unable to fetch your recent study resources right now."
                onRetry={() => {
                  void resourcesQuery.refetch();
                }}
              />
            ) : recentLibraryItems.length === 0 ? (
              <EmptyState
                icon={<BookOpen className="h-5 w-5" />}
                title="No library items yet"
                description="Upload a PDF or save a study link in your private Library to access it quickly from Home."
                action={
                  <Link
                    href="/library"
                    className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                  >
                    Go to Library
                  </Link>
                }
              />
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {recentLibraryItems.map((item) => (
                  <li key={item.id}>
                    <Card className="h-full">
                      <div className="flex items-start justify-between gap-3 p-4">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <ScopePill scope={item.scope} />
                            <span className="text-[11px] text-ink-muted">
                              {RESOURCE_LIFECYCLE_LABELS[item.lifecycle]}
                            </span>
                          </div>
                          <h3 className="truncate text-[15px] leading-[22px] font-semibold text-ink">
                            <Link
                              href={`/resources/${encodeURIComponent(item.id)}`}
                              className="hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                            >
                              {item.title}
                            </Link>
                          </h3>
                          <p className="text-[12px] text-ink-muted">
                            {item.kind.toUpperCase()} · Updated{' '}
                            {formatShortDate(item.updatedAt, timezone)}
                          </p>
                        </div>
                        <Link
                          href={`/resources/${encodeURIComponent(item.id)}`}
                          className={buttonVariants({
                            variant: 'secondary',
                            size: 'sm',
                          })}
                        >
                          Open
                        </Link>
                      </div>
                    </Card>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="goals-heading" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="goals-heading"
                className="text-[20px] leading-[28px] font-semibold tracking-tight text-ink"
              >
                Active study goals
              </h2>
              <span className="text-[12px] leading-[16px] text-ink-muted">
                {meQuery.data.profile.goals.length}{' '}
                {meQuery.data.profile.goals.length === 1 ? 'goal' : 'goals'}
              </span>
            </div>

            {goalActionError && (
              <ErrorPanel
                title="Goal update failed"
                message={goalActionError}
              />
            )}

            <div className="grid gap-5 lg:grid-cols-3">
              <div className="space-y-3 lg:col-span-2">
                {meQuery.data.profile.goals.length === 0 ? (
                  <EmptyState
                    icon={<Target className="h-5 w-5" />}
                    title="No study goals yet"
                    description="Add a personal goal on the right to capture what you are working toward. No sample goals, streaks, or partner activity are fabricated here."
                  />
                ) : (
                  <ul className="space-y-3">
                    {meQuery.data.profile.goals.map((goal) => (
                      <li key={goal.id}>
                        <Card>
                          <div className="flex flex-wrap items-start justify-between gap-4 p-5">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded-full border border-line bg-panel-alt px-2.5 py-0.5 text-[11px] leading-[16px] font-medium text-ink">
                                  {GOAL_TYPE_LABELS[goal.goalType]}
                                </span>
                                <span className="inline-flex items-center gap-1 rounded-full border border-line bg-canvas px-2.5 py-0.5 text-[11px] leading-[16px] font-medium text-ink-muted">
                                  {goal.visibility === 'private' ? (
                                    <Lock
                                      className="h-3 w-3 shrink-0"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <Users
                                      className="h-3 w-3 shrink-0 text-accent"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span>
                                    {GOAL_VISIBILITY_LABELS[goal.visibility]}
                                  </span>
                                </span>
                              </div>
                              <h3 className="mt-2.5 text-[16px] leading-[24px] font-semibold text-ink">
                                {goal.title}
                              </h3>
                              {goal.intent && (
                                <p className="mt-1 text-[14px] leading-[20px] text-ink-muted">
                                  {goal.intent}
                                </p>
                              )}
                            </div>

                            <Button
                              type="button"
                              variant="tertiary"
                              size="sm"
                              loading={deletingGoalId === goal.id}
                              aria-label={`Remove goal ${goal.title}`}
                              onClick={() => {
                                void handleDeleteGoal(goal.id);
                              }}
                              className="text-ink-muted hover:text-err"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                              <span>Remove</span>
                            </Button>
                          </div>
                        </Card>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <Card>
                <CardHeader>
                  <CardTitle className="text-[16px] leading-[24px]">
                    Add a goal
                  </CardTitle>
                  <CardDescription>
                    Goals default to Only me (private).
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleAddGoal} noValidate className="space-y-4">
                    <div>
                      <label
                        htmlFor={titleId}
                        className="block text-[13px] leading-[18px] font-medium text-ink"
                      >
                        Goal title <span className="text-err">*</span>
                      </label>
                      <input
                        id={titleId}
                        type="text"
                        required
                        maxLength={160}
                        value={goalTitle}
                        onChange={(event) => {
                          setGoalTitle(event.target.value);
                          if (goalTitleError) {
                            setGoalTitleError(null);
                          }
                        }}
                        aria-invalid={Boolean(goalTitleError)}
                        aria-describedby={goalTitleError ? titleErrorId : undefined}
                        className="mt-1 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                      {goalTitleError && (
                        <p
                          id={titleErrorId}
                          role="alert"
                          className="mt-1 text-[12px] leading-[16px] font-medium text-err"
                        >
                          {goalTitleError}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor={typeId}
                        className="block text-[13px] leading-[18px] font-medium text-ink"
                      >
                        Goal type
                      </label>
                      <select
                        id={typeId}
                        value={goalType}
                        onChange={(event) =>
                          setGoalType(event.target.value as GoalType)
                        }
                        className="mt-1 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      >
                        {GOAL_TYPE_OPTIONS.map((option) => (
                          <option key={option} value={option}>
                            {GOAL_TYPE_LABELS[option]}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor={intentId}
                        className="block text-[13px] leading-[18px] font-medium text-ink"
                      >
                        Notes or intent (optional)
                      </label>
                      <textarea
                        id={intentId}
                        rows={2}
                        maxLength={400}
                        value={goalIntent}
                        onChange={(event) => setGoalIntent(event.target.value)}
                        className="mt-1 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor={visibilityId}
                        className="block text-[13px] leading-[18px] font-medium text-ink"
                      >
                        Visibility
                      </label>
                      <select
                        id={visibilityId}
                        value={goalVisibility}
                        onChange={(event) =>
                          setGoalVisibility(event.target.value as GoalVisibility)
                        }
                        className="mt-1 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      >
                        <option value="private">Only me (private)</option>
                        <option value="discoverable">
                          Discoverable (if profile opted in)
                        </option>
                      </select>
                    </div>

                    <Button
                      type="submit"
                      variant="primary"
                      size="md"
                      loading={addingGoal}
                      className="w-full"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      <span>Add goal</span>
                    </Button>
                  </form>
                </CardContent>
              </Card>
            </div>
          </section>
        </div>
      )}
    </AppShell>
  );
}
