'use client';

import { X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmCheckboxLabel: string;
  confirmButtonLabel: string;
  reasonLabel?: string;
  reasonHelperText?: string;
  destructive?: boolean;
  loading?: boolean;
  errorMessage?: string | null;
  onClose: () => void;
  onConfirm: (reason?: string) => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmCheckboxLabel,
  confirmButtonLabel,
  reasonLabel = 'Reason (optional)',
  reasonHelperText,
  destructive = false,
  loading = false,
  errorMessage = null,
  onClose,
  onConfirm,
}: ConfirmDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const checkboxId = useId();
  const checkboxErrorId = useId();
  const reasonId = useId();

  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState('');
  const [checkboxError, setCheckboxError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const checkboxRef = useRef<HTMLInputElement | null>(null);
  const onCloseRef = useRef(onClose);
  const loadingRef = useRef(loading);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);

  useEffect(() => {
    if (!open) {
      return;
    }

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setConfirmed(false);
    setReason('');
    setCheckboxError(null);

    const frame = window.requestAnimationFrame(() => {
      checkboxRef.current?.focus();
    });

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !loadingRef.current) {
        event.preventDefault();
        onCloseRef.current();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', handleKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open]);

  if (!open) {
    return null;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!confirmed) {
      setCheckboxError('Please check the confirmation box before continuing.');
      checkboxRef.current?.focus();
      return;
    }
    setCheckboxError(null);
    const trimmedReason = reason.trim();
    onConfirm(trimmedReason.length > 0 ? trimmedReason : undefined);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4 backdrop-blur-[1px]"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !loading) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="w-full max-w-lg rounded-[var(--radius-modal)] border border-line bg-panel p-6 text-ink shadow-lg"
      >
        <div className="flex items-start justify-between gap-4">
          <h2
            id={titleId}
            className="text-[20px] leading-[28px] font-semibold tracking-tight text-ink"
          >
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            aria-label="Close dialog"
            className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-[var(--radius-sm)] border border-transparent text-ink-muted transition-colors hover:bg-panel-alt hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p
          id={descriptionId}
          className="mt-3 text-[14px] leading-[22px] text-ink-muted"
        >
          {description}
        </p>

        <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
          <div>
            <label
              htmlFor={reasonId}
              className="block text-[14px] leading-[20px] font-medium text-ink"
            >
              {reasonLabel}
            </label>
            {reasonHelperText && (
              <p className="mt-1 text-[12px] leading-[16px] text-ink-muted">
                {reasonHelperText}
              </p>
            )}
            <textarea
              id={reasonId}
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              disabled={loading}
              className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
            />
          </div>

          <div className="rounded-[var(--radius-sm)] border border-line bg-panel-alt p-3.5">
            <label
              htmlFor={checkboxId}
              className="flex min-h-[28px] cursor-pointer items-start gap-3 text-[14px] leading-[20px] text-ink"
            >
              <input
                ref={checkboxRef}
                id={checkboxId}
                type="checkbox"
                checked={confirmed}
                onChange={(event) => {
                  setConfirmed(event.target.checked);
                  if (event.target.checked) {
                    setCheckboxError(null);
                  }
                }}
                disabled={loading}
                aria-invalid={checkboxError !== null}
                aria-describedby={checkboxError ? checkboxErrorId : undefined}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-line accent-[var(--color-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              />
              <span>{confirmCheckboxLabel}</span>
            </label>
            {checkboxError && (
              <p
                id={checkboxErrorId}
                role="alert"
                className="mt-2 text-[12px] leading-[16px] font-medium text-err"
              >
                {checkboxError}
              </p>
            )}
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="rounded-[var(--radius-sm)] border border-err/50 bg-panel-alt px-3.5 py-2.5 text-[14px] leading-[20px] text-err"
            >
              {errorMessage}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <Button
              type="button"
              variant="secondary"
              size="md"
              onClick={onClose}
              disabled={loading}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant={destructive ? 'destructive' : 'primary'}
              size="md"
              loading={loading}
            >
              {confirmButtonLabel}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
