'use client';

import {
  GoalTypeSchema,
  StudyStyleSchema,
  type GoalType,
  type PublicProfileProjection,
  type StudyStyle,
} from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  CalendarClock,
  CheckCircle2,
  Compass,
  Flag,
  Send,
  Settings,
  Users,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useId, useState } from 'react';
import { ReportDialog, type ReportTarget } from '@/components/safety/report-dialog';
import { AppShell } from '@/components/shell/app-shell';
import { AuthRequiredCard } from '@/components/shell/auth-required-card';
import { ConfirmDialog } from '@/components/shell/confirm-dialog';
import { ConnectDialog } from '@/components/social/connect-dialog';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorPanel,
  buttonVariants,
  cn,
} from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import {
  DECLARED_LEVEL_LABELS,
  GOAL_TYPE_LABELS,
  SESSION_QUERY_KEYS,
  STUDY_STYLE_LABELS,
  getInitials,
  getMe,
  getTopics,
} from '@/lib/session';
import {
  SOCIAL_QUERY_KEYS,
  blockUser,
  discoverProfiles,
  type DiscoverFilters,
} from '@/lib/social';

export function DiscoverClient() {
  const queryClient = useQueryClient();

  const topicFilterId = useId();
  const goalFilterId = useId();
  const styleFilterId = useId();
  const languageFilterId = useId();
  const overlapFilterId = useId();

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

  const [filters, setFilters] = useState<DiscoverFilters>({
    topicId: '',
    goalType: '',
    style: '',
    language: '',
    hasOverlap: false,
  });
  const [cursorHistory, setCursorHistory] = useState<string[]>([]);

  const activeFilters: DiscoverFilters = {
    ...filters,
    cursor: cursorHistory[cursorHistory.length - 1],
  };

  const discoverQuery = useQuery({
    queryKey: SOCIAL_QUERY_KEYS.discover(activeFilters),
    queryFn: ({ signal }) => discoverProfiles(activeFilters, signal),
    enabled: meQuery.isSuccess,
    retry: false,
  });

  const [connectTarget, setConnectTarget] = useState<{
    userId: string;
    displayName: string;
  } | null>(null);
  const [blockTarget, setBlockTarget] = useState<{
    userId: string;
    displayName: string;
  } | null>(null);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  const [blocking, setBlocking] = useState(false);
  const [blockError, setBlockError] = useState<string | null>(null);
  const [requestedUserIds, setRequestedUserIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [banner, setBanner] = useState<string | null>(null);

  const isUnauthorized =
    (meQuery.error instanceof ApiError && meQuery.error.status === 401) ||
    (discoverQuery.error instanceof ApiError &&
      discoverQuery.error.status === 401);

  const topics = topicsQuery.data?.data ?? [];
  const topicLabels = new Map(topics.map((topic) => [topic.id, topic.label]));
  const candidates: PublicProfileProjection[] = discoverQuery.data?.data ?? [];
  const nextCursor = discoverQuery.data?.nextCursor ?? null;

  function updateFilter<K extends keyof DiscoverFilters>(
    key: K,
    value: DiscoverFilters[K],
  ): void {
    setCursorHistory([]);
    setFilters((prev) => ({ ...prev, [key]: value }));
  }

  function resetFilters(): void {
    setCursorHistory([]);
    setFilters({
      topicId: '',
      goalType: '',
      style: '',
      language: '',
      hasOverlap: false,
    });
  }

  async function handleConfirmBlock(): Promise<void> {
    if (!blockTarget) {
      return;
    }
    setBlocking(true);
    setBlockError(null);
    try {
      await blockUser(blockTarget.userId);
      setBanner(
        `Blocked ${blockTarget.displayName}. They will not appear in discovery and direct messaging is disabled.`,
      );
      setBlockTarget(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['discover'] }),
        queryClient.invalidateQueries({
          queryKey: SOCIAL_QUERY_KEYS.connections,
        }),
        queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.blocks }),
      ]);
    } catch (error) {
      setBlockError(
        error instanceof ApiError
          ? error.message
          : 'Could not block this account right now.',
      );
    } finally {
      setBlocking(false);
    }
  }

  return (
    <AppShell
      activeNavKey="discover"
      user={meQuery.data?.user ?? null}
      displayName={meQuery.data?.profile.displayName ?? null}
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h1 className="text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
              Discover study partners
            </h1>
            <p className="max-w-2xl text-[14px] leading-[20px] text-ink-muted">
              Only adults who explicitly opt into discovery appear here. Cards
              show shared academic reasons and coarse schedule overlap — never
              email addresses, photos, or exact schedules.
            </p>
          </div>

          {meQuery.isSuccess && (
            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                href="/connections"
                className={buttonVariants({ variant: 'secondary', size: 'md' })}
              >
                <Users className="h-4 w-4" aria-hidden="true" />
                <span>Connections</span>
              </Link>
              <Link
                href="/spaces"
                className={buttonVariants({ variant: 'tertiary', size: 'md' })}
              >
                <span>Browse Spaces</span>
              </Link>
            </div>
          )}
        </div>

        {meQuery.isPending && (
          <div
            aria-busy="true"
            aria-label="Loading discovery"
            className="space-y-4"
          >
            <div className="h-24 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
            <div className="h-48 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
          </div>
        )}

        {isUnauthorized && <AuthRequiredCard />}

        {meQuery.isError && !isUnauthorized && (
          <ErrorPanel
            title="Could not verify your session"
            message={
              meQuery.error instanceof ApiError
                ? meQuery.error.message
                : 'Unable to load discovery right now.'
            }
            onRetry={() => {
              void meQuery.refetch();
            }}
          />
        )}

        {meQuery.isSuccess && (
          <>
            {!meQuery.data.profile.discoverable && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-line bg-panel-alt px-4 py-3 text-[14px] leading-[20px] text-ink"
              >
                <p className="text-ink-muted">
                  Your profile is currently <strong className="text-ink">private</strong>{' '}
                  (Only me). You can browse opted-in learners here, and you can
                  toggle discoverability anytime in Settings.
                </p>
                <Link
                  href="/settings"
                  className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                >
                  <Settings className="h-4 w-4" aria-hidden="true" />
                  <span>Privacy settings</span>
                </Link>
              </div>
            )}

            {banner && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center justify-between gap-3 rounded-[var(--radius-sm)] border border-ok/45 bg-panel px-4 py-3 text-[14px] leading-[20px] text-ink"
              >
                <div className="flex items-center gap-2">
                  <CheckCircle2
                    className="h-4 w-4 shrink-0 text-ok"
                    aria-hidden="true"
                  />
                  <span>{banner}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setBanner(null)}
                  aria-label="Dismiss notification"
                  className="rounded-[var(--radius-sm)] p-1 text-ink-muted hover:bg-panel-alt hover:text-ink"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}

            {/* Filters */}
            <section aria-labelledby="discover-filters-heading">
              <Card>
                <CardHeader className="pb-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle id="discover-filters-heading" className="text-[16px] leading-[24px]">
                      Filters
                    </CardTitle>
                    <Button variant="tertiary" size="sm" onClick={resetFilters}>
                      Reset filters
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                  <div>
                    <label
                      htmlFor={topicFilterId}
                      className="block text-[13px] leading-[18px] font-medium text-ink"
                    >
                      Topic
                    </label>
                    <select
                      id={topicFilterId}
                      value={filters.topicId ?? ''}
                      onChange={(event) =>
                        updateFilter('topicId', event.target.value)
                      }
                      className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      <option value="">Any topic</option>
                      {topics.map((topic) => (
                        <option key={topic.id} value={topic.id}>
                          {topic.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor={goalFilterId}
                      className="block text-[13px] leading-[18px] font-medium text-ink"
                    >
                      Goal type
                    </label>
                    <select
                      id={goalFilterId}
                      value={filters.goalType ?? ''}
                      onChange={(event) => {
                        const value = event.target.value;
                        updateFilter(
                          'goalType',
                          GoalTypeSchema.safeParse(value).success
                            ? (value as GoalType)
                            : '',
                        );
                      }}
                      className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      <option value="">Any goal</option>
                      {GoalTypeSchema.options.map((goalType) => (
                        <option key={goalType} value={goalType}>
                          {GOAL_TYPE_LABELS[goalType]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor={styleFilterId}
                      className="block text-[13px] leading-[18px] font-medium text-ink"
                    >
                      Study style
                    </label>
                    <select
                      id={styleFilterId}
                      value={filters.style ?? ''}
                      onChange={(event) => {
                        const value = event.target.value;
                        updateFilter(
                          'style',
                          StudyStyleSchema.safeParse(value).success
                            ? (value as StudyStyle)
                            : '',
                        );
                      }}
                      className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      <option value="">Any style</option>
                      {StudyStyleSchema.options.map((style) => (
                        <option key={style} value={style}>
                          {STUDY_STYLE_LABELS[style]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor={languageFilterId}
                      className="block text-[13px] leading-[18px] font-medium text-ink"
                    >
                      Language code
                    </label>
                    <input
                      id={languageFilterId}
                      type="text"
                      maxLength={35}
                      value={filters.language ?? ''}
                      onChange={(event) =>
                        updateFilter('language', event.target.value)
                      }
                      aria-describedby="language-filter-hint"
                      className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    />
                    <p
                      id="language-filter-hint"
                      className="mt-1 text-[11px] leading-[14px] text-ink-muted"
                    >
                      BCP-47 tag (for example en, es, fr).
                    </p>
                  </div>

                  <div className="flex items-end pb-1">
                    <label
                      htmlFor={overlapFilterId}
                      className="flex min-h-10 cursor-pointer items-center gap-2.5 text-[14px] leading-[20px] font-medium text-ink"
                    >
                      <input
                        id={overlapFilterId}
                        type="checkbox"
                        checked={Boolean(filters.hasOverlap)}
                        onChange={(event) =>
                          updateFilter('hasOverlap', event.target.checked)
                        }
                        className="h-4 w-4 shrink-0 rounded border-line accent-[var(--color-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                      <span>Has schedule overlap</span>
                    </label>
                  </div>
                </CardContent>
              </Card>
            </section>

            {/* Candidate list */}
            {discoverQuery.isPending && (
              <div
                aria-busy="true"
                aria-label="Searching discoverable learners"
                className="grid gap-4 md:grid-cols-2"
              >
                <div className="h-52 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
                <div className="h-52 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
              </div>
            )}

            {discoverQuery.isError && !isUnauthorized && (
              <ErrorPanel
                title={
                  discoverQuery.error instanceof ApiError &&
                  discoverQuery.error.status === 429
                    ? 'Slow down a moment'
                    : 'Could not load study partners'
                }
                message={
                  discoverQuery.error instanceof ApiError &&
                  discoverQuery.error.status === 429
                    ? 'Discovery is temporarily rate-limited. Please wait and try again.'
                    : discoverQuery.error instanceof ApiError
                      ? discoverQuery.error.message
                      : 'Unable to fetch discoverable profiles right now.'
                }
                requestId={
                  discoverQuery.error instanceof ApiError
                    ? discoverQuery.error.requestId
                    : undefined
                }
                onRetry={() => {
                  void discoverQuery.refetch();
                }}
              />
            )}

            {discoverQuery.isSuccess && candidates.length === 0 && (
              <EmptyState
                icon={<Compass className="h-5 w-5" />}
                title="No matching study partners right now"
                description="Try widening your filters, browse active study spaces to collaborate with a group, or continue a solo Learning Mission."
                action={
                  <div className="flex flex-wrap justify-center gap-2.5">
                    <Link
                      href="/spaces"
                      className={buttonVariants({
                        variant: 'primary',
                        size: 'md',
                      })}
                    >
                      Browse Spaces
                    </Link>
                    <Link
                      href="/missions"
                      className={buttonVariants({
                        variant: 'secondary',
                        size: 'md',
                      })}
                    >
                      Open Missions
                    </Link>
                    <Button variant="tertiary" onClick={resetFilters}>
                      Clear filters
                    </Button>
                  </div>
                }
              />
            )}

            {discoverQuery.isSuccess && candidates.length > 0 && (
              <section aria-label="Discoverable study partners" className="space-y-4">
                <ul className="grid gap-4 md:grid-cols-2">
                  {candidates.map((candidate) => {
                    const alreadyRequested = requestedUserIds.has(
                      candidate.userId,
                    );
                    const initials = getInitials(candidate.displayName);
                    return (
                      <li key={candidate.userId}>
                        <Card className="flex h-full flex-col">
                          <CardHeader className="pb-3">
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex min-w-0 items-center gap-3">
                                <span
                                  aria-hidden="true"
                                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-panel-alt text-[14px] font-semibold text-ink"
                                >
                                  {initials}
                                </span>
                                <div className="min-w-0">
                                  <CardTitle className="truncate text-[18px] leading-[24px]">
                                    {candidate.displayName}
                                  </CardTitle>
                                  <CardDescription className="truncate text-[13px]">
                                    {[
                                      candidate.fieldOfStudy,
                                      candidate.universityLabel,
                                      candidate.declaredLevel
                                        ? DECLARED_LEVEL_LABELS[
                                            candidate.declaredLevel
                                          ]
                                        : null,
                                    ]
                                      .filter(Boolean)
                                      .join(' · ') || 'Independent learner'}
                                  </CardDescription>
                                </div>
                              </div>

                              {candidate.hasScheduleOverlap && (
                                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-ok/45 bg-ok/10 px-2.5 py-0.5 text-[12px] leading-[16px] font-medium text-ink">
                                  <CalendarClock
                                    className="h-3.5 w-3.5 shrink-0 text-ok"
                                    aria-hidden="true"
                                  />
                                  <span>Schedule overlap</span>
                                </span>
                              )}
                            </div>
                          </CardHeader>

                          <CardContent className="flex flex-1 flex-col gap-4">
                            {candidate.bio && (
                              <p className="text-[14px] leading-[20px] text-ink-muted">
                                {candidate.bio}
                              </p>
                            )}

                            {/* Plain academic match reasons (no fake percentages) */}
                            {candidate.matchReasons &&
                              candidate.matchReasons.length > 0 && (
                                <div className="space-y-1.5 rounded-[var(--radius-sm)] border border-line bg-panel-alt p-3">
                                  <p className="text-[12px] leading-[16px] font-medium text-ink">
                                    Why suggested
                                  </p>
                                  <ul className="space-y-1 text-[13px] leading-[18px] text-ink-muted">
                                    {candidate.matchReasons.map((reason) => (
                                      <li key={reason}>• {reason}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}

                            <div className="flex flex-wrap gap-1.5 text-[12px] leading-[16px]">
                              <span className="rounded-full border border-line bg-canvas px-2.5 py-0.5 text-ink">
                                {STUDY_STYLE_LABELS[candidate.style]}
                              </span>
                              {candidate.languages.map((lang) => (
                                <span
                                  key={lang}
                                  className="rounded-full border border-line bg-canvas px-2.5 py-0.5 text-ink-muted"
                                >
                                  {lang}
                                </span>
                              ))}
                              {candidate.topicIds.slice(0, 3).map((topicId) => (
                                <span
                                  key={topicId}
                                  className="rounded-full border border-accent/35 bg-accent/10 px-2.5 py-0.5 text-ink"
                                >
                                  {topicLabels.get(topicId) ?? 'Shared topic'}
                                </span>
                              ))}
                            </div>

                            {candidate.discoverableGoals.length > 0 && (
                              <div className="space-y-1 text-[13px] leading-[18px]">
                                <p className="text-[12px] font-medium text-ink-muted">
                                  Active goals
                                </p>
                                <ul className="space-y-1 text-ink">
                                  {candidate.discoverableGoals
                                    .slice(0, 2)
                                    .map((goal) => (
                                      <li
                                        key={`${goal.goalType}-${goal.title}`}
                                        className="truncate"
                                      >
                                        <span className="text-ink-muted">
                                          {GOAL_TYPE_LABELS[goal.goalType]}:
                                        </span>{' '}
                                        {goal.title}
                                      </li>
                                    ))}
                                </ul>
                              </div>
                            )}

                            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
                              <Button
                                variant={alreadyRequested ? 'secondary' : 'primary'}
                                size="sm"
                                disabled={alreadyRequested}
                                onClick={() =>
                                  setConnectTarget({
                                    userId: candidate.userId,
                                    displayName: candidate.displayName,
                                  })
                                }
                              >
                                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>
                                  {alreadyRequested
                                    ? 'Request sent'
                                    : 'Connect'}
                                </span>
                              </Button>

                              <div className="flex items-center gap-1">
                                <Button
                                  variant="tertiary"
                                  size="sm"
                                  onClick={() =>
                                    setReportTarget({
                                      targetType: 'user',
                                      targetId: candidate.userId,
                                      label: candidate.displayName,
                                    })
                                  }
                                  aria-label={`Report ${candidate.displayName}`}
                                  className="text-ink-muted hover:text-warn"
                                >
                                  <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Report</span>
                                </Button>
                                <Button
                                  variant="tertiary"
                                  size="sm"
                                  onClick={() => {
                                    setBlockError(null);
                                    setBlockTarget({
                                      userId: candidate.userId,
                                      displayName: candidate.displayName,
                                    });
                                  }}
                                  aria-label={`Block ${candidate.displayName}`}
                                  className="text-ink-muted hover:text-err"
                                >
                                  <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Block</span>
                                </Button>
                              </div>
                            </div>
                          </CardContent>
                        </Card>
                      </li>
                    );
                  })}
                </ul>

                {(cursorHistory.length > 0 || nextCursor) && (
                  <div className="flex items-center justify-between gap-3 pt-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={cursorHistory.length === 0}
                      onClick={() =>
                        setCursorHistory((prev) => prev.slice(0, -1))
                      }
                    >
                      Previous page
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!nextCursor}
                      onClick={() => {
                        if (nextCursor) {
                          setCursorHistory((prev) => [...prev, nextCursor]);
                        }
                      }}
                    >
                      Next page
                    </Button>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>

      <ConnectDialog
        target={connectTarget}
        onClose={() => setConnectTarget(null)}
        onConnected={(targetName) => {
          if (connectTarget) {
            setRequestedUserIds((prev) => {
              const next = new Set(prev);
              next.add(connectTarget.userId);
              return next;
            });
          }
          setConnectTarget(null);
          setBanner(
            `Connection request sent to ${targetName}. You can manage pending requests under Connections.`,
          );
          void queryClient.invalidateQueries({
            queryKey: SOCIAL_QUERY_KEYS.connections,
          });
        }}
      />

      <ConfirmDialog
        open={blockTarget !== null}
        title={blockTarget ? `Block ${blockTarget.displayName}?` : 'Block user'}
        description="Blocking hides this account from your discovery results, disables direct messages between you, and hides their messages in shared spaces. You can unblock later from Connections."
        confirmCheckboxLabel="I understand this user will be blocked and direct messaging will close."
        confirmButtonLabel="Block user"
        destructive
        loading={blocking}
        errorMessage={blockError}
        onClose={() => {
          if (!blocking) {
            setBlockTarget(null);
          }
        }}
        onConfirm={() => {
          void handleConfirmBlock();
        }}
      />

      <ReportDialog
        target={reportTarget}
        onClose={() => setReportTarget(null)}
        onSubmitted={(target) => {
          setBanner(
            `Report submitted for ${target.label}. Moderation staff will review it privately.`,
          );
        }}
      />
    </AppShell>
  );
}
