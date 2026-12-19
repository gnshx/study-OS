'use client';

import { ConnectionCreateSchema } from '@studyos/contracts';
import { Send, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import { createConnectionRequest } from '@/lib/social';

export interface ConnectDialogProps {
  target: { userId: string; displayName: string } | null;
  onClose: () => void;
  onConnected: (targetName: string) => void;
}

export function ConnectDialog({
  target,
  onClose,
  onConnected,
}: ConnectDialogProps) {
  const titleId = useId();
  const descId = useId();
  const noteId = useId();
  const errorId = useId();

  const [introMessage, setIntroMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const noteRef = useRef<HTMLTextAreaElement | null>(null);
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
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setIntroMessage('');
    setErrorMessage(null);
    const frame = window.requestAnimationFrame(() => {
      noteRef.current?.focus();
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
  }, [target?.userId]);

  if (!target) {
    return null;
  }

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (!target) {
      return;
    }
    setErrorMessage(null);

    const trimmed = introMessage.trim();
    const parsed = ConnectionCreateSchema.safeParse({
      targetUserId: target.userId,
      ...(trimmed.length > 0 ? { introMessage: trimmed } : {}),
    });
    if (!parsed.success) {
      setErrorMessage(
        parsed.error.issues[0]?.message ??
          'Intro note must be 500 characters or fewer.',
      );
      return;
    }

    setSubmitting(true);
    try {
      await createConnectionRequest(parsed.data);
      onConnected(target.displayName);
    } catch (error) {
      if (error instanceof ApiError && error.status === 429) {
        setErrorMessage(
          'You have reached the connection request limit for now. Please try again later.',
        );
      } else {
        setErrorMessage(
          error instanceof ApiError
            ? error.message
            : 'Could not send connection request right now.',
        );
      }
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
        aria-describedby={descId}
        className="w-full max-w-lg rounded-[var(--radius-modal)] border border-line bg-panel p-6 text-ink shadow-lg"
      >
        <div className="flex items-start justify-between gap-4">
          <h2
            id={titleId}
            className="text-[20px] leading-[28px] font-semibold tracking-tight text-ink"
          >
            Connect with {target.displayName}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close connect dialog"
            className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-[var(--radius-sm)] text-ink-muted hover:bg-panel-alt hover:text-ink disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p
          id={descId}
          className="mt-2 text-[14px] leading-[20px] text-ink-muted"
        >
          Send an optional short academic introduction. Direct messaging opens
          only if both people accept. Declines stay discreet with no repeated
          prompts.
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
              htmlFor={noteId}
              className="block text-[14px] leading-[20px] font-medium text-ink"
            >
              Academic intro note (optional)
            </label>
            <textarea
              ref={noteRef}
              id={noteId}
              rows={3}
              maxLength={500}
              value={introMessage}
              onChange={(event) => setIntroMessage(event.target.value)}
              disabled={submitting}
              aria-describedby={errorMessage ? errorId : undefined}
              className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
            />
            <p className="mt-1 text-right text-[12px] leading-[16px] text-ink-muted tabular-nums">
              {introMessage.length} / 500
            </p>
          </div>

          {errorMessage && (
            <div
              id={errorId}
              role="alert"
              className="rounded-[var(--radius-sm)] border border-err/50 bg-panel-alt px-3.5 py-2.5 text-[14px] leading-[20px] text-err"
            >
              {errorMessage}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3">
            <Button
              type="button"
              variant="secondary"
              disabled={submitting}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={submitting}>
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>Send request</span>
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
