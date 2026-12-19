import type { ResourceKind, ResourceLifecycle } from '@studyos/contracts';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Image as ImageIcon,
  Link2,
  Loader2,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { cn } from '@/components/ui';
import { RESOURCE_KIND_LABELS, RESOURCE_LIFECYCLE_LABELS } from '@/lib/library';

export function ResourceLifecycleBadge({
  lifecycle,
  className,
}: {
  lifecycle: ResourceLifecycle;
  className?: string;
}) {
  const styles: Record<ResourceLifecycle, string> = {
    pending_upload: 'border-line bg-panel-alt text-ink-muted',
    scanning: 'border-warn/50 bg-warn/10 text-ink',
    processing: 'border-accent/45 bg-accent/10 text-ink',
    ready: 'border-ok/45 bg-ok/10 text-ink',
    rejected: 'border-err/55 bg-err/10 text-ink',
    deleted: 'border-line bg-canvas text-ink-muted',
  };

  const Icon =
    lifecycle === 'ready'
      ? CheckCircle2
      : lifecycle === 'processing'
        ? Loader2
        : lifecycle === 'scanning'
          ? ShieldAlert
          : lifecycle === 'rejected'
            ? AlertTriangle
            : lifecycle === 'deleted'
              ? Trash2
              : Clock;

  return (
    <span
      data-lifecycle={lifecycle}
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[12px] leading-[16px] font-medium whitespace-nowrap',
        styles[lifecycle],
        className,
      )}
    >
      <Icon
        className={cn(
          'h-3.5 w-3.5 shrink-0',
          lifecycle === 'ready'
            ? 'text-ok'
            : lifecycle === 'processing'
              ? 'text-accent motion-safe:animate-spin'
              : lifecycle === 'scanning'
                ? 'text-warn'
                : lifecycle === 'rejected'
                  ? 'text-err'
                  : 'text-ink-muted',
        )}
        aria-hidden="true"
      />
      <span>{RESOURCE_LIFECYCLE_LABELS[lifecycle]}</span>
    </span>
  );
}

export function ResourceKindIcon({
  kind,
  className,
}: {
  kind: ResourceKind;
  className?: string;
}) {
  const Icon =
    kind === 'pdf' ? FileText : kind === 'link' ? Link2 : ImageIcon;

  return (
    <span
      title={RESOURCE_KIND_LABELS[kind]}
      className={cn(
        'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border border-line bg-panel-alt text-ink-muted',
        className,
      )}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      <span className="sr-only">{RESOURCE_KIND_LABELS[kind]}</span>
    </span>
  );
}
