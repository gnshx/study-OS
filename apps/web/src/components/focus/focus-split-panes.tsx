'use client';

import type { FocusSession, TaskProgressState } from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Circle,
  Clock,
  ExternalLink,
  FileText,
  ListTodo,
  Lock,
  NotebookPen,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useId, useMemo, useState, type FormEvent } from 'react';
import { TaskStateBadge } from '@/components/missions/status-badges';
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
import {
  AI_QUERY_KEYS,
  ANSWER_STATUS_LABELS,
  AiMessageCreateSchema,
  MAX_AI_MESSAGE_CHARS,
  buildCitationHref,
  createNotebookThread,
  formatCitationPageLabel,
  getNotebookDetail,
  listNotebooks,
  listThreadMessages,
  postThreadMessage,
} from '@/lib/ai';
import { ApiError } from '@/lib/api-client';
import {
  FOCUS_QUERY_KEYS,
  attachSessionResource,
  detachSessionResource,
} from '@/lib/focus';
import {
  LIBRARY_QUERY_KEYS,
  buildPdfViewerUrl,
  createResourceNote,
  deleteNote,
  getResourceReadUrl,
  isSafeHttpUrl,
  listResourceNotes,
  listResources,
  updateNote,
  type PrivateNote,
} from '@/lib/library';
import {
  MISSIONS_QUERY_KEYS,
  NEXT_TASK_STATE,
  TASK_STATE_LABELS,
  getMissionDetail,
  isResourceCompatibleWithScope,
  updateTaskProgress,
  type LinkedResourceSummary,
  type MissionDetailTask,
} from '@/lib/missions';

type FocusPaneTab = 'notes' | 'tasks' | 'resources' | 'ai';

export interface FocusSplitPanesProps {
  session: FocusSession;
  linkedResources: LinkedResourceSummary[];
  enabled: boolean;
}

export function FocusSplitPanes({
  session,
  linkedResources,
  enabled,
}: FocusSplitPanesProps) {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<FocusPaneTab>('notes');

  const noteResourceSelectId = useId();
  const noteBodyId = useId();
  const notePageId = useId();
  const attachSelectId = useId();
  const notebookSelectId = useId();
  const aiQuestionId = useId();

  // Inline PDF viewer state (left pane)
  const [previewResource, setPreviewResource] = useState<LinkedResourceSummary | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [viewerEpoch, setViewerEpoch] = useState(0);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Resources tab state
  const [selectedAttachId, setSelectedAttachId] = useState('');
  const [resourceBusy, setResourceBusy] = useState(false);
  const [resourceError, setResourceError] = useState<string | null>(null);
  const [resourceNotice, setResourceNotice] = useState<string | null>(null);

  // Notes tab state
  const [selectedNoteResourceId, setSelectedNoteResourceId] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [notePage, setNotePage] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [noteSaving, setNoteSaving] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [deletingNoteId, setDeletingNoteId] = useState<string | null>(null);

  // Tasks tab state
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);
  const [taskError, setTaskError] = useState<string | null>(null);

  // AI tab state
  const [selectedNotebookId, setSelectedNotebookId] = useState('');
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiAsking, setAiAsking] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [lastFailedQuestion, setLastFailedQuestion] = useState<string | null>(null);

  const resourcesQuery = useQuery({
    queryKey: LIBRARY_QUERY_KEYS.resources,
    queryFn: ({ signal }) => listResources(signal),
    enabled,
    retry: false,
  });

  const missionQuery = useQuery({
    queryKey: session.missionId
      ? MISSIONS_QUERY_KEYS.detail(session.missionId)
      : ['missions', 'detail', 'none'],
    queryFn: ({ signal }) => getMissionDetail(session.missionId!, signal),
    enabled: Boolean(enabled && session.missionId),
    retry: false,
  });

  const notebooksQuery = useQuery({
    queryKey: AI_QUERY_KEYS.notebooks,
    queryFn: ({ signal }) => listNotebooks(signal),
    enabled: Boolean(enabled && activeTab === 'ai'),
    retry: false,
  });

  const effectiveNotebookId =
    selectedNotebookId || notebooksQuery.data?.data[0]?.id || '';

  const notebookDetailQuery = useQuery({
    queryKey: effectiveNotebookId
      ? AI_QUERY_KEYS.notebookDetail(effectiveNotebookId)
      : ['ai', 'notebooks', 'none'],
    queryFn: ({ signal }) => getNotebookDetail(effectiveNotebookId, signal),
    enabled: Boolean(enabled && activeTab === 'ai' && effectiveNotebookId),
    retry: false,
  });

  const resolvedThreadId =
    activeThreadId &&
    (notebookDetailQuery.data?.threads ?? []).some((t) => t.id === activeThreadId)
      ? activeThreadId
      : (notebookDetailQuery.data?.threads[0]?.id ?? null);

  const threadMessagesQuery = useQuery({
    queryKey: resolvedThreadId
      ? AI_QUERY_KEYS.threadMessages(resolvedThreadId)
      : ['ai', 'threads', 'none'],
    queryFn: ({ signal }) => listThreadMessages(resolvedThreadId!, signal),
    enabled: Boolean(enabled && activeTab === 'ai' && resolvedThreadId),
    retry: false,
  });

  const allResources = resourcesQuery.data?.data ?? [];
  const targetScope: 'personal' | 'space' =
    session.scope === 'space'
      ? 'space'
      : missionQuery.data?.mission.scope === 'space'
        ? 'space'
        : session.spaceId !== null
          ? 'space'
          : 'personal';
  const targetSpaceId: string | null =
    session.scope === 'space'
      ? session.spaceId
      : missionQuery.data?.mission.scope === 'space'
        ? missionQuery.data.mission.spaceId
        : session.spaceId;

  const attachedIds = useMemo(
    () => new Set(linkedResources.map((item) => item.id)),
    [linkedResources],
  );

  const attachableResources = useMemo(
    () =>
      allResources.filter(
        (res) =>
          res.deletedAt === null &&
          res.lifecycle !== 'deleted' &&
          !attachedIds.has(res.id) &&
          isResourceCompatibleWithScope(res, targetScope, targetSpaceId),
      ),
    [allResources, attachedIds, targetScope, targetSpaceId],
  );

  const noteSelectableResources = useMemo(() => {
    const merged = new Map<string, { id: string; title: string }>();
    for (const item of linkedResources) {
      merged.set(item.id, { id: item.id, title: item.title });
    }
    for (const item of allResources) {
      if (item.deletedAt === null && item.lifecycle !== 'deleted' && !merged.has(item.id)) {
        merged.set(item.id, { id: item.id, title: item.title });
      }
    }
    return Array.from(merged.values());
  }, [linkedResources, allResources]);

  const effectiveNoteResourceId =
    selectedNoteResourceId || linkedResources[0]?.id || noteSelectableResources[0]?.id || '';

  const notesQuery = useQuery({
    queryKey: effectiveNoteResourceId
      ? LIBRARY_QUERY_KEYS.resourceNotes(effectiveNoteResourceId)
      : ['library', 'resources', 'none', 'notes'],
    queryFn: ({ signal }) => listResourceNotes(effectiveNoteResourceId, signal),
    enabled: Boolean(enabled && activeTab === 'notes' && effectiveNoteResourceId),
    retry: false,
  });

  const missionTasks = useMemo(() => {
    const tasks: Array<MissionDetailTask & { milestoneTitle: string }> = [];
    for (const milestone of missionQuery.data?.milestones ?? []) {
      for (const task of milestone.tasks) {
        tasks.push({ ...task, milestoneTitle: milestone.title });
      }
    }
    return tasks;
  }, [missionQuery.data?.milestones]);

  const loadPdfPreview = useCallback(async (resource: LinkedResourceSummary) => {
    setPreviewResource(resource);
    setPreviewError(null);
    setPreviewLoading(true);
    try {
      const signed = await getResourceReadUrl(resource.id);
      setPreviewUrl(buildPdfViewerUrl(signed.url, null));
      setViewerEpoch((prev) => prev + 1);
    } catch (error) {
      setPreviewError(
        error instanceof ApiError
          ? error.message
          : 'Could not generate a temporary signed PDF link.',
      );
      setPreviewUrl(null);
    } finally {
      setPreviewLoading(false);
    }
  }, []);

  async function handleAttachResource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedAttachId || resourceBusy) return;
    setResourceError(null);
    setResourceNotice(null);
    setResourceBusy(true);
    try {
      await attachSessionResource(session.id, selectedAttachId);
      setSelectedAttachId('');
      setResourceNotice('Resource linked to this focus session.');
      await queryClient.invalidateQueries({
        queryKey: FOCUS_QUERY_KEYS.detail(session.id),
      });
    } catch (error) {
      setResourceError(
        error instanceof ApiError
          ? error.message
          : 'Could not attach resource to this session.',
      );
    } finally {
      setResourceBusy(false);
    }
  }

  async function handleDetachResource(resourceId: string) {
    setResourceError(null);
    setResourceNotice(null);
    setResourceBusy(true);
    try {
      await detachSessionResource(session.id, resourceId);
      if (previewResource?.id === resourceId) {
        setPreviewResource(null);
        setPreviewUrl(null);
      }
      await queryClient.invalidateQueries({
        queryKey: FOCUS_QUERY_KEYS.detail(session.id),
      });
    } catch (error) {
      setResourceError(
        error instanceof ApiError
          ? error.message
          : 'Could not detach resource from this session.',
      );
    } finally {
      setResourceBusy(false);
    }
  }

  async function handleCreateNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!effectiveNoteResourceId) {
      setNoteError('Select a resource to attach this private note.');
      return;
    }
    const trimmed = noteBody.trim();
    if (!trimmed) {
      setNoteError('Enter note text before saving.');
      return;
    }
    let pageNumber: number | null = null;
    if (notePage.trim().length > 0) {
      const parsed = Number.parseInt(notePage.trim(), 10);
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 5000) {
        setNoteError('Page number must be between 1 and 5000.');
        return;
      }
      pageNumber = parsed;
    }

    setNoteError(null);
    setNoteSaving(true);
    try {
      await createResourceNote(effectiveNoteResourceId, {
        body: trimmed,
        pageNumber,
        missionId: session.missionId,
      });
      setNoteBody('');
      setNotePage('');
      await queryClient.invalidateQueries({
        queryKey: LIBRARY_QUERY_KEYS.resourceNotes(effectiveNoteResourceId),
      });
    } catch (error) {
      setNoteError(
        error instanceof ApiError ? error.message : 'Could not save private note.',
      );
    } finally {
      setNoteSaving(false);
    }
  }

  async function handleSaveNoteEdit(note: PrivateNote) {
    const trimmed = editBody.trim();
    if (!trimmed) {
      setNoteError('Note text cannot be empty.');
      return;
    }
    setNoteError(null);
    setEditBusy(true);
    try {
      await updateNote(note.id, {
        body: trimmed,
        pageNumber: note.pageNumber,
        expectedVersion: note.version,
      });
      setEditingNoteId(null);
      setEditBody('');
      await queryClient.invalidateQueries({
        queryKey: LIBRARY_QUERY_KEYS.resourceNotes(effectiveNoteResourceId),
      });
    } catch (error) {
      setNoteError(
        error instanceof ApiError
          ? error.message
          : 'Could not update note. Reload and retry.',
      );
    } finally {
      setEditBusy(false);
    }
  }

  async function handleDeleteNote(noteId: string) {
    setNoteError(null);
    setDeletingNoteId(noteId);
    try {
      await deleteNote(noteId);
      await queryClient.invalidateQueries({
        queryKey: LIBRARY_QUERY_KEYS.resourceNotes(effectiveNoteResourceId),
      });
    } catch (error) {
      setNoteError(
        error instanceof ApiError ? error.message : 'Could not delete note.',
      );
    } finally {
      setDeletingNoteId(null);
    }
  }

  async function handleCycleTask(task: MissionDetailTask) {
    if (!session.missionId) return;
    const currentState: TaskProgressState = task.myProgress?.state ?? 'todo';
    const nextState = NEXT_TASK_STATE[currentState];
    setTaskError(null);
    setUpdatingTaskId(task.id);
    try {
      await updateTaskProgress(task.id, {
        state: nextState,
        expectedVersion: task.myProgress?.version ?? 0,
      });
      await queryClient.invalidateQueries({
        queryKey: MISSIONS_QUERY_KEYS.detail(session.missionId),
      });
      await queryClient.invalidateQueries({ queryKey: MISSIONS_QUERY_KEYS.list });
    } catch (error) {
      setTaskError(
        error instanceof ApiError
          ? error.message
          : 'Could not update task progress.',
      );
      await queryClient.invalidateQueries({
        queryKey: MISSIONS_QUERY_KEYS.detail(session.missionId),
      });
    } finally {
      setUpdatingTaskId(null);
    }
  }

  async function submitAiQuestion(content: string) {
    if (!effectiveNotebookId || aiAsking) return;
    const parsed = AiMessageCreateSchema.safeParse({ content });
    if (!parsed.success) {
      setAiError(parsed.error.issues[0]?.message ?? 'Enter a valid question.');
      return;
    }
    setAiError(null);
    setLastFailedQuestion(null);
    setAiAsking(true);
    try {
      let threadId = resolvedThreadId;
      if (!threadId) {
        const createdThread = await createNotebookThread(effectiveNotebookId);
        threadId = createdThread.id;
        setActiveThreadId(threadId);
        await queryClient.invalidateQueries({
          queryKey: AI_QUERY_KEYS.notebookDetail(effectiveNotebookId),
        });
      }
      await postThreadMessage(threadId, parsed.data);
      setAiQuestion('');
      await queryClient.invalidateQueries({
        queryKey: AI_QUERY_KEYS.threadMessages(threadId),
      });
    } catch (error) {
      setLastFailedQuestion(parsed.data.content);
      setAiError(
        error instanceof ApiError
          ? error.message
          : 'Could not process your question right now.',
      );
    } finally {
      setAiAsking(false);
    }
  }

  const tabs: Array<{ id: FocusPaneTab; label: string; icon: typeof NotebookPen }> = [
    { id: 'notes', label: 'Notes', icon: NotebookPen },
    { id: 'tasks', label: 'Tasks', icon: ListTodo },
    { id: 'resources', label: 'Resources', icon: BookOpen },
    { id: 'ai', label: 'AI', icon: Sparkles },
  ];

  const aiMessages = threadMessagesQuery.data?.data ?? [];

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {/* Left Pane: Goal & Inline PDF Reader */}
      <section aria-labelledby="focus-reader-pane-heading" className="min-w-0">
        <Card className="flex h-full flex-col">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[14px] leading-[20px] font-semibold text-ink">
                <BookOpen className="h-4 w-4 text-accent" aria-hidden="true" />
                <h2 id="focus-reader-pane-heading">
                  {previewResource ? previewResource.title : 'Session goal & reader'}
                </h2>
              </div>
              {previewResource && (
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={previewLoading}
                    onClick={() => {
                      void loadPdfPreview(previewResource);
                    }}
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Refresh</span>
                  </Button>
                  <Button
                    type="button"
                    variant="tertiary"
                    size="sm"
                    onClick={() => {
                      setPreviewResource(null);
                      setPreviewUrl(null);
                      setPreviewError(null);
                    }}
                  >
                    Close
                  </Button>
                </div>
              )}
            </div>
            <CardDescription>
              {previewResource
                ? 'Inline preview from a short-lived signed link with no-referrer policy.'
                : 'Select a ready PDF in the Resources tab to read inline, or open Library in a new tab.'}
            </CardDescription>
          </CardHeader>

          <CardContent className="flex flex-1 flex-col gap-4">
            {previewResource ? (
              previewError ? (
                <ErrorPanel
                  title="Could not preview PDF"
                  message={previewError}
                  onRetry={() => {
                    void loadPdfPreview(previewResource);
                  }}
                />
              ) : previewUrl ? (
                <iframe
                  key={viewerEpoch}
                  title={`PDF preview for ${previewResource.title}`}
                  src={previewUrl}
                  referrerPolicy="no-referrer"
                  className="h-[460px] w-full rounded-[var(--radius-sm)] border border-line bg-canvas"
                />
              ) : (
                <div className="flex h-[320px] items-center justify-center rounded-[var(--radius-sm)] border border-line bg-canvas text-[13px] text-ink-muted">
                  Loading signed viewer URL…
                </div>
              )
            ) : (
              <>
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

                <div className="flex flex-wrap gap-2.5">
                  <a
                    href="/library"
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                  >
                    <BookOpen className="h-4 w-4" aria-hidden="true" />
                    <span>Open Library</span>
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                  <a
                    href="/notebooks"
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                  >
                    <NotebookPen className="h-4 w-4" aria-hidden="true" />
                    <span>Open Notebooks</span>
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>

                <p className="rounded-[var(--radius-sm)] border border-dashed border-line bg-canvas p-4 text-[13px] leading-[20px] text-ink-muted">
                  Use the tabs on the right for personal notes (Only me), mission
                  tasks, session resources, and cited Q&amp;A while keeping the
                  server-timed session and Exit Focus control visible.
                </p>
              </>
            )}
          </CardContent>
        </Card>
      </section>

      {/* Right Pane: Tabbed Workspace */}
      <section aria-labelledby="focus-workspace-tabs-heading" className="min-w-0">
        <Card className="flex h-full flex-col">
          <CardHeader className="border-b border-line pb-3">
            <h2 id="focus-workspace-tabs-heading" className="sr-only">
              Focus workspace tools
            </h2>
            <div
              role="tablist"
              aria-label="Focus workspace tabs"
              className="flex flex-wrap gap-2"
            >
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`focus-tab-${tab.id}`}
                    aria-selected={selected}
                    aria-controls={`focus-panel-${tab.id}`}
                    onClick={() => setActiveTab(tab.id)}
                    className={cn(
                      'inline-flex min-h-9 items-center gap-1.5 rounded-[var(--radius-sm)] border px-3 py-1.5 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                      selected
                        ? 'border-accent bg-accent text-on-accent'
                        : 'border-line bg-canvas text-ink-muted hover:bg-panel-alt hover:text-ink',
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </CardHeader>

          <CardContent className="flex-1 pt-4">
            {/* Notes Tab */}
            {activeTab === 'notes' && (
              <div
                role="tabpanel"
                id="focus-panel-notes"
                aria-labelledby="focus-tab-notes"
                className="space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="inline-flex items-center gap-1.5 text-[12px] text-ink-muted">
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Personal notes linked to a resource</span>
                  </p>
                  <ScopePill scope="personal" />
                </div>

                {noteSelectableResources.length === 0 ? (
                  <p className="rounded-[var(--radius-sm)] border border-dashed border-line bg-canvas p-4 text-[13px] text-ink-muted">
                    Upload a PDF or add a link in Library first to save persistent
                    private notes during focus sessions.
                  </p>
                ) : (
                  <>
                    <div>
                      <label
                        htmlFor={noteResourceSelectId}
                        className="block text-[12px] font-medium text-ink-muted"
                      >
                        Resource
                      </label>
                      <select
                        id={noteResourceSelectId}
                        value={effectiveNoteResourceId}
                        onChange={(event) => {
                          setSelectedNoteResourceId(event.target.value);
                          setEditingNoteId(null);
                        }}
                        className="mt-1 min-h-9 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-2.5 py-1.5 text-[13px] text-ink"
                      >
                        {noteSelectableResources.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.title}
                          </option>
                        ))}
                      </select>
                    </div>

                    <form
                      onSubmit={(event) => {
                        void handleCreateNote(event);
                      }}
                      className="space-y-2.5"
                    >
                      <div>
                        <label
                          htmlFor={noteBodyId}
                          className="block text-[12px] font-medium text-ink-muted"
                        >
                          New private note (Only me)
                        </label>
                        <textarea
                          id={noteBodyId}
                          rows={2}
                          maxLength={20000}
                          value={noteBody}
                          onChange={(event) => setNoteBody(event.target.value)}
                          placeholder="Capture key insights, questions, or equations…"
                          className="mt-1 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[13px] text-ink"
                        />
                      </div>
                      <div className="flex flex-wrap items-end justify-between gap-2">
                        <div className="w-28">
                          <label
                            htmlFor={notePageId}
                            className="block text-[12px] font-medium text-ink-muted"
                          >
                            Page (opt.)
                          </label>
                          <input
                            id={notePageId}
                            type="number"
                            min={1}
                            max={5000}
                            value={notePage}
                            onChange={(event) => setNotePage(event.target.value)}
                            className="mt-1 h-9 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-2.5 text-[13px] text-ink tabular-nums"
                          />
                        </div>
                        <Button
                          type="submit"
                          size="sm"
                          loading={noteSaving}
                          disabled={!noteBody.trim()}
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Save note</span>
                        </Button>
                      </div>
                    </form>

                    {noteError && (
                      <p role="alert" className="text-[12px] font-medium text-err">
                        {noteError}
                      </p>
                    )}

                    <div className="max-h-60 space-y-2 overflow-y-auto border-t border-line pt-3">
                      {notesQuery.isLoading ? (
                        <p className="text-[13px] text-ink-muted">Loading notes…</p>
                      ) : notesQuery.isError ? (
                        <ErrorPanel
                          message="Could not load notes for this resource."
                          onRetry={() => {
                            void notesQuery.refetch();
                          }}
                        />
                      ) : (notesQuery.data?.data ?? []).length === 0 ? (
                        <p className="text-[13px] text-ink-muted">
                          No personal notes on this resource yet.
                        </p>
                      ) : (
                        (notesQuery.data?.data ?? []).map((note) => (
                          <article
                            key={note.id}
                            className="rounded-[var(--radius-sm)] border border-line bg-panel-alt/60 p-3 text-[13px]"
                          >
                            {editingNoteId === note.id ? (
                              <div className="space-y-2">
                                <label htmlFor={`focus-note-edit-${note.id}`} className="sr-only">
                                  Edit note
                                </label>
                                <textarea
                                  id={`focus-note-edit-${note.id}`}
                                  rows={2}
                                  value={editBody}
                                  onChange={(event) => setEditBody(event.target.value)}
                                  className="w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-2.5 py-1.5 text-[13px] text-ink"
                                />
                                <div className="flex gap-2">
                                  <Button
                                    type="button"
                                    size="sm"
                                    loading={editBusy}
                                    onClick={() => {
                                      void handleSaveNoteEdit(note);
                                    }}
                                  >
                                    Save
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => setEditingNoteId(null)}
                                  >
                                    Cancel
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <div className="flex items-start justify-between gap-2">
                                  <p className="whitespace-pre-wrap break-words text-ink">
                                    {note.body}
                                  </p>
                                  <div className="flex shrink-0 items-center gap-1">
                                    <button
                                      type="button"
                                      aria-label="Edit note"
                                      onClick={() => {
                                        setEditingNoteId(note.id);
                                        setEditBody(note.body);
                                      }}
                                      className="rounded p-1 text-ink-muted hover:bg-panel hover:text-ink"
                                    >
                                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={deletingNoteId === note.id}
                                      aria-label="Delete note"
                                      onClick={() => {
                                        void handleDeleteNote(note.id);
                                      }}
                                      className="rounded p-1 text-ink-muted hover:bg-panel hover:text-err disabled:opacity-50"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                  </div>
                                </div>
                                {note.pageNumber !== null && (
                                  <p className="mt-1 text-[11px] text-ink-muted tabular-nums">
                                    Page {note.pageNumber}
                                  </p>
                                )}
                              </>
                            )}
                          </article>
                        ))
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Tasks Tab */}
            {activeTab === 'tasks' && (
              <div
                role="tabpanel"
                id="focus-panel-tasks"
                aria-labelledby="focus-tab-tasks"
                className="space-y-3"
              >
                {!session.missionId ? (
                  <div className="space-y-3 rounded-[var(--radius-sm)] border border-dashed border-line bg-canvas p-4 text-[13px] text-ink-muted">
                    <p>This session is not linked to a Learning Mission.</p>
                    <Link
                      href="/missions"
                      className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                    >
                      Open Missions
                    </Link>
                  </div>
                ) : missionQuery.isLoading ? (
                  <p className="text-[13px] text-ink-muted">Loading mission tasks…</p>
                ) : missionQuery.isError ? (
                  <ErrorPanel
                    message="Could not load linked mission tasks."
                    onRetry={() => {
                      void missionQuery.refetch();
                    }}
                  />
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[13px] font-medium text-ink">
                        {missionQuery.data?.mission.title}
                      </p>
                      <Link
                        href={`/missions/${encodeURIComponent(session.missionId)}`}
                        className="text-[12px] font-medium text-accent hover:underline"
                      >
                        Open mission
                      </Link>
                    </div>
                    {taskError && (
                      <p role="alert" className="text-[12px] font-medium text-err">
                        {taskError}
                      </p>
                    )}
                    {missionTasks.length === 0 ? (
                      <p className="text-[13px] text-ink-muted">
                        No tasks in this mission yet.
                      </p>
                    ) : (
                      <ul className="max-h-72 space-y-2 overflow-y-auto">
                        {missionTasks.map((task) => {
                          const state: TaskProgressState = task.myProgress?.state ?? 'todo';
                          const nextState = NEXT_TASK_STATE[state];
                          const Icon =
                            state === 'done'
                              ? CheckCircle2
                              : state === 'in_progress'
                                ? Clock
                                : Circle;
                          return (
                            <li
                              key={task.id}
                              className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-line bg-panel-alt/50 px-3 py-2"
                            >
                              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                                <button
                                  type="button"
                                  disabled={updatingTaskId === task.id}
                                  onClick={() => {
                                    void handleCycleTask(task);
                                  }}
                                  aria-label={`Change "${task.title}" from ${TASK_STATE_LABELS[state]} to ${TASK_STATE_LABELS[nextState]}`}
                                  className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-canvas hover:border-accent disabled:opacity-50"
                                >
                                  <Icon
                                    className={cn(
                                      'h-4 w-4',
                                      state === 'done'
                                        ? 'text-ok'
                                        : state === 'in_progress'
                                          ? 'text-warn'
                                          : 'text-ink-muted',
                                    )}
                                    aria-hidden="true"
                                  />
                                </button>
                                <div className="min-w-0 flex-1">
                                  <p
                                    className={cn(
                                      'truncate text-[13px] font-medium text-ink',
                                      state === 'done' && 'line-through text-ink-muted',
                                    )}
                                  >
                                    {task.title}
                                  </p>
                                  <p className="truncate text-[11px] text-ink-muted">
                                    {task.milestoneTitle}
                                  </p>
                                </div>
                              </div>
                              <TaskStateBadge state={state} />
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Resources Tab */}
            {activeTab === 'resources' && (
              <div
                role="tabpanel"
                id="focus-panel-resources"
                aria-labelledby="focus-tab-resources"
                className="space-y-4"
              >
                <form
                  onSubmit={(event) => {
                    void handleAttachResource(event);
                  }}
                  className="flex flex-wrap items-end gap-2"
                >
                  <div className="min-w-[180px] flex-1">
                    <label
                      htmlFor={attachSelectId}
                      className="block text-[12px] font-medium text-ink-muted"
                    >
                      Attach {targetScope === 'space' ? 'space' : 'personal'} resource
                    </label>
                    <select
                      id={attachSelectId}
                      value={selectedAttachId}
                      onChange={(event) => setSelectedAttachId(event.target.value)}
                      className="mt-1 h-9 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-2.5 text-[13px] text-ink"
                    >
                      <option value="">Select resource…</option>
                      {attachableResources.map((res) => (
                        <option key={res.id} value={res.id}>
                          {res.title} ({res.kind})
                        </option>
                      ))}
                    </select>
                  </div>
                  <Button
                    type="submit"
                    size="sm"
                    className="h-9"
                    loading={resourceBusy}
                    disabled={!selectedAttachId}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Attach</span>
                  </Button>
                </form>

                {resourceNotice && (
                  <p role="status" className="text-[12px] text-ok">
                    {resourceNotice}
                  </p>
                )}
                {resourceError && (
                  <p role="alert" className="text-[12px] font-medium text-err">
                    {resourceError}
                  </p>
                )}

                {linkedResources.length === 0 ? (
                  <p className="rounded-[var(--radius-sm)] border border-dashed border-line bg-canvas p-4 text-[13px] text-ink-muted">
                    No resources attached to this session yet.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {linkedResources.map((res) => (
                      <li
                        key={res.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-line bg-panel-alt/50 px-3 py-2.5"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <FileText
                            className="h-4 w-4 shrink-0 text-accent"
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-[13px] font-medium text-ink">
                              {res.title}
                            </p>
                            <p className="text-[11px] text-ink-muted">
                              {res.kind} · {res.lifecycle}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {res.kind === 'pdf' && res.lifecycle === 'ready' && (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                void loadPdfPreview(res);
                              }}
                            >
                              Preview inline
                            </Button>
                          )}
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
                              Open
                            </a>
                          ) : (
                            <a
                              href={`/resources/${encodeURIComponent(res.id)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={buttonVariants({
                                variant: 'tertiary',
                                size: 'sm',
                              })}
                            >
                              Reader
                            </a>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="tertiary"
                            disabled={resourceBusy}
                            aria-label={`Detach ${res.title}`}
                            onClick={() => {
                              void handleDetachResource(res.id);
                            }}
                            className="text-err hover:text-err"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* AI Tab */}
            {activeTab === 'ai' && (
              <div
                role="tabpanel"
                id="focus-panel-ai"
                aria-labelledby="focus-tab-ai"
                className="space-y-3"
              >
                {notebooksQuery.isLoading ? (
                  <p className="text-[13px] text-ink-muted">Loading notebooks…</p>
                ) : notebooksQuery.isError ? (
                  <ErrorPanel
                    message="Could not load Knowledge Notebooks."
                    onRetry={() => {
                      void notebooksQuery.refetch();
                    }}
                  />
                ) : (notebooksQuery.data?.data ?? []).length === 0 ? (
                  <div className="space-y-2 rounded-[var(--radius-sm)] border border-dashed border-line bg-canvas p-4 text-[13px] text-ink-muted">
                    <p>No Knowledge Notebooks yet.</p>
                    <a
                      href="/notebooks"
                      target="_blank"
                      rel="noopener noreferrer"
                      className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                    >
                      Create notebook
                    </a>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-end justify-between gap-2">
                      <div className="min-w-[180px] flex-1">
                        <label
                          htmlFor={notebookSelectId}
                          className="block text-[12px] font-medium text-ink-muted"
                        >
                          Notebook
                        </label>
                        <select
                          id={notebookSelectId}
                          value={effectiveNotebookId}
                          onChange={(event) => {
                            setSelectedNotebookId(event.target.value);
                            setActiveThreadId(null);
                            setAiError(null);
                            setLastFailedQuestion(null);
                          }}
                          className="mt-1 h-9 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-2.5 text-[13px] text-ink"
                        >
                          {(notebooksQuery.data?.data ?? []).map((nb) => (
                            <option key={nb.id} value={nb.id}>
                              {nb.title}
                            </option>
                          ))}
                        </select>
                      </div>
                      <a
                        href={`/notebooks/${encodeURIComponent(effectiveNotebookId)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="pb-1.5 text-[12px] font-medium text-accent hover:underline"
                      >
                        Open full studio
                      </a>
                    </div>

                    <div className="max-h-56 space-y-2.5 overflow-y-auto rounded-[var(--radius-sm)] border border-line bg-canvas p-3">
                      {aiMessages.length === 0 ? (
                        <p className="text-[12px] text-ink-muted">
                          Ask a cited question against the sources attached to this
                          notebook. If evidence is missing, the assistant abstains.
                        </p>
                      ) : (
                        aiMessages.slice(-6).map((msg) => {
                          const isUser = msg.role === 'user';
                          const isAbstained = !isUser && msg.answerStatus === 'abstained';
                          return (
                            <div
                              key={msg.id}
                              className={cn(
                                'rounded-[var(--radius-sm)] border p-2.5 text-[13px]',
                                isUser
                                  ? 'border-accent/40 bg-accent/10'
                                  : isAbstained
                                    ? 'border-warn/50 bg-panel-alt'
                                    : 'border-line bg-panel',
                              )}
                            >
                              <div className="mb-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-ink-muted">
                                <span className="font-semibold text-ink">
                                  {isUser ? 'You' : 'Knowledge Studio'}
                                </span>
                                {!isUser && msg.answerStatus && (
                                  <span>{ANSWER_STATUS_LABELS[msg.answerStatus]}</span>
                                )}
                              </div>
                              {isAbstained && (
                                <p className="mb-1 flex items-center gap-1 text-[12px] text-warn">
                                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Abstained — insufficient evidence in attached sources.</span>
                                </p>
                              )}
                              <p className="whitespace-pre-wrap text-ink">{msg.content}</p>
                              {!isUser && msg.citations && msg.citations.length > 0 && (
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                  {msg.citations.map((cite) => {
                                    const href = buildCitationHref(cite);
                                    const pageLabel = formatCitationPageLabel(
                                      cite.pageStart,
                                      cite.pageEnd,
                                    );
                                    if (!href || cite.citationUnavailable) {
                                      return (
                                        <span
                                          key={`focus-cite-${cite.ordinal}`}
                                          className="rounded-full border border-dashed border-line px-2 py-0.5 text-[11px] text-ink-muted"
                                        >
                                          [{cite.ordinal}] unavailable
                                        </span>
                                      );
                                    }
                                    return (
                                      <a
                                        key={`focus-cite-${cite.ordinal}`}
                                        href={href}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="rounded-full border border-accent/45 bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-ink hover:bg-accent/20"
                                      >
                                        [{cite.ordinal}] {pageLabel ?? 'source'}
                                      </a>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>

                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        void submitAiQuestion(aiQuestion);
                      }}
                      className="space-y-2"
                    >
                      <label
                        htmlFor={aiQuestionId}
                        className="block text-[12px] font-medium text-ink-muted"
                      >
                        Ask a cited question
                      </label>
                      <textarea
                        id={aiQuestionId}
                        rows={2}
                        maxLength={MAX_AI_MESSAGE_CHARS}
                        value={aiQuestion}
                        disabled={aiAsking}
                        onChange={(event) => setAiQuestion(event.target.value)}
                        className="w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[13px] text-ink"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {aiError ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <p role="alert" className="text-[12px] text-err">
                              {aiError}
                            </p>
                            {lastFailedQuestion && (
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                disabled={aiAsking}
                                onClick={() => {
                                  void submitAiQuestion(lastFailedQuestion);
                                }}
                              >
                                Retry
                              </Button>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-ink-muted">
                            Strictly cites attached sources
                          </span>
                        )}
                        <Button
                          type="submit"
                          size="sm"
                          loading={aiAsking}
                          disabled={!aiQuestion.trim()}
                        >
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Ask</span>
                        </Button>
                      </div>
                    </form>
                  </>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
