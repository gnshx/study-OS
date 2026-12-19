'use client';

import type { WsEvent } from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Edit3, Flag, Send, Trash2, Wifi, WifiOff } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ReportDialog, type ReportTarget } from '@/components/safety/report-dialog';
import { AppShell } from '@/components/shell/app-shell';
import { AuthRequiredCard } from '@/components/shell/auth-required-card';
import { Button, Card, CardContent, EmptyState, ErrorPanel } from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import { SESSION_QUERY_KEYS, getMe } from '@/lib/session';
import {
  SOCIAL_QUERY_KEYS,
  ackChannelRead,
  deleteMessage,
  editMessage,
  formatMessageTimestamp,
  generateClientMessageId,
  listChannelMessages,
  sendChannelMessage,
  type MessageWithAuthor,
} from '@/lib/social';
import { useWsSubscription } from '@/lib/ws-client';

export interface ChatPanelProps {
  channelId: string;
  heading: string;
  subtitle?: string;
  backHref: string;
  backLabel: string;
  canModerate?: boolean;
  disconnectedNotice?: string;
}

export function ChatPanel({
  channelId,
  heading,
  subtitle,
  backHref,
  backLabel,
  canModerate = false,
  disconnectedNotice,
}: ChatPanelProps) {
  const queryClient = useQueryClient();
  const composerId = useId();
  const [draft, setDraft] = useState('');
  const [draftClientId, setDraftClientId] = useState<string>(() => generateClientMessageId());
  const [sendError, setSendError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingBody, setEditingBody] = useState('');
  const [editingRevision, setEditingRevision] = useState(1);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  const [reportNotice, setReportNotice] = useState<string | null>(null);

  const lastAckedSeqRef = useRef<number>(0);

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const messagesQuery = useQuery({
    queryKey: SOCIAL_QUERY_KEYS.messages(channelId),
    queryFn: ({ signal }) => listChannelMessages(channelId, { limit: 100 }, signal),
    enabled: Boolean(meQuery.data),
    retry: false,
  });

  const refreshMessages = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.messages(channelId) });
  }, [queryClient, channelId]);

  const handleWsEvent = useCallback(
    (event: WsEvent) => {
      if (
        event.scope.kind === 'channel' &&
        event.scope.id === channelId &&
        (event.type === 'message.created' ||
          event.type === 'message.updated' ||
          event.type === 'message.deleted')
      ) {
        refreshMessages();
      }
    },
    [channelId, refreshMessages],
  );

  const wsStatus = useWsSubscription({
    scopes: [{ kind: 'channel', id: channelId }],
    enabled: Boolean(meQuery.data && messagesQuery.data),
    onEvent: handleWsEvent,
    onReconnect: refreshMessages,
  });

  useEffect(() => {
    const highWatermark = messagesQuery.data?.highWatermark ?? 0;
    const serverRead = messagesQuery.data?.lastReadSeq ?? 0;
    const target = Math.max(serverRead, highWatermark);
    if (target > lastAckedSeqRef.current && target > serverRead) {
      lastAckedSeqRef.current = target;
      void ackChannelRead(channelId, { lastReadSeq: target }).catch(() => {
        lastAckedSeqRef.current = serverRead;
      });
    } else if (serverRead > lastAckedSeqRef.current) {
      lastAckedSeqRef.current = serverRead;
    }
  }, [channelId, messagesQuery.data?.highWatermark, messagesQuery.data?.lastReadSeq]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || isSending) return;
    setSendError(null);
    setIsSending(true);
    try {
      await sendChannelMessage(channelId, {
        clientMessageId: draftClientId,
        bodyText: trimmed,
      });
      setDraft('');
      setDraftClientId(generateClientMessageId());
      refreshMessages();
    } catch (error) {
      setSendError(
        error instanceof ApiError
          ? `${error.message} Retry keeps the same draft ID so it will not duplicate.`
          : 'Could not send message. Try again.',
      );
    } finally {
      setIsSending(false);
    }
  }

  function startEdit(msg: MessageWithAuthor) {
    setEditingId(msg.id);
    setEditingBody(msg.bodyText ?? '');
    setEditingRevision(msg.revision);
    setActionError(null);
  }

  async function handleSaveEdit(messageId: string) {
    const trimmed = editingBody.trim();
    if (!trimmed) return;
    setActionError(null);
    try {
      await editMessage(messageId, {
        bodyText: trimmed,
        expectedRevision: editingRevision,
      });
      setEditingId(null);
      setEditingBody('');
      refreshMessages();
    } catch (error) {
      setActionError(error instanceof ApiError ? error.message : 'Failed to edit message.');
      refreshMessages();
    }
  }

  async function handleDelete(messageId: string) {
    setActionError(null);
    try {
      await deleteMessage(messageId);
      refreshMessages();
    } catch (error) {
      setActionError(error instanceof ApiError ? error.message : 'Failed to delete message.');
    }
  }

  if (meQuery.error instanceof ApiError && meQuery.error.status === 401) {
    return (
      <AppShell>
        <AuthRequiredCard />
      </AppShell>
    );
  }

  const currentUserId = meQuery.data?.user.id ?? null;
  const messages = messagesQuery.data?.data ?? [];
  const isUnavailable =
    messagesQuery.error instanceof ApiError &&
    (messagesQuery.error.status === 404 || messagesQuery.error.status === 403);

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link
              href={backHref}
              className="mb-2 inline-flex items-center gap-1.5 text-[14px] font-medium text-ink-muted hover:text-ink"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              {backLabel}
            </Link>
            <h1 className="text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
              {heading}
            </h1>
            {subtitle && <p className="mt-1 text-[14px] text-ink-muted">{subtitle}</p>}
          </div>
          <div className="inline-flex items-center gap-1.5 rounded-full border border-line bg-panel-alt px-3 py-1 text-[12px] font-medium text-ink-muted">
            {wsStatus === 'connected' ? (
              <>
                <Wifi className="h-3.5 w-3.5 text-ok" aria-hidden="true" />
                Live updates on
              </>
            ) : (
              <>
                <WifiOff className="h-3.5 w-3.5 text-warn" aria-hidden="true" />
                {wsStatus === 'reconnecting' ? 'Reconnecting...' : 'HTTP fallback'}
              </>
            )}
          </div>
        </div>

        {actionError && <ErrorPanel message={actionError} />}
        {reportNotice && (
          <p
            role="status"
            className="rounded-[var(--radius-sm)] border border-ok/40 bg-panel-alt px-3.5 py-2.5 text-[13px] text-ok"
          >
            {reportNotice}
          </p>
        )}

        {isUnavailable ? (
          <Card>
            <CardContent className="p-6">
              <EmptyState
                title="Conversation unavailable"
                description={
                  disconnectedNotice ??
                  'You do not have active access to this channel, or the connection is no longer active.'
                }
                action={
                  <Link
                    href={backHref}
                    className="inline-flex h-10 items-center rounded-[var(--radius-sm)] border border-line bg-panel px-4 text-[14px] font-medium text-ink hover:bg-panel-alt"
                  >
                    Return
                  </Link>
                }
              />
            </CardContent>
          </Card>
        ) : messagesQuery.isError ? (
          <ErrorPanel
            message={
              messagesQuery.error instanceof ApiError
                ? messagesQuery.error.message
                : 'Unable to load messages.'
            }
            onRetry={refreshMessages}
          />
        ) : (
          <Card className="flex flex-col">
            <CardContent className="flex max-h-[58vh] min-h-[280px] flex-col gap-3 overflow-y-auto p-5">
              {messagesQuery.isLoading ? (
                <p className="text-[14px] text-ink-muted">Loading messages...</p>
              ) : messages.length === 0 ? (
                <EmptyState
                  title="No messages yet"
                  description="Start a focused academic discussion. Messages are persisted with idempotent sequence ordering."
                />
              ) : (
                messages.map((msg) => {
                  const isOwn = currentUserId !== null && msg.authorId === currentUserId;
                  const isDeleted = msg.deletedAt !== null || msg.bodyText === null;
                  const isEditing = editingId === msg.id;

                  return (
                    <article
                      key={msg.id}
                      className="rounded-[var(--radius-sm)] border border-line bg-panel-alt/50 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-[12px]">
                          <span className="font-semibold text-ink">
                            {msg.authorDisplayName ?? (isOwn ? 'You' : 'Learner')}
                          </span>
                          <span className="text-ink-muted tabular-nums">
                            {formatMessageTimestamp(msg.createdAt)}
                          </span>
                          {msg.editedAt && !isDeleted && (
                            <span className="text-ink-muted">(edited)</span>
                          )}
                        </div>
                        {!isDeleted && !isEditing && (isOwn || canModerate || currentUserId !== null) && (
                          <div className="flex items-center gap-1">
                            {isOwn && (
                              <button
                                type="button"
                                onClick={() => startEdit(msg)}
                                aria-label="Edit message"
                                className="rounded p-1 text-ink-muted hover:bg-panel hover:text-ink"
                              >
                                <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                            {(isOwn || canModerate) && (
                              <button
                                type="button"
                                onClick={() => void handleDelete(msg.id)}
                                aria-label="Delete message"
                                className="rounded p-1 text-ink-muted hover:bg-panel hover:text-err"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                            {!isOwn && currentUserId !== null && (
                              <button
                                type="button"
                                onClick={() => {
                                  setReportNotice(null);
                                  setReportTarget({
                                    targetType: 'message',
                                    targetId: msg.id,
                                    label: `message by ${msg.authorDisplayName ?? 'learner'}`,
                                  });
                                }}
                                aria-label="Report message"
                                className="rounded p-1 text-ink-muted hover:bg-panel hover:text-warn"
                              >
                                <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {isDeleted ? (
                        <p className="mt-1.5 text-[14px] italic text-ink-muted">Message deleted</p>
                      ) : isEditing ? (
                        <div className="mt-2 flex flex-col gap-2">
                          <label htmlFor={`edit-${msg.id}`} className="sr-only">
                            Edit message
                          </label>
                          <textarea
                            id={`edit-${msg.id}`}
                            rows={2}
                            maxLength={4000}
                            value={editingBody}
                            onChange={(e) => setEditingBody(e.target.value)}
                            className="w-full rounded-[var(--radius-sm)] border border-line bg-panel px-3 py-2 text-[14px] text-ink"
                          />
                          <div className="flex items-center gap-2">
                            <Button
                              size="sm"
                              onClick={() => void handleSaveEdit(msg.id)}
                              disabled={editingBody.trim().length === 0}
                            >
                              Save
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => setEditingId(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <p className="mt-1.5 whitespace-pre-wrap break-words text-[14px] leading-[20px] text-ink">
                          {msg.bodyText}
                        </p>
                      )}
                    </article>
                  );
                })
              )}
            </CardContent>

            <form
              onSubmit={(e) => void handleSend(e)}
              className="border-t border-line bg-panel p-4"
            >
              <label htmlFor={composerId} className="mb-1.5 block text-[12px] font-medium text-ink-muted">
                Write a message
              </label>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <textarea
                  id={composerId}
                  rows={2}
                  maxLength={4000}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="Share a note, question, or session update..."
                  className="min-h-[44px] flex-1 rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] text-ink"
                />
                <Button
                  type="submit"
                  loading={isSending}
                  disabled={draft.trim().length === 0}
                  className="min-h-[44px] shrink-0"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  Send
                </Button>
              </div>
              {sendError && (
                <p role="alert" className="mt-2 text-[12px] text-err">
                  {sendError}
                </p>
              )}
            </form>
          </Card>
        )}
      </div>
      <ReportDialog
        target={reportTarget}
        onClose={() => setReportTarget(null)}
        onSubmitted={() => {
          setReportNotice('Report submitted for moderation review.');
        }}
      />
    </AppShell>
  );
}
