'use client';

import { HealthResponseSchema } from '@studyos/contracts';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Loader2, WifiOff } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { cn } from './cn';

export interface ApiStatusBadgeProps {
  className?: string;
}

export function ApiStatusBadge({ className }: ApiStatusBadgeProps) {
  const healthQuery = useQuery({
    queryKey: ['api-health'],
    queryFn: ({ signal }) =>
      apiFetch('/api/v1/health', {
        schema: HealthResponseSchema,
        signal,
      }),
    staleTime: 30_000,
    retry: false,
  });

  let label = 'API offline';
  let detail = 'API health endpoint is not reachable. Click to re-check.';
  let toneClasses = 'border-line bg-panel-alt text-ink-muted';
  let icon = <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;

  if (healthQuery.isPending || healthQuery.isFetching) {
    label = 'Checking API';
    detail = 'Checking /api/v1/health';
    toneClasses = 'border-line bg-panel text-ink-muted';
    icon = (
      <Loader2
        className="h-3.5 w-3.5 shrink-0 motion-safe:animate-spin"
        aria-hidden="true"
      />
    );
  } else if (healthQuery.isSuccess) {
    if (healthQuery.data.status === 'ok') {
      label = 'API online';
      detail = `Connected to ${healthQuery.data.service} v${healthQuery.data.version}. Click to refresh.`;
      toneClasses = 'border-ok/40 bg-panel text-ok';
      icon = <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    } else {
      label = 'API degraded';
      detail = `${healthQuery.data.service} reported degraded status. Click to refresh.`;
      toneClasses = 'border-warn/50 bg-panel text-warn';
      icon = <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    }
  }

  return (
    <button
      type="button"
      onClick={() => {
        void healthQuery.refetch();
      }}
      title={detail}
      aria-live="polite"
      aria-label={`${label}. ${detail}`}
      className={cn(
        'inline-flex min-h-9 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] leading-[16px] font-medium whitespace-nowrap transition-colors duration-[var(--duration-fast)] hover:bg-panel-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        toneClasses,
        className,
      )}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
