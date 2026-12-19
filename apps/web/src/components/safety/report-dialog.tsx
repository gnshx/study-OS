'use client';

import { ReportReasonSchema, type ReportReason, type ReportTargetType } from '@studyos/contracts';
import { X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import { REPORT_REASON_LABELS, submitReport } from '@/lib/safety';

export interface ReportTarget {
  targetType: ReportTargetType;
  targetId: string;
  label: string;
}

export interface ReportDialogProps {
  target: ReportTarget | null;
  onClose: () => void;
  onSubmitted?: (target: ReportTarget) => void;
}

export function ReportDialog({ target, onClose, onSubmitted }: ReportDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const reasonId = useId();
  const noteId = useId();
  const errorId = useId();

  const [reason, setReason] = useState<ReportReason>('harassment');
  const [contextNote, setContextNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const selectRef = useRef<HTMLSelectElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const submittingRef = useRef(submitting);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    submittingRef.current = submitting;
  }, [submitting]);

  useEffect(() => {
    if (!target) {
      return;
    }

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setReason('harassment');
    setContextNote('');
    setErrorMessage(null);

    const frame = window.requestAnimationFrame(() => {
      selectRef.current?.focus();
    });

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !submittingRef.current) {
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
  }, [target]);

  if (!target) {
    return null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!target || submitting) {
      return;
    }
    setErrorMessage(null);
    setSubmitting(true);
    try {
      const trimmedNote = contextNote.trim();
      await submitReport({
        targetType: target.targetType,
        targetId: target.targetId,
        reason,
        contextNote: trimmedNote.length > 0 ? trimmedNote : undefined,
      });
      onSubmitted?.(target);
      onClose();
    } catch (error) {
      setErrorMessage(
        error instanceof ApiError
          ? error.message
          : 'Could not submit your report right now. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4 backdrop-blur-[1px]"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div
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
            Report {target.targetType}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close report dialog"
            className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-[var(--radius-sm)] border border-transparent text-ink-muted transition-colors hover:bg-panel-alt hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p id={descriptionId} className="mt-2 text-[14px] leading-[20px] text-ink-muted">
          Flag <strong className="font-medium text-ink">{target.label}</strong> for
          moderation review. Reports are confidential and record minimal evidence for
          staff audit.
        </p>

        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          noValidate
          className="mt-5 space-y-4"
        >
          <div>
            <label
              htmlFor={reasonId}
              className="block text-[14px] leading-[20px] font-medium text-ink"
            >
              Reason
            </label>
            <select
              ref={selectRef}
              id={reasonId}
              value={reason}
              disabled={submitting}
              onChange={(event) => {
                const next = ReportReasonSchema.safeParse(event.target.value);
                if (next.success) {
                  setReason(next.data);
                }
              }}
              className="mt-1.5 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
            >
              {ReportReasonSchema.options.map((option) => (
                <option key={option} value={option}>
                  {REPORT_REASON_LABELS[option]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor={noteId}
              className="block text-[14px] leading-[20px] font-medium text-ink"
            >
              Context note (optional)
            </label>
            <textarea
              id={noteId}
              rows={3}
              maxLength={1000}
              disabled={submitting}
              value={contextNote}
              onChange={(event) => setContextNote(event.target.value)}
              placeholder="Share brief factual context for the moderator (no private credentials)."
              aria-describedby={errorMessage ? errorId : undefined}
              className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
            />
          </div>

          {errorMessage && (
            <p
              id={errorId}
              role="alert"
              className="rounded-[var(--radius-sm)] border border-err/50 bg-panel-alt px-3.5 py-2.5 text-[14px] leading-[20px] text-err"
            >
              {errorMessage}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <Button
              type="button"
              variant="secondary"
              size="md"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" variant="destructive" size="md" loading={submitting}>
              Submit report
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
