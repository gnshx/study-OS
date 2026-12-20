'use client';

import { UuidSchema } from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ExternalLink,
  FileText,
  Lock,
  NotebookPen,
  Pencil,
  RefreshCw,
  Share2,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useId,
  useState,
  type FormEvent,
} from 'react';
import { ShareCopyModal } from '@/components/library/library-client';
import {
  ResourceKindIcon,
  ResourceLifecycleBadge,
} from '@/components/library/resource-badges';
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
} from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import {
  LIBRARY_QUERY_KEYS,
  buildPdfViewerUrl,
  createResourceNote,
  deleteNote,
  formatBytes,
  getResourceDetail,
  getResourceReadUrl,
  isSafeHttpUrl,
  listResourceNotes,
  updateNote,
  type PrivateNote,
} from '@/lib/library';
import { formatShortDate } from '@/lib/missions';
import { SESSION_QUERY_KEYS, getMe } from '@/lib/session';

export interface ResourceReaderClientProps {
  resourceId: string;
}

function parseInitialPage(
  queryParam: string | null,
): number | null {
  if (!queryParam) {
    return null;
  }
  const num = Number.parseInt(queryParam, 10);
  if (!Number.isFinite(num) || num < 1 || num > 5000) {
    return null;
  }
  return num;
}

export function ResourceReaderClient({
  resourceId,
}: ResourceReaderClientProps) {
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const isValidId = UuidSchema.safeParse(resourceId).success;

  const pageJumpId = useId();
  const noteBodyId = useId();
  const notePageId = useId();
  const noteErrorId = useId();

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const detailQuery = useQuery({
    queryKey: LIBRARY_QUERY_KEYS.resourceDetail(resourceId),
    queryFn: ({ signal }) => getResourceDetail(resourceId, signal),
    enabled: meQuery.isSuccess && isValidId,
    retry: false,
  });

  const notesQuery = useQuery({
    queryKey: LIBRARY_QUERY_KEYS.resourceNotes(resourceId),
    queryFn: ({ signal }) => listResourceNotes(resourceId, signal),
    enabled: meQuery.isSuccess && isValidId && detailQuery.isSuccess,
    retry: false,
  });

  // PDF signed URL state
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [viewerEpoch, setViewerEpoch] = useState(0);
  const [urlExpiresAt, setUrlExpiresAt] = useState<number | null>(null);
  const [urlLoading, setUrlLoading] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [isUrlExpired, setIsUrlExpired] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);

  // Page jump state seeded from ?page=N or URL #page=N
  const [activePage, setActivePage] = useState<number | null>(() =>
    parseInitialPage(searchParams.get('page')),
  );
  const [pageInput, setPageInput] = useState<string>(() => {
    const initial = parseInitialPage(searchParams.get('page'));
    return initial ? String(initial) : '';
  });

  // Personal note creation & editing state
  const [noteBody, setNoteBody] = useState('');
  const [notePage, setNotePage] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [noteSubmitting, setNoteSubmitting] = useState(false);

  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState('');
  const [editPage, setEditPage] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [deletingNoteId, setDeletingNoteId] = useState<string | null>(null);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [shareNotice, setShareNotice] = useState<string | null>(null);

  const resource = detailQuery.data?.resource;
  const version = detailQuery.data?.version;

  // Read #page=N fragment if present when navigating via citation chip.
  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const queryPage = parseInitialPage(searchParams.get('page'));
    if (queryPage !== null) {
      setActivePage(queryPage);
      setPageInput(String(queryPage));
      return;
    }
    const hashMatch = /^#page=(\d+)$/i.exec(window.location.hash);
    if (hashMatch?.[1]) {
      const parsedHash = parseInitialPage(hashMatch[1]);
      if (parsedHash !== null) {
        setActivePage(parsedHash);
        setPageInput(String(parsedHash));
      }
    }
  }, [searchParams]);

  const fetchSignedReadUrl = useCallback(async (): Promise<void> => {
    if (!isValidId) {
      return;
    }
    setUrlLoading(true);
    setUrlError(null);
    try {
      const res = await getResourceReadUrl(resourceId);
      setSignedUrl(res.url);
      setViewerEpoch((prev) => prev + 1);
      setUrlExpiresAt(Date.now() + res.expiresInSeconds * 1000);
      setIsUrlExpired(false);
      setSecondsLeft(res.expiresInSeconds);
    } catch (error) {
      setUrlError(
        error instanceof ApiError
          ? error.message
          : 'Could not generate a temporary read link right now.',
      );
    } finally {
      setUrlLoading(false);
    }
  }, [isValidId, resourceId]);

  useEffect(() => {
    if (
      resource &&
      resource.kind === 'pdf' &&
      resource.lifecycle === 'ready' &&
      !signedUrl &&
      !urlLoading &&
      !urlError
    ) {
      void fetchSignedReadUrl();
    }
  }, [fetchSignedReadUrl, resource, signedUrl, urlError, urlLoading]);

  // Countdown for short-TTL signed URL expiry
  useEffect(() => {
    if (!urlExpiresAt) {
      return;
    }
    const update = () => {
      const remaining = Math.max(
        0,
        Math.floor((urlExpiresAt - Date.now()) / 1000),
      );
      setSecondsLeft(remaining);
      setIsUrlExpired(remaining <= 10);
    };
    update();
    const interval = window.setInterval(update, 1000);
    return () => window.clearInterval(interval);
  }, [urlExpiresAt]);

  function handlePageJump(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const parsed = parseInitialPage(pageInput.trim());
    if (parsed === null) {
      return;
    }
    setActivePage(parsed);
    if (typeof window !== 'undefined') {
      window.history.replaceState(
        null,
        '',
        `/resources/${encodeURIComponent(resourceId)}?page=${parsed}#page=${parsed}`,
      );
    }
  }

  function jumpToPage(page: number): void {
    setActivePage(page);
    setPageInput(String(page));
    if (typeof window !== 'undefined') {
      window.history.replaceState(
        null,
        '',
        `/resources/${encodeURIComponent(resourceId)}?page=${page}#page=${page}`,
      );
    }
  }

  async function handleCreateNote(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setNoteError(null);
    const trimmedBody = noteBody.trim();
    if (trimmedBody.length === 0) {
      setNoteError('Enter a note before saving.');
      return;
    }
    let pageNumber: number | null = null;
    if (notePage.trim().length > 0) {
      const parsedPage = parseInitialPage(notePage.trim());
      if (parsedPage === null) {
        setNoteError('Page number must be between 1 and 5000.');
        return;
      }
      pageNumber = parsedPage;
    }

    setNoteSubmitting(true);
    try {
      await createResourceNote(resourceId, {
        body: trimmedBody,
        pageNumber,
      });
      await queryClient.invalidateQueries({
        queryKey: LIBRARY_QUERY_KEYS.resourceNotes(resourceId),
      });
      setNoteBody('');
      setNotePage('');
    } catch (error) {
      setNoteError(
        error instanceof ApiError
          ? error.message
          : 'Could not save your note right now.',
      );
    } finally {
      setNoteSubmitting(false);
    }
  }

  function beginEditNote(note: PrivateNote): void {
    setEditingNoteId(note.id);
    setEditBody(note.body);
    setEditPage(note.pageNumber ? String(note.pageNumber) : '');
    setEditError(null);
  }

  async function handleUpdateNote(
    event: FormEvent<HTMLFormElement>,
    note: PrivateNote,
  ): Promise<void> {
    event.preventDefault();
    setEditError(null);
    const trimmedBody = editBody.trim();
    if (trimmedBody.length === 0) {
      setEditError('Note cannot be empty.');
      return;
    }
    let pageNumber: number | null = null;
    if (editPage.trim().length > 0) {
      const parsedPage = parseInitialPage(editPage.trim());
      if (parsedPage === null) {
        setEditError('Page number must be between 1 and 5000.');
        return;
      }
      pageNumber = parsedPage;
    }

    setEditSubmitting(true);
    try {
      await updateNote(note.id, {
        body: trimmedBody,
        pageNumber,
        expectedVersion: note.version,
      });
      await queryClient.invalidateQueries({
        queryKey: LIBRARY_QUERY_KEYS.resourceNotes(resourceId),
      });
      setEditingNoteId(null);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        await notesQuery.refetch();
        setEditError(
          'This note was modified in another tab. Refreshed latest version — please try saving again.',
        );
      } else {
        setEditError(
          error instanceof ApiError
            ? error.message
            : 'Could not update note right now.',
        );
      }
    } finally {
      setEditSubmitting(false);
    }
  }

  async function handleDeleteNote(noteId: string): Promise<void> {
    setDeletingNoteId(noteId);
    try {
      await deleteNote(noteId);
      await queryClient.invalidateQueries({
        queryKey: LIBRARY_QUERY_KEYS.resourceNotes(resourceId),
      });
    } finally {
      setDeletingNoteId(null);
    }
  }

  const isUnauthorized =
    (meQuery.error instanceof ApiError && meQuery.error.status === 401) ||
    (detailQuery.error instanceof ApiError && detailQuery.error.status === 401);

  const isNotFound =
    !isValidId ||
    (detailQuery.error instanceof ApiError &&
      (detailQuery.error.status === 404 || detailQuery.error.status === 403));

  const iframeSrc =
    signedUrl && resource?.kind === 'pdf'
      ? buildPdfViewerUrl(signedUrl, activePage)
      : null;

  const notes = notesQuery.data?.data ?? [];

  return (
    <AppShell
      activeNavKey="library"
      user={meQuery.data?.user ?? null}
      displayName={meQuery.data?.profile.displayName ?? null}
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/library"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-[var(--radius-sm)] border border-line bg-panel px-3 py-1.5 text-[13px] leading-[18px] font-medium text-ink transition-colors hover:bg-panel-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Library</span>
          </Link>

          <Link
            href="/notebooks"
            className={buttonVariants({ variant: 'secondary', size: 'sm' })}
          >
            Open Knowledge Notebooks
          </Link>
        </div>

        {meQuery.isPending && (
          <div className="h-64 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
        )}

        {isUnauthorized && <AuthRequiredCard />}

        {meQuery.isSuccess && isNotFound && (
          <Card className="mx-auto max-w-lg">
            <CardHeader>
              <CardTitle>Resource unavailable</CardTitle>
              <CardDescription>
                This resource could not be found, was deleted, or you do not
                have access to view it.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Link
                href="/library"
                className={buttonVariants({ variant: 'primary', size: 'md' })}
              >
                Return to Library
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
              title="Could not load resource"
              message={
                detailQuery.error instanceof ApiError
                  ? detailQuery.error.message
                  : 'Unable to fetch this resource right now.'
              }
              onRetry={() => {
                void detailQuery.refetch();
              }}
            />
          )}

        {meQuery.isSuccess && resource && (
          <>
            {/* Header */}
            <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
              <div className="flex min-w-0 items-start gap-3.5">
                <ResourceKindIcon kind={resource.kind} />
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-[24px] leading-[32px] font-semibold tracking-tight text-ink">
                      {resource.title}
                    </h1>
                    <ScopePill scope={resource.scope} />
                    <ResourceLifecycleBadge lifecycle={resource.lifecycle} />
                  </div>
                  <p className="text-[13px] leading-[18px] text-ink-muted">
                    Added {formatShortDate(resource.createdAt)}
                    {version ? ` · v${version.versionNum}` : ''}
                    {version?.sizeBytes
                      ? ` · ${formatBytes(version.sizeBytes)}`
                      : ''}
                    {version?.pageCount != null
                      ? ` · ${version.pageCount} page(s)`
                      : ''}
                  </p>
                </div>
              </div>
              {resource.scope === 'personal' && resource.lifecycle !== 'deleted' && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setShareNotice(null);
                    setShareModalOpen(true);
                  }}
                >
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                  <span>Share copy to space</span>
                </Button>
              )}
            </header>

            {shareNotice && (
              <p
                role="status"
                className="rounded-[var(--radius-sm)] border border-ok/40 bg-panel-alt px-3.5 py-2.5 text-[13px] text-ok"
              >
                {shareNotice}
              </p>
            )}

            {/* Split Reader + Private Notes */}
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
              {/* Main Viewer Pane */}
              <section aria-label="Resource viewer" className="min-w-0">
                {resource.kind === 'link' ? (
                  <Card>
                    <CardHeader>
                      <CardTitle>External link</CardTitle>
                      <CardDescription>
                        Opens in a separate browser tab. StudyOS does not fetch
                        or summarize external web links automatically.
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      {isSafeHttpUrl(resource.sourceUrl) ? (
                        <>
                          <p className="break-all rounded-[var(--radius-sm)] border border-line bg-canvas p-3 font-code text-[13px] text-ink">
                            {resource.sourceUrl}
                          </p>
                          <a
                            href={resource.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={buttonVariants({
                              variant: 'primary',
                              size: 'md',
                            })}
                          >
                            <span>Open external link</span>
                            <ExternalLink
                              className="h-4 w-4"
                              aria-hidden="true"
                            />
                          </a>
                        </>
                      ) : (
                        <p className="text-[14px] text-err">
                          This link URL could not be validated safely.
                        </p>
                      )}
                    </CardContent>
                  </Card>
                ) : resource.lifecycle === 'deleted' ? (
                  <Card>
                    <CardHeader>
                      <CardTitle>Resource deleted</CardTitle>
                      <CardDescription>
                        This file has been deleted and is no longer available to
                        preview.
                      </CardDescription>
                    </CardHeader>
                  </Card>
                ) : resource.lifecycle === 'rejected' ? (
                  <Card>
                    <CardHeader>
                      <CardTitle>Upload rejected</CardTitle>
                      <CardDescription>
                        This file did not pass server verification and cannot be
                        displayed.
                      </CardDescription>
                    </CardHeader>
                  </Card>
                ) : resource.lifecycle !== 'ready' ? (
                  <Card>
                    <CardHeader>
                      <CardTitle>Processing file</CardTitle>
                      <CardDescription>
                        Current lifecycle state: {resource.lifecycle}. Refresh
                        in a moment once server verification completes.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          void detailQuery.refetch();
                        }}
                      >
                        <RefreshCw className="h-4 w-4" aria-hidden="true" />
                        <span>Check status</span>
                      </Button>
                    </CardContent>
                  </Card>
                ) : (
                  <Card className="overflow-hidden">
                    {/* PDF Toolbar */}
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-panel-alt px-4 py-2.5">
                      <form
                        onSubmit={handlePageJump}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <label
                          htmlFor={pageJumpId}
                          className="text-[13px] leading-[18px] font-medium text-ink"
                        >
                          Page
                        </label>
                        <input
                          id={pageJumpId}
                          type="number"
                          min={1}
                          max={version?.pageCount || 5000}
                          value={pageInput}
                          onChange={(event) => setPageInput(event.target.value)}
                          className="h-8 w-20 rounded-[var(--radius-sm)] border border-line bg-canvas px-2 text-[13px] text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        />
                        <Button type="submit" variant="secondary" size="sm">
                          Go
                        </Button>
                        {version?.pageCount != null && version.pageCount > 0 && (
                          <span className="text-[12px] text-ink-muted tabular-nums">
                            of {version.pageCount}
                          </span>
                        )}
                      </form>

                      <div className="flex flex-wrap items-center gap-2.5">
                        {secondsLeft !== null && (
                          <span
                            className="text-[12px] leading-[16px] text-ink-muted tabular-nums"
                            aria-live="polite"
                          >
                            {isUrlExpired
                              ? 'Signed link expiring — refresh to keep reading'
                              : `Signed link valid for ${secondsLeft}s`}
                          </span>
                        )}
                        <Button
                          variant={isUrlExpired ? 'primary' : 'secondary'}
                          size="sm"
                          loading={urlLoading}
                          onClick={() => {
                            void fetchSignedReadUrl();
                          }}
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Refresh link</span>
                        </Button>
                      </div>
                    </div>

                    {urlError && (
                      <div className="p-4">
                        <ErrorPanel
                          title="Could not load PDF viewer"
                          message={urlError}
                          onRetry={() => {
                            void fetchSignedReadUrl();
                          }}
                        />
                      </div>
                    )}

                    {!urlError && !iframeSrc && (
                      <div className="flex h-[520px] flex-col items-center justify-center gap-3 p-6 text-center text-ink-muted">
                        <FileText className="h-8 w-8" aria-hidden="true" />
                        <p className="text-[14px]">
                          {urlLoading
                            ? 'Requesting short-lived signed viewer URL…'
                            : 'Click Refresh link to open the PDF.'}
                        </p>
                      </div>
                    )}

                    {!urlError && iframeSrc && (
                      <iframe
                        key={viewerEpoch}
                        title={`PDF viewer for ${resource.title}`}
                        src={iframeSrc}
                        referrerPolicy="no-referrer"
                        className="h-[68vh] min-h-[480px] w-full border-0 bg-canvas"
                      />
                    )}
                    <p className="border-t border-line bg-panel-alt px-4 py-2.5 text-[12px] leading-[18px] text-ink-muted">
                      Extracted text search is available via{' '}
                      <Link
                        href="/notebooks"
                        className="font-medium text-accent hover:underline"
                      >
                        Knowledge Notebooks Q&amp;A
                      </Link>{' '}
                      (attach this ready resource to query its indexed passages with
                      citations). Full-text transcript export in the reader is not
                      enabled in this build.
                    </p>
                  </Card>
                )}
              </section>

              {/* Side Pane: Private Notes */}
              <aside aria-labelledby="private-notes-heading">
                <Card className="h-full">
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <NotebookPen
                          className="h-4 w-4 text-accent"
                          aria-hidden="true"
                        />
                        <CardTitle
                          id="private-notes-heading"
                          className="text-[18px] leading-[24px]"
                        >
                          Personal notes
                        </CardTitle>
                      </div>
                      <ScopePill scope="personal" />
                    </div>
                    <CardDescription>
                      <span className="inline-flex items-center gap-1">
                        <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          Always private to you — even if this resource is in a
                          shared space.
                        </span>
                      </span>
                    </CardDescription>
                  </CardHeader>

                  <CardContent className="space-y-5">
                    <form
                      onSubmit={(event) => {
                        void handleCreateNote(event);
                      }}
                      noValidate
                      className="space-y-3"
                    >
                      <div>
                        <label
                          htmlFor={notePageId}
                          className="block text-[13px] leading-[18px] font-medium text-ink"
                        >
                          Page number (optional)
                        </label>
                        <input
                          id={notePageId}
                          type="number"
                          min={1}
                          max={5000}
                          value={notePage}
                          onChange={(event) => setNotePage(event.target.value)}
                          disabled={noteSubmitting}
                          className="mt-1 w-28 rounded-[var(--radius-sm)] border border-line bg-canvas px-2.5 py-1.5 text-[13px] text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor={noteBodyId}
                          className="block text-[13px] leading-[18px] font-medium text-ink"
                        >
                          Add a private note
                        </label>
                        <textarea
                          id={noteBodyId}
                          rows={3}
                          maxLength={20000}
                          value={noteBody}
                          onChange={(event) => setNoteBody(event.target.value)}
                          disabled={noteSubmitting}
                          aria-invalid={noteError !== null}
                          aria-describedby={noteError ? noteErrorId : undefined}
                          className="mt-1 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
                        />
                      </div>

                      {noteError && (
                        <p
                          id={noteErrorId}
                          role="alert"
                          className="text-[12px] font-medium text-err"
                        >
                          {noteError}
                        </p>
                      )}

                      <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        loading={noteSubmitting}
                      >
                        Save private note
                      </Button>
                    </form>

                    <div className="border-t border-line pt-4">
                      {notesQuery.isPending && (
                        <p className="text-[13px] text-ink-muted">
                          Loading your notes…
                        </p>
                      )}

                      {notesQuery.isError && (
                        <ErrorPanel
                          title="Could not load notes"
                          message="Unable to fetch your personal notes right now."
                          onRetry={() => {
                            void notesQuery.refetch();
                          }}
                        />
                      )}

                      {notesQuery.isSuccess && notes.length === 0 && (
                        <p className="rounded-[var(--radius-sm)] border border-dashed border-line bg-canvas p-3.5 text-[13px] leading-[20px] text-ink-muted">
                          No notes yet. Jot down key insights or questions linked
                          to a page number.
                        </p>
                      )}

                      {notesQuery.isSuccess && notes.length > 0 && (
                        <ul className="space-y-3" aria-label="Saved personal notes">
                          {notes.map((note) => {
                            const isEditing = editingNoteId === note.id;
                            return (
                              <li
                                key={note.id}
                                className="rounded-[var(--radius-sm)] border border-line bg-canvas p-3.5"
                              >
                                {isEditing ? (
                                  <form
                                    onSubmit={(event) => {
                                      void handleUpdateNote(event, note);
                                    }}
                                    noValidate
                                    className="space-y-2.5"
                                  >
                                    <div>
                                      <label
                                        htmlFor={`edit-page-${note.id}`}
                                        className="block text-[12px] font-medium text-ink"
                                      >
                                        Page (optional)
                                      </label>
                                      <input
                                        id={`edit-page-${note.id}`}
                                        type="number"
                                        min={1}
                                        max={5000}
                                        value={editPage}
                                        onChange={(event) =>
                                          setEditPage(event.target.value)
                                        }
                                        disabled={editSubmitting}
                                        className="mt-1 w-24 rounded-[var(--radius-sm)] border border-line bg-panel px-2 py-1 text-[12px] text-ink tabular-nums"
                                      />
                                    </div>
                                    <div>
                                      <label
                                        htmlFor={`edit-body-${note.id}`}
                                        className="block text-[12px] font-medium text-ink"
                                      >
                                        Note
                                      </label>
                                      <textarea
                                        id={`edit-body-${note.id}`}
                                        rows={3}
                                        maxLength={20000}
                                        value={editBody}
                                        onChange={(event) =>
                                          setEditBody(event.target.value)
                                        }
                                        disabled={editSubmitting}
                                        className="mt-1 w-full rounded-[var(--radius-sm)] border border-line bg-panel px-2.5 py-1.5 text-[13px] text-ink"
                                      />
                                    </div>
                                    {editError && (
                                      <p
                                        role="alert"
                                        className="text-[12px] font-medium text-err"
                                      >
                                        {editError}
                                      </p>
                                    )}
                                    <div className="flex flex-wrap gap-2">
                                      <Button
                                        type="submit"
                                        variant="primary"
                                        size="sm"
                                        loading={editSubmitting}
                                      >
                                        Save
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="secondary"
                                        size="sm"
                                        disabled={editSubmitting}
                                        onClick={() => setEditingNoteId(null)}
                                      >
                                        Cancel
                                      </Button>
                                    </div>
                                  </form>
                                ) : (
                                  <div className="space-y-2">
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-muted">
                                      <div className="flex flex-wrap items-center gap-2">
                                        {note.pageNumber !== null && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              if (note.pageNumber !== null) {
                                                jumpToPage(note.pageNumber);
                                              }
                                            }}
                                            className="rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-ink hover:bg-accent/20"
                                          >
                                            Page {note.pageNumber}
                                          </button>
                                        )}
                                        <span>
                                          {formatShortDate(note.updatedAt)}
                                        </span>
                                      </div>

                                      <div className="flex items-center gap-1">
                                        <button
                                          type="button"
                                          onClick={() => beginEditNote(note)}
                                          aria-label="Edit note"
                                          className="rounded-[var(--radius-sm)] p-1 text-ink-muted hover:bg-panel-alt hover:text-ink"
                                        >
                                          <Pencil
                                            className="h-3.5 w-3.5"
                                            aria-hidden="true"
                                          />
                                        </button>
                                        <button
                                          type="button"
                                          disabled={deletingNoteId === note.id}
                                          onClick={() => {
                                            void handleDeleteNote(note.id);
                                          }}
                                          aria-label="Delete note"
                                          className="rounded-[var(--radius-sm)] p-1 text-err hover:bg-err/10 disabled:opacity-50"
                                        >
                                          <Trash2
                                            className="h-3.5 w-3.5"
                                            aria-hidden="true"
                                          />
                                        </button>
                                      </div>
                                    </div>
                                    <p className="whitespace-pre-wrap text-[14px] leading-[20px] text-ink">
                                      {note.body}
                                    </p>
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </aside>
            </div>
          </>
        )}
      </div>

      <ShareCopyModal
        resource={shareModalOpen && resource ? resource : null}
        onClose={() => setShareModalOpen(false)}
        onShared={(copied) => {
          setShareModalOpen(false);
          setShareNotice(
            `Shared a copy "${copied.title}" to the selected space. Your original resource and notes remain private (Only me).`,
          );
          void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEYS.resources });
        }}
      />
    </AppShell>
  );
}
