'use client';

import Link from 'next/link';
import { ErrorPanel, buttonVariants } from '@/components/ui';

export interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function ErrorPage({ error, reset }: ErrorPageProps) {
  return (
    <main
      id="main-content"
      className="mx-auto flex min-h-screen w-full max-w-[640px] items-center px-4 py-16 sm:px-6"
    >
      <ErrorPanel
        className="w-full"
        title="Unable to render this page"
        message="An unexpected error interrupted this view. You can try loading it again or return to the StudyOS overview."
        requestId={error.digest}
        onRetry={reset}
        action={
          <Link
            href="/"
            className={buttonVariants({ variant: 'tertiary', size: 'sm' })}
          >
            Go home
          </Link>
        }
      />
    </main>
  );
}
