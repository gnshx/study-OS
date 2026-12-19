'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Check, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button, cn } from '@/components/ui';
import {
  SOCIAL_QUERY_KEYS,
  formatMessageTimestamp,
  getSafeNotificationDisplay,
  listNotifications,
  markNotificationRead,
  type NotificationItem,
} from '@/lib/social';
import { useWsSubscription } from '@/lib/ws-client';

export interface NotificationsPopoverProps {
  userId?: string | null;
  enabled: boolean;
}

export function NotificationsPopover({
  userId,
  enabled,
}: NotificationsPopoverProps) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelId = useId();

  const notificationsQuery = useQuery({
    queryKey: SOCIAL_QUERY_KEYS.notifications(true),
    queryFn: ({ signal }) => listNotifications(true, signal),
    enabled,
    retry: false,
    refetchOnWindowFocus: true,
    staleTime: 30_000,
  });

  const wsScopes = useMemo(
    () => (userId ? [{ kind: 'user' as const, id: userId }] : []),
    [userId],
  );

  const handleWsEvent = useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: SOCIAL_QUERY_KEYS.notificationsAll,
    });
  }, [queryClient]);

  useWsSubscription({
    scopes: wsScopes,
    enabled: enabled && wsScopes.length > 0,
    onEvent: handleWsEvent,
    onReconnect: handleWsEvent,
  });

  useEffect(() => {
    if (!open) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    function handlePointerDown(event: MouseEvent): void {
      if (
        containerRef.current &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open]);

  if (!enabled) {
    return null;
  }

  const unreadItems: NotificationItem[] = notificationsQuery.data?.data ?? [];
  const unreadCount = unreadItems.length;

  async function handleMarkRead(notificationId: string): Promise<void> {
    setMarkingId(notificationId);
    try {
      await markNotificationRead(notificationId);
      await queryClient.invalidateQueries({
        queryKey: SOCIAL_QUERY_KEYS.notificationsAll,
      });
    } catch {
      // Keep item visible so the user can retry after connectivity returns.
    } finally {
      setMarkingId(null);
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          setOpen((prev) => {
            const next = !prev;
            if (next) {
              void notificationsQuery.refetch();
            }
            return next;
          });
        }}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={
          unreadCount > 0
            ? `Notifications (${unreadCount} unread)`
            : 'Notifications (no unread items)'
        }
        className="relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border border-line bg-panel text-ink transition-colors duration-[var(--duration-fast)] hover:bg-panel-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 && (
          <span
            aria-hidden="true"
            className="absolute -top-1 -right-1 flex min-h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-1 text-[10px] leading-none font-semibold text-on-accent tabular-nums"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <section
          id={panelId}
          aria-label="Unread notifications"
          className="absolute right-0 z-40 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-[var(--radius-card)] border border-line bg-panel p-4 text-ink shadow-lg"
        >
          <div className="flex items-center justify-between gap-2 border-b border-line pb-2.5">
            <h2 className="text-[14px] leading-[20px] font-semibold text-ink">
              Notifications
            </h2>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                triggerRef.current?.focus();
              }}
              aria-label="Close notifications"
              className="rounded-[var(--radius-sm)] p-1 text-ink-muted hover:bg-panel-alt hover:text-ink"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-3 max-h-80 space-y-2 overflow-y-auto">
            {notificationsQuery.isPending && (
              <p className="py-4 text-center text-[13px] text-ink-muted">
                Loading notifications…
              </p>
            )}

            {notificationsQuery.isError && (
              <div className="space-y-2 py-3 text-center">
                <p className="text-[13px] text-ink-muted">
                  Could not load notifications right now.
                </p>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void notificationsQuery.refetch();
                  }}
                >
                  Retry
                </Button>
              </div>
            )}

            {notificationsQuery.isSuccess && unreadItems.length === 0 && (
              <p className="py-5 text-center text-[13px] text-ink-muted">
                You are all caught up. No unread notifications.
              </p>
            )}

            {notificationsQuery.isSuccess && unreadItems.length > 0 && (
              <ul className="space-y-2">
                {unreadItems.map((item) => {
                  const safe = getSafeNotificationDisplay(item);
                  const timestamp = formatMessageTimestamp(item.createdAt);
                  const isBusy = markingId === item.id;
                  return (
                    <li
                      key={item.id}
                      className={cn(
                        'rounded-[var(--radius-sm)] border border-line bg-canvas p-3',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          {safe.href ? (
                            <Link
                              href={safe.href}
                              onClick={() => setOpen(false)}
                              className="block text-[13px] leading-[18px] font-medium text-ink hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                            >
                              {safe.title}
                            </Link>
                          ) : (
                            <p className="text-[13px] leading-[18px] font-medium text-ink">
                              {safe.title}
                            </p>
                          )}
                          {timestamp && (
                            <p className="text-[11px] leading-[14px] text-ink-muted">
                              {timestamp}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            void handleMarkRead(item.id);
                          }}
                          aria-label={`Mark "${safe.title}" as read`}
                          className="inline-flex min-h-7 shrink-0 items-center gap-1 rounded-[var(--radius-sm)] border border-line bg-panel px-2 py-1 text-[11px] font-medium text-ink-muted hover:bg-panel-alt hover:text-ink disabled:opacity-50"
                        >
                          <Check className="h-3 w-3" aria-hidden="true" />
                          <span>{isBusy ? '…' : 'Read'}</span>
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-2.5 text-[12px] leading-[16px]">
            <Link
              href="/connections"
              onClick={() => setOpen(false)}
              className="font-medium text-accent hover:underline"
            >
              Connections
            </Link>
            <Link
              href="/spaces"
              onClick={() => setOpen(false)}
              className="font-medium text-accent hover:underline"
            >
              Spaces
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}
