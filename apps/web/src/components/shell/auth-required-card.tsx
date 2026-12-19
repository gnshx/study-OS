import { Lock } from 'lucide-react';
import Link from 'next/link';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  ScopePill,
  buttonVariants,
} from '@/components/ui';

export interface AuthRequiredCardProps {
  title?: string;
  description?: string;
}

export function AuthRequiredCard({
  title = 'Sign in required',
  description = 'Your session is missing or has expired. Sign in to view and manage your private StudyOS workspace.',
}: AuthRequiredCardProps) {
  return (
    <Card className="mx-auto max-w-lg">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="flex h-9 w-9 items-center justify-center rounded-[var(--radius-sm)] border border-line bg-panel-alt text-ink-muted"
            aria-hidden="true"
          >
            <Lock className="h-4 w-4" />
          </div>
          <ScopePill scope="personal" />
        </div>
        <CardTitle className="mt-3 text-[24px] leading-[32px]">{title}</CardTitle>
        <CardDescription className="text-[14px] leading-[22px]">
          {description}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <p className="rounded-[var(--radius-sm)] border border-line bg-panel-alt p-3.5 text-[14px] leading-[20px] text-ink-muted">
          Sessions use HTTP-only cookies and CSRF protection. No session tokens
          are stored in browser local storage.
        </p>
      </CardContent>
      <CardFooter>
        <Link
          href="/auth"
          className={buttonVariants({ variant: 'primary', size: 'md' })}
        >
          Go to sign in
        </Link>
        <Link
          href="/"
          className={buttonVariants({ variant: 'secondary', size: 'md' })}
        >
          Back to overview
        </Link>
      </CardFooter>
    </Card>
  );
}
