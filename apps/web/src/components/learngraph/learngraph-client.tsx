'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Network, Trash2, XCircle } from 'lucide-react';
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
  cn,
} from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import {
  LEARNGRAPH_QUERY_KEYS,
  MASTERY_STATUS_LABELS,
  deleteConceptMastery,
  getLearnGraph,
  recordConceptEvidence,
} from '@/lib/learngraph';
import { SESSION_QUERY_KEYS, getMe } from '@/lib/session';

export function LearnGraphClient() {
  const queryClient = useQueryClient();
  const topicId = useId();
  const conceptId = useId();
  const noteId = useId();

  const [topicSlug, setTopicSlug] = useState('');
  const [conceptLabel, setConceptLabel] = useState('');
  const [misconceptionNote, setMisconceptionNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const graphQuery = useQuery({
    queryKey: LEARNGRAPH_QUERY_KEYS.all,
    queryFn: ({ signal }) => getLearnGraph(signal),
    enabled: Boolean(meQuery.data),
    retry: false,
  });

  async function submitEvidence(correct: boolean) {
    if (!topicSlug.trim() || !conceptLabel.trim()) {
      setErrorMsg('Topic slug and concept label are both required.');
      return;
    }
    setErrorMsg(null);
    setNotice(null);
    setSaving(true);
    try {
      await recordConceptEvidence({
        topicSlug: topicSlug.trim(),
        conceptLabel: conceptLabel.trim(),
        correct,
        misconceptionNote: misconceptionNote.trim() || undefined,
      });
      setMisconceptionNote('');
      setNotice(
        correct
          ? 'Recorded successful practice evidence.'
          : 'Recorded practice miss — concept queued for more review.',
      );
      await queryClient.invalidateQueries({ queryKey: LEARNGRAPH_QUERY_KEYS.all });
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to record evidence.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    setErrorMsg(null);
    try {
      await deleteConceptMastery(id);
      await queryClient.invalidateQueries({ queryKey: LEARNGRAPH_QUERY_KEYS.all });
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to delete concept.');
    }
  }

  if (meQuery.error instanceof ApiError && meQuery.error.status === 401) {
    return (
      <AppShell activeNavKey="learngraph">
        <AuthRequiredCard />
      </AppShell>
    );
  }

  const summary = graphQuery.data?.summary ?? {
    understood: 0,
    partial: 0,
    needsPractice: 0,
    notAssessed: 0,
  };
  const concepts = graphQuery.data?.data ?? [];

  return (
    <AppShell
      activeNavKey="learngraph"
      user={meQuery.data?.user ?? null}
      displayName={meQuery.data?.profile.displayName ?? null}
    >
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <div>
          <h1 className="text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
            LearnGraph
          </h1>
          <p className="mt-1 text-[14px] text-ink-muted">
            Evidence-based concept mastery updated from your quizzes and practice sessions — never fabricated scores.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: 'Understood', value: summary.understood, accent: 'text-ok' },
            { label: 'Partial', value: summary.partial, accent: 'text-warn' },
            { label: 'Needs practice', value: summary.needsPractice, accent: 'text-err' },
            { label: 'Not assessed', value: summary.notAssessed, accent: 'text-ink-muted' },
          ].map((stat) => (
            <Card key={stat.label}>
              <CardContent className="p-4">
                <p className="text-[12px] text-ink-muted">{stat.label}</p>
                <p className={cn('mt-1 text-[28px] font-semibold tabular-nums', stat.accent)}>
                  {stat.value}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
          <Card>
            <CardHeader>
              <CardTitle>Record practice result</CardTitle>
              <CardDescription>Log an honest outcome to update concept mastery.</CardDescription>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={(e: FormEvent) => {
                  e.preventDefault();
                }}
                className="space-y-3"
              >
                <div>
                  <label htmlFor={topicId} className="block text-[13px] font-medium text-ink">
                    Topic slug
                  </label>
                  <input
                    id={topicId}
                    type="text"
                    maxLength={100}
                    value={topicSlug}
                    onChange={(e) => setTopicSlug(e.target.value)}
                    placeholder="e.g. linear-algebra"
                    className="mt-1 h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 font-code text-[13px] text-ink"
                  />
                </div>
                <div>
                  <label htmlFor={conceptId} className="block text-[13px] font-medium text-ink">
                    Concept label
                  </label>
                  <input
                    id={conceptId}
                    type="text"
                    maxLength={160}
                    value={conceptLabel}
                    onChange={(e) => setConceptLabel(e.target.value)}
                    placeholder="e.g. Spectral Theorem"
                    className="mt-1 h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[14px] text-ink"
                  />
                </div>
                <div>
                  <label htmlFor={noteId} className="block text-[13px] font-medium text-ink">
                    Misconception note (optional)
                  </label>
                  <textarea
                    id={noteId}
                    rows={2}
                    maxLength={500}
                    value={misconceptionNote}
                    onChange={(e) => setMisconceptionNote(e.target.value)}
                    className="mt-1 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] text-ink"
                  />
                </div>
                {notice && <p role="status" className="text-[13px] text-ok">{notice}</p>}
                {errorMsg && <p role="alert" className="text-[13px] text-err">{errorMsg}</p>}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    type="button"
                    loading={saving}
                    onClick={() => {
                      void submitEvidence(true);
                    }}
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    Got it
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={saving}
                    onClick={() => {
                      void submitEvidence(false);
                    }}
                  >
                    <XCircle className="h-4 w-4" aria-hidden="true" />
                    Needs practice
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <section className="space-y-3" aria-label="Concept mastery list">
            {graphQuery.isLoading ? (
              <p className="text-[14px] text-ink-muted">Loading mastery graph…</p>
            ) : graphQuery.isError ? (
              <ErrorPanel
                message="Could not load LearnGraph data."
                onRetry={() => {
                  void graphQuery.refetch();
                }}
              />
            ) : concepts.length === 0 ? (
              <EmptyState
                icon={<Network className="h-5 w-5" aria-hidden="true" />}
                title="No concepts assessed yet"
                description="Answer a Knowledge Studio quiz or log a practice result on the left to build your mastery map."
              />
            ) : (
              concepts.map((item) => {
                const pct =
                  item.evidenceCount > 0
                    ? Math.round((item.correctCount / item.evidenceCount) * 100)
                    : 0;
                return (
                  <Card key={item.id}>
                    <CardContent className="space-y-2.5 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-[15px] font-semibold text-ink">
                            {item.conceptLabel}
                          </p>
                          <p className="font-code text-[12px] text-ink-muted">
                            {item.topicSlug}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="rounded-full border border-line bg-panel-alt px-2.5 py-0.5 text-[11px] font-medium text-ink">
                            {MASTERY_STATUS_LABELS[item.status]}
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            variant="tertiary"
                            aria-label={`Delete ${item.conceptLabel}`}
                            onClick={() => {
                              void handleDelete(item.id);
                            }}
                            className="text-err hover:text-err"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </div>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-panel-alt">
                        <div
                          className="h-full rounded-full bg-accent"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <p className="text-[12px] text-ink-muted tabular-nums">
                        {item.correctCount}/{item.evidenceCount} correct evidence ({pct}%)
                      </p>
                      {item.misconceptionNote && (
                        <p className="rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[13px] text-ink-muted">
                          Note: {item.misconceptionNote}
                        </p>
                      )}
                    </CardContent>
                  </Card>
                );
              })
            )}
          </section>
        </div>
      </div>
    </AppShell>
  );
}
