import { ArrowLeft, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  ScopePill,
  ThemeToggle,
  buttonVariants,
} from '@/components/ui';

export default function AuthPlaceholderPage() {
  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <header className="border-b border-line bg-canvas">
        <div className="mx-auto flex w-full max-w-[1280px] items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <Link
            href="/"
            className="text-[16px] leading-[24px] font-semibold tracking-tight text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            StudyOS
          </Link>
          <ThemeToggle />
        </div>
      </header>

      <main
        id="main-content"
        className="mx-auto flex w-full max-w-[560px] flex-1 items-center px-4 py-16 sm:px-6"
      >
        <Card className="w-full">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                className="flex h-9 w-9 items-center justify-center rounded-[var(--radius-sm)] border border-line bg-panel-alt text-ink-muted"
                aria-hidden="true"
              >
                <ShieldAlert className="h-4 w-4" />
              </div>
              <ScopePill scope="personal" />
            </div>
            <CardTitle className="mt-4 text-[24px] leading-[32px]">
              Authentication is scheduled next
            </CardTitle>
            <CardDescription className="text-[14px] leading-[22px]">
              This build covers the <span className="font-code text-ink">EPIC-00</span>{' '}
              web foundation shell. Email sign-in, verification, adult-only
              attestation, and terms consent land in{' '}
              <span className="font-code text-ink">EPIC-01</span> (
              <span className="font-code text-ink">DEV-002</span>).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="rounded-[var(--radius-sm)] border border-line bg-panel-alt p-4 text-[14px] leading-[20px] text-ink-muted">
              No credentials are collected or stored on this page. Session auth
              will use HTTP-only cookies and CSRF protection once the auth
              endpoints ship.
            </p>
          </CardContent>
          <CardFooter>
            <Link
              href="/"
              className={buttonVariants({ variant: 'primary', size: 'md' })}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Back to overview</span>
            </Link>
          </CardFooter>
        </Card>
      </main>
    </div>
  );
}
