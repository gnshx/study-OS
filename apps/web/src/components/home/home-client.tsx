'use client';

import type { GoalType, GoalVisibility } from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Lock,
  Plus,
  ShieldCheck,
  Target,
  Trash2,
  Users,
} from 'lucide-react';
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
} from '@/components/ui';
import { ApiError } from '@/lib/api-client';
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

export function HomeClient() {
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

  const [goalType, setGoalType] = useState<GoalType>('coursework');
  const [goalTitle, setGoalTitle] = useState('');
  const [goalIntent, setGoalIntent] = useState('');
  const [goalVisibility, setGoalVisibility] = useState<GoalVisibility>('private');
  const [goalTitleError, setGoalTitleError] = useState<string | null>(null);
  const [goalActionError, setGoalActionError] = useState<string | null>(null);
  const [addingGoal, setAddingGoal] = useState(false);
  const [deletingGoalId, setDeletingGoalId] = useState<string | null>(null);

  const isUnauthorized =
    meQuery.error instanceof ApiError && meQuery.error.status === 401;

  const topicLabelById = new Map<string, string>();
  for (const topic of topicsQuery.data?.data ?? []) {
    topicLabelById.set(topic.id, topic.label);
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
                    ? 'Prepare your goals for upcoming Missions'
                    : 'Complete your profile setup'}
                </CardTitle>
                <CardDescription className="text-[14px] leading-[22px]">
                  {meQuery.data.user.onboardingComplete
                    ? 'The Missions catalog and server-timed FocusOS workspace arrive in EPIC-02. You can add personal study goals below today so they are ready to organize into Learning Missions.'
                    : 'Add your preferred study style, topics, and timezone. All optional fields can be skipped and privacy remains private by default.'}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center gap-3">
                {meQuery.data.user.onboardingComplete ? (
                  <>
                    <Link
                      href="/coming-soon?module=missions"
                      className={buttonVariants({
                        variant: 'primary',
                        size: 'md',
                      })}
                    >
                      <span>Explore upcoming Missions module</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                    <Link
                      href="/settings"
                      className={buttonVariants({
                        variant: 'secondary',
                        size: 'md',
                      })}
                    >
                      Review privacy settings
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
                    <Link
                      href="/settings"
                      className={buttonVariants({
                        variant: 'secondary',
                        size: 'md',
                      })}
                    >
                      Open Settings
                    </Link>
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
