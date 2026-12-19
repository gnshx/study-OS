import { ArrowLeft, CalendarClock } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { AppShell } from '@/components/shell/app-shell';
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
import { ROADMAP_MODULES, type RoadmapModuleMeta } from '@/lib/session';

export const metadata: Metadata = {
  title: 'Scheduled module — StudyOS',
  description:
    'Honest roadmap status for upcoming StudyOS modules not yet built in EPIC-01.',
};

function isRoadmapKey(value: string | undefined): value is RoadmapModuleMeta['key'] {
  return value !== undefined && Object.hasOwn(ROADMAP_MODULES, value);
}

export interface ComingSoonPageProps {
  searchParams: Promise<{ module?: string }>;
}

export default async function ComingSoonPage({ searchParams }: ComingSoonPageProps) {
  const params = await searchParams;
  const rawModule = params.module?.toLowerCase();
  const moduleMeta = isRoadmapKey(rawModule) ? ROADMAP_MODULES[rawModule] : null;

  return (
    <AppShell activeNavKey={moduleMeta?.key}>
      <div className="mx-auto max-w-2xl py-6">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                className="flex h-10 w-10 items-center justify-center rounded-[var(--radius-sm)] border border-line bg-panel-alt text-ink-muted"
                aria-hidden="true"
              >
                <CalendarClock className="h-5 w-5" />
              </div>
              <ScopePill scope="personal" />
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-line bg-panel-alt px-2.5 py-0.5 font-code text-[12px] leading-[16px] text-ink-muted">
                {moduleMeta ? moduleMeta.epic : 'Roadmap'}
              </span>
              {moduleMeta && (
                <span className="font-code text-[12px] leading-[16px] text-ink-muted">
                  {moduleMeta.ticket}
                </span>
              )}
            </div>

            <CardTitle className="mt-2 text-[24px] leading-[32px]">
              {moduleMeta
                ? `${moduleMeta.title} is scheduled in ${moduleMeta.epic}`
                : 'This module is not built yet'}
            </CardTitle>
            <CardDescription className="text-[15px] leading-[22px]">
              {moduleMeta
                ? moduleMeta.summary
                : 'The current build ships EPIC-01 authentication, onboarding, Home, and Settings.'}
            </CardDescription>
          </CardHeader>

          <CardContent>
            <p className="rounded-[var(--radius-sm)] border border-line bg-panel-alt p-4 text-[14px] leading-[22px] text-ink-muted">
              {moduleMeta
                ? moduleMeta.details
                : 'No placeholder data or simulated backend calls are rendered for upcoming modules. Check back as each epic ships.'}
            </p>
          </CardContent>

          <CardFooter className="flex-wrap">
            <Link
              href="/home"
              className={buttonVariants({ variant: 'primary', size: 'md' })}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Back to Home</span>
            </Link>
            <Link
              href="/settings"
              className={buttonVariants({ variant: 'secondary', size: 'md' })}
            >
              Manage profile &amp; privacy
            </Link>
          </CardFooter>
        </Card>
      </div>
    </AppShell>
  );
}
