'use client';

import type { ConnectionAction } from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  Check,
  CheckCircle2,
  Compass,
  MessageSquare,
  ShieldOff,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { AppShell } from '@/components/shell/app-shell';
import { AuthRequiredCard } from '@/components/shell/auth-required-card';
import { ConfirmDialog } from '@/components/shell/confirm-dialog';
import { ConnectionStatusBadge } from '@/components/social/social-badges';
import {
  Button,
  Card,
  CardContent,
  EmptyState,
  ErrorPanel,
  buttonVariants,
  cn,
} from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import { formatShortDate } from '@/lib/missions';
import { SESSION_QUERY_KEYS, getInitials, getMe } from '@/lib/session';
import {
  SOCIAL_QUERY_KEYS,
  blockUser,
  listBlocks,
  listConnections,
  performConnectionAction,
  resolveBlockedUserId,
  resolveConnectionDmChannelId,
  resolveConnectionPeerInfo,
  unblockUser,
  type ConnectionWithPeer,
} from '@/lib/social';

type ConnectionsTab = 'incoming' | 'sent' | 'connected' | 'blocked';

export function ConnectionsClient() {
  const queryClient = useQueryClient();

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const connectionsQuery = useQuery({
    queryKey: SOCIAL_QUERY_KEYS.connections,
    queryFn: ({ signal }) => listConnections(signal),
    enabled: meQuery.isSuccess,
    retry: false,
  });

  const blocksQuery = useQuery({
    queryKey: SOCIAL_QUERY_KEYS.blocks,
    queryFn: ({ signal }) => listBlocks(signal),
    enabled: meQuery.isSuccess,
    retry: false,
  });

  const [activeTab, setActiveTab] = useState<ConnectionsTab>('incoming');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [blockTarget, setBlockTarget] = useState<{
    userId: string;
    displayName: string;
  } | null>(null);
  const [blocking, setBlocking] = useState(false);
  const [blockError, setBlockError] = useState<string | null>(null);

  const isUnauthorized =
    (meQuery.error instanceof ApiError && meQuery.error.status === 401) ||
    (connectionsQuery.error instanceof ApiError &&
      connectionsQuery.error.status === 401);

  const currentUserId = meQuery.data?.user.id ?? '';
  const allConnections: ConnectionWithPeer[] =
    connectionsQuery.data?.data ?? [];

  const incoming = allConnections.filter(
    (conn) => conn.status === 'pending' && conn.requesterId !== currentUserId,
  );
  const sent = allConnections.filter(
    (conn) => conn.status === 'pending' && conn.requesterId === currentUserId,
  );
  const connected = allConnections.filter((conn) => conn.status === 'accepted');
  const blockedItems = blocksQuery.data?.data ?? [];

  async function handleConnectionAction(
    connection: ConnectionWithPeer,
    action: ConnectionAction['action'],
    successMessage: string,
  ): Promise<void> {
    setActionError(null);
    setBanner(null);
    setBusyId(connection.id);
    try {
      await performConnectionAction(connection.id, {
        action,
        expectedVersion: connection.version,
      });
      setBanner(successMessage);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: SOCIAL_QUERY_KEYS.connections,
        }),
        queryClient.invalidateQueries({ queryKey: ['discover'] }),
      ]);
      if (action === 'accept') {
        setActiveTab('connected');
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        await connectionsQuery.refetch();
        setActionError(
          'This connection changed in another tab. Latest state has been refreshed.',
        );
      } else {
        setActionError(
          error instanceof ApiError
            ? error.message
            : 'Could not update connection right now.',
        );
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmBlock(): Promise<void> {
    if (!blockTarget) {
      return;
    }
    setBlocking(true);
    setBlockError(null);
    try {
      await blockUser(blockTarget.userId);
      setBanner(`Blocked ${blockTarget.displayName}. Direct messaging is closed.`);
      setBlockTarget(null);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: SOCIAL_QUERY_KEYS.connections,
        }),
        queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.blocks }),
        queryClient.invalidateQueries({ queryKey: ['discover'] }),
      ]);
    } catch (error) {
      setBlockError(
        error instanceof ApiError
          ? error.message
          : 'Could not block this account right now.',
      );
    } finally {
      setBlocking(false);
    }
  }

  async function handleUnblock(userId: string): Promise<void> {
    setActionError(null);
    setBanner(null);
    setBusyId(userId);
    try {
      await unblockUser(userId);
      setBanner(
        'User unblocked. Previous connections are not restored automatically.',
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.blocks }),
        queryClient.invalidateQueries({ queryKey: ['discover'] }),
      ]);
    } catch (error) {
      setActionError(
        error instanceof ApiError
          ? error.message
          : 'Could not unblock this user right now.',
      );
    } finally {
      setBusyId(null);
    }
  }

  const tabs: readonly { key: ConnectionsTab; label: string; count: number }[] =
    [
      { key: 'incoming', label: 'Incoming', count: incoming.length },
      { key: 'sent', label: 'Sent', count: sent.length },
      { key: 'connected', label: 'Connected', count: connected.length },
      { key: 'blocked', label: 'Blocked', count: blockedItems.length },
    ];

  return (
    <AppShell
      activeNavKey="discover"
      user={meQuery.data?.user ?? null}
      displayName={meQuery.data?.profile.displayName ?? null}
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h1 className="text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
              Connections
            </h1>
            <p className="max-w-2xl text-[14px] leading-[20px] text-ink-muted">
              Accepting a request opens a private direct message channel.
              Declines stay discreet, and unblocking never restores prior
              connections automatically.
            </p>
          </div>
          <Link
            href="/discover"
            className={buttonVariants({ variant: 'primary', size: 'md' })}
          >
            <Compass className="h-4 w-4" aria-hidden="true" />
            <span>Discover partners</span>
          </Link>
        </div>

        {meQuery.isPending && (
          <div
            aria-busy="true"
            aria-label="Loading connections"
            className="h-48 animate-pulse rounded-[var(--radius-card)] bg-panel-alt"
          />
        )}

        {isUnauthorized && <AuthRequiredCard />}

        {meQuery.isError && !isUnauthorized && (
          <ErrorPanel
            title="Could not verify your session"
            message={
              meQuery.error instanceof ApiError
                ? meQuery.error.message
                : 'Unable to load connections right now.'
            }
            onRetry={() => {
              void meQuery.refetch();
            }}
          />
        )}

        {meQuery.isSuccess && (
          <>
            {banner && (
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
                  <span>{banner}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setBanner(null)}
                  aria-label="Dismiss notification"
                  className="rounded-[var(--radius-sm)] p-1 text-ink-muted hover:bg-panel-alt hover:text-ink"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}

            {actionError && (
              <ErrorPanel
                title="Action could not be completed"
                message={actionError}
                onRetry={() => {
                  void connectionsQuery.refetch();
                  void blocksQuery.refetch();
                }}
              />
            )}

            {/* Tabs */}
            <div
              role="tablist"
              aria-label="Connection categories"
              className="flex flex-wrap gap-2 border-b border-line pb-3"
            >
              {tabs.map((tab) => {
                const selected = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveTab(tab.key)}
                    className={cn(
                      'inline-flex min-h-10 items-center gap-2 rounded-full border px-4 py-1.5 text-[14px] leading-[20px] font-medium transition-colors duration-[var(--duration-fast)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                      selected
                        ? 'border-accent bg-accent text-on-accent'
                        : 'border-line bg-panel text-ink-muted hover:bg-panel-alt hover:text-ink',
                    )}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={cn(
                        'rounded-full px-1.5 py-0.5 text-[11px] leading-none tabular-nums',
                        selected
                          ? 'bg-on-accent/20 text-on-accent'
                          : 'bg-panel-alt text-ink-muted',
                      )}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {activeTab !== 'blocked' && connectionsQuery.isPending && (
              <div className="h-36 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
            )}

            {activeTab !== 'blocked' &&
              connectionsQuery.isError &&
              !isUnauthorized && (
                <ErrorPanel
                  title="Could not load connections"
                  message={
                    connectionsQuery.error instanceof ApiError
                      ? connectionsQuery.error.message
                      : 'Unable to fetch connections right now.'
                  }
                  onRetry={() => {
                    void connectionsQuery.refetch();
                  }}
                />
              )}

            {activeTab === 'incoming' && connectionsQuery.isSuccess && (
              <section aria-label="Incoming connection requests">
                {incoming.length === 0 ? (
                  <EmptyState
                    icon={<Users className="h-5 w-5" />}
                    title="No incoming requests"
                    description="When an opted-in learner sends a request to study together, it will appear here."
                    action={
                      <Link
                        href="/discover"
                        className={buttonVariants({
                          variant: 'secondary',
                          size: 'md',
                        })}
                      >
                        Browse Discover
                      </Link>
                    }
                  />
                ) : (
                  <ul className="space-y-3">
                    {incoming.map((conn) => {
                      const peer = resolveConnectionPeerInfo(
                        conn,
                        currentUserId,
                      );
                      const isBusy = busyId === conn.id;
                      return (
                        <li key={conn.id}>
                          <Card>
                            <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                              <div className="flex min-w-0 items-start gap-3">
                                <span
                                  aria-hidden="true"
                                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-line bg-panel-alt text-[13px] font-semibold text-ink"
                                >
                                  {getInitials(peer.displayName)}
                                </span>
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <h2 className="text-[16px] leading-[24px] font-semibold text-ink">
                                      {peer.displayName}
                                    </h2>
                                    <ConnectionStatusBadge status={conn.status} />
                                  </div>
                                  {peer.fieldOfStudy && (
                                    <p className="text-[13px] text-ink-muted">
                                      {peer.fieldOfStudy}
                                    </p>
                                  )}
                                  {conn.introMessage && (
                                    <p className="rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink">
                                      {conn.introMessage}
                                    </p>
                                  )}
                                  <p className="text-[12px] text-ink-muted">
                                    Received {formatShortDate(conn.createdAt)}
                                  </p>
                                </div>
                              </div>

                              <div className="flex shrink-0 flex-wrap items-center gap-2">
                                <Button
                                  variant="primary"
                                  size="sm"
                                  loading={isBusy}
                                  disabled={isBusy}
                                  onClick={() => {
                                    void handleConnectionAction(
                                      conn,
                                      'accept',
                                      `Connected with ${peer.displayName}. A direct message channel is now open.`,
                                    );
                                  }}
                                >
                                  <Check className="h-4 w-4" aria-hidden="true" />
                                  <span>Accept</span>
                                </Button>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => {
                                    void handleConnectionAction(
                                      conn,
                                      'decline',
                                      'Request declined discreetly.',
                                    );
                                  }}
                                >
                                  Decline
                                </Button>
                                <Button
                                  variant="tertiary"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setBlockError(null);
                                    setBlockTarget({
                                      userId: peer.userId,
                                      displayName: peer.displayName,
                                    });
                                  }}
                                  className="text-ink-muted hover:text-err"
                                >
                                  <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Block</span>
                                </Button>
                              </div>
                            </CardContent>
                          </Card>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}

            {activeTab === 'sent' && connectionsQuery.isSuccess && (
              <section aria-label="Sent connection requests">
                {sent.length === 0 ? (
                  <EmptyState
                    icon={<Users className="h-5 w-5" />}
                    title="No pending sent requests"
                    description="Requests you send from Discover appear here until accepted or retracted."
                    action={
                      <Link
                        href="/discover"
                        className={buttonVariants({
                          variant: 'secondary',
                          size: 'md',
                        })}
                      >
                        Find study partners
                      </Link>
                    }
                  />
                ) : (
                  <ul className="space-y-3">
                    {sent.map((conn) => {
                      const peer = resolveConnectionPeerInfo(
                        conn,
                        currentUserId,
                      );
                      const isBusy = busyId === conn.id;
                      return (
                        <li key={conn.id}>
                          <Card>
                            <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                              <div className="flex min-w-0 items-start gap-3">
                                <span
                                  aria-hidden="true"
                                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-line bg-panel-alt text-[13px] font-semibold text-ink"
                                >
                                  {getInitials(peer.displayName)}
                                </span>
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <h2 className="text-[16px] leading-[24px] font-semibold text-ink">
                                      {peer.displayName}
                                    </h2>
                                    <ConnectionStatusBadge status={conn.status} />
                                  </div>
                                  {conn.introMessage && (
                                    <p className="text-[13px] leading-[18px] text-ink-muted">
                                      Note: {conn.introMessage}
                                    </p>
                                  )}
                                  <p className="text-[12px] text-ink-muted">
                                    Sent {formatShortDate(conn.createdAt)}
                                  </p>
                                </div>
                              </div>

                              <Button
                                variant="secondary"
                                size="sm"
                                loading={isBusy}
                                disabled={isBusy}
                                onClick={() => {
                                  void handleConnectionAction(
                                    conn,
                                    'cancel',
                                    'Connection request cancelled.',
                                  );
                                }}
                              >
                                Cancel request
                              </Button>
                            </CardContent>
                          </Card>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}

            {activeTab === 'connected' && connectionsQuery.isSuccess && (
              <section aria-label="Accepted connections">
                {connected.length === 0 ? (
                  <EmptyState
                    icon={<MessageSquare className="h-5 w-5" />}
                    title="No active connections yet"
                    description="Once a connection is accepted, you can open a private direct message channel from here."
                    action={
                      <Link
                        href="/discover"
                        className={buttonVariants({
                          variant: 'primary',
                          size: 'md',
                        })}
                      >
                        Discover partners
                      </Link>
                    }
                  />
                ) : (
                  <ul className="space-y-3">
                    {connected.map((conn) => {
                      const peer = resolveConnectionPeerInfo(
                        conn,
                        currentUserId,
                      );
                      const dmTargetId =
                        resolveConnectionDmChannelId(conn) ?? conn.id;
                      const isBusy = busyId === conn.id;
                      return (
                        <li key={conn.id}>
                          <Card>
                            <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                              <div className="flex min-w-0 items-center gap-3">
                                <span
                                  aria-hidden="true"
                                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-line bg-panel-alt text-[13px] font-semibold text-ink"
                                >
                                  {getInitials(peer.displayName)}
                                </span>
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <h2 className="text-[16px] leading-[24px] font-semibold text-ink">
                                      {peer.displayName}
                                    </h2>
                                    <ConnectionStatusBadge status={conn.status} />
                                  </div>
                                  <p className="text-[12px] text-ink-muted">
                                    Connected {formatShortDate(conn.updatedAt)}
                                  </p>
                                </div>
                              </div>

                              <div className="flex shrink-0 flex-wrap items-center gap-2">
                                <Link
                                  href={`/dm/${encodeURIComponent(dmTargetId)}`}
                                  className={buttonVariants({
                                    variant: 'primary',
                                    size: 'sm',
                                  })}
                                >
                                  <MessageSquare
                                    className="h-4 w-4"
                                    aria-hidden="true"
                                  />
                                  <span>Open DM</span>
                                </Link>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => {
                                    void handleConnectionAction(
                                      conn,
                                      'disconnect',
                                      `Disconnected from ${peer.displayName}.`,
                                    );
                                  }}
                                >
                                  <UserMinus
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                  <span>Disconnect</span>
                                </Button>
                                <Button
                                  variant="tertiary"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setBlockError(null);
                                    setBlockTarget({
                                      userId: peer.userId,
                                      displayName: peer.displayName,
                                    });
                                  }}
                                  className="text-ink-muted hover:text-err"
                                >
                                  <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Block</span>
                                </Button>
                              </div>
                            </CardContent>
                          </Card>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}

            {activeTab === 'blocked' && (
              <section aria-label="Blocked accounts">
                {blocksQuery.isPending && (
                  <div className="h-32 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
                )}
                {blocksQuery.isError && (
                  <ErrorPanel
                    title="Could not load blocked list"
                    message={
                      blocksQuery.error instanceof ApiError
                        ? blocksQuery.error.message
                        : 'Unable to load blocked users right now.'
                    }
                    onRetry={() => {
                      void blocksQuery.refetch();
                    }}
                  />
                )}
                {blocksQuery.isSuccess && blockedItems.length === 0 && (
                  <EmptyState
                    icon={<ShieldOff className="h-5 w-5" />}
                    title="No blocked accounts"
                    description="Blocked accounts are excluded from discovery, direct messaging, and shared-space message views."
                  />
                )}
                {blocksQuery.isSuccess && blockedItems.length > 0 && (
                  <ul className="space-y-3">
                    {blockedItems.map((item, idx) => {
                      const targetId = resolveBlockedUserId(item);
                      const label =
                        item.displayName && item.displayName.trim().length > 0
                          ? item.displayName
                          : 'Blocked account';
                      if (!targetId) {
                        return null;
                      }
                      const isBusy = busyId === targetId;
                      return (
                        <li key={`${targetId}-${idx}`}>
                          <Card>
                            <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
                              <div className="space-y-0.5">
                                <h2 className="text-[15px] leading-[22px] font-semibold text-ink">
                                  {label}
                                </h2>
                                {item.createdAt && (
                                  <p className="text-[12px] text-ink-muted">
                                    Blocked {formatShortDate(item.createdAt)}
                                  </p>
                                )}
                              </div>
                              <Button
                                variant="secondary"
                                size="sm"
                                loading={isBusy}
                                disabled={isBusy}
                                onClick={() => {
                                  void handleUnblock(targetId);
                                }}
                              >
                                Unblock
                              </Button>
                            </CardContent>
                          </Card>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}
          </>
        )}
      </div>

      <ConfirmDialog
        open={blockTarget !== null}
        title={blockTarget ? `Block ${blockTarget.displayName}?` : 'Block user'}
        description="Blocking immediately cuts direct messaging, hides this user from discovery, and filters their messages inside shared spaces. You can unblock later, which does not automatically reconnect."
        confirmCheckboxLabel="I understand this account will be blocked."
        confirmButtonLabel="Block user"
        destructive
        loading={blocking}
        errorMessage={blockError}
        onClose={() => {
          if (!blocking) {
            setBlockTarget(null);
          }
        }}
        onConfirm={() => {
          void handleConfirmBlock();
        }}
      />
    </AppShell>
  );
}
