'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FlaskConical, Plus, Trash2 } from 'lucide-react';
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
  RESEARCH_QUERY_KEYS,
  ResearchHypothesisStatusSchema,
  addExperiment,
  addHypothesis,
  addPaper,
  createResearchProject,
  deletePaper,
  deleteResearchProject,
  getResearchProject,
  listResearchProjects,
  updateHypothesis,
  type ResearchHypothesisStatus,
} from '@/lib/research';
import { SESSION_QUERY_KEYS, getMe } from '@/lib/session';

const NEXT_HYPOTHESIS_STATUS: Record<
  ResearchHypothesisStatus,
  ResearchHypothesisStatus
> = {
  draft: 'testing',
  testing: 'supported',
  supported: 'refuted',
  refuted: 'inconclusive',
  inconclusive: 'draft',
};

export function ResearchClient() {
  const queryClient = useQueryClient();
  const projectTitleId = useId();
  const projectSummaryId = useId();

  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [newTitle, setNewTitle] = useState('');
  const [newSummary, setNewSummary] = useState('');
  const [creating, setCreating] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Paper form
  const [paperTitle, setPaperTitle] = useState('');
  const [paperAuthors, setPaperAuthors] = useState('');
  const [paperYear, setPaperYear] = useState('');
  const [paperVenue, setPaperVenue] = useState('');
  const [paperMethod, setPaperMethod] = useState('');
  const [paperFindings, setPaperFindings] = useState('');
  const [paperLimitations, setPaperLimitations] = useState('');

  // Hypothesis form
  const [hypStatement, setHypStatement] = useState('');
  const [hypRationale, setHypRationale] = useState('');

  // Experiment form
  const [expTitle, setExpTitle] = useState('');
  const [expProtocol, setExpProtocol] = useState('');
  const [expMetrics, setExpMetrics] = useState('');
  const [expNotes, setExpNotes] = useState('');

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const projectsQuery = useQuery({
    queryKey: RESEARCH_QUERY_KEYS.projects,
    queryFn: ({ signal }) => listResearchProjects(signal),
    enabled: Boolean(meQuery.data),
    retry: false,
  });

  const projects = projectsQuery.data?.data ?? [];
  const activeProjectId = selectedProjectId || projects[0]?.id || '';

  const detailQuery = useQuery({
    queryKey: activeProjectId
      ? RESEARCH_QUERY_KEYS.detail(activeProjectId)
      : ['research', 'none'],
    queryFn: ({ signal }) => getResearchProject(activeProjectId, signal),
    enabled: Boolean(meQuery.data && activeProjectId),
    retry: false,
  });

  async function refreshProjectsAndDetail() {
    await queryClient.invalidateQueries({ queryKey: RESEARCH_QUERY_KEYS.projects });
    if (activeProjectId) {
      await queryClient.invalidateQueries({
        queryKey: RESEARCH_QUERY_KEYS.detail(activeProjectId),
      });
    }
  }

  async function handleCreateProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newTitle.trim()) return;
    setErrorMsg(null);
    setFeedback(null);
    setCreating(true);
    try {
      const created = await createResearchProject({
        title: newTitle.trim(),
        summary: newSummary.trim() || undefined,
      });
      setNewTitle('');
      setNewSummary('');
      setSelectedProjectId(created.id);
      setFeedback('Research project created.');
      await queryClient.invalidateQueries({ queryKey: RESEARCH_QUERY_KEYS.projects });
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to create project.');
    } finally {
      setCreating(false);
    }
  }

  async function handleDeleteProject(projectId: string) {
    setErrorMsg(null);
    try {
      await deleteResearchProject(projectId);
      setSelectedProjectId('');
      await queryClient.invalidateQueries({ queryKey: RESEARCH_QUERY_KEYS.projects });
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to delete project.');
    }
  }

  async function handleAddPaper(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeProjectId || !paperTitle.trim()) return;
    setErrorMsg(null);
    try {
      const parsedYear = paperYear.trim() ? Number.parseInt(paperYear.trim(), 10) : null;
      await addPaper(activeProjectId, {
        title: paperTitle.trim(),
        authors: paperAuthors.trim() || undefined,
        year: parsedYear && parsedYear >= 1900 && parsedYear <= 2100 ? parsedYear : null,
        venue: paperVenue.trim() || undefined,
        methodology: paperMethod.trim() || undefined,
        findings: paperFindings.trim() || undefined,
        limitations: paperLimitations.trim() || undefined,
      });
      setPaperTitle('');
      setPaperAuthors('');
      setPaperYear('');
      setPaperVenue('');
      setPaperMethod('');
      setPaperFindings('');
      setPaperLimitations('');
      await refreshProjectsAndDetail();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to add paper.');
    }
  }

  async function handleAddHypothesis(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeProjectId || !hypStatement.trim()) return;
    setErrorMsg(null);
    try {
      await addHypothesis(activeProjectId, {
        statement: hypStatement.trim(),
        rationale: hypRationale.trim() || undefined,
      });
      setHypStatement('');
      setHypRationale('');
      await refreshProjectsAndDetail();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to add hypothesis.');
    }
  }

  async function handleCycleHypothesis(hypId: string, currentStatus: string) {
    if (!activeProjectId) return;
    const parsed = ResearchHypothesisStatusSchema.safeParse(currentStatus);
    const next = NEXT_HYPOTHESIS_STATUS[parsed.success ? parsed.data : 'draft'];
    setErrorMsg(null);
    try {
      await updateHypothesis(activeProjectId, hypId, { status: next });
      await refreshProjectsAndDetail();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to update hypothesis.');
    }
  }

  async function handleAddExperiment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeProjectId || !expTitle.trim()) return;
    setErrorMsg(null);
    let metricsJson: Record<string, unknown> | undefined;
    if (expMetrics.trim()) {
      try {
        const parsed = JSON.parse(expMetrics.trim());
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          metricsJson = parsed as Record<string, unknown>;
        } else {
          setErrorMsg('Metrics JSON must be an object (e.g. {"accuracy": 0.92}).');
          return;
        }
      } catch {
        setErrorMsg('Metrics must be valid JSON object syntax.');
        return;
      }
    }
    try {
      await addExperiment(activeProjectId, {
        title: expTitle.trim(),
        protocol: expProtocol.trim() || undefined,
        metricsJson,
        notes: expNotes.trim() || undefined,
      });
      setExpTitle('');
      setExpProtocol('');
      setExpMetrics('');
      setExpNotes('');
      await refreshProjectsAndDetail();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to add experiment.');
    }
  }

  if (meQuery.error instanceof ApiError && meQuery.error.status === 401) {
    return (
      <AppShell activeNavKey="research">
        <AuthRequiredCard />
      </AppShell>
    );
  }

  const detail = detailQuery.data;

  return (
    <AppShell
      activeNavKey="research"
      user={meQuery.data?.user ?? null}
      displayName={meQuery.data?.profile.displayName ?? null}
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <div>
          <h1 className="text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
            ResearchHub
          </h1>
          <p className="mt-1 text-[14px] text-ink-muted">
            Organize your literature matrix, hypotheses, and experiment logs in one workspace.
          </p>
        </div>

        {feedback && <p role="status" className="text-[13px] text-ok">{feedback}</p>}
        {errorMsg && <ErrorPanel message={errorMsg} />}

        <div className="grid gap-6 lg:grid-cols-[300px_1fr]">
          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-[16px]">New project</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(e) => {
                    void handleCreateProject(e);
                  }}
                  className="space-y-3"
                >
                  <div>
                    <label htmlFor={projectTitleId} className="block text-[12px] font-medium text-ink-muted">
                      Title
                    </label>
                    <input
                      id={projectTitleId}
                      type="text"
                      maxLength={180}
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="e.g. Retrieval Grounding Study"
                      className="mt-1 h-9 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[13px] text-ink"
                    />
                  </div>
                  <div>
                    <label htmlFor={projectSummaryId} className="block text-[12px] font-medium text-ink-muted">
                      Summary (optional)
                    </label>
                    <textarea
                      id={projectSummaryId}
                      rows={2}
                      maxLength={2000}
                      value={newSummary}
                      onChange={(e) => setNewSummary(e.target.value)}
                      className="mt-1 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[13px] text-ink"
                    />
                  </div>
                  <Button type="submit" size="sm" loading={creating} disabled={!newTitle.trim()}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Create project
                  </Button>
                </form>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-[16px]">Projects ({projects.length})</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {projects.length === 0 ? (
                  <p className="text-[13px] text-ink-muted">No research projects yet.</p>
                ) : (
                  projects.map((project) => (
                    <div
                      key={project.id}
                      className={cn(
                        'flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border px-3 py-2',
                        project.id === activeProjectId
                          ? 'border-accent bg-accent/10'
                          : 'border-line bg-panel-alt/50',
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedProjectId(project.id)}
                        className="min-w-0 flex-1 text-left text-[13px] font-medium text-ink"
                      >
                        <span className="block truncate">{project.title}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete project ${project.title}`}
                        onClick={() => {
                          void handleDeleteProject(project.id);
                        }}
                        className="rounded p-1 text-ink-muted hover:text-err"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          <div className="space-y-5">
            {!activeProjectId ? (
              <EmptyState
                icon={<FlaskConical className="h-5 w-5" aria-hidden="true" />}
                title="Create your first research project"
                description="Track papers in a structured literature matrix alongside hypotheses and experiments."
              />
            ) : detailQuery.isLoading ? (
              <p className="text-[14px] text-ink-muted">Loading project workspace…</p>
            ) : detailQuery.isError ? (
              <ErrorPanel
                message="Could not load research project."
                onRetry={() => {
                  void detailQuery.refetch();
                }}
              />
            ) : detail ? (
              <>
                <Card subtle>
                  <CardHeader>
                    <CardTitle>{detail.project.title}</CardTitle>
                    {detail.project.summary && (
                      <CardDescription>{detail.project.summary}</CardDescription>
                    )}
                  </CardHeader>
                </Card>

                {/* Literature Matrix */}
                <Card>
                  <CardHeader>
                    <CardTitle className="text-[18px]">
                      Literature Matrix ({detail.papers.length})
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {detail.papers.length > 0 && (
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[640px] border-collapse text-left text-[13px]">
                          <thead>
                            <tr className="border-b border-line text-[12px] text-ink-muted">
                              <th className="py-2 pr-3 font-medium">Paper</th>
                              <th className="py-2 pr-3 font-medium">Year / Venue</th>
                              <th className="py-2 pr-3 font-medium">Methodology</th>
                              <th className="py-2 pr-3 font-medium">Findings</th>
                              <th className="py-2 pr-3 font-medium">Limitations</th>
                              <th className="py-2 font-medium">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line">
                            {detail.papers.map((paper) => (
                              <tr key={paper.id}>
                                <td className="py-2.5 pr-3 align-top">
                                  <p className="font-medium text-ink">{paper.title}</p>
                                  {paper.authors && (
                                    <p className="text-[12px] text-ink-muted">{paper.authors}</p>
                                  )}
                                </td>
                                <td className="py-2.5 pr-3 align-top text-ink-muted">
                                  {paper.year ?? '—'} {paper.venue ? `· ${paper.venue}` : ''}
                                </td>
                                <td className="py-2.5 pr-3 align-top text-ink-muted">
                                  {paper.methodology || '—'}
                                </td>
                                <td className="py-2.5 pr-3 align-top text-ink-muted">
                                  {paper.findings || '—'}
                                </td>
                                <td className="py-2.5 pr-3 align-top text-ink-muted">
                                  {paper.limitations || '—'}
                                </td>
                                <td className="py-2.5 align-top">
                                  <button
                                    type="button"
                                    aria-label={`Remove ${paper.title}`}
                                    onClick={() => {
                                      void deletePaper(activeProjectId, paper.id).then(
                                        refreshProjectsAndDetail,
                                      );
                                    }}
                                    className="rounded p-1 text-ink-muted hover:text-err"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    <form
                      onSubmit={(e) => {
                        void handleAddPaper(e);
                      }}
                      className="grid gap-2 border-t border-line pt-3 sm:grid-cols-2 lg:grid-cols-3"
                    >
                      <input
                        aria-label="Paper title"
                        placeholder="Paper title *"
                        value={paperTitle}
                        onChange={(e) => setPaperTitle(e.target.value)}
                        className="h-9 rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[13px] text-ink"
                      />
                      <input
                        aria-label="Paper authors"
                        placeholder="Authors"
                        value={paperAuthors}
                        onChange={(e) => setPaperAuthors(e.target.value)}
                        className="h-9 rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[13px] text-ink"
                      />
                      <input
                        aria-label="Publication year"
                        type="number"
                        placeholder="Year (e.g. 2025)"
                        value={paperYear}
                        onChange={(e) => setPaperYear(e.target.value)}
                        className="h-9 rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[13px] text-ink"
                      />
                      <input
                        aria-label="Venue"
                        placeholder="Venue"
                        value={paperVenue}
                        onChange={(e) => setPaperVenue(e.target.value)}
                        className="h-9 rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[13px] text-ink"
                      />
                      <input
                        aria-label="Methodology"
                        placeholder="Methodology"
                        value={paperMethod}
                        onChange={(e) => setPaperMethod(e.target.value)}
                        className="h-9 rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[13px] text-ink"
                      />
                      <input
                        aria-label="Key findings"
                        placeholder="Findings"
                        value={paperFindings}
                        onChange={(e) => setPaperFindings(e.target.value)}
                        className="h-9 rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[13px] text-ink"
                      />
                      <input
                        aria-label="Limitations"
                        placeholder="Limitations"
                        value={paperLimitations}
                        onChange={(e) => setPaperLimitations(e.target.value)}
                        className="h-9 rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[13px] text-ink sm:col-span-2"
                      />
                      <Button type="submit" size="sm" disabled={!paperTitle.trim()}>
                        Add paper
                      </Button>
                    </form>
                  </CardContent>
                </Card>

                {/* Hypotheses */}
                <Card>
                  <CardHeader>
                    <CardTitle className="text-[18px]">
                      Hypotheses ({detail.hypotheses.length})
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {detail.hypotheses.map((hyp) => (
                      <div
                        key={hyp.id}
                        className="flex flex-wrap items-start justify-between gap-2 rounded-[var(--radius-sm)] border border-line bg-panel-alt/50 p-3"
                      >
                        <div className="space-y-1">
                          <p className="text-[14px] font-medium text-ink">{hyp.statement}</p>
                          {hyp.rationale && (
                            <p className="text-[12px] text-ink-muted">{hyp.rationale}</p>
                          )}
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            void handleCycleHypothesis(hyp.id, hyp.status);
                          }}
                        >
                          Status: {hyp.status}
                        </Button>
                      </div>
                    ))}
                    <form
                      onSubmit={(e) => {
                        void handleAddHypothesis(e);
                      }}
                      className="grid gap-2 border-t border-line pt-3 sm:grid-cols-[1fr_1fr_auto]"
                    >
                      <input
                        aria-label="Hypothesis statement"
                        placeholder="Hypothesis statement *"
                        value={hypStatement}
                        onChange={(e) => setHypStatement(e.target.value)}
                        className="h-9 rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[13px] text-ink"
                      />
                      <input
                        aria-label="Hypothesis rationale"
                        placeholder="Rationale (optional)"
                        value={hypRationale}
                        onChange={(e) => setHypRationale(e.target.value)}
                        className="h-9 rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[13px] text-ink"
                      />
                      <Button type="submit" size="sm" disabled={!hypStatement.trim()}>
                        Add
                      </Button>
                    </form>
                  </CardContent>
                </Card>

                {/* Experiments */}
                <Card>
                  <CardHeader>
                    <CardTitle className="text-[18px]">
                      Experiments ({detail.experiments.length})
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {detail.experiments.map((exp) => (
                      <div
                        key={exp.id}
                        className="space-y-1.5 rounded-[var(--radius-sm)] border border-line bg-panel-alt/50 p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-[14px] font-semibold text-ink">{exp.title}</p>
                          <span className="rounded-full border border-line bg-panel px-2 py-0.5 text-[11px] text-ink-muted">
                            {exp.status}
                          </span>
                        </div>
                        {exp.protocol && (
                          <p className="text-[13px] text-ink-muted">{exp.protocol}</p>
                        )}
                        {exp.metricsJson && Object.keys(exp.metricsJson).length > 0 && (
                          <pre className="overflow-x-auto rounded border border-line bg-canvas p-2 font-code text-[11px] text-ink">
                            {JSON.stringify(exp.metricsJson, null, 2)}
                          </pre>
                        )}
                        {exp.notes && <p className="text-[12px] text-ink-muted">{exp.notes}</p>}
                      </div>
                    ))}
                    <form
                      onSubmit={(e) => {
                        void handleAddExperiment(e);
                      }}
                      className="grid gap-2 border-t border-line pt-3 sm:grid-cols-2"
                    >
                      <input
                        aria-label="Experiment title"
                        placeholder="Experiment title *"
                        value={expTitle}
                        onChange={(e) => setExpTitle(e.target.value)}
                        className="h-9 rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[13px] text-ink"
                      />
                      <input
                        aria-label="Metrics JSON"
                        placeholder='Metrics JSON (e.g. {"f1": 0.87})'
                        value={expMetrics}
                        onChange={(e) => setExpMetrics(e.target.value)}
                        className="h-9 rounded-[var(--radius-sm)] border border-line bg-canvas px-3 font-code text-[12px] text-ink"
                      />
                      <input
                        aria-label="Protocol"
                        placeholder="Protocol"
                        value={expProtocol}
                        onChange={(e) => setExpProtocol(e.target.value)}
                        className="h-9 rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[13px] text-ink"
                      />
                      <input
                        aria-label="Experiment notes"
                        placeholder="Notes"
                        value={expNotes}
                        onChange={(e) => setExpNotes(e.target.value)}
                        className="h-9 rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[13px] text-ink"
                      />
                      <div className="sm:col-span-2">
                        <Button type="submit" size="sm" disabled={!expTitle.trim()}>
                          Log experiment
                        </Button>
                      </div>
                    </form>
                  </CardContent>
                </Card>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
