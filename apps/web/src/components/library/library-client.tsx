'use client';

import { UuidSchema, type Resource } from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  Library as LibraryIcon,
  Link2,
  Loader2,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import Link from 'next/link';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  ResourceKindIcon,
  ResourceLifecycleBadge,
} from '@/components/library/resource-badges';
import { AppShell } from '@/components/shell/app-shell';
import { AuthRequiredCard } from '@/components/shell/auth-required-card';
import { ConfirmDialog } from '@/components/shell/confirm-dialog';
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
  LIBRARY_QUERY_KEYS,
  MAX_PDF_BYTES,
  ResourceLinkCreateSchema,
  ShareResourceSchema,
  completeResourceUpload,
  createResourceLink,
  deleteResource,
  formatBytes,
  initResourceUpload,
  isSafeHttpUrl,
  listResources,
  shareResourceCopy,
  uploadFileToPresignedUrl,
  validatePdfUploadSelection,
  type LibraryScopeFilter,
} from '@/lib/library';
import { formatShortDate } from '@/lib/missions';
import { SESSION_QUERY_KEYS, getMe } from '@/lib/session';
import { SOCIAL_QUERY_KEYS, listSpaces } from '@/lib/social';

type UploadStage =
  | { phase: 'idle' }
  | { phase: 'init'; label: string }
  | { phase: 'uploading'; label: string }
  | { phase: 'verifying'; label: string }
  | { phase: 'ready'; label: string; pageCount: number; chunkCount: number }
  | { phase: 'rejected'; label: string }
  | { phase: 'error'; label: string };

const SCOPE_FILTERS: readonly { key: LibraryScopeFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'personal', label: 'Only me' },
  { key: 'space', label: 'Shared spaces' },
];

export function LibraryClient() {
  const queryClient = useQueryClient();

  const uploadTitleId = useId();
  const uploadFileId = useId();
  const uploadErrorId = useId();
  const linkTitleId = useId();
  const linkUrlId = useId();
  const linkErrorId = useId();

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const resourcesQuery = useQuery({
    queryKey: LIBRARY_QUERY_KEYS.resources,
    queryFn: ({ signal }) => listResources(signal),
    enabled: meQuery.isSuccess,
    retry: false,
  });

  const [scopeFilter, setScopeFilter] = useState<LibraryScopeFilter>('all');
  const [activePanel, setActivePanel] = useState<'none' | 'upload' | 'link'>(
    'none',
  );

  // Upload PDF form state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadValidationError, setUploadValidationError] = useState<
    string | null
  >(null);
  const [uploadStage, setUploadStage] = useState<UploadStage>({ phase: 'idle' });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Add link form state
  const [linkTitle, setLinkTitle] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkSubmitting, setLinkSubmitting] = useState(false);

  // Share & delete dialog state
  const [shareTarget, setShareTarget] = useState<Resource | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Resource | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

  const isUnauthorized =
    (meQuery.error instanceof ApiError && meQuery.error.status === 401) ||
    (resourcesQuery.error instanceof ApiError &&
      resourcesQuery.error.status === 401);

  const allResources = resourcesQuery.data?.data ?? [];
  const visibleResources = allResources.filter((item) => {
    if (item.lifecycle === 'deleted') {
      return false;
    }
    if (scopeFilter === 'all') {
      return true;
    }
    return item.scope === scopeFilter;
  });

  function handleFileChange(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0] ?? null;
    setUploadStage({ phase: 'idle' });
    setUploadValidationError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const validationError = validatePdfUploadSelection({
      name: file.name,
      type: file.type,
      size: file.size,
    });
    if (validationError) {
      setSelectedFile(null);
      setUploadValidationError(validationError);
      return;
    }
    setSelectedFile(file);
    if (uploadTitle.trim().length === 0) {
      const stripped = file.name.replace(/\.pdf$/i, '').trim().slice(0, 200);
      setUploadTitle(stripped || file.name.slice(0, 200));
    }
  }

  async function handleUploadSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setFeedbackBanner(null);
    setUploadValidationError(null);

    if (!selectedFile) {
      setUploadValidationError('Choose a PDF file to upload.');
      fileInputRef.current?.focus();
      return;
    }

    const fileError = validatePdfUploadSelection({
      name: selectedFile.name,
      type: selectedFile.type,
      size: selectedFile.size,
    });
    if (fileError) {
      setUploadValidationError(fileError);
      return;
    }

    const title = uploadTitle.trim();
    if (title.length === 0 || title.length > 200) {
      setUploadValidationError('Title must be between 1 and 200 characters.');
      return;
    }

    let createdResourceId: string | null = null;
    try {
      setUploadStage({
        phase: 'init',
        label: 'Requesting secure upload slot…',
      });
      const initRes = await initResourceUpload({
        fileName: selectedFile.name,
        mime: 'application/pdf',
        declaredSizeBytes: selectedFile.size,
        scope: 'personal',
        spaceId: null,
        title,
      });
      createdResourceId = initRes.resource.id;

      setUploadStage({
        phase: 'uploading',
        label: 'Uploading PDF directly to private storage…',
      });
      await uploadFileToPresignedUrl(
        initRes.uploadUrl,
        selectedFile,
        'application/pdf',
      );

      setUploadStage({
        phase: 'verifying',
        label: 'Server verifying PDF signature and indexing text…',
      });
      const completed = await completeResourceUpload(initRes.resource.id);

      await queryClient.invalidateQueries({
        queryKey: LIBRARY_QUERY_KEYS.resources,
      });

      if (completed.resource.lifecycle === 'rejected') {
        setUploadStage({
          phase: 'rejected',
          label:
            'The server rejected this file during verification. No content was indexed.',
        });
        return;
      }

      setUploadStage({
        phase: 'ready',
        label: `Ready — indexed ${completed.pageCount} page(s) into ${completed.chunkCount} searchable chunk(s).`,
        pageCount: completed.pageCount,
        chunkCount: completed.chunkCount,
      });
      setSelectedFile(null);
      setUploadTitle('');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    } catch (error) {
      if (createdResourceId) {
        await queryClient.invalidateQueries({
          queryKey: LIBRARY_QUERY_KEYS.resources,
        });
      }
      if (error instanceof ApiError && error.status === 422) {
        setUploadStage({
          phase: 'rejected',
          label:
            error.message ||
            'Upload rejected by server verification (unsupported or corrupted PDF).',
        });
        return;
      }
      setUploadStage({
        phase: 'error',
        label:
          error instanceof ApiError
            ? error.message
            : 'Upload could not be completed. Please try again.',
      });
    }
  }

  async function handleLinkSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setLinkError(null);
    setFeedbackBanner(null);

    const parsed = ResourceLinkCreateSchema.safeParse({
      url: linkUrl,
      title: linkTitle,
      scope: 'personal',
      spaceId: null,
    });
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      setLinkError(
        firstIssue?.message ??
          'Enter a valid title and an http:// or https:// URL.',
      );
      return;
    }

    setLinkSubmitting(true);
    try {
      await createResourceLink(parsed.data);
      await queryClient.invalidateQueries({
        queryKey: LIBRARY_QUERY_KEYS.resources,
      });
      setLinkTitle('');
      setLinkUrl('');
      setActivePanel('none');
      setFeedbackBanner(`Added link "${parsed.data.title}" to your private library.`);
    } catch (error) {
      setLinkError(
        error instanceof ApiError
          ? error.message
          : 'Could not save this link right now.',
      );
    } finally {
      setLinkSubmitting(false);
    }
  }

  async function handleConfirmDelete(): Promise<void> {
    if (!deleteTarget) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteResource(deleteTarget.id);
      await queryClient.invalidateQueries({
        queryKey: LIBRARY_QUERY_KEYS.resources,
      });
      setFeedbackBanner(`Deleted "${deleteTarget.title}".`);
      setDeleteTarget(null);
    } catch (error) {
      setDeleteError(
        error instanceof ApiError
          ? error.message
          : 'Could not delete this resource right now.',
      );
    } finally {
      setDeleting(false);
    }
  }

  const isUploadingBusy =
    uploadStage.phase === 'init' ||
    uploadStage.phase === 'uploading' ||
    uploadStage.phase === 'verifying';

  return (
    <AppShell
      activeNavKey="library"
      user={meQuery.data?.user ?? null}
      displayName={meQuery.data?.profile.displayName ?? null}
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
                Library
              </h1>
              <ScopePill scope="personal" />
            </div>
            <p className="max-w-2xl text-[14px] leading-[20px] text-ink-muted">
              Private-by-default PDFs and study links. Sharing creates a separate
              copy in the destination space; your original stays private.
            </p>
          </div>

          {meQuery.isSuccess && (
            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                href="/notebooks"
                className={buttonVariants({ variant: 'secondary', size: 'md' })}
              >
                <BookOpen className="h-4 w-4" aria-hidden="true" />
                <span>Knowledge Notebooks</span>
              </Link>
              <Button
                variant={activePanel === 'link' ? 'secondary' : 'tertiary'}
                size="md"
                onClick={() =>
                  setActivePanel((prev) => (prev === 'link' ? 'none' : 'link'))
                }
                aria-expanded={activePanel === 'link'}
              >
                <Link2 className="h-4 w-4" aria-hidden="true" />
                <span>Add link</span>
              </Button>
              <Button
                variant="primary"
                size="md"
                onClick={() =>
                  setActivePanel((prev) =>
                    prev === 'upload' ? 'none' : 'upload',
                  )
                }
                aria-expanded={activePanel === 'upload'}
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>Upload PDF</span>
              </Button>
            </div>
          )}
        </div>

        {meQuery.isPending && (
          <div
            aria-busy="true"
            aria-label="Loading library"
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
                : 'Unable to load your workspace right now.'
            }
            onRetry={() => {
              void meQuery.refetch();
            }}
          />
        )}

        {meQuery.isSuccess && (
          <>
            {feedbackBanner && (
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
                  <span>{feedbackBanner}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setFeedbackBanner(null)}
                  aria-label="Dismiss notification"
                  className="rounded-[var(--radius-sm)] p-1 text-ink-muted hover:bg-panel-alt hover:text-ink"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}

            {/* Upload PDF Form Panel */}
            {activePanel === 'upload' && (
              <section aria-labelledby="upload-pdf-heading">
                <Card>
                  <CardHeader className="flex flex-row items-start justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle id="upload-pdf-heading">
                          Upload PDF document
                        </CardTitle>
                        <ScopePill scope="personal" />
                      </div>
                      <CardDescription>
                        PDF only (`application/pdf`), max{' '}
                        {formatBytes(MAX_PDF_BYTES)}. Stored privately and
                        verified on the server before indexing.
                      </CardDescription>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActivePanel('none')}
                      disabled={isUploadingBusy}
                      aria-label="Close upload form"
                      className="rounded-[var(--radius-sm)] p-1.5 text-ink-muted hover:bg-panel-alt hover:text-ink disabled:opacity-50"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </CardHeader>
                  <CardContent>
                    <form
                      onSubmit={(event) => {
                        void handleUploadSubmit(event);
                      }}
                      noValidate
                      className="space-y-4"
                    >
                      <div>
                        <label
                          htmlFor={uploadFileId}
                          className="block text-[14px] leading-[20px] font-medium text-ink"
                        >
                          PDF file
                        </label>
                        <input
                          ref={fileInputRef}
                          id={uploadFileId}
                          type="file"
                          accept="application/pdf,.pdf"
                          onChange={handleFileChange}
                          disabled={isUploadingBusy}
                          aria-invalid={uploadValidationError !== null}
                          aria-describedby={
                            uploadValidationError ? uploadErrorId : undefined
                          }
                          className="mt-1.5 block w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink file:mr-3 file:rounded-[var(--radius-sm)] file:border-0 file:bg-panel-alt file:px-3 file:py-1.5 file:text-[13px] file:font-medium file:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
                        />
                        {selectedFile && (
                          <p className="mt-1 text-[12px] leading-[16px] text-ink-muted">
                            Selected: {selectedFile.name} (
                            {formatBytes(selectedFile.size)})
                          </p>
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor={uploadTitleId}
                          className="block text-[14px] leading-[20px] font-medium text-ink"
                        >
                          Title
                        </label>
                        <input
                          id={uploadTitleId}
                          type="text"
                          required
                          maxLength={200}
                          value={uploadTitle}
                          onChange={(event) =>
                            setUploadTitle(event.target.value)
                          }
                          disabled={isUploadingBusy}
                          className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
                        />
                      </div>

                      {uploadValidationError && (
                        <p
                          id={uploadErrorId}
                          role="alert"
                          className="text-[13px] leading-[18px] font-medium text-err"
                        >
                          {uploadValidationError}
                        </p>
                      )}

                      {uploadStage.phase !== 'idle' && (
                        <div
                          role={
                            uploadStage.phase === 'error' ||
                            uploadStage.phase === 'rejected'
                              ? 'alert'
                              : 'status'
                          }
                          aria-live="polite"
                          className={cn(
                            'flex items-start gap-2.5 rounded-[var(--radius-sm)] border px-3.5 py-2.5 text-[14px] leading-[20px]',
                            uploadStage.phase === 'ready'
                              ? 'border-ok/45 bg-ok/10 text-ink'
                              : uploadStage.phase === 'rejected' ||
                                  uploadStage.phase === 'error'
                                ? 'border-err/50 bg-err/10 text-ink'
                                : 'border-accent/40 bg-panel-alt text-ink',
                          )}
                        >
                          {isUploadingBusy && (
                            <Loader2
                              className="mt-0.5 h-4 w-4 shrink-0 text-accent motion-safe:animate-spin"
                              aria-hidden="true"
                            />
                          )}
                          {uploadStage.phase === 'ready' && (
                            <CheckCircle2
                              className="mt-0.5 h-4 w-4 shrink-0 text-ok"
                              aria-hidden="true"
                            />
                          )}
                          {(uploadStage.phase === 'rejected' ||
                            uploadStage.phase === 'error') && (
                            <AlertCircle
                              className="mt-0.5 h-4 w-4 shrink-0 text-err"
                              aria-hidden="true"
                            />
                          )}
                          <div className="space-y-1">
                            <p className="font-medium">
                              {uploadStage.phase === 'init' &&
                                'Stage 1 of 3 · Preparing upload'}
                              {uploadStage.phase === 'uploading' &&
                                'Stage 2 of 3 · Uploading file'}
                              {uploadStage.phase === 'verifying' &&
                                'Stage 3 of 3 · Verifying and indexing'}
                              {uploadStage.phase === 'ready' &&
                                'Upload complete'}
                              {uploadStage.phase === 'rejected' &&
                                'Upload rejected'}
                              {uploadStage.phase === 'error' && 'Upload failed'}
                            </p>
                            <p className="text-[13px] text-ink-muted">
                              {uploadStage.label}
                            </p>
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-end gap-3">
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={isUploadingBusy}
                          onClick={() => setActivePanel('none')}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="submit"
                          variant="primary"
                          loading={isUploadingBusy}
                        >
                          <Upload className="h-4 w-4" aria-hidden="true" />
                          <span>Upload &amp; verify</span>
                        </Button>
                      </div>
                    </form>
                  </CardContent>
                </Card>
              </section>
            )}

            {/* Add Link Form Panel */}
            {activePanel === 'link' && (
              <section aria-labelledby="add-link-heading">
                <Card>
                  <CardHeader className="flex flex-row items-start justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle id="add-link-heading">
                          Add study link
                        </CardTitle>
                        <ScopePill scope="personal" />
                      </div>
                      <CardDescription>
                        Only `http://` and `https://` URLs are accepted.
                      </CardDescription>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActivePanel('none')}
                      disabled={linkSubmitting}
                      aria-label="Close add link form"
                      className="rounded-[var(--radius-sm)] p-1.5 text-ink-muted hover:bg-panel-alt hover:text-ink disabled:opacity-50"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </CardHeader>
                  <CardContent>
                    <form
                      onSubmit={(event) => {
                        void handleLinkSubmit(event);
                      }}
                      noValidate
                      className="space-y-4"
                    >
                      <div>
                        <label
                          htmlFor={linkTitleId}
                          className="block text-[14px] leading-[20px] font-medium text-ink"
                        >
                          Title
                        </label>
                        <input
                          id={linkTitleId}
                          type="text"
                          required
                          maxLength={200}
                          value={linkTitle}
                          onChange={(event) => setLinkTitle(event.target.value)}
                          disabled={linkSubmitting}
                          className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor={linkUrlId}
                          className="block text-[14px] leading-[20px] font-medium text-ink"
                        >
                          URL (http or https)
                        </label>
                        <input
                          id={linkUrlId}
                          type="url"
                          required
                          maxLength={2048}
                          value={linkUrl}
                          onChange={(event) => setLinkUrl(event.target.value)}
                          disabled={linkSubmitting}
                          aria-invalid={linkError !== null}
                          aria-describedby={linkError ? linkErrorId : undefined}
                          className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
                        />
                      </div>

                      {linkError && (
                        <p
                          id={linkErrorId}
                          role="alert"
                          className="text-[13px] leading-[18px] font-medium text-err"
                        >
                          {linkError}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center justify-end gap-3">
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={linkSubmitting}
                          onClick={() => setActivePanel('none')}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="submit"
                          variant="primary"
                          loading={linkSubmitting}
                        >
                          <Link2 className="h-4 w-4" aria-hidden="true" />
                          <span>Save link</span>
                        </Button>
                      </div>
                    </form>
                  </CardContent>
                </Card>
              </section>
            )}

            {/* Scope Filter Bar */}
            <div
              role="group"
              aria-label="Filter library resources by scope"
              className="flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                {SCOPE_FILTERS.map((filter) => {
                  const active = scopeFilter === filter.key;
                  return (
                    <button
                      key={filter.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setScopeFilter(filter.key)}
                      className={cn(
                        'min-h-9 rounded-full border px-3.5 py-1 text-[13px] leading-[18px] font-medium transition-colors duration-[var(--duration-fast)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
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

              <span className="text-[13px] leading-[18px] text-ink-muted tabular-nums">
                {visibleResources.length}{' '}
                {visibleResources.length === 1 ? 'resource' : 'resources'}
              </span>
            </div>

            {/* Resource List */}
            {resourcesQuery.isPending && (
              <div
                aria-busy="true"
                aria-label="Loading resources"
                className="space-y-3"
              >
                <div className="h-20 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
                <div className="h-20 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
              </div>
            )}

            {resourcesQuery.isError && !isUnauthorized && (
              <ErrorPanel
                title="Could not load library resources"
                message={
                  resourcesQuery.error instanceof ApiError
                    ? resourcesQuery.error.message
                    : 'Unable to fetch your resources right now.'
                }
                requestId={
                  resourcesQuery.error instanceof ApiError
                    ? resourcesQuery.error.requestId
                    : undefined
                }
                onRetry={() => {
                  void resourcesQuery.refetch();
                }}
              />
            )}

            {resourcesQuery.isSuccess && visibleResources.length === 0 && (
              <EmptyState
                icon={<LibraryIcon className="h-5 w-5" />}
                title={
                  scopeFilter === 'all'
                    ? 'Your library is empty'
                    : `No ${scopeFilter === 'personal' ? 'private' : 'shared space'} resources yet`
                }
                description={
                  scopeFilter === 'all'
                    ? 'Upload a PDF (up to 20 MB) or save a study link to read, take private notes, and ask cited questions in Knowledge Notebooks.'
                    : 'Switch the scope filter or add a new resource to see it here.'
                }
                action={
                  scopeFilter === 'all' ? (
                    <div className="flex flex-wrap justify-center gap-2.5">
                      <Button
                        variant="primary"
                        onClick={() => setActivePanel('upload')}
                      >
                        <Upload className="h-4 w-4" aria-hidden="true" />
                        <span>Upload PDF</span>
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={() => setActivePanel('link')}
                      >
                        <Link2 className="h-4 w-4" aria-hidden="true" />
                        <span>Add link</span>
                      </Button>
                    </div>
                  ) : (
                    <Button
                      variant="secondary"
                      onClick={() => setScopeFilter('all')}
                    >
                      Show all resources
                    </Button>
                  )
                }
              />
            )}

            {resourcesQuery.isSuccess && visibleResources.length > 0 && (
              <section aria-label="Library resources">
                <ul className="space-y-3">
                  {visibleResources.map((resource) => (
                    <li key={resource.id}>
                      <Card>
                        <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex min-w-0 items-start gap-3.5">
                            <ResourceKindIcon kind={resource.kind} />
                            <div className="min-w-0 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <Link
                                  href={`/resources/${encodeURIComponent(resource.id)}`}
                                  className="truncate text-[16px] leading-[24px] font-semibold text-ink hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                                >
                                  {resource.title}
                                </Link>
                                <ScopePill scope={resource.scope} />
                                <ResourceLifecycleBadge
                                  lifecycle={resource.lifecycle}
                                />
                              </div>

                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-[16px] text-ink-muted">
                                <span>
                                  Added {formatShortDate(resource.createdAt)}
                                </span>
                                {resource.kind === 'link' &&
                                  isSafeHttpUrl(resource.sourceUrl) && (
                                    <a
                                      href={resource.sourceUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-accent hover:underline"
                                    >
                                      <span className="max-w-[240px] truncate">
                                        {resource.sourceUrl}
                                      </span>
                                      <ExternalLink
                                        className="h-3 w-3 shrink-0"
                                        aria-hidden="true"
                                      />
                                    </a>
                                  )}
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 flex-wrap items-center gap-2">
                            <Link
                              href={`/resources/${encodeURIComponent(resource.id)}`}
                              className={buttonVariants({
                                variant: 'secondary',
                                size: 'sm',
                              })}
                            >
                              Open reader
                            </Link>
                            {resource.lifecycle === 'ready' && (
                              <Button
                                variant="tertiary"
                                size="sm"
                                onClick={() => setShareTarget(resource)}
                              >
                                <Share2
                                  className="h-4 w-4"
                                  aria-hidden="true"
                                />
                                <span>Share copy</span>
                              </Button>
                            )}
                            <Button
                              variant="tertiary"
                              size="sm"
                              onClick={() => {
                                setDeleteError(null);
                                setDeleteTarget(resource);
                              }}
                              aria-label={`Delete ${resource.title}`}
                              className="text-err hover:bg-err/10"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                              <span className="sm:sr-only">Delete</span>
                            </Button>
                          </div>
                        </CardContent>
                      </Card>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>

      {/* Copy-on-share modal */}
      <ShareCopyModal
        resource={shareTarget}
        onClose={() => setShareTarget(null)}
        onShared={(copiedResource) => {
          setShareTarget(null);
          void queryClient.invalidateQueries({
            queryKey: LIBRARY_QUERY_KEYS.resources,
          });
          setFeedbackBanner(
            `Shared a new space copy: "${copiedResource.title}". Your original resource remains private.`,
          );
        }}
      />

      {/* Delete confirmation dialog */}
      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete resource"
        description={
          deleteTarget
            ? `Are you sure you want to delete "${deleteTarget.title}"? Deleted files cannot be opened in the reader or cited in new answers.`
            : ''
        }
        confirmCheckboxLabel="I understand this resource will be removed from my library."
        confirmButtonLabel="Delete resource"
        destructive
        loading={deleting}
        errorMessage={deleteError}
        onClose={() => {
          if (!deleting) {
            setDeleteTarget(null);
          }
        }}
        onConfirm={() => {
          void handleConfirmDelete();
        }}
      />
    </AppShell>
  );
}

export function ShareCopyModal({
  resource,
  onClose,
  onShared,
}: {
  resource: Resource | null;
  onClose: () => void;
  onShared: (copied: Resource) => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const spaceInputId = useId();
  const copyTitleId = useId();
  const confirmCheckboxId = useId();
  const errorId = useId();

  const [destinationSpaceId, setDestinationSpaceId] = useState('');
  const [copyTitle, setCopyTitle] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const spaceSelectRef = useRef<HTMLSelectElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const submittingRef = useRef(submitting);

  const spacesQuery = useQuery({
    queryKey: SOCIAL_QUERY_KEYS.spaces('mine'),
    queryFn: ({ signal }) => listSpaces('mine', signal),
    enabled: resource !== null,
    retry: false,
  });
  const activeSpaces = (spacesQuery.data?.data ?? []).filter(
    (space) => space.status === 'active',
  );

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    submittingRef.current = submitting;
  }, [submitting]);

  useEffect(() => {
    if (!resource) {
      return;
    }
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setDestinationSpaceId('');
    setCopyTitle(resource.title);
    setConfirmed(false);
    setErrorMessage(null);
    const frame = window.requestAnimationFrame(() => {
      spaceSelectRef.current?.focus();
    });

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !submittingRef.current) {
        event.preventDefault();
        onCloseRef.current();
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', handleKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [resource?.id]);

  if (!resource) {
    return null;
  }

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (!resource) {
      return;
    }
    setErrorMessage(null);

    const trimmedSpaceId = destinationSpaceId.trim();
    if (!UuidSchema.safeParse(trimmedSpaceId).success) {
      setErrorMessage('Select a destination space.');
      spaceSelectRef.current?.focus();
      return;
    }
    if (!confirmed) {
      setErrorMessage(
        'Confirm that destination space members will see this new copy.',
      );
      return;
    }

    const trimmedTitle = copyTitle.trim();
    const parsed = ShareResourceSchema.safeParse({
      destinationSpaceId: trimmedSpaceId,
      confirm: true,
      ...(trimmedTitle.length > 0 ? { title: trimmedTitle } : {}),
    });
    if (!parsed.success) {
      setErrorMessage(
        parsed.error.issues[0]?.message ?? 'Invalid sharing parameters.',
      );
      return;
    }

    setSubmitting(true);
    try {
      const copied = await shareResourceCopy(resource.id, parsed.data);
      onShared(copied);
    } catch (error) {
      setErrorMessage(
        error instanceof ApiError
          ? error.message
          : 'Could not share a copy right now.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4 backdrop-blur-[1px]"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="w-full max-w-lg rounded-[var(--radius-modal)] border border-line bg-panel p-6 text-ink shadow-lg"
      >
        <div className="flex items-start justify-between gap-4">
          <h2
            id={titleId}
            className="text-[20px] leading-[28px] font-semibold tracking-tight text-ink"
          >
            Share a copy to a space
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close share dialog"
            className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-[var(--radius-sm)] text-ink-muted hover:bg-panel-alt hover:text-ink disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p
          id={descriptionId}
          className="mt-2 text-[14px] leading-[20px] text-ink-muted"
        >
          Copy-on-share keeps your original resource private under{' '}
          <strong className="font-medium text-ink">Only me</strong> and creates a
          separate copy inside the destination space. Your personal notes are
          never copied.
        </p>

        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          noValidate
          className="mt-5 space-y-4"
        >
          <div>
            <label
              htmlFor={spaceInputId}
              className="block text-[14px] leading-[20px] font-medium text-ink"
            >
              Destination space
            </label>
            {spacesQuery.isPending ? (
              <p className="mt-1.5 rounded-[var(--radius-sm)] border border-line bg-panel-alt px-3 py-2 text-[13px] text-ink-muted">
                Loading your spaces…
              </p>
            ) : spacesQuery.isError ? (
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-err/50 bg-panel-alt px-3 py-2 text-[13px] text-ink">
                <span>Could not load your spaces.</span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void spacesQuery.refetch();
                  }}
                >
                  Retry
                </Button>
              </div>
            ) : activeSpaces.length === 0 ? (
              <div className="mt-1.5 rounded-[var(--radius-sm)] border border-dashed border-line bg-panel-alt p-3.5 text-[13px] leading-[20px] text-ink-muted">
                <p>You have not joined any active spaces yet.</p>
                <Link
                  href="/spaces"
                  onClick={onClose}
                  className="mt-1.5 inline-flex font-medium text-accent hover:underline"
                >
                  Create or join a space
                </Link>
              </div>
            ) : (
              <>
                <select
                  ref={spaceSelectRef}
                  id={spaceInputId}
                  required
                  value={destinationSpaceId}
                  onChange={(event) => {
                    setDestinationSpaceId(event.target.value);
                    setErrorMessage(null);
                  }}
                  disabled={submitting}
                  className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
                >
                  <option value="">Choose a space…</option>
                  {activeSpaces.map((space) => (
                    <option key={space.id} value={space.id}>
                      {space.title} ({space.visibility})
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[12px] leading-[16px] text-ink-muted">
                  Only active members of the selected space can access the new
                  copy.
                </p>
              </>
            )}
          </div>

          <div>
            <label
              htmlFor={copyTitleId}
              className="block text-[14px] leading-[20px] font-medium text-ink"
            >
              Title for the shared copy (optional)
            </label>
            <input
              id={copyTitleId}
              type="text"
              maxLength={200}
              value={copyTitle}
              onChange={(event) => setCopyTitle(event.target.value)}
              disabled={submitting}
              className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
            />
          </div>

          <div className="rounded-[var(--radius-sm)] border border-line bg-panel-alt p-3.5">
            <label
              htmlFor={confirmCheckboxId}
              className="flex cursor-pointer items-start gap-3 text-[14px] leading-[20px] text-ink"
            >
              <input
                id={confirmCheckboxId}
                type="checkbox"
                checked={confirmed}
                onChange={(event) => {
                  setConfirmed(event.target.checked);
                  if (event.target.checked) {
                    setErrorMessage(null);
                  }
                }}
                disabled={submitting}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-line accent-[var(--color-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              />
              <span>
                I understand members of the destination space will see a new
                copy of &ldquo;{resource.title}&rdquo;. My original and private
                notes stay Only me.
              </span>
            </label>
          </div>

          {errorMessage && (
            <div
              id={errorId}
              role="alert"
              className="rounded-[var(--radius-sm)] border border-err/50 bg-panel-alt px-3.5 py-2.5 text-[14px] leading-[20px] text-err"
            >
              {errorMessage}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
            <Button
              type="button"
              variant="secondary"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={submitting}
              disabled={activeSpaces.length === 0 || spacesQuery.isPending}
            >
              <Share2 className="h-4 w-4" aria-hidden="true" />
              <span>Create shared copy</span>
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
