import type { ReactNode } from 'react';
import { cn } from './cn';

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <section
      className={cn(
        'flex flex-col items-center justify-center rounded-[var(--radius-card)] border border-dashed border-line bg-panel px-6 py-12 text-center',
        className,
      )}
    >
      {icon && (
        <div
          className="mb-4 flex h-11 w-11 items-center justify-center rounded-full border border-line bg-panel-alt text-ink-muted"
          aria-hidden="true"
        >
          {icon}
        </div>
      )}
      <h2 className="text-[20px] leading-[28px] font-semibold text-ink">{title}</h2>
      <p className="mt-2 max-w-md text-[14px] leading-[20px] text-ink-muted">
        {description}
      </p>
      {action && <div className="mt-6">{action}</div>}
    </section>
  );
}
