'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  BookOpen,
  FileText,
  Library,
  Plus,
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
} from '@/components/ui';
import {
  AI_QUERY_KEYS,
  NotebookCreateSchema,
  createNotebook,
  getNotebookSourceCount,
  listNotebooks,
} from '@/lib/ai';
import { ApiError } from '@/lib/api-client';
import { formatShortDate } from '@/lib/missions';
import { SESSION_QUERY_KEYS, getMe } from '@/lib/session';

export function NotebooksClient() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const titleInputId = useId();
  const errorId = useId();

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const notebooksQuery = useQuery({
    queryKey: AI_QUERY_KEYS.notebooks,
    queryFn: ({ signal }) => listNotebooks(signal),
    enabled: meQuery.isSuccess,
    retry: false,
  });

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [title, setTitle] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isUnauthorized =
    (meQuery.error instanceof ApiError && meQuery.error.status === 401) ||
    (notebooksQuery.error instanceof ApiError &&
      notebooksQuery.error.status === 401);

  async function handleCreateSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setFormError(null);

    const parsed = NotebookCreateSchema.safeParse({
      scope: 'personal',
      spaceId: null,
      title,
    });
    if (!parsed.success) {
      setFormError(
        parsed.error.issues[0]?.message ?? 'Enter a notebook title.',
      );
      return;
    }
    if (parsed.data.title.length > 160) {
      setFormError('Notebook title must be 160 characters or fewer.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await createNotebook(parsed.data);
      await queryClient.invalidateQueries({
        queryKey: AI_QUERY_KEYS.notebooks,
      });
      setTitle('');
      setShowCreateForm(false);
      router.push(`/notebooks/${encodeURIComponent(created.id)}`);
    } catch (error) {
      setFormError(
        error instanceof ApiError
          ? error.message
          : 'Could not create notebook right now.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  const notebooks = notebooksQuery.data?.data ?? [];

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
                Knowledge Notebooks
              </h1>
              <ScopePill scope="personal" />
            </div>
            <p className="max-w-2xl text-[14px] leading-[20px] text-ink-muted">
              Select ready sources from your Library and ask cited questions.
              Answers rely strictly on attached sources using local cited
              retrieval (`extractive-local-v1`) and abstain when evidence is
              missing.
            </p>
          </div>

          {meQuery.isSuccess && (
            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                href="/library"
                className={buttonVariants({ variant: 'secondary', size: 'md' })}
              >
                <Library className="h-4 w-4" aria-hidden="true" />
                <span>Library</span>
              </Link>
              <Button
                variant="primary"
                size="md"
                aria-expanded={showCreateForm}
                onClick={() => setShowCreateForm((prev) => !prev)}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>New notebook</span>
              </Button>
            </div>
          )}
        </div>

        {meQuery.isPending && (
          <div className="h-40 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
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

        {meQuery.isSuccess && showCreateForm && (
          <section aria-labelledby="create-notebook-heading">
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle id="create-notebook-heading">
                    Create personal notebook
                  </CardTitle>
                  <ScopePill scope="personal" />
                </div>
                <CardDescription>
                  Attach PDFs from your private library once created.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(event) => {
                    void handleCreateSubmit(event);
                  }}
                  noValidate
                  className="space-y-4"
                >
                  <div>
                    <label
                      htmlFor={titleInputId}
                      className="block text-[14px] leading-[20px] font-medium text-ink"
                    >
                      Notebook title
                    </label>
                    <input
                      id={titleInputId}
                      type="text"
                      required
                      maxLength={160}
                      value={title}
                      onChange={(event) => setTitle(event.target.value)}
                      disabled={submitting}
                      aria-invalid={formError !== null}
                      aria-describedby={formError ? errorId : undefined}
                      className="mt-1.5 w-full max-w-lg rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
                    />
                  </div>

                  {formError && (
                    <p
                      id={errorId}
                      role="alert"
                      className="text-[13px] font-medium text-err"
                    >
                      {formError}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-3">
                    <Button type="submit" variant="primary" loading={submitting}>
                      Create notebook
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={submitting}
                      onClick={() => setShowCreateForm(false)}
                    >
                      Cancel
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </section>
        )}

        {meQuery.isSuccess && notebooksQuery.isPending && (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="h-32 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
            <div className="h-32 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
          </div>
        )}

        {meQuery.isSuccess && notebooksQuery.isError && !isUnauthorized && (
          <ErrorPanel
            title="Could not load notebooks"
            message={
              notebooksQuery.error instanceof ApiError
                ? notebooksQuery.error.message
                : 'Unable to fetch your notebooks right now.'
            }
            onRetry={() => {
              void notebooksQuery.refetch();
            }}
          />
        )}

        {meQuery.isSuccess &&
          notebooksQuery.isSuccess &&
          notebooks.length === 0 && (
            <EmptyState
              icon={<BookOpen className="h-5 w-5" />}
              title="No knowledge notebooks yet"
              description="Create a personal notebook to group ready library sources and ask cited, source-grounded questions."
              action={
                <Button
                  variant="primary"
                  onClick={() => setShowCreateForm(true)}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>New notebook</span>
                </Button>
              }
            />
          )}

        {meQuery.isSuccess &&
          notebooksQuery.isSuccess &&
          notebooks.length > 0 && (
            <section aria-label="Knowledge notebooks">
              <ul className="grid gap-4 md:grid-cols-2">
                {notebooks.map((notebook) => {
                  const sourceCount = getNotebookSourceCount(notebook);
                  return (
                    <li key={notebook.id}>
                      <Card className="h-full">
                        <CardHeader className="pb-4">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <CardTitle className="text-[18px] leading-[24px]">
                              <Link
                                href={`/notebooks/${encodeURIComponent(notebook.id)}`}
                                className="hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                              >
                                {notebook.title}
                              </Link>
                            </CardTitle>
                            <ScopePill scope={notebook.scope} />
                          </div>
                          <CardDescription>
                            Updated {formatShortDate(notebook.updatedAt)}
                          </CardDescription>
                        </CardHeader>
                        <CardContent className="flex items-center justify-between gap-3 pt-0">
                          <span className="inline-flex items-center gap-1.5 text-[13px] text-ink-muted tabular-nums">
                            <FileText className="h-4 w-4" aria-hidden="true" />
                            <span>
                              {sourceCount === null
                                ? `v${notebook.version}`
                                : `${sourceCount} ${
                                    sourceCount === 1
                                      ? 'attached source'
                                      : 'attached sources'
                                  }`}
                            </span>
                          </span>

                          <Link
                            href={`/notebooks/${encodeURIComponent(notebook.id)}`}
                            className={buttonVariants({
                              variant: 'secondary',
                              size: 'sm',
                            })}
                          >
                            <span>Open</span>
                            <ArrowRight className="h-4 w-4" aria-hidden="true" />
                          </Link>
                        </CardContent>
                      </Card>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
      </div>
    </AppShell>
  );
}
