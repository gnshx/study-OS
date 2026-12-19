'use client';

import type { ModerationActionType, ReportStatus } from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldAlert } from 'lucide-react';
import { useState } from 'react';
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
} from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import {
  actOnReport,
  listAdminAppeals,
  listAdminReports,
  reviewAppeal,
  type ReportSummary,
} from '@/lib/safety';
import { SESSION_QUERY_KEYS, getMe } from '@/lib/session';

export function ModerationClient() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'reports' | 'appeals'>('reports');
  const [statusFilter, setStatusFilter] = useState<ReportStatus | ''>('open');
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [actionChoices, setActionChoices] = useState<Record<string, ModerationActionType>>({});
  const [resolutions, setResolutions] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const isStaff =
    meQuery.data?.user.role === 'moderator' || meQuery.data?.user.role === 'admin';

  const reportsQuery = useQuery({
    queryKey: ['admin-reports', statusFilter],
    queryFn: () => listAdminReports(statusFilter || undefined),
    enabled: Boolean(meQuery.data && isStaff && tab === 'reports'),
    retry: false,
  });

  const appealsQuery = useQuery({
    queryKey: ['admin-appeals'],
    queryFn: () => listAdminAppeals(),
    enabled: Boolean(meQuery.data && isStaff && tab === 'appeals'),
    retry: false,
  });

  async function handleAction(report: ReportSummary) {
    setFeedback(null);
    setErrorMsg(null);
    const actionType = actionChoices[report.id] ?? 'dismiss';
    const reason = (reasons[report.id] ?? '').trim();
    if (reason.length < 5) {
      setErrorMsg('Provide an audit reason of at least 5 characters.');
      return;
    }
    try {
      await actOnReport(report.id, {
        actionType,
        targetType: report.targetType,
        targetId: report.targetId,
        reason,
      });
      setFeedback(`Action "${actionType}" recorded with audit log.`);
      void queryClient.invalidateQueries({ queryKey: ['admin-reports'] });
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to apply moderation action.');
    }
  }

  async function handleReviewAppeal(appealId: string) {
    setFeedback(null);
    setErrorMsg(null);
    const resolution = (resolutions[appealId] ?? '').trim();
    if (resolution.length < 5) {
      setErrorMsg('Provide an appeal resolution of at least 5 characters.');
      return;
    }
    try {
      await reviewAppeal(appealId, resolution);
      setFeedback('Appeal reviewed and logged.');
      void queryClient.invalidateQueries({ queryKey: ['admin-appeals'] });
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to review appeal.');
    }
  }

  if (meQuery.error instanceof ApiError && meQuery.error.status === 401) {
    return (
      <AppShell>
        <AuthRequiredCard />
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <div>
          <h1 className="text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
            Moderation Review
          </h1>
          <p className="mt-1 text-[14px] text-ink-muted">
            Staff-only queue with minimal evidence views, reasoned actions, and append-only audit logs.
          </p>
        </div>

        {meQuery.data && !isStaff ? (
          <ErrorPanel
            title="Access restricted"
            message="Platform moderator or administrator permissions are required to view this queue."
          />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-2">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setTab('reports')}
                  className={`rounded-[var(--radius-sm)] px-3 py-1.5 text-[14px] font-medium ${
                    tab === 'reports' ? 'bg-accent text-on-accent' : 'text-ink-muted hover:bg-panel-alt'
                  }`}
                >
                  Reports
                </button>
                <button
                  type="button"
                  onClick={() => setTab('appeals')}
                  className={`rounded-[var(--radius-sm)] px-3 py-1.5 text-[14px] font-medium ${
                    tab === 'appeals' ? 'bg-accent text-on-accent' : 'text-ink-muted hover:bg-panel-alt'
                  }`}
                >
                  Appeals
                </button>
              </div>
              {tab === 'reports' && (
                <select
                  aria-label="Filter reports by status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as ReportStatus | '')}
                  className="h-9 rounded-[var(--radius-sm)] border border-line bg-panel px-2.5 text-[13px] text-ink"
                >
                  <option value="open">Open</option>
                  <option value="in_review">In review</option>
                  <option value="resolved">Resolved</option>
                  <option value="dismissed">Dismissed</option>
                  <option value="">All statuses</option>
                </select>
              )}
            </div>

            {feedback && (
              <Card subtle>
                <CardContent className="p-3 text-[13px] text-ok">{feedback}</CardContent>
              </Card>
            )}
            {errorMsg && <ErrorPanel message={errorMsg} />}

            {tab === 'reports' ? (
              reportsQuery.isLoading ? (
                <p className="text-[14px] text-ink-muted">Loading reports...</p>
              ) : reportsQuery.isError ? (
                <ErrorPanel
                  title="Could not load reports"
                  message={
                    reportsQuery.error instanceof ApiError
                      ? reportsQuery.error.message
                      : 'Unable to fetch moderation reports right now.'
                  }
                  onRetry={() => {
                    void reportsQuery.refetch();
                  }}
                />
              ) : (reportsQuery.data?.data ?? []).length === 0 ? (
                <EmptyState
                  icon={<ShieldAlert className="h-5 w-5" aria-hidden="true" />}
                  title="Queue is clear"
                  description="No reports match the selected status filter."
                />
              ) : (
                <div className="flex flex-col gap-4">
                  {(reportsQuery.data?.data ?? []).map((report) => (
                    <Card key={report.id}>
                      <CardHeader>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <CardTitle className="text-[16px]">
                            {report.targetType} report — {report.reason}
                          </CardTitle>
                          <span className="rounded-full border border-line bg-panel-alt px-2.5 py-0.5 text-[12px] text-ink">
                            {report.status}
                          </span>
                        </div>
                        <CardDescription>
                          Target ID: <span className="font-code">{report.targetId}</span>
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="flex flex-col gap-3">
                        {report.contextNote && (
                          <p className="text-[14px] text-ink">{report.contextNote}</p>
                        )}
                        <pre className="overflow-x-auto rounded-[var(--radius-sm)] border border-line bg-canvas p-2.5 font-code text-[12px] text-ink-muted">
                          {JSON.stringify(report.minimalEvidence, null, 2)}
                        </pre>
                        {(report.status === 'open' || report.status === 'in_review') && (
                          <div className="grid items-end gap-2 border-t border-line pt-3 sm:grid-cols-[auto_1fr_auto]">
                            <div>
                              <label
                                htmlFor={`action-${report.id}`}
                                className="mb-1 block text-[12px] font-medium text-ink-muted"
                              >
                                Action
                              </label>
                              <select
                                id={`action-${report.id}`}
                                aria-label={`Moderation action for report ${report.id}`}
                                value={actionChoices[report.id] ?? 'dismiss'}
                                onChange={(e) =>
                                  setActionChoices((prev) => ({
                                    ...prev,
                                    [report.id]: e.target.value as ModerationActionType,
                                  }))
                                }
                                className="h-9 rounded-[var(--radius-sm)] border border-line bg-panel px-2 text-[13px] text-ink"
                              >
                                <option value="dismiss">Dismiss</option>
                                <option value="warn">Warn user</option>
                                {report.targetType === 'message' && (
                                  <option value="remove_content">Remove message</option>
                                )}
                                {report.targetType === 'user' && (
                                  <option value="suspend_user">Suspend user</option>
                                )}
                                {report.targetType === 'space' && (
                                  <option value="close_space">Close space</option>
                                )}
                              </select>
                            </div>
                            <div>
                              <label
                                htmlFor={`reason-${report.id}`}
                                className="mb-1 block text-[12px] font-medium text-ink-muted"
                              >
                                Audit reason (min 5 characters)
                              </label>
                              <input
                                id={`reason-${report.id}`}
                                type="text"
                                aria-label={`Audit reason for report ${report.id}`}
                                placeholder="Required audit reason (min 5 chars)"
                                maxLength={1000}
                                value={reasons[report.id] ?? ''}
                                onChange={(e) =>
                                  setReasons((prev) => ({ ...prev, [report.id]: e.target.value }))
                                }
                                className="h-9 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[13px] text-ink"
                              />
                            </div>
                            <Button size="sm" className="h-9" onClick={() => void handleAction(report)}>
                              Apply
                            </Button>
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )
            ) : appealsQuery.isLoading ? (
              <p className="text-[14px] text-ink-muted">Loading appeals...</p>
            ) : appealsQuery.isError ? (
              <ErrorPanel
                title="Could not load appeals"
                message={
                  appealsQuery.error instanceof ApiError
                    ? appealsQuery.error.message
                    : 'Unable to fetch moderation appeals right now.'
                }
                onRetry={() => {
                  void appealsQuery.refetch();
                }}
              />
            ) : (appealsQuery.data?.data ?? []).length === 0 ? (
              <EmptyState title="No appeals" description="Submitted moderation appeals appear here." />
            ) : (
              <div className="flex flex-col gap-4">
                {(appealsQuery.data?.data ?? []).map((appeal) => (
                  <Card key={appeal.id}>
                    <CardHeader>
                      <CardTitle className="text-[16px]">Appeal ({appeal.state})</CardTitle>
                      <CardDescription>
                        Action ID: <span className="font-code">{appeal.actionId}</span>
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3">
                      <p className="text-[14px] text-ink">{appeal.explanation}</p>
                      {appeal.state === 'pending' ? (
                        <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
                          <div className="min-w-[220px] flex-1">
                            <label
                              htmlFor={`resolution-${appeal.id}`}
                              className="mb-1 block text-[12px] font-medium text-ink-muted"
                            >
                              Resolution explanation (min 5 characters)
                            </label>
                            <input
                              id={`resolution-${appeal.id}`}
                              type="text"
                              aria-label={`Resolution explanation for appeal ${appeal.id}`}
                              placeholder="Resolution explanation (min 5 chars)"
                              maxLength={1000}
                              value={resolutions[appeal.id] ?? ''}
                              onChange={(e) =>
                                setResolutions((prev) => ({ ...prev, [appeal.id]: e.target.value }))
                              }
                              className="h-9 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[13px] text-ink"
                            />
                          </div>
                          <Button size="sm" className="h-9" onClick={() => void handleReviewAppeal(appeal.id)}>
                            Resolve appeal
                          </Button>
                        </div>
                      ) : (
                        <p className="text-[13px] text-ink-muted">Resolution: {appeal.resolution}</p>
                      )}
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
