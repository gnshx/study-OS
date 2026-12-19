'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Brain,
  CheckCircle2,
  Database,
  Lock,
  Pencil,
  Send,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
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
  ErrorPanel,
  ScopePill,
  buttonVariants,
  cn,
} from '@/components/ui';
import {
  AI_QUERY_KEYS,
  BUDDY_PROPOSAL_STATUS_LABELS,
  MAX_AI_MESSAGE_CHARS,
  confirmBuddyProposal,
  deleteBuddyMemory,
  getBuddyMemory,
  listBuddyProposals,
  rejectBuddyProposal,
  requestBuddySuggestion,
  resolveBuddyResultLink,
  upsertBuddyMemory,
  type BuddyMemoryItem,
  type BuddyProposalRecord,
  type BuddySuggestionResponse,
} from '@/lib/ai';
import { ApiError } from '@/lib/api-client';
import { formatShortDate } from '@/lib/missions';
import { SESSION_QUERY_KEYS, getMe } from '@/lib/session';

function parseMemoryValueInput(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Fallback to structured string wrapper below.
    }
  }
  return { value: trimmed };
}

function formatMemoryValueForDisplay(valueJson: Record<string, unknown>): string {
  const keys = Object.keys(valueJson);
  if (keys.length === 1 && keys[0] === 'value' && typeof valueJson.value === 'string') {
    return valueJson.value;
  }
  return JSON.stringify(valueJson, null, 2);
}

function formatContextEntries(
  contextUsed: Record<string, unknown>,
): { label: string; value: string }[] {
  return Object.entries(contextUsed).map(([key, value]) => {
    const label = key
      .replace(/([A-Z])/g, ' $1')
      .replace(/_/g, ' ')
      .replace(/^./, (c) => c.toUpperCase());
    const formattedValue =
      typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : Array.isArray(value)
          ? String(value.length)
          : value === null
            ? 'none'
            : JSON.stringify(value);
    return { label, value: formattedValue };
  });
}

export function BuddyClient() {
  const queryClient = useQueryClient();

  const promptId = useId();
  const memoryKeyId = useId();
  const memoryValId = useId();
  const memoryErrorId = useId();

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const memoryQuery = useQuery({
    queryKey: AI_QUERY_KEYS.buddyMemory,
    queryFn: ({ signal }) => getBuddyMemory(signal),
    enabled: meQuery.isSuccess,
    retry: false,
  });

  const proposalsQuery = useQuery({
    queryKey: AI_QUERY_KEYS.buddyProposals,
    queryFn: ({ signal }) => listBuddyProposals(signal),
    enabled: meQuery.isSuccess,
    retry: false,
  });

  // Suggestion state
  const [prompt, setPrompt] = useState('');
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<BuddySuggestionResponse | null>(
    null,
  );

  // Proposal actions state
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);
  const [proposalError, setProposalError] = useState<string | null>(null);
  const [appliedLinks, setAppliedLinks] = useState<
    Record<string, { href: string; label: string }>
  >({});

  // Memory editor state
  const [memoryKey, setMemoryKey] = useState('');
  const [memoryValue, setMemoryValue] = useState('');
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [savingMemory, setSavingMemory] = useState(false);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);

  const isUnauthorized =
    (meQuery.error instanceof ApiError && meQuery.error.status === 401) ||
    (memoryQuery.error instanceof ApiError && memoryQuery.error.status === 401) ||
    (proposalsQuery.error instanceof ApiError &&
      proposalsQuery.error.status === 401);

  const consentEnabled = memoryQuery.data?.consentEnabled ?? false;
  const memoryItems = memoryQuery.data?.items ?? [];
  const proposals = proposalsQuery.data?.data ?? [];

  async function handleAskBuddy(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setAskError(null);
    setAsking(true);
    try {
      const trimmedPrompt = prompt.trim();
      const result = await requestBuddySuggestion(
        trimmedPrompt.length > 0 ? { prompt: trimmedPrompt } : {},
      );
      setSuggestion(result);
      await queryClient.invalidateQueries({
        queryKey: AI_QUERY_KEYS.buddyProposals,
      });
    } catch (error) {
      setAskError(
        error instanceof ApiError
          ? error.message
          : 'Could not get a suggestion from StudyBuddy right now.',
      );
    } finally {
      setAsking(false);
    }
  }

  async function handleConfirmProposal(
    proposal: BuddyProposalRecord,
  ): Promise<void> {
    setBusyProposalId(proposal.id);
    setProposalError(null);
    try {
      const result = await confirmBuddyProposal(proposal.id);
      const link = resolveBuddyResultLink(
        result.proposal.actionType,
        result.resultRef ?? result.proposal.resultRef,
      );
      if (link) {
        setAppliedLinks((prev) => ({ ...prev, [proposal.id]: link }));
      }
      await queryClient.invalidateQueries({
        queryKey: AI_QUERY_KEYS.buddyProposals,
      });
    } catch (error) {
      setProposalError(
        error instanceof ApiError
          ? error.message
          : 'Could not apply this proposal right now.',
      );
    } finally {
      setBusyProposalId(null);
    }
  }

  async function handleRejectProposal(proposalId: string): Promise<void> {
    setBusyProposalId(proposalId);
    setProposalError(null);
    try {
      await rejectBuddyProposal(proposalId);
      await queryClient.invalidateQueries({
        queryKey: AI_QUERY_KEYS.buddyProposals,
      });
    } catch (error) {
      setProposalError(
        error instanceof ApiError
          ? error.message
          : 'Could not dismiss this proposal right now.',
      );
    } finally {
      setBusyProposalId(null);
    }
  }

  async function handleSaveMemory(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (!consentEnabled) {
      setMemoryError('Enable memory consent in Settings before saving memory notes.');
      return;
    }
    setMemoryError(null);
    const trimmedKey = memoryKey.trim();
    const trimmedVal = memoryValue.trim();
    if (trimmedKey.length === 0 || trimmedKey.length > 100) {
      setMemoryError('Key must be between 1 and 100 characters.');
      return;
    }
    if (trimmedVal.length === 0) {
      setMemoryError('Enter a value to save.');
      return;
    }

    setSavingMemory(true);
    try {
      await upsertBuddyMemory(trimmedKey, {
        valueJson: parseMemoryValueInput(trimmedVal),
        sourceRef: 'user_manual',
      });
      await queryClient.invalidateQueries({
        queryKey: AI_QUERY_KEYS.buddyMemory,
      });
      setMemoryKey('');
      setMemoryValue('');
    } catch (error) {
      setMemoryError(
        error instanceof ApiError
          ? error.message
          : 'Could not save memory note right now.',
      );
    } finally {
      setSavingMemory(false);
    }
  }

  async function handleDeleteMemory(key: string): Promise<void> {
    setDeletingKey(key);
    setMemoryError(null);
    try {
      await deleteBuddyMemory(key);
      await queryClient.invalidateQueries({
        queryKey: AI_QUERY_KEYS.buddyMemory,
      });
    } catch (error) {
      setMemoryError(
        error instanceof ApiError
          ? error.message
          : 'Could not delete memory item right now.',
      );
    } finally {
      setDeletingKey(null);
    }
  }

  function startEditMemory(item: BuddyMemoryItem): void {
    setMemoryKey(item.key);
    setMemoryValue(formatMemoryValueForDisplay(item.valueJson));
    setMemoryError(null);
  }

  return (
    <AppShell
      activeNavKey="buddy"
      user={meQuery.data?.user ?? null}
      displayName={meQuery.data?.profile.displayName ?? null}
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
                StudyBuddy Lite
              </h1>
              <ScopePill scope="personal" />
            </div>
            <p className="max-w-2xl text-[14px] leading-[20px] text-ink-muted">
              Private study guidance based on your missions, tasks, and optional
              consented memory. StudyBuddy proposes actions for you to preview
              and never applies changes silently.
            </p>
          </div>
        </div>

        {meQuery.isPending && (
          <div className="h-48 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
        )}

        {isUnauthorized && <AuthRequiredCard />}

        {meQuery.isError && !isUnauthorized && (
          <ErrorPanel
            title="Could not verify your session"
            message={
              meQuery.error instanceof ApiError
                ? meQuery.error.message
                : 'Unable to load StudyBuddy right now.'
            }
            onRetry={() => {
              void meQuery.refetch();
            }}
          />
        )}

        {meQuery.isSuccess && (
          <>
            {/* Memory Consent Banner */}
            {memoryQuery.isSuccess && (
              <div
                role="status"
                className={cn(
                  'flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border px-4 py-3 text-[14px] leading-[20px]',
                  consentEnabled
                    ? 'border-ok/45 bg-panel text-ink'
                    : 'border-warn/50 bg-panel-alt text-ink',
                )}
              >
                <div className="flex items-center gap-2.5">
                  <Lock
                    className={cn(
                      'h-4 w-4 shrink-0',
                      consentEnabled ? 'text-ok' : 'text-warn',
                    )}
                    aria-hidden="true"
                  />
                  <span>
                    {consentEnabled
                      ? 'Memory consent is ON. StudyBuddy may use and store the inspectable notes below.'
                      : 'Memory consent is OFF (limited mode). You can ask for suggestions and delete existing memory items, but new memories cannot be saved.'}
                  </span>
                </div>
                {!consentEnabled && (
                  <Link
                    href="/settings"
                    className={buttonVariants({
                      variant: 'secondary',
                      size: 'sm',
                    })}
                  >
                    Manage in Settings
                  </Link>
                )}
              </div>
            )}

            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
              {/* Left column: Ask + Suggestions + Proposals */}
              <div className="space-y-6">
                <section aria-labelledby="ask-buddy-heading">
                  <Card>
                    <CardHeader>
                      <div className="flex items-center gap-2">
                        <Sparkles
                          className="h-4 w-4 text-accent"
                          aria-hidden="true"
                        />
                        <CardTitle id="ask-buddy-heading">
                          Ask StudyBuddy
                        </CardTitle>
                      </div>
                      <CardDescription>
                        Leave the prompt blank to ask &ldquo;What should I study
                        next?&rdquo; or add a specific focus question.
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <form
                        onSubmit={(event) => {
                          void handleAskBuddy(event);
                        }}
                        noValidate
                        className="space-y-3"
                      >
                        <div>
                          <label
                            htmlFor={promptId}
                            className="block text-[13px] leading-[18px] font-medium text-ink"
                          >
                            Optional prompt
                          </label>
                          <textarea
                            id={promptId}
                            rows={2}
                            maxLength={MAX_AI_MESSAGE_CHARS}
                            value={prompt}
                            onChange={(event) => setPrompt(event.target.value)}
                            disabled={asking}
                            className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
                          />
                        </div>

                        {askError && (
                          <p
                            role="alert"
                            className="text-[13px] font-medium text-err"
                          >
                            {askError}
                          </p>
                        )}

                        <Button
                          type="submit"
                          variant="primary"
                          size="md"
                          loading={asking}
                        >
                          <Send className="h-4 w-4" aria-hidden="true" />
                          <span>Ask StudyBuddy</span>
                        </Button>
                      </form>

                      {suggestion && (
                        <div className="space-y-3 rounded-[var(--radius-sm)] border border-line bg-panel-alt p-4">
                          <div className="space-y-1">
                            <p className="text-[12px] font-semibold text-ink-muted">
                              Suggestion
                            </p>
                            <p className="whitespace-pre-wrap text-[14px] leading-[22px] text-ink">
                              {suggestion.suggestionText}
                            </p>
                          </div>

                          <div className="space-y-1 border-t border-line pt-3">
                            <p className="text-[12px] font-semibold text-ink-muted">
                              Rationale
                            </p>
                            <p className="text-[13px] leading-[20px] text-ink-muted">
                              {suggestion.rationale}
                            </p>
                          </div>

                          {Object.keys(suggestion.contextUsed).length > 0 && (
                            <div className="border-t border-line pt-3">
                              <p className="mb-2 text-[12px] font-semibold text-ink-muted">
                                Context inspected
                              </p>
                              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                                {formatContextEntries(
                                  suggestion.contextUsed,
                                ).map((entry) => (
                                  <div
                                    key={entry.label}
                                    className="rounded-[var(--radius-sm)] border border-line bg-canvas px-2.5 py-1.5"
                                  >
                                    <dt className="text-[11px] text-ink-muted">
                                      {entry.label}
                                    </dt>
                                    <dd className="text-[13px] font-semibold text-ink tabular-nums">
                                      {entry.value}
                                    </dd>
                                  </div>
                                ))}
                              </dl>
                            </div>
                          )}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </section>

                {/* Proposed Actions */}
                <section aria-labelledby="proposals-heading">
                  <Card>
                    <CardHeader>
                      <CardTitle id="proposals-heading">
                        Proposed actions
                      </CardTitle>
                      <CardDescription>
                        Review exact action previews before confirming. Dismiss
                        any suggestion you do not want.
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {proposalError && (
                        <ErrorPanel
                          title="Action update failed"
                          message={proposalError}
                        />
                      )}

                      {proposalsQuery.isPending && (
                        <p className="text-[13px] text-ink-muted">
                          Loading proposals…
                        </p>
                      )}

                      {proposalsQuery.isError && !isUnauthorized && (
                        <ErrorPanel
                          title="Could not load proposals"
                          message="Unable to fetch Buddy proposals right now."
                          onRetry={() => {
                            void proposalsQuery.refetch();
                          }}
                        />
                      )}

                      {proposalsQuery.isSuccess && proposals.length === 0 && (
                        <p className="rounded-[var(--radius-sm)] border border-dashed border-line bg-canvas p-4 text-[13px] text-ink-muted">
                          No proposed actions yet. Ask StudyBuddy above to
                          generate a previewable next step.
                        </p>
                      )}

                      {proposalsQuery.isSuccess && proposals.length > 0 && (
                        <ul className="space-y-3" aria-label="StudyBuddy proposals">
                          {proposals.map((proposal) => {
                            const isBusy = busyProposalId === proposal.id;
                            const isProposed = proposal.status === 'proposed';
                            const resultLink =
                              appliedLinks[proposal.id] ??
                              resolveBuddyResultLink(
                                proposal.actionType,
                                proposal.resultRef,
                              );

                            return (
                              <li
                                key={proposal.id}
                                className="space-y-3 rounded-[var(--radius-card)] border border-line bg-canvas p-4"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-code text-[13px] font-semibold text-ink">
                                    {proposal.actionType}
                                  </span>
                                  <span
                                    data-proposal-status={proposal.status}
                                    className={cn(
                                      'rounded-full border px-2.5 py-0.5 text-[11px] font-medium',
                                      proposal.status === 'applied'
                                        ? 'border-ok/45 bg-ok/10 text-ink'
                                        : proposal.status === 'proposed'
                                          ? 'border-accent/45 bg-accent/10 text-ink'
                                          : 'border-line bg-panel-alt text-ink-muted',
                                    )}
                                  >
                                    {
                                      BUDDY_PROPOSAL_STATUS_LABELS[
                                        proposal.status
                                      ]
                                    }
                                  </span>
                                </div>

                                <div className="space-y-1">
                                  <p className="text-[12px] font-medium text-ink-muted">
                                    Action preview
                                  </p>
                                  <pre className="overflow-x-auto rounded-[var(--radius-sm)] border border-line bg-panel p-3 font-code text-[12px] leading-[18px] text-ink">
                                    {JSON.stringify(proposal.inputJson, null, 2)}
                                  </pre>
                                </div>

                                <p className="text-[12px] text-ink-muted">
                                  Expires {formatShortDate(proposal.expiresAt)}
                                </p>

                                {isProposed && (
                                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                                    <Button
                                      variant="primary"
                                      size="sm"
                                      loading={isBusy}
                                      disabled={busyProposalId !== null}
                                      onClick={() => {
                                        void handleConfirmProposal(proposal);
                                      }}
                                    >
                                      <CheckCircle2
                                        className="h-4 w-4"
                                        aria-hidden="true"
                                      />
                                      <span>Confirm</span>
                                    </Button>
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      disabled={busyProposalId !== null}
                                      onClick={() => {
                                        void handleRejectProposal(proposal.id);
                                      }}
                                    >
                                      <XCircle
                                        className="h-4 w-4"
                                        aria-hidden="true"
                                      />
                                      <span>Dismiss</span>
                                    </Button>
                                  </div>
                                )}

                                {proposal.status === 'applied' && resultLink && (
                                  <div>
                                    <Link
                                      href={resultLink.href}
                                      className={buttonVariants({
                                        variant: 'secondary',
                                        size: 'sm',
                                      })}
                                    >
                                      <span>{resultLink.label}</span>
                                      <ArrowRight
                                        className="h-4 w-4"
                                        aria-hidden="true"
                                      />
                                    </Link>
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </CardContent>
                  </Card>
                </section>
              </div>

              {/* Right column: Inspectable Memory Panel */}
              <aside aria-labelledby="memory-heading">
                <Card className="h-full">
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Brain
                          className="h-4 w-4 text-accent"
                          aria-hidden="true"
                        />
                        <CardTitle
                          id="memory-heading"
                          className="text-[18px] leading-[24px]"
                        >
                          Memory
                        </CardTitle>
                      </div>
                      <ScopePill scope="personal" />
                    </div>
                    <CardDescription>
                      Inspect, edit, or delete what StudyBuddy remembers. Memory
                      writes require explicit consent in Settings.
                    </CardDescription>
                  </CardHeader>

                  <CardContent className="space-y-5">
                    <form
                      onSubmit={(event) => {
                        void handleSaveMemory(event);
                      }}
                      noValidate
                      className="space-y-3"
                    >
                      <div>
                        <label
                          htmlFor={memoryKeyId}
                          className="block text-[13px] font-medium text-ink"
                        >
                          Memory key
                        </label>
                        <input
                          id={memoryKeyId}
                          type="text"
                          maxLength={100}
                          value={memoryKey}
                          onChange={(event) => setMemoryKey(event.target.value)}
                          disabled={!consentEnabled || savingMemory}
                          className="mt-1 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-1.5 font-code text-[13px] text-ink disabled:cursor-not-allowed disabled:opacity-60"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor={memoryValId}
                          className="block text-[13px] font-medium text-ink"
                        >
                          Value (text or JSON object)
                        </label>
                        <textarea
                          id={memoryValId}
                          rows={3}
                          value={memoryValue}
                          onChange={(event) =>
                            setMemoryValue(event.target.value)
                          }
                          disabled={!consentEnabled || savingMemory}
                          aria-invalid={memoryError !== null}
                          aria-describedby={
                            memoryError ? memoryErrorId : undefined
                          }
                          className="mt-1 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[13px] text-ink disabled:cursor-not-allowed disabled:opacity-60"
                        />
                      </div>

                      {!consentEnabled && (
                        <p className="text-[12px] leading-[18px] text-ink-muted">
                          Saving new memory notes is disabled while memory
                          consent is off.{' '}
                          <Link
                            href="/settings"
                            className="font-medium text-accent hover:underline"
                          >
                            Turn on consent in Settings
                          </Link>
                          .
                        </p>
                      )}

                      {memoryError && (
                        <p
                          id={memoryErrorId}
                          role="alert"
                          className="text-[12px] font-medium text-err"
                        >
                          {memoryError}
                        </p>
                      )}

                      <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        loading={savingMemory}
                        disabled={!consentEnabled || savingMemory}
                      >
                        <Database className="h-4 w-4" aria-hidden="true" />
                        <span>Save memory note</span>
                      </Button>
                    </form>

                    <div className="border-t border-line pt-4">
                      {memoryQuery.isPending && (
                        <p className="text-[13px] text-ink-muted">
                          Loading memory items…
                        </p>
                      )}

                      {memoryQuery.isError && !isUnauthorized && (
                        <ErrorPanel
                          title="Could not load memory"
                          message="Unable to fetch Buddy memory right now."
                          onRetry={() => {
                            void memoryQuery.refetch();
                          }}
                        />
                      )}

                      {memoryQuery.isSuccess && memoryItems.length === 0 && (
                        <p className="rounded-[var(--radius-sm)] border border-dashed border-line bg-canvas p-3.5 text-[13px] text-ink-muted">
                          No stored memory items.
                        </p>
                      )}

                      {memoryQuery.isSuccess && memoryItems.length > 0 && (
                        <ul className="space-y-3" aria-label="Stored memory items">
                          {memoryItems.map((item) => (
                            <li
                              key={item.key}
                              className="space-y-2 rounded-[var(--radius-sm)] border border-line bg-canvas p-3.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-code text-[12px] font-semibold text-ink">
                                  {item.key}
                                </span>
                                <div className="flex items-center gap-1">
                                  {consentEnabled && (
                                    <button
                                      type="button"
                                      onClick={() => startEditMemory(item)}
                                      aria-label={`Edit memory ${item.key}`}
                                      className="rounded-[var(--radius-sm)] p-1 text-ink-muted hover:bg-panel-alt hover:text-ink"
                                    >
                                      <Pencil
                                        className="h-3.5 w-3.5"
                                        aria-hidden="true"
                                      />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={deletingKey === item.key}
                                    onClick={() => {
                                      void handleDeleteMemory(item.key);
                                    }}
                                    aria-label={`Delete memory ${item.key}`}
                                    className="rounded-[var(--radius-sm)] p-1 text-err hover:bg-err/10 disabled:opacity-50"
                                  >
                                    <Trash2
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                  </button>
                                </div>
                              </div>
                              <pre className="whitespace-pre-wrap break-words font-code text-[12px] leading-[18px] text-ink-muted">
                                {formatMemoryValueForDisplay(item.valueJson)}
                              </pre>
                              <p className="text-[11px] text-ink-muted">
                                Updated {formatShortDate(item.updatedAt)}
                              </p>
                            </li>
                          ))}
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
    </AppShell>
  );
}
