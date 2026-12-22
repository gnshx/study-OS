'use client';

import { UuidSchema } from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Cpu,
  FileWarning,
  Plus,
  Send,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import {
  ResourceKindIcon,
  ResourceLifecycleBadge,
} from '@/components/library/resource-badges';
import { StudioPanel } from '@/components/notebooks/studio-panel';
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
import {
  AI_QUERY_KEYS,
  ANSWER_STATUS_LABELS,
  AiMessageCreateSchema,
  MAX_AI_MESSAGE_CHARS,
  buildCitationHref,
  createNotebookThread,
  formatCitationPageLabel,
  formatModelLabel,
  getNotebookDetail,
  listThreadMessages,
  postThreadMessage,
  updateNotebookResources,
  type ThreadCitation,
} from '@/lib/ai';
import { ApiError } from '@/lib/api-client';
import { LIBRARY_QUERY_KEYS, listResources } from '@/lib/library';
import { SESSION_QUERY_KEYS, getMe } from '@/lib/session';

export interface NotebookDetailClientProps {
  notebookId: string;
}

export function NotebookDetailClient({
  notebookId,
}: NotebookDetailClientProps) {
  const queryClient = useQueryClient();
  const isValidId = UuidSchema.safeParse(notebookId).success;

  const questionInputId = useId();
  const questionErrorId = useId();

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const detailQuery = useQuery({
    queryKey: AI_QUERY_KEYS.notebookDetail(notebookId),
    queryFn: ({ signal }) => getNotebookDetail(notebookId, signal),
    enabled: meQuery.isSuccess && isValidId,
    retry: false,
  });

  const resourcesQuery = useQuery({
    queryKey: LIBRARY_QUERY_KEYS.resources,
    queryFn: ({ signal }) => listResources(signal),
    enabled: meQuery.isSuccess,
    retry: false,
  });

  const notebook = detailQuery.data?.notebook;
  const attachedResources = detailQuery.data?.resources ?? [];
  const threads = detailQuery.data?.threads ?? [];

  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);

  useEffect(() => {
    if (threads.length === 0) {
      setActiveThreadId(null);
      return;
    }
    setActiveThreadId((prev) => {
      if (prev && threads.some((t) => t.id === prev)) {
        return prev;
      }
      return threads[0]?.id ?? null;
    });
  }, [threads]);

  const messagesQuery = useQuery({
    queryKey: AI_QUERY_KEYS.threadMessages(activeThreadId ?? 'none'),
    queryFn: ({ signal }) => listThreadMessages(activeThreadId ?? '', signal),
    enabled: meQuery.isSuccess && activeThreadId !== null,
    retry: false,
  });

  // Source checklist state
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [sourceDirty, setSourceDirty] = useState(false);
  const [savingSources, setSavingSources] = useState(false);
  const [sourcesStatus, setSourcesStatus] = useState<string | null>(null);
  const [sourcesError, setSourcesError] = useState<string | null>(null);

  useEffect(() => {
    if (detailQuery.data) {
      setSelectedIds(detailQuery.data.resources.map((r) => r.id));
      setSourceDirty(false);
    }
  }, [detailQuery.data]);

  // Q&A composer state
  const [question, setQuestion] = useState('');
  const [questionError, setQuestionError] = useState<string | null>(null);
  const [lastFailedQuestion, setLastFailedQuestion] = useState<string | null>(null);
  const [localFeedback, setLocalFeedback] = useState<
    Record<string, 'helpful' | 'needs_source'>
  >({});
  const [asking, setAsking] = useState(false);
  const [creatingThread, setCreatingThread] = useState(false);
  const [remainingDailyQueries, setRemainingDailyQueries] = useState<
    number | null
  >(null);
  const [latestModelId, setLatestModelId] = useState<string | null>(null);

  const eligibleResources = useMemo(() => {
    if (!notebook) {
      return [];
    }
    return (resourcesQuery.data?.data ?? []).filter(
      (res) =>
        res.lifecycle === 'ready' &&
        res.scope === notebook.scope &&
        (notebook.scope === 'personal' || res.spaceId === notebook.spaceId),
    );
  }, [notebook, resourcesQuery.data]);

  function toggleResourceSelection(resourceId: string): void {
    setSourceDirty(true);
    setSourcesStatus(null);
    setSourcesError(null);
    setSelectedIds((prev) =>
      prev.includes(resourceId)
        ? prev.filter((id) => id !== resourceId)
        : [...prev, resourceId],
    );
  }

  async function handleSaveSources(): Promise<void> {
    if (!notebook) {
      return;
    }
    setSavingSources(true);
    setSourcesError(null);
    setSourcesStatus(null);
    try {
      await updateNotebookResources(notebook.id, {
        resourceIds: selectedIds,
        expectedVersion: notebook.version,
      });
      await queryClient.invalidateQueries({
        queryKey: AI_QUERY_KEYS.notebookDetail(notebook.id),
      });
      setSourceDirty(false);
      setSourcesStatus('Attached sources updated.');
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        await detailQuery.refetch();
        setSourcesError(
          'This notebook was updated elsewhere (version conflict). Latest sources were reloaded — review your selection and save again.',
        );
      } else {
        setSourcesError(
          error instanceof ApiError
            ? error.message
            : 'Could not update attached sources right now.',
        );
      }
    } finally {
      setSavingSources(false);
    }
  }

  async function handleStartNewThread(): Promise<void> {
    if (!notebook) {
      return;
    }
    setCreatingThread(true);
    setQuestionError(null);
    try {
      const created = await createNotebookThread(notebook.id);
      await queryClient.invalidateQueries({
        queryKey: AI_QUERY_KEYS.notebookDetail(notebook.id),
      });
      setActiveThreadId(created.id);
    } catch (error) {
      setQuestionError(
        error instanceof ApiError
          ? error.message
          : 'Could not start a Q&A thread right now.',
      );
    } finally {
      setCreatingThread(false);
    }
  }

  async function submitQuestion(rawContent: string): Promise<void> {
    if (!notebook || asking) {
      return;
    }
    setQuestionError(null);
    setLastFailedQuestion(null);

    const parsed = AiMessageCreateSchema.safeParse({
      content: rawContent,
    });
    if (!parsed.success) {
      setQuestionError(
        parsed.error.issues[0]?.message ??
          `Question must be between 1 and ${MAX_AI_MESSAGE_CHARS} characters.`,
      );
      return;
    }

    setAsking(true);
    try {
      let threadId = activeThreadId;
      if (!threadId) {
        const createdThread = await createNotebookThread(notebook.id);
        threadId = createdThread.id;
        setActiveThreadId(threadId);
        await queryClient.invalidateQueries({
          queryKey: AI_QUERY_KEYS.notebookDetail(notebook.id),
        });
      }

      const response = await postThreadMessage(threadId, parsed.data);
      setRemainingDailyQueries(response.remainingDailyQueries);
      setLatestModelId(response.modelId);
      setQuestion('');
      await queryClient.invalidateQueries({
        queryKey: AI_QUERY_KEYS.threadMessages(threadId),
      });
    } catch (error) {
      setLastFailedQuestion(parsed.data.content);
      setQuestionError(
        error instanceof ApiError
          ? error.message
          : 'Could not process your question right now.',
      );
    } finally {
      setAsking(false);
    }
  }

  async function handleAskSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    await submitQuestion(question);
  }

  const isUnauthorized =
    (meQuery.error instanceof ApiError && meQuery.error.status === 401) ||
    (detailQuery.error instanceof ApiError && detailQuery.error.status === 401);

  const isNotFound =
    !isValidId ||
    (detailQuery.error instanceof ApiError &&
      (detailQuery.error.status === 404 || detailQuery.error.status === 403));

  const messages = messagesQuery.data?.data ?? [];
  const displayedModelId =
    latestModelId ??
    [...messages].reverse().find((m) => m.modelId)?.modelId ??
    'extractive-local-v1';

  return (
    <AppShell
      activeNavKey="library"
      user={meQuery.data?.user ?? null}
      displayName={meQuery.data?.profile.displayName ?? null}
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/notebooks"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-[var(--radius-sm)] border border-line bg-panel px-3 py-1.5 text-[13px] font-medium text-ink transition-colors hover:bg-panel-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Notebooks</span>
          </Link>

          <Link
            href="/library"
            className={buttonVariants({ variant: 'secondary', size: 'sm' })}
          >
            Open Library
          </Link>
        </div>

        {meQuery.isPending && (
          <div className="h-64 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
        )}

        {isUnauthorized && <AuthRequiredCard />}

        {meQuery.isSuccess && isNotFound && (
          <Card className="mx-auto max-w-lg">
            <CardHeader>
              <CardTitle>Notebook unavailable</CardTitle>
              <CardDescription>
                This notebook could not be found or you do not have access to
                open it.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Link
                href="/notebooks"
                className={buttonVariants({ variant: 'primary', size: 'md' })}
              >
                Return to Notebooks
              </Link>
            </CardContent>
          </Card>
        )}

        {meQuery.isSuccess &&
          isValidId &&
          detailQuery.isError &&
          !isUnauthorized &&
          !isNotFound && (
            <ErrorPanel
              title="Could not load notebook"
              message={
                detailQuery.error instanceof ApiError
                  ? detailQuery.error.message
                  : 'Unable to fetch this notebook right now.'
              }
              onRetry={() => {
                void detailQuery.refetch();
              }}
            />
          )}

        {meQuery.isSuccess && notebook && (
          <>
            <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-[24px] leading-[32px] font-semibold tracking-tight text-ink">
                    {notebook.title}
                  </h1>
                  <ScopePill scope={notebook.scope} />
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] leading-[16px] text-ink-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <Cpu className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Model: {formatModelLabel(displayedModelId)}</span>
                  </span>
                  {remainingDailyQueries !== null && (
                    <span className="tabular-nums">
                      Remaining daily queries: {remainingDailyQueries}
                    </span>
                  )}
                </div>
              </div>

              <Button
                variant="secondary"
                size="sm"
                loading={creatingThread}
                onClick={() => {
                  void handleStartNewThread();
                }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>New thread</span>
              </Button>
            </header>

            <div className="grid gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
              {/* Source Checklist Panel */}
              <aside aria-labelledby="sources-heading">
                <Card className="h-full">
                  <CardHeader>
                    <CardTitle
                      id="sources-heading"
                      className="text-[18px] leading-[24px]"
                    >
                      Attached sources
                    </CardTitle>
                    <CardDescription>
                      Only ready resources matching this notebook&apos;s scope
                      ({notebook.scope === 'personal' ? 'Only me' : 'Space'})
                      can be attached.
                    </CardDescription>
                  </CardHeader>

                  <CardContent className="space-y-4">
                    {resourcesQuery.isPending && (
                      <p className="text-[13px] text-ink-muted">
                        Loading eligible resources…
                      </p>
                    )}

                    {resourcesQuery.isSuccess &&
                      eligibleResources.length === 0 && (
                        <div className="rounded-[var(--radius-sm)] border border-dashed border-line bg-canvas p-3.5 text-[13px] leading-[20px] text-ink-muted">
                          No ready sources found in this scope yet. Upload a PDF
                          in your Library first.
                          <div className="mt-3">
                            <Link
                              href="/library"
                              className={buttonVariants({
                                variant: 'secondary',
                                size: 'sm',
                              })}
                            >
                              Go to Library
                            </Link>
                          </div>
                        </div>
                      )}

                    {resourcesQuery.isSuccess &&
                      eligibleResources.length > 0 && (
                        <fieldset className="space-y-2">
                          <legend className="sr-only">
                            Select sources to include in Q&amp;A
                          </legend>
                          {eligibleResources.map((resource) => {
                            const checked = selectedIds.includes(resource.id);
                            return (
                              <label
                                key={resource.id}
                                className={cn(
                                  'flex cursor-pointer items-start gap-2.5 rounded-[var(--radius-sm)] border p-2.5 transition-colors',
                                  checked
                                    ? 'border-accent/55 bg-accent/10'
                                    : 'border-line bg-canvas hover:bg-panel-alt',
                                )}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    toggleResourceSelection(resource.id)
                                  }
                                  disabled={savingSources}
                                  className="mt-1 h-4 w-4 shrink-0 rounded border-line accent-[var(--color-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                                />
                                <ResourceKindIcon
                                  kind={resource.kind}
                                  className="h-7 w-7"
                                />
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-[13px] leading-[18px] font-medium text-ink">
                                    {resource.title}
                                  </span>
                                  <ResourceLifecycleBadge
                                    lifecycle={resource.lifecycle}
                                    className="mt-1"
                                  />
                                </span>
                              </label>
                            );
                          })}
                        </fieldset>
                      )}

                    {sourcesStatus && (
                      <p
                        role="status"
                        className="flex items-center gap-1.5 text-[12px] font-medium text-ok"
                      >
                        <CheckCircle2
                          className="h-3.5 w-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{sourcesStatus}</span>
                      </p>
                    )}

                    {sourcesError && (
                      <p role="alert" className="text-[12px] font-medium text-err">
                        {sourcesError}
                      </p>
                    )}

                    <Button
                      variant="primary"
                      size="sm"
                      loading={savingSources}
                      disabled={!sourceDirty || savingSources}
                      onClick={() => {
                        void handleSaveSources();
                      }}
                      className="w-full"
                    >
                      Save sources ({selectedIds.length})
                    </Button>
                  </CardContent>
                </Card>
              </aside>

              {/* Cited Q&A Conversation Panel */}
              <section
                aria-labelledby="qa-heading"
                className="flex min-w-0 flex-col gap-4"
              >
                <Card className="flex flex-1 flex-col">
                  <CardHeader className="border-b border-line pb-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <BookOpen
                          className="h-4 w-4 text-accent"
                          aria-hidden="true"
                        />
                        <CardTitle
                          id="qa-heading"
                          className="text-[18px] leading-[24px]"
                        >
                          Source-grounded Q&amp;A
                        </CardTitle>
                      </div>
                      <span className="rounded-full border border-line bg-panel-alt px-2.5 py-0.5 text-[12px] text-ink-muted tabular-nums">
                        {attachedResources.length} active{' '}
                        {attachedResources.length === 1 ? 'source' : 'sources'}
                      </span>
                    </div>

                    {threads.length > 1 && (
                      <div
                        role="tablist"
                        aria-label="Notebook threads"
                        className="mt-2 flex flex-wrap gap-2"
                      >
                        {threads.map((thread, idx) => {
                          const selected = thread.id === activeThreadId;
                          return (
                            <button
                              key={thread.id}
                              type="button"
                              role="tab"
                              aria-selected={selected}
                              onClick={() => setActiveThreadId(thread.id)}
                              className={cn(
                                'rounded-full border px-3 py-1 text-[12px] font-medium transition-colors',
                                selected
                                  ? 'border-accent bg-accent text-on-accent'
                                  : 'border-line bg-canvas text-ink-muted hover:text-ink',
                              )}
                            >
                              Thread {idx + 1}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </CardHeader>

                  <CardContent className="flex flex-1 flex-col gap-4 pt-5">
                    {attachedResources.length === 0 && (
                      <div
                        role="status"
                        className="flex items-start gap-2.5 rounded-[var(--radius-sm)] border border-warn/50 bg-warn/10 px-3.5 py-3 text-[13px] leading-[20px] text-ink"
                      >
                        <AlertTriangle
                          className="mt-0.5 h-4 w-4 shrink-0 text-warn"
                          aria-hidden="true"
                        />
                        <span>
                          No sources are attached yet. Select ready sources on
                          the left and save before asking questions, otherwise
                          StudyOS will abstain.
                        </span>
                      </div>
                    )}

                    {/* Message History */}
                    <div
                      aria-live="polite"
                      className="flex-1 space-y-4 overflow-y-auto"
                    >
                      {activeThreadId && messagesQuery.isPending && (
                        <p className="text-[13px] text-ink-muted">
                          Loading conversation…
                        </p>
                      )}

                      {messagesQuery.isError && (
                        <ErrorPanel
                          title="Could not load messages"
                          message="Unable to fetch this Q&A thread right now."
                          onRetry={() => {
                            void messagesQuery.refetch();
                          }}
                        />
                      )}

                      {(!activeThreadId ||
                        (messagesQuery.isSuccess && messages.length === 0)) && (
                        <div className="rounded-[var(--radius-sm)] border border-dashed border-line bg-canvas p-6 text-center">
                          <p className="text-[14px] font-medium text-ink">
                            Ask a question grounded in your attached sources
                          </p>
                          <p className="mt-1 text-[13px] text-ink-muted">
                            Every grounded answer cites exact passages and page
                            numbers. If your sources do not contain evidence,
                            the assistant abstains explicitly.
                          </p>
                        </div>
                      )}

                      {messages.map((message) => {
                        const isUser = message.role === 'user';
                        const isAbstained =
                          !isUser && message.answerStatus === 'abstained';
                        const isFailed =
                          !isUser && message.answerStatus === 'failed';

                        return (
                          <article
                            key={message.id}
                            className={cn(
                              'rounded-[var(--radius-card)] border p-4',
                              isUser
                                ? 'ml-auto max-w-[85%] border-accent/40 bg-accent/10'
                                : isAbstained
                                  ? 'border-warn/55 bg-panel-alt'
                                  : isFailed
                                    ? 'border-err/55 bg-panel-alt'
                                    : 'border-line bg-canvas',
                            )}
                          >
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-muted">
                              <span className="font-semibold text-ink">
                                {isUser ? 'You' : 'Knowledge Studio'}
                              </span>
                              <div className="flex flex-wrap items-center gap-2">
                                {!isUser && message.answerStatus && (
                                  <span
                                    data-answer-status={message.answerStatus}
                                    className={cn(
                                      'rounded-full border px-2 py-0.5 text-[11px] font-medium',
                                      message.answerStatus === 'grounded'
                                        ? 'border-ok/45 bg-ok/10 text-ink'
                                        : message.answerStatus === 'abstained'
                                          ? 'border-warn/55 bg-warn/10 text-ink'
                                          : 'border-err/55 bg-err/10 text-ink',
                                    )}
                                  >
                                    {ANSWER_STATUS_LABELS[message.answerStatus]}
                                  </span>
                                )}
                                {!isUser && message.modelId && (
                                  <span className="font-code text-[11px]">
                                    {formatModelLabel(message.modelId)}
                                  </span>
                                )}
                              </div>
                            </div>

                            {isAbstained && (
                              <p className="mb-2 flex items-center gap-1.5 text-[13px] font-medium text-warn">
                                <AlertTriangle
                                  className="h-4 w-4 shrink-0"
                                  aria-hidden="true"
                                />
                                <span>
                                  Abstained: attached sources do not provide
                                  enough evidence to answer safely.
                                </span>
                              </p>
                            )}

                            <p className="whitespace-pre-wrap text-[14px] leading-[22px] text-ink">
                              {message.content}
                            </p>

                            {!isUser &&
                              message.citations &&
                              message.citations.length > 0 && (
                                <CitationList citations={message.citations} />
                              )}

                            {!isUser && (
                              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5 text-[11px] text-ink-muted">
                                <span>
                                  {localFeedback[message.id] === 'helpful'
                                    ? 'Saved locally: marked helpful & grounded (this tab only).'
                                    : localFeedback[message.id] === 'needs_source'
                                      ? 'Saved locally: flagged for better source coverage (this tab only).'
                                      : 'Local note (not sent to server):'}
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    aria-pressed={localFeedback[message.id] === 'helpful'}
                                    onClick={() =>
                                      setLocalFeedback((prev) => ({
                                        ...prev,
                                        [message.id]: 'helpful',
                                      }))
                                    }
                                    className={cn(
                                      'rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors',
                                      localFeedback[message.id] === 'helpful'
                                        ? 'border-ok/50 bg-ok/10 text-ink'
                                        : 'border-line bg-panel text-ink-muted hover:text-ink',
                                    )}
                                  >
                                    Helpful
                                  </button>
                                  <button
                                    type="button"
                                    aria-pressed={localFeedback[message.id] === 'needs_source'}
                                    onClick={() =>
                                      setLocalFeedback((prev) => ({
                                        ...prev,
                                        [message.id]: 'needs_source',
                                      }))
                                    }
                                    className={cn(
                                      'rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors',
                                      localFeedback[message.id] === 'needs_source'
                                        ? 'border-warn/50 bg-warn/10 text-ink'
                                        : 'border-line bg-panel text-ink-muted hover:text-ink',
                                    )}
                                  >
                                    Needs better source
                                  </button>
                                </div>
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>

                    {/* Question Composer */}
                    <form
                      onSubmit={(event) => {
                        void handleAskSubmit(event);
                      }}
                      noValidate
                      className="border-t border-line pt-4"
                    >
                      <label
                        htmlFor={questionInputId}
                        className="block text-[13px] leading-[18px] font-medium text-ink"
                      >
                        Ask a question about your attached sources
                      </label>
                      <textarea
                        id={questionInputId}
                        rows={3}
                        maxLength={MAX_AI_MESSAGE_CHARS}
                        value={question}
                        onChange={(event) => setQuestion(event.target.value)}
                        disabled={asking}
                        aria-invalid={questionError !== null}
                        aria-describedby={
                          questionError ? questionErrorId : undefined
                        }
                        className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
                      />

                      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                        <span className="text-[12px] text-ink-muted tabular-nums">
                          {question.length} / {MAX_AI_MESSAGE_CHARS} chars
                        </span>
                        <Button
                          type="submit"
                          variant="primary"
                          size="md"
                          loading={asking}
                        >
                          <Send className="h-4 w-4" aria-hidden="true" />
                          <span>Ask</span>
                        </Button>
                      </div>

                      {questionError && (
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                          <p
                            id={questionErrorId}
                            role="alert"
                            className="text-[13px] font-medium text-err"
                          >
                            {questionError}
                          </p>
                          {lastFailedQuestion && (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={asking}
                              onClick={() => {
                                void submitQuestion(lastFailedQuestion);
                              }}
                            >
                              Retry
                            </Button>
                          )}
                        </div>
                      )}
                    </form>
                  </CardContent>
                </Card>
              </section>
            </div>

            {notebook && (
              <StudioPanel
                notebookId={notebook.id}
                notebookTitle={notebook.title}
              />
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}

function CitationList({ citations }: { citations: ThreadCitation[] }) {
  return (
    <div className="mt-3 space-y-2 border-t border-line pt-3">
      <p className="text-[12px] font-medium text-ink-muted">Citations</p>
      <ul className="space-y-2" aria-label="Answer citations">
        {citations.map((citation) => {
          const href = buildCitationHref(citation);
          const pageLabel = formatCitationPageLabel(
            citation.pageStart,
            citation.pageEnd,
          );

          if (citation.citationUnavailable || !href) {
            return (
              <li
                key={`cite-${citation.ordinal}`}
                className="flex items-start gap-2 rounded-[var(--radius-sm)] border border-dashed border-line bg-panel-alt px-3 py-2 text-[12px] text-ink-muted"
              >
                <FileWarning
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn"
                  aria-hidden="true"
                />
                <span>
                  <strong className="font-semibold text-ink">
                    [{citation.ordinal}]
                  </strong>{' '}
                  Citation unavailable — source was deleted or you no longer
                  have access.
                </span>
              </li>
            );
          }

          return (
            <li
              key={`cite-${citation.ordinal}`}
              className="rounded-[var(--radius-sm)] border border-line bg-panel p-2.5 text-[12px]"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={href}
                  className="inline-flex items-center gap-1 rounded-full border border-accent/45 bg-accent/10 px-2.5 py-0.5 text-[12px] font-semibold text-ink transition-colors hover:bg-accent/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <span>[{citation.ordinal}]</span>
                  <span>{pageLabel ?? 'Open source'}</span>
                </Link>
              </div>
              {citation.excerpt && citation.excerpt.trim().length > 0 && (
                <p className="mt-1.5 text-[12px] leading-[18px] text-ink-muted">
                  &ldquo;{citation.excerpt}&rdquo;
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
