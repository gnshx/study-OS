'use client';

import { UuidSchema, type MissionStatus, type TaskProgressState } from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  BookOpen,
  Calendar,
  CheckCircle2,
  Circle,
  Clock,
  FileText,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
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
import { FOCUS_QUERY_KEYS, createFocusSession } from '@/lib/focus';
import { LIBRARY_QUERY_KEYS, isSafeHttpUrl, listResources } from '@/lib/library';
import {
  MISSIONS_QUERY_KEYS,
  NEXT_TASK_STATE,
  TASK_STATE_LABELS,
  attachMissionResource,
  computeProgressPercent,
  createMilestone,
  createTask,
  detachMissionResource,
  formatShortDate,
  getMissionDetail,
  isResourceCompatibleWithScope,
  isoToLocalDateTimeInput,
  localDateTimeToIso,
  updateMission,
  updateTaskProgress,
  type MissionDetailTask,
} from '@/lib/missions';
import { SESSION_QUERY_KEYS, getMe } from '@/lib/session';
import { MissionStatusBadge, TaskStateBadge } from './status-badges';

const TASK_STATE_OPTIONS: ReadonlyArray<TaskProgressState> = [
  'todo',
  'in_progress',
  'done',
];

export interface MissionDetailClientProps {
  missionId: string;
}

export function MissionDetailClient({ missionId }: MissionDetailClientProps) {
  const router = useRouter();
  const queryClient = useQueryClient();

  const editTitleId = useId();
  const editOutcomeId = useId();
  const editDescriptionId = useId();
  const editDueAtId = useId();
  const newMilestoneTitleId = useId();
  const newMilestoneDueId = useId();
  const newMilestoneRequiredId = useId();
  const attachResourceSelectId = useId();

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const isValidMissionId = UuidSchema.safeParse(missionId).success;

  const detailQuery = useQuery({
    queryKey: MISSIONS_QUERY_KEYS.detail(missionId),
    queryFn: ({ signal }) => getMissionDetail(missionId, signal),
    enabled: meQuery.isSuccess && isValidMissionId,
    retry: false,
  });

  const resourcesQuery = useQuery({
    queryKey: LIBRARY_QUERY_KEYS.resources,
    queryFn: ({ signal }) => listResources(signal),
    enabled: meQuery.isSuccess && isValidMissionId,
    retry: false,
  });

  const [selectedResourceId, setSelectedResourceId] = useState('');
  const [resourceBusy, setResourceBusy] = useState(false);

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [startingFocusMinutes, setStartingFocusMinutes] = useState<number | null>(
    null,
  );
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editOutcome, setEditOutcome] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editDueAt, setEditDueAt] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [showMilestoneForm, setShowMilestoneForm] = useState(false);
  const [milestoneTitle, setMilestoneTitle] = useState('');
  const [milestoneDueAt, setMilestoneDueAt] = useState('');
  const [milestoneRequired, setMilestoneRequired] = useState(true);
  const [milestoneTitleError, setMilestoneTitleError] = useState<string | null>(
    null,
  );
  const [addingMilestone, setAddingMilestone] = useState(false);

  const [openTaskMilestoneId, setOpenTaskMilestoneId] = useState<string | null>(
    null,
  );
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDescription, setTaskDescription] = useState('');
  const [taskDueAt, setTaskDueAt] = useState('');
  const [taskRequired, setTaskRequired] = useState(true);
  const [taskTitleError, setTaskTitleError] = useState<string | null>(null);
  const [addingTask, setAddingTask] = useState(false);

  const isUnauthorized =
    (meQuery.error instanceof ApiError && meQuery.error.status === 401) ||
    (detailQuery.error instanceof ApiError && detailQuery.error.status === 401);

  const isNotFoundOrDenied =
    !isValidMissionId ||
    (detailQuery.error instanceof ApiError &&
      (detailQuery.error.status === 404 || detailQuery.error.status === 403));

  const timezone = meQuery.data?.profile.timezone;
  const mission = detailQuery.data?.mission;
  const orderedMilestones = [...(detailQuery.data?.milestones ?? [])].sort(
    (a, b) => a.orderIndex - b.orderIndex,
  );

  let totalRequiredTasks = 0;
  let completedRequiredTasks = 0;
  for (const milestone of orderedMilestones) {
    for (const task of milestone.tasks) {
      if (task.required) {
        totalRequiredTasks += 1;
        if (task.myProgress?.state === 'done') {
          completedRequiredTasks += 1;
        }
      }
    }
  }
  const progressPercent = computeProgressPercent(
    completedRequiredTasks,
    totalRequiredTasks,
  );

  async function refreshMission(): Promise<void> {
    await queryClient.invalidateQueries({
      queryKey: MISSIONS_QUERY_KEYS.detail(missionId),
    });
    await queryClient.invalidateQueries({
      queryKey: MISSIONS_QUERY_KEYS.list,
    });
  }

  function openEditForm(): void {
    if (!mission) {
      return;
    }
    setActionError(null);
    setActionNotice(null);
    setEditTitle(mission.title);
    setEditOutcome(mission.outcome);
    setEditDescription(mission.description);
    setEditDueAt(isoToLocalDateTimeInput(mission.dueAt));
    setEditing(true);
  }

  async function handleStatusChange(nextStatus: MissionStatus): Promise<void> {
    if (!mission) {
      return;
    }
    setActionError(null);
    setActionNotice(null);
    setUpdatingStatus(true);
    try {
      await updateMission(mission.id, {
        status: nextStatus,
        expectedVersion: mission.version,
      });
      await refreshMission();
      setActionNotice(
        nextStatus === 'completed'
          ? 'Mission marked completed.'
          : `Mission status updated to ${nextStatus}.`,
      );
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        await refreshMission();
        setActionError(
          'This mission was updated elsewhere. Latest state has been refreshed — please review and try again.',
        );
      } else if (
        error instanceof ApiError &&
        (error.status === 422 || error.code === 'INVALID_STATE')
      ) {
        const remaining = Math.max(0, totalRequiredTasks - completedRequiredTasks);
        setActionError(
          remaining > 0
            ? `Complete the remaining ${remaining} required ${remaining === 1 ? 'task' : 'tasks'} before marking this mission completed.`
            : error.message,
        );
      } else {
        setActionError(
          error instanceof ApiError
            ? error.message
            : 'Could not update mission status right now.',
        );
      }
    } finally {
      setUpdatingStatus(false);
    }
  }

  async function handleSaveEdit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (!mission) {
      return;
    }
    const trimmedTitle = editTitle.trim();
    if (trimmedTitle.length === 0) {
      setActionError('Mission title cannot be empty.');
      return;
    }
    let dueAtIso: string | null = null;
    if (editDueAt.trim().length > 0) {
      const converted = localDateTimeToIso(editDueAt);
      if (!converted) {
        setActionError('Enter a valid due date and time, or clear the field.');
        return;
      }
      dueAtIso = converted;
    }

    setActionError(null);
    setActionNotice(null);
    setSavingEdit(true);
    try {
      await updateMission(mission.id, {
        title: trimmedTitle,
        outcome: editOutcome.trim(),
        description: editDescription.trim(),
        dueAt: dueAtIso,
        expectedVersion: mission.version,
      });
      await refreshMission();
      setEditing(false);
      setActionNotice('Mission details saved.');
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        await refreshMission();
        setEditing(false);
        setActionError(
          'This mission changed in another window. Latest details were refreshed before saving.',
        );
      } else {
        setActionError(
          error instanceof ApiError
            ? error.message
            : 'Could not save mission changes right now.',
        );
      }
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleStartMissionFocus(minutes: 25 | 50): Promise<void> {
    if (!mission) {
      return;
    }
    setActionError(null);
    setActionNotice(null);
    setStartingFocusMinutes(minutes);
    try {
      const session = await createFocusSession({
        scope: 'mission',
        spaceId: null,
        missionId: mission.id,
        title: mission.title,
        goal: mission.outcome || mission.title,
        durationSeconds: minutes * 60,
      });
      await queryClient.invalidateQueries({ queryKey: FOCUS_QUERY_KEYS.list });
      router.push(`/focus/${session.id}`);
    } catch (error) {
      setActionError(
        error instanceof ApiError
          ? error.message
          : 'Could not start a focus session right now.',
      );
      setStartingFocusMinutes(null);
    }
  }

  async function handleAddMilestone(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (!mission) {
      return;
    }
    const trimmedTitle = milestoneTitle.trim();
    if (trimmedTitle.length === 0) {
      setMilestoneTitleError('Enter a milestone title.');
      return;
    }
    setMilestoneTitleError(null);

    let dueAtIso: string | null = null;
    if (milestoneDueAt.trim().length > 0) {
      const converted = localDateTimeToIso(milestoneDueAt);
      if (!converted) {
        setActionError('Enter a valid milestone due date, or leave it blank.');
        return;
      }
      dueAtIso = converted;
    }

    const nextOrderIndex =
      orderedMilestones.length === 0
        ? 0
        : Math.max(...orderedMilestones.map((item) => item.orderIndex)) + 1;

    setActionError(null);
    setActionNotice(null);
    setAddingMilestone(true);
    try {
      await createMilestone(mission.id, {
        title: trimmedTitle,
        orderIndex: nextOrderIndex,
        required: milestoneRequired,
        ...(dueAtIso ? { dueAt: dueAtIso } : {}),
      });
      setMilestoneTitle('');
      setMilestoneDueAt('');
      setMilestoneRequired(true);
      setShowMilestoneForm(false);
      await refreshMission();
      setActionNotice('Milestone added.');
    } catch (error) {
      setActionError(
        error instanceof ApiError
          ? error.message
          : 'Could not add milestone right now.',
      );
    } finally {
      setAddingMilestone(false);
    }
  }

  async function handleAddTask(
    event: FormEvent<HTMLFormElement>,
    milestoneId: string,
    existingTasks: MissionDetailTask[],
  ): Promise<void> {
    event.preventDefault();
    const trimmedTitle = taskTitle.trim();
    if (trimmedTitle.length === 0) {
      setTaskTitleError('Enter a task title.');
      return;
    }
    setTaskTitleError(null);

    let dueAtIso: string | null = null;
    if (taskDueAt.trim().length > 0) {
      const converted = localDateTimeToIso(taskDueAt);
      if (!converted) {
        setActionError('Enter a valid task due date, or leave it blank.');
        return;
      }
      dueAtIso = converted;
    }

    const nextOrderIndex =
      existingTasks.length === 0
        ? 0
        : Math.max(...existingTasks.map((task) => task.orderIndex)) + 1;

    setActionError(null);
    setActionNotice(null);
    setAddingTask(true);
    try {
      await createTask(milestoneId, {
        title: trimmedTitle,
        description: taskDescription.trim(),
        orderIndex: nextOrderIndex,
        required: taskRequired,
        ...(dueAtIso ? { dueAt: dueAtIso } : {}),
      });
      setTaskTitle('');
      setTaskDescription('');
      setTaskDueAt('');
      setTaskRequired(true);
      setOpenTaskMilestoneId(null);
      await refreshMission();
      setActionNotice('Task added.');
    } catch (error) {
      setActionError(
        error instanceof ApiError
          ? error.message
          : 'Could not add task right now.',
      );
    } finally {
      setAddingTask(false);
    }
  }

  async function handleTaskStateChange(
    task: MissionDetailTask,
    nextState: TaskProgressState,
  ): Promise<void> {
    setActionError(null);
    setActionNotice(null);
    setUpdatingTaskId(task.id);
    const expectedVersion = task.myProgress?.version ?? 0;

    try {
      await updateTaskProgress(task.id, {
        state: nextState,
        expectedVersion,
      });
      await refreshMission();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        await refreshMission();
        setActionError(
          `Progress for "${task.title}" changed elsewhere. Latest state has been refreshed — please try again.`,
        );
      } else {
        setActionError(
          error instanceof ApiError
            ? error.message
            : 'Could not update task progress right now.',
        );
      }
    } finally {
      setUpdatingTaskId(null);
    }
  }

  return (
    <AppShell
      activeNavKey="missions"
      user={meQuery.data?.user ?? null}
      displayName={meQuery.data?.profile.displayName ?? null}
    >
      {(meQuery.isPending ||
        (meQuery.isSuccess && isValidMissionId && detailQuery.isPending)) && (
        <div
          aria-busy="true"
          aria-label="Loading mission"
          className="space-y-6"
        >
          <div className="h-6 w-32 animate-pulse rounded bg-panel-alt" />
          <div className="h-44 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
          <div className="h-56 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
        </div>
      )}

      {isUnauthorized && <AuthRequiredCard />}

      {meQuery.isSuccess && isNotFoundOrDenied && (
        <Card className="mx-auto max-w-lg">
          <CardHeader>
            <CardTitle>Mission unavailable</CardTitle>
            <CardDescription>
              This mission could not be found or you do not have access to view
              it.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            <Link
              href="/missions"
              className={buttonVariants({ variant: 'primary', size: 'md' })}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Back to Missions</span>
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
            title="Could not load mission"
            message={
              detailQuery.error instanceof ApiError
                ? detailQuery.error.message
                : 'Unable to load this mission right now.'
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

      {meQuery.isSuccess && mission && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link
              href="/missions"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-[var(--radius-sm)] text-[14px] leading-[20px] font-medium text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>All missions</span>
            </Link>
            <Button
              variant="tertiary"
              size="sm"
              onClick={() => {
                void refreshMission();
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Refresh</span>
            </Button>
          </div>

          {actionError && (
            <ErrorPanel title="Action could not be completed" message={actionError} />
          )}

          {actionNotice && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-[var(--radius-sm)] border border-ok/45 bg-panel px-4 py-3 text-[14px] leading-[20px] text-ink"
            >
              <CheckCircle2
                className="h-4 w-4 shrink-0 text-ok"
                aria-hidden="true"
              />
              <span>{actionNotice}</span>
            </div>
          )}

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <ScopePill scope={mission.scope} />
                  <MissionStatusBadge status={mission.status} />
                  <span className="inline-flex items-center gap-1 text-[12px] leading-[16px] text-ink-muted">
                    <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{formatShortDate(mission.dueAt, timezone)}</span>
                  </span>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={openEditForm}
                  disabled={editing}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Edit details</span>
                </Button>
              </div>

              <h1 className="mt-3 text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
                {mission.title}
              </h1>
              {mission.outcome && (
                <p className="mt-1 text-[15px] leading-[22px] text-ink">
                  {mission.outcome}
                </p>
              )}
              {mission.description && (
                <p className="mt-1 text-[14px] leading-[22px] text-ink-muted">
                  {mission.description}
                </p>
              )}
            </CardHeader>

            <CardContent className="space-y-5">
              {editing && (
                <form
                  onSubmit={handleSaveEdit}
                  noValidate
                  className="space-y-4 rounded-[var(--radius-sm)] border border-line bg-panel-alt p-4"
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label
                        htmlFor={editTitleId}
                        className="block text-[13px] leading-[18px] font-medium text-ink"
                      >
                        Title <span className="text-err">*</span>
                      </label>
                      <input
                        id={editTitleId}
                        type="text"
                        required
                        maxLength={160}
                        value={editTitle}
                        onChange={(event) => setEditTitle(event.target.value)}
                        className="mt-1 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-panel px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={editOutcomeId}
                        className="block text-[13px] leading-[18px] font-medium text-ink"
                      >
                        Outcome
                      </label>
                      <input
                        id={editOutcomeId}
                        type="text"
                        maxLength={500}
                        value={editOutcome}
                        onChange={(event) => setEditOutcome(event.target.value)}
                        className="mt-1 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-panel px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={editDueAtId}
                        className="block text-[13px] leading-[18px] font-medium text-ink"
                      >
                        Due date (optional)
                      </label>
                      <input
                        id={editDueAtId}
                        type="datetime-local"
                        value={editDueAt}
                        onChange={(event) => setEditDueAt(event.target.value)}
                        className="mt-1 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-panel px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label
                        htmlFor={editDescriptionId}
                        className="block text-[13px] leading-[18px] font-medium text-ink"
                      >
                        Description
                      </label>
                      <textarea
                        id={editDescriptionId}
                        rows={3}
                        maxLength={2000}
                        value={editDescription}
                        onChange={(event) =>
                          setEditDescription(event.target.value)
                        }
                        className="mt-1 w-full rounded-[var(--radius-sm)] border border-line bg-panel px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={savingEdit}
                      onClick={() => setEditing(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      loading={savingEdit}
                    >
                      Save changes
                    </Button>
                  </div>
                </form>
              )}

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] leading-[18px] text-ink-muted">
                  <span className="tabular-nums">
                    {totalRequiredTasks === 0
                      ? 'No required tasks yet'
                      : `${completedRequiredTasks} of ${totalRequiredTasks} required tasks completed`}
                  </span>
                  {totalRequiredTasks > 0 && (
                    <span className="font-semibold text-ink tabular-nums">
                      {progressPercent}%
                    </span>
                  )}
                </div>
                <div
                  role="progressbar"
                  aria-label="Mission completion progress"
                  aria-valuemin={0}
                  aria-valuemax={Math.max(1, totalRequiredTasks)}
                  aria-valuenow={completedRequiredTasks}
                  className="h-2.5 w-full overflow-hidden rounded-full bg-panel-alt"
                >
                  <div
                    className="h-full rounded-full bg-accent transition-[width] duration-[var(--duration-normal)] motion-reduce:transition-none"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="primary"
                    size="md"
                    loading={startingFocusMinutes === 25}
                    disabled={startingFocusMinutes !== null}
                    onClick={() => {
                      void handleStartMissionFocus(25);
                    }}
                  >
                    <Play className="h-4 w-4" aria-hidden="true" />
                    <span>Start 25-min focus</span>
                  </Button>
                  <Button
                    variant="secondary"
                    size="md"
                    loading={startingFocusMinutes === 50}
                    disabled={startingFocusMinutes !== null}
                    onClick={() => {
                      void handleStartMissionFocus(50);
                    }}
                  >
                    <Play className="h-4 w-4" aria-hidden="true" />
                    <span>Start 50-min focus</span>
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {mission.status === 'draft' && (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={updatingStatus}
                      onClick={() => {
                        void handleStatusChange('active');
                      }}
                    >
                      Activate mission
                    </Button>
                  )}
                  {(mission.status === 'draft' || mission.status === 'active') && (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={updatingStatus}
                      onClick={() => {
                        void handleStatusChange('completed');
                      }}
                    >
                      <CheckCircle2 className="h-4 w-4 text-ok" aria-hidden="true" />
                      <span>Mark completed</span>
                    </Button>
                  )}
                  {(mission.status === 'completed' ||
                    mission.status === 'archived') && (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={updatingStatus}
                      onClick={() => {
                        void handleStatusChange('active');
                      }}
                    >
                      {mission.status === 'completed'
                        ? 'Reopen mission'
                        : 'Restore to active'}
                    </Button>
                  )}
                  {mission.status !== 'archived' && (
                    <Button
                      variant="tertiary"
                      size="sm"
                      disabled={updatingStatus}
                      onClick={() => {
                        void handleStatusChange('archived');
                      }}
                    >
                      Archive
                    </Button>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          <section aria-labelledby="mission-resources-heading">
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BookOpen className="h-4 w-4 text-accent" aria-hidden="true" />
                    <CardTitle
                      id="mission-resources-heading"
                      className="text-[18px] leading-[24px]"
                    >
                      Linked resources
                    </CardTitle>
                  </div>
                  <ScopePill scope={mission.scope} />
                </div>
                <CardDescription>
                  {mission.scope === 'space'
                    ? 'Only resources shared in this space can be attached to a space mission.'
                    : 'Attach personal Library resources for quick reference during this mission.'}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {(() => {
                  const linked = detailQuery.data?.resources ?? [];
                  const linkedIds = new Set(linked.map((r) => r.id));
                  const compatible = (resourcesQuery.data?.data ?? []).filter(
                    (res) =>
                      res.deletedAt === null &&
                      res.lifecycle !== 'deleted' &&
                      !linkedIds.has(res.id) &&
                      isResourceCompatibleWithScope(
                        res,
                        mission.scope,
                        mission.spaceId,
                      ),
                  );

                  async function handleAttachResource(event: FormEvent<HTMLFormElement>) {
                    event.preventDefault();
                    if (!selectedResourceId || resourceBusy) return;
                    setActionError(null);
                    setActionNotice(null);
                    setResourceBusy(true);
                    try {
                      await attachMissionResource(missionId, selectedResourceId);
                      setSelectedResourceId('');
                      setActionNotice('Resource linked to mission.');
                      await queryClient.invalidateQueries({
                        queryKey: MISSIONS_QUERY_KEYS.detail(missionId),
                      });
                    } catch (error) {
                      setActionError(
                        error instanceof ApiError
                          ? error.message
                          : 'Could not link resource to this mission.',
                      );
                    } finally {
                      setResourceBusy(false);
                    }
                  }

                  async function handleDetachResource(resourceId: string) {
                    setActionError(null);
                    setActionNotice(null);
                    setResourceBusy(true);
                    try {
                      await detachMissionResource(missionId, resourceId);
                      await queryClient.invalidateQueries({
                        queryKey: MISSIONS_QUERY_KEYS.detail(missionId),
                      });
                    } catch (error) {
                      setActionError(
                        error instanceof ApiError
                          ? error.message
                          : 'Could not detach resource from this mission.',
                      );
                    } finally {
                      setResourceBusy(false);
                    }
                  }

                  return (
                    <>
                      <form
                        onSubmit={(event) => {
                          void handleAttachResource(event);
                        }}
                        className="flex flex-wrap items-end gap-2"
                      >
                        <div className="min-w-[200px] flex-1">
                          <label
                            htmlFor={attachResourceSelectId}
                            className="block text-[12px] font-medium text-ink-muted"
                          >
                            Attach matching resource
                          </label>
                          <select
                            id={attachResourceSelectId}
                            value={selectedResourceId}
                            onChange={(event) =>
                              setSelectedResourceId(event.target.value)
                            }
                            className="mt-1 h-9 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-2.5 text-[13px] text-ink"
                          >
                            <option value="">Select a resource…</option>
                            {compatible.map((res) => (
                              <option key={res.id} value={res.id}>
                                {res.title} ({res.kind})
                              </option>
                            ))}
                          </select>
                        </div>
                        <Button
                          type="submit"
                          variant="secondary"
                          size="sm"
                          className="h-9"
                          loading={resourceBusy}
                          disabled={!selectedResourceId}
                        >
                          <Plus className="h-4 w-4" aria-hidden="true" />
                          <span>Attach</span>
                        </Button>
                      </form>

                      {linked.length === 0 ? (
                        <p className="rounded-[var(--radius-sm)] border border-dashed border-line bg-canvas p-4 text-[13px] text-ink-muted">
                          No resources linked to this mission yet.
                        </p>
                      ) : (
                        <ul className="divide-y divide-line">
                          {linked.map((res) => (
                            <li
                              key={res.id}
                              className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                            >
                              <div className="flex min-w-0 flex-1 items-center gap-2">
                                <FileText
                                  className="h-4 w-4 shrink-0 text-accent"
                                  aria-hidden="true"
                                />
                                <div className="min-w-0">
                                  <p className="truncate text-[14px] font-medium text-ink">
                                    {res.title}
                                  </p>
                                  <p className="text-[12px] text-ink-muted">
                                    {res.kind} · {res.lifecycle}
                                  </p>
                                </div>
                              </div>
                              <div className="flex items-center gap-2">
                                {res.kind === 'link' && isSafeHttpUrl(res.sourceUrl) ? (
                                  <a
                                    href={res.sourceUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={buttonVariants({
                                      variant: 'secondary',
                                      size: 'sm',
                                    })}
                                  >
                                    Open link
                                  </a>
                                ) : (
                                  <Link
                                    href={`/resources/${encodeURIComponent(res.id)}`}
                                    className={buttonVariants({
                                      variant: 'secondary',
                                      size: 'sm',
                                    })}
                                  >
                                    Open reader
                                  </Link>
                                )}
                                <Button
                                  type="button"
                                  variant="tertiary"
                                  size="sm"
                                  disabled={resourceBusy}
                                  aria-label={`Detach ${res.title}`}
                                  onClick={() => {
                                    void handleDetachResource(res.id);
                                  }}
                                  className="text-err hover:text-err"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Detach</span>
                                </Button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </>
                  );
                })()}
              </CardContent>
            </Card>
          </section>

          <section aria-labelledby="milestones-heading" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2
                  id="milestones-heading"
                  className="text-[20px] leading-[28px] font-semibold tracking-tight text-ink"
                >
                  Milestones &amp; tasks
                </h2>
                {mission.scope === 'space' && (
                  <p className="mt-0.5 text-[12px] leading-[16px] text-ink-muted">
                    Task completion states shown here are your personal progress
                    (Only me).
                  </p>
                )}
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setShowMilestoneForm((prev) => !prev);
                  setMilestoneTitleError(null);
                }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Add milestone</span>
              </Button>
            </div>

            {showMilestoneForm && (
              <Card subtle>
                <CardHeader className="pb-3">
                  <CardTitle className="text-[16px] leading-[24px]">
                    New milestone
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <form
                    onSubmit={handleAddMilestone}
                    noValidate
                    className="space-y-4"
                  >
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor={newMilestoneTitleId}
                          className="block text-[13px] leading-[18px] font-medium text-ink"
                        >
                          Milestone title <span className="text-err">*</span>
                        </label>
                        <input
                          id={newMilestoneTitleId}
                          type="text"
                          required
                          maxLength={160}
                          value={milestoneTitle}
                          onChange={(event) => {
                            setMilestoneTitle(event.target.value);
                            if (milestoneTitleError) {
                              setMilestoneTitleError(null);
                            }
                          }}
                          className="mt-1 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-panel px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        />
                        {milestoneTitleError && (
                          <p
                            role="alert"
                            className="mt-1 text-[12px] leading-[16px] font-medium text-err"
                          >
                            {milestoneTitleError}
                          </p>
                        )}
                      </div>
                      <div>
                        <label
                          htmlFor={newMilestoneDueId}
                          className="block text-[13px] leading-[18px] font-medium text-ink"
                        >
                          Due date (optional)
                        </label>
                        <input
                          id={newMilestoneDueId}
                          type="datetime-local"
                          value={milestoneDueAt}
                          onChange={(event) =>
                            setMilestoneDueAt(event.target.value)
                          }
                          className="mt-1 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-panel px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        />
                      </div>
                    </div>

                    <label
                      htmlFor={newMilestoneRequiredId}
                      className="flex min-h-8 cursor-pointer items-center gap-2 text-[14px] leading-[20px] text-ink"
                    >
                      <input
                        id={newMilestoneRequiredId}
                        type="checkbox"
                        checked={milestoneRequired}
                        onChange={(event) =>
                          setMilestoneRequired(event.target.checked)
                        }
                        className="h-4 w-4 rounded border-line accent-[var(--color-primary)]"
                      />
                      <span>Required milestone</span>
                    </label>

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={addingMilestone}
                        onClick={() => setShowMilestoneForm(false)}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        loading={addingMilestone}
                      >
                        Save milestone
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            )}

            {orderedMilestones.length === 0 ? (
              <EmptyState
                icon={<Plus className="h-5 w-5" />}
                title="No milestones yet"
                description="Break this mission into milestones and concrete tasks so you can track progress honestly."
                action={
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => setShowMilestoneForm(true)}
                  >
                    Add first milestone
                  </Button>
                }
              />
            ) : (
              <div className="space-y-4">
                {orderedMilestones.map((milestone) => {
                  const orderedTasks = [...milestone.tasks].sort(
                    (a, b) => a.orderIndex - b.orderIndex,
                  );
                  const isTaskFormOpen = openTaskMilestoneId === milestone.id;
                  const taskTitleFieldId = `task-title-${milestone.id}`;
                  const taskDescFieldId = `task-desc-${milestone.id}`;
                  const taskDueFieldId = `task-due-${milestone.id}`;
                  const taskReqFieldId = `task-req-${milestone.id}`;

                  return (
                    <Card key={milestone.id}>
                      <CardHeader className="border-b border-line pb-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <CardTitle className="text-[18px] leading-[26px]">
                                {milestone.title}
                              </CardTitle>
                              <span className="rounded-full border border-line bg-panel-alt px-2 py-0.5 text-[11px] leading-[16px] font-medium text-ink-muted">
                                {milestone.required ? 'Required' : 'Optional'}
                              </span>
                            </div>
                            {milestone.dueAt && (
                              <p className="mt-1 inline-flex items-center gap-1 text-[12px] leading-[16px] text-ink-muted">
                                <Calendar
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                <span>
                                  Due {formatShortDate(milestone.dueAt, timezone)}
                                </span>
                              </p>
                            )}
                          </div>

                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setOpenTaskMilestoneId((prev) =>
                                prev === milestone.id ? null : milestone.id,
                              );
                              setTaskTitle('');
                              setTaskDescription('');
                              setTaskDueAt('');
                              setTaskRequired(true);
                              setTaskTitleError(null);
                            }}
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Add task</span>
                          </Button>
                        </div>
                      </CardHeader>

                      <CardContent className="space-y-3 pt-4">
                        {isTaskFormOpen && (
                          <form
                            onSubmit={(event) => {
                              void handleAddTask(
                                event,
                                milestone.id,
                                orderedTasks,
                              );
                            }}
                            noValidate
                            className="space-y-3 rounded-[var(--radius-sm)] border border-line bg-panel-alt p-4"
                          >
                            <div className="grid gap-3 sm:grid-cols-2">
                              <div>
                                <label
                                  htmlFor={taskTitleFieldId}
                                  className="block text-[13px] leading-[18px] font-medium text-ink"
                                >
                                  Task title <span className="text-err">*</span>
                                </label>
                                <input
                                  id={taskTitleFieldId}
                                  type="text"
                                  required
                                  maxLength={200}
                                  value={taskTitle}
                                  onChange={(event) => {
                                    setTaskTitle(event.target.value);
                                    if (taskTitleError) {
                                      setTaskTitleError(null);
                                    }
                                  }}
                                  className="mt-1 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-panel px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                                />
                                {taskTitleError && (
                                  <p
                                    role="alert"
                                    className="mt-1 text-[12px] leading-[16px] font-medium text-err"
                                  >
                                    {taskTitleError}
                                  </p>
                                )}
                              </div>
                              <div>
                                <label
                                  htmlFor={taskDueFieldId}
                                  className="block text-[13px] leading-[18px] font-medium text-ink"
                                >
                                  Due date (optional)
                                </label>
                                <input
                                  id={taskDueFieldId}
                                  type="datetime-local"
                                  value={taskDueAt}
                                  onChange={(event) =>
                                    setTaskDueAt(event.target.value)
                                  }
                                  className="mt-1 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-panel px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                                />
                              </div>
                              <div className="sm:col-span-2">
                                <label
                                  htmlFor={taskDescFieldId}
                                  className="block text-[13px] leading-[18px] font-medium text-ink"
                                >
                                  Description (optional)
                                </label>
                                <textarea
                                  id={taskDescFieldId}
                                  rows={2}
                                  maxLength={2000}
                                  value={taskDescription}
                                  onChange={(event) =>
                                    setTaskDescription(event.target.value)
                                  }
                                  className="mt-1 w-full rounded-[var(--radius-sm)] border border-line bg-panel px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                                />
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <label
                                htmlFor={taskReqFieldId}
                                className="flex min-h-8 cursor-pointer items-center gap-2 text-[14px] leading-[20px] text-ink"
                              >
                                <input
                                  id={taskReqFieldId}
                                  type="checkbox"
                                  checked={taskRequired}
                                  onChange={(event) =>
                                    setTaskRequired(event.target.checked)
                                  }
                                  className="h-4 w-4 rounded border-line accent-[var(--color-primary)]"
                                />
                                <span>Required for mission completion</span>
                              </label>
                              <div className="flex items-center gap-2">
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={addingTask}
                                  onClick={() => setOpenTaskMilestoneId(null)}
                                >
                                  Cancel
                                </Button>
                                <Button
                                  type="submit"
                                  variant="primary"
                                  size="sm"
                                  loading={addingTask}
                                >
                                  Save task
                                </Button>
                              </div>
                            </div>
                          </form>
                        )}

                        {orderedTasks.length === 0 ? (
                          <p className="rounded-[var(--radius-sm)] border border-dashed border-line px-4 py-5 text-center text-[14px] leading-[20px] text-ink-muted">
                            No tasks in this milestone yet.
                          </p>
                        ) : (
                          <ul className="divide-y divide-line">
                            {orderedTasks.map((task) => {
                              const currentState: TaskProgressState =
                                task.myProgress?.state ?? 'todo';
                              const nextState = NEXT_TASK_STATE[currentState];
                              const isUpdating = updatingTaskId === task.id;
                              const selectId = `task-state-${task.id}`;
                              const StateIcon =
                                currentState === 'done'
                                  ? CheckCircle2
                                  : currentState === 'in_progress'
                                    ? Clock
                                    : Circle;

                              return (
                                <li
                                  key={task.id}
                                  className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-1 last:pb-1"
                                >
                                  <div className="flex min-w-0 flex-1 items-start gap-3">
                                    <button
                                      type="button"
                                      disabled={isUpdating}
                                      onClick={() => {
                                        void handleTaskStateChange(
                                          task,
                                          nextState,
                                        );
                                      }}
                                      aria-label={`Change "${task.title}" from ${TASK_STATE_LABELS[currentState]} to ${TASK_STATE_LABELS[nextState]}`}
                                      title={`Advance to ${TASK_STATE_LABELS[nextState]}`}
                                      className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-canvas transition-colors duration-[var(--duration-fast)] hover:border-accent hover:bg-panel-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-55"
                                    >
                                      <StateIcon
                                        className={cn(
                                          'h-4 w-4',
                                          currentState === 'done'
                                            ? 'text-ok'
                                            : currentState === 'in_progress'
                                              ? 'text-warn'
                                              : 'text-ink-muted',
                                        )}
                                        aria-hidden="true"
                                      />
                                    </button>
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span
                                          className={cn(
                                            'text-[15px] leading-[22px] font-medium text-ink',
                                            currentState === 'done' &&
                                              'line-through text-ink-muted',
                                          )}
                                        >
                                          {task.title}
                                        </span>
                                        <span className="rounded-full border border-line bg-panel-alt px-2 py-0.5 text-[11px] leading-[16px] text-ink-muted">
                                          {task.required ? 'Required' : 'Optional'}
                                        </span>
                                      </div>
                                      {task.description && (
                                        <p className="mt-0.5 text-[13px] leading-[19px] text-ink-muted">
                                          {task.description}
                                        </p>
                                      )}
                                      {task.dueAt && (
                                        <p className="mt-1 inline-flex items-center gap-1 text-[12px] leading-[16px] text-ink-muted">
                                          <Calendar
                                            className="h-3 w-3"
                                            aria-hidden="true"
                                          />
                                          <span>
                                            Due{' '}
                                            {formatShortDate(task.dueAt, timezone)}
                                          </span>
                                        </p>
                                      )}
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-2">
                                    <TaskStateBadge
                                      state={currentState}
                                      className="hidden sm:inline-flex"
                                    />
                                    <label
                                      htmlFor={selectId}
                                      className="sr-only"
                                    >
                                      Progress state for {task.title}
                                    </label>
                                    <select
                                      id={selectId}
                                      disabled={isUpdating}
                                      value={currentState}
                                      onChange={(event) => {
                                        void handleTaskStateChange(
                                          task,
                                          event.target.value as TaskProgressState,
                                        );
                                      }}
                                      className="min-h-9 rounded-[var(--radius-sm)] border border-line bg-canvas px-2.5 py-1 text-[13px] leading-[18px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-55"
                                    >
                                      {TASK_STATE_OPTIONS.map((option) => (
                                        <option key={option} value={option}>
                                          {TASK_STATE_LABELS[option]}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </AppShell>
  );
}
