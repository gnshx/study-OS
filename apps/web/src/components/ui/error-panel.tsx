import { AlertCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './button';
import { cn } from './cn';

export interface ErrorPanelProps {
  title?: string;
  message: string;
  requestId?: string;
  onRetry?: () => void;
  retryLabel?: string;
  action?: ReactNode;
  className?: string;
}

export function ErrorPanel({
  title = 'Something went wrong',
  message,
  requestId,
  onRetry,
  retryLabel = 'Try again',
  action,
  className,
}: ErrorPanelProps) {
  return (
    <div
      role="alert"
      className={cn(
        'rounded-[var(--radius-card)] border border-err/50 bg-panel p-6 text-ink',
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <AlertCircle
          className="mt-0.5 h-5 w-5 shrink-0 text-err"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <h2 className="text-[16px] leading-[24px] font-semibold text-ink">
            {title}
          </h2>
          <p className="mt-1 text-[14px] leading-[20px] text-ink-muted">
            {message}
          </p>
          {requestId && (
            <p className="mt-2 font-code text-[12px] leading-[16px] text-ink-muted">
              Reference ID: {requestId}
            </p>
          )}
          {(onRetry || action) && (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              {onRetry && (
                <Button variant="secondary" size="sm" onClick={onRetry}>
                  {retryLabel}
                </Button>
              )}
              {action}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
