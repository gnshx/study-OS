'use client';

import type { SessionUser } from '@studyos/contracts';
import { useQueryClient } from '@tanstack/react-query';
import {
  BookOpen,
  Calendar,
  Compass,
  FlaskConical,
  Home,
  Library,
  LogOut,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Radio,
  Search,
  Settings,
  Sparkles,
  Target,
  User,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, type ComponentType, type ReactNode } from 'react';
import { ApiStatusBadge, ThemeToggle, cn } from '@/components/ui';
import { NotificationsPopover } from '@/components/shell/notifications-popover';
import { getInitials, logoutSession } from '@/lib/session';

export type ShellNavKey =
  | 'home'
  | 'discover'
  | 'radar'
  | 'spaces'
  | 'missions'
  | 'library'
  | 'research'
  | 'learngraph'
  | 'planner'
  | 'buddy'
  | 'settings';

interface NavItem {
  key: ShellNavKey;
  label: string;
  mobileLabel?: string;
  href: string;
  icon: ComponentType<{ className?: string }>;
  roadmapEpic?: string;
}

const SIDEBAR_ITEMS: readonly NavItem[] = [
  { key: 'home', label: 'Home', href: '/home', icon: Home },
  {
    key: 'discover',
    label: 'Discover',
    href: '/discover',
    icon: Compass,
  },
  {
    key: 'radar',
    label: 'Radar',
    href: '/radar',
    icon: Radio,
  },
  {
    key: 'spaces',
    label: 'Spaces',
    href: '/spaces',
    icon: Users,
  },
  {
    key: 'missions',
    label: 'Missions',
    href: '/missions',
    icon: Target,
  },
  {
    key: 'library',
    label: 'Library',
    href: '/library',
    icon: Library,
  },
  {
    key: 'research',
    label: 'Research',
    href: '/research',
    icon: FlaskConical,
  },
  {
    key: 'learngraph',
    label: 'LearnGraph',
    href: '/learngraph',
    icon: Network,
  },
  {
    key: 'planner',
    label: 'Planner',
    href: '/planner',
    icon: Calendar,
  },
  {
    key: 'buddy',
    label: 'Buddy',
    href: '/buddy',
    icon: Sparkles,
  },
  { key: 'settings', label: 'Settings', href: '/settings', icon: Settings },
];

const MOBILE_TABS: readonly NavItem[] = [
  { key: 'home', label: 'Home', href: '/home', icon: Home },
  {
    key: 'discover',
    label: 'Discover',
    href: '/discover',
    icon: Compass,
  },
  {
    key: 'spaces',
    label: 'Spaces',
    href: '/spaces',
    icon: Users,
  },
  {
    key: 'missions',
    label: 'Missions',
    href: '/missions',
    icon: Target,
  },
  {
    key: 'settings',
    label: 'Me',
    href: '/settings',
    icon: User,
  },
];

export interface AppShellProps {
  children: ReactNode;
  activeNavKey?: ShellNavKey;
  user?: (Pick<SessionUser, 'email' | 'role'> & { id?: string }) | null;
  displayName?: string | null;
}

export function AppShell({
  children,
  activeNavKey,
  user = null,
  displayName = null,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();

  const [collapsed, setCollapsed] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const resolvedActiveKey: ShellNavKey | undefined =
    activeNavKey ??
    (pathname === '/home'
      ? 'home'
      : pathname === '/discover' ||
          pathname === '/connections' ||
          pathname.startsWith('/dm/')
        ? 'discover'
        : pathname === '/radar'
          ? 'radar'
        : pathname === '/spaces' || pathname.startsWith('/spaces/')
          ? 'spaces'
          : pathname === '/research'
            ? 'research'
            : pathname === '/learngraph'
              ? 'learngraph'
          : pathname === '/settings'
            ? 'settings'
        : pathname === '/missions' ||
            pathname.startsWith('/missions/') ||
            pathname.startsWith('/sessions/')
          ? 'missions'
          : pathname === '/planner'
            ? 'planner'
            : pathname === '/library' ||
                pathname.startsWith('/resources/') ||
                pathname === '/notebooks' ||
                pathname.startsWith('/notebooks/')
              ? 'library'
              : pathname === '/buddy'
                ? 'buddy'
                : undefined);

  const resolvedName =
    displayName && displayName.trim().length > 0
      ? displayName.trim()
      : user?.email ?? null;
  const initials = resolvedName ? getInitials(resolvedName) : 'SO';

  async function handleSignOut(): Promise<void> {
    setSigningOut(true);
    try {
      await logoutSession();
    } catch {
      // Clear client cache and send user to sign-in even if session already expired.
    } finally {
      await queryClient.cancelQueries();
      queryClient.clear();
      setSigningOut(false);
      router.push('/auth');
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <header className="sticky top-0 z-20 border-b border-line bg-panel/95 backdrop-blur-sm">
        <div className="flex h-14 w-full items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/home"
              className="inline-flex min-h-10 shrink-0 items-center gap-2.5 rounded-[var(--radius-sm)] text-[16px] leading-[24px] font-semibold tracking-tight text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <span
                className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] bg-accent text-on-accent"
                aria-hidden="true"
              >
                <BookOpen className="h-4 w-4" />
              </span>
              <span>StudyOS</span>
            </Link>

            <div
              role="status"
              aria-label="Global workspace search is not enabled yet"
              className="hidden max-w-xs items-center gap-2 rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-1.5 text-[12px] leading-[16px] text-ink-muted lg:flex"
            >
              <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Global search coming soon</span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <ApiStatusBadge className="hidden sm:inline-flex" />
            <NotificationsPopover
              userId={user?.id ?? null}
              enabled={Boolean(resolvedName)}
            />
            <ThemeToggle />

            {resolvedName ? (
              <>
                <Link
                  href="/settings"
                  aria-label={`Account settings for ${resolvedName}`}
                  title={resolvedName}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line bg-panel-alt text-[12px] leading-[16px] font-semibold text-ink transition-colors duration-[var(--duration-fast)] hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {initials}
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    void handleSignOut();
                  }}
                  disabled={signingOut}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-[var(--radius-sm)] border border-line bg-panel px-2.5 py-1.5 text-[12px] leading-[16px] font-medium text-ink transition-colors duration-[var(--duration-fast)] hover:bg-panel-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-55"
                >
                  <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">
                    {signingOut ? 'Signing out...' : 'Sign out'}
                  </span>
                </button>
              </>
            ) : (
              <Link
                href="/auth"
                className="inline-flex min-h-9 items-center rounded-[var(--radius-sm)] border border-line bg-panel px-3 py-1.5 text-[12px] leading-[16px] font-medium text-ink transition-colors duration-[var(--duration-fast)] hover:bg-panel-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Sign in
              </Link>
            )}
          </div>
        </div>
      </header>

      <div className="flex flex-1">
        {/* Tablet icon sidebar (768–1023px) and Desktop collapsible sidebar (>= 1024px) */}
        <aside
          aria-label="Workspace navigation"
          className={cn(
            'hidden shrink-0 border-r border-line bg-panel transition-[width] duration-[var(--duration-normal)] md:flex md:flex-col',
            collapsed ? 'md:w-[72px]' : 'md:w-[72px] lg:w-[232px]',
          )}
        >
          <div className="flex flex-1 flex-col gap-1 p-3">
            <nav aria-label="Primary" className="flex flex-1 flex-col gap-1">
              {SIDEBAR_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = resolvedActiveKey === item.key;
                return (
                  <Link
                    key={item.key}
                    href={item.href}
                    title={
                      item.roadmapEpic
                        ? `${item.label} (${item.roadmapEpic})`
                        : item.label
                    }
                    aria-current={isActive ? 'page' : undefined}
                    className={cn(
                      'group flex min-h-11 items-center gap-3 rounded-[var(--radius-sm)] px-3 py-2 text-[14px] leading-[20px] font-medium transition-colors duration-[var(--duration-fast)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                      isActive
                        ? 'bg-panel-alt text-ink'
                        : 'text-ink-muted hover:bg-panel-alt/70 hover:text-ink',
                      collapsed ? 'lg:justify-center lg:px-0' : 'lg:justify-start',
                      'justify-center px-0',
                      !collapsed && 'lg:px-3',
                    )}
                  >
                    <Icon
                      className={cn(
                        'h-4 w-4 shrink-0',
                        isActive ? 'text-accent' : 'text-ink-muted group-hover:text-ink',
                      )}
                      aria-hidden="true"
                    />
                    <span
                      className={cn(
                        'truncate',
                        collapsed ? 'sr-only' : 'sr-only lg:not-sr-only lg:flex-1',
                      )}
                    >
                      {item.label}
                    </span>
                    {!collapsed && item.roadmapEpic && (
                      <span className="hidden rounded-full border border-line bg-canvas px-2 py-0.5 font-code text-[10px] leading-[14px] text-ink-muted lg:inline-flex">
                        {item.roadmapEpic.replace('EPIC-', 'E')}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>

            <div className="hidden border-t border-line pt-3 lg:block">
              <button
                type="button"
                onClick={() => setCollapsed((prev) => !prev)}
                aria-expanded={!collapsed}
                aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                className={cn(
                  'flex min-h-10 w-full items-center gap-2 rounded-[var(--radius-sm)] px-3 py-2 text-[12px] leading-[16px] font-medium text-ink-muted transition-colors duration-[var(--duration-fast)] hover:bg-panel-alt hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                  collapsed && 'justify-center px-0',
                )}
              >
                {collapsed ? (
                  <PanelLeftOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <>
                    <PanelLeftClose className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Collapse sidebar</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </aside>

        <main
          id="main-content"
          className="min-w-0 flex-1 px-4 py-6 pb-24 sm:px-6 md:pb-10 lg:px-8"
        >
          <div className="mx-auto w-full max-w-[1280px]">{children}</div>
        </main>
      </div>

      {/* Mobile persistent bottom tab navigation (< 768px) */}
      <nav
        aria-label="Primary mobile"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-panel/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-sm md:hidden"
      >
        <ul className="grid grid-cols-5">
          {MOBILE_TABS.map((item) => {
            const Icon = item.icon;
            const isActive = resolvedActiveKey === item.key;
            return (
              <li key={item.key}>
                <Link
                  href={item.href}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    'flex min-h-[48px] flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] leading-[14px] font-medium transition-colors duration-[var(--duration-fast)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent',
                    isActive
                      ? 'text-accent'
                      : 'text-ink-muted hover:text-ink',
                  )}
                >
                  <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
