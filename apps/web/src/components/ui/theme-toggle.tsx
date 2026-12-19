'use client';

import { Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from './cn';

type ThemeMode = 'light' | 'dark';

const THEME_STORAGE_KEY = 'studyos-theme';

function applyTheme(theme: ThemeMode): void {
  const root = document.documentElement;
  root.setAttribute('data-theme', theme);
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
}

function readInitialTheme(): ThemeMode {
  if (typeof document === 'undefined') {
    return 'light';
  }
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'dark' || document.documentElement.classList.contains('dark')) {
    return 'dark';
  }
  return 'light';
}

export interface ThemeToggleProps {
  className?: string;
}

export function ThemeToggle({ className }: ThemeToggleProps) {
  const [mounted, setMounted] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>('light');

  useEffect(() => {
    setTheme(readInitialTheme());
    setMounted(true);
  }, []);

  function handleToggle(): void {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    applyTheme(next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors in restricted browsing contexts.
    }
  }

  const isDark = mounted && theme === 'dark';
  const nextLabel = isDark ? 'Switch to light theme' : 'Switch to dark theme';

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-label={mounted ? nextLabel : 'Toggle color theme'}
      aria-pressed={mounted ? isDark : undefined}
      className={cn(
        'inline-flex min-h-9 items-center gap-1.5 rounded-[var(--radius-sm)] border border-line bg-panel px-2.5 py-1.5 text-[12px] leading-[16px] font-medium text-ink transition-colors duration-[var(--duration-fast)] hover:bg-panel-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        className,
      )}
    >
      {isDark ? (
        <Sun className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <Moon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      )}
      <span>{mounted ? (isDark ? 'Light' : 'Dark') : 'Theme'}</span>
    </button>
  );
}
