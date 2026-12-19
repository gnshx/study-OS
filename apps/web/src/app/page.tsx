import {
  ArrowRight,
  BookOpen,
  Compass,
  FileSearch,
  Layers,
  ShieldCheck,
  Sparkles,
  Timer,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import {
  ApiStatusBadge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ScopePill,
  ThemeToggle,
  buttonVariants,
} from '@/components/ui';

interface ModuleItem {
  name: string;
  status: 'active' | 'roadmap';
  statusLabel: string;
  epic: string;
  description: string;
  icon: typeof Users;
}

const modules: readonly ModuleItem[] = [
  {
    name: 'Foundation Shell',
    status: 'active',
    statusLabel: 'Active alpha',
    epic: 'EPIC-00',
    description:
      'Shared Zod API contracts, OpenAPI specification, WCAG-verified light and dark design tokens, typed API client, and web shell with live health status.',
    icon: Layers,
  },
  {
    name: 'Connect',
    status: 'roadmap',
    statusLabel: 'Roadmap',
    epic: 'EPIC-03',
    description:
      'Discover adult study partners with explained academic match reasons and mutual consent. No exact locations, no public schedules, discreet declines.',
    icon: Compass,
  },
  {
    name: 'Spaces',
    status: 'roadmap',
    statusLabel: 'Roadmap',
    epic: 'EPIC-04',
    description:
      'Purpose-built study groups with moderated channels, explicit role boundaries, and deliberate document sharing separate from private libraries.',
    icon: Users,
  },
  {
    name: 'FocusOS',
    status: 'roadmap',
    statusLabel: 'Roadmap',
    epic: 'EPIC-02',
    description:
      'Server-authoritative focus timer with a clear goal, visible exit at all times, quiet workspace layout, and private post-session reflections.',
    icon: Timer,
  },
  {
    name: 'Knowledge Studio',
    status: 'roadmap',
    statusLabel: 'Roadmap',
    epic: 'EPIC-06 / 07',
    description:
      'Upload documents you have permission to use and ask questions grounded in those sources, with page citations and explicit abstention when evidence is missing.',
    icon: FileSearch,
  },
  {
    name: 'StudyBuddy',
    status: 'roadmap',
    statusLabel: 'Roadmap',
    epic: 'EPIC-08',
    description:
      'Context-aware study guidance that explains its reasoning and asks before applying changes. Never schedules sessions or messages peers on its own.',
    icon: Sparkles,
  },
];

const principles = [
  {
    title: 'Private by default',
    description:
      'Notes, reflections, and uploaded files start as Only me. Sharing into a space is always an explicit, confirmed step with clear scope labels.',
  },
  {
    title: 'Grounded in your sources',
    description:
      'AI assistance cites exact excerpts from authorized documents and stays honest when a source does not contain enough evidence to answer.',
  },
  {
    title: 'Calm focus, no dark patterns',
    description:
      'No ad placements, no deceptive streaks, no fabricated urgency, and no social feed competing for your attention during deep study.',
  },
] as const;

export default function LandingPage() {
  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <header className="sticky top-0 z-20 border-b border-line bg-canvas/95 backdrop-blur-sm">
        <div className="mx-auto flex w-full max-w-[1280px] items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-6">
            <Link
              href="/"
              className="inline-flex items-center gap-2.5 rounded-[var(--radius-sm)] text-[16px] leading-[24px] font-semibold tracking-tight text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <span
                className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] bg-accent text-on-accent"
                aria-hidden="true"
              >
                <BookOpen className="h-4 w-4" />
              </span>
              <span>StudyOS</span>
            </Link>

            <nav aria-label="Primary" className="hidden items-center gap-5 md:flex">
              <a
                href="#how-it-works"
                className="text-[14px] leading-[20px] text-ink-muted transition-colors duration-[var(--duration-fast)] hover:text-ink"
              >
                Learning Missions
              </a>
              <a
                href="#modules"
                className="text-[14px] leading-[20px] text-ink-muted transition-colors duration-[var(--duration-fast)] hover:text-ink"
              >
                Modules
              </a>
              <a
                href="#privacy"
                className="text-[14px] leading-[20px] text-ink-muted transition-colors duration-[var(--duration-fast)] hover:text-ink"
              >
                Privacy
              </a>
            </nav>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <ApiStatusBadge className="hidden sm:inline-flex" />
            <ThemeToggle />
            <Link
              href="/auth"
              className={buttonVariants({ variant: 'secondary', size: 'sm' })}
            >
              Sign in
            </Link>
          </div>
        </div>
      </header>

      <main id="main-content" className="flex-1">
        <section className="border-b border-line bg-canvas">
          <div className="mx-auto grid w-full max-w-[1280px] gap-10 px-4 py-14 sm:px-6 md:py-20 lg:grid-cols-12 lg:items-center lg:gap-12 lg:px-8">
            <div className="lg:col-span-7">
              <p className="inline-flex items-center gap-2 rounded-full border border-line bg-panel px-3 py-1 text-[12px] leading-[16px] font-medium text-ink-muted">
                <span
                  className="h-1.5 w-1.5 rounded-full bg-accent"
                  aria-hidden="true"
                />
                Early alpha · EPIC-00 foundation
              </p>

              <h1 className="mt-5 max-w-2xl text-[28px] leading-[36px] font-semibold tracking-tight text-ink sm:text-[38px] sm:leading-[46px]">
                Find your people. Build your knowledge. Stay focused.
              </h1>

              <p className="mt-5 max-w-xl text-[16px] leading-[26px] text-ink-muted">
                StudyOS is a calm academic workspace organized around{' '}
                <strong className="font-medium text-ink">
                  Learning Missions
                </strong>
                . Keep your goals, notes, and reflections private by default,
                and bring study partners, sources, and focused sessions together
                only when you choose.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link
                  href="/auth"
                  className={buttonVariants({ variant: 'primary', size: 'lg' })}
                >
                  <span>Sign in preview</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <a
                  href="#modules"
                  className={buttonVariants({ variant: 'secondary', size: 'lg' })}
                >
                  View alpha status
                </a>
              </div>

              <div className="mt-6 sm:hidden">
                <ApiStatusBadge />
              </div>

              <p className="mt-5 text-[12px] leading-[16px] text-ink-muted">
                Pre-launch foundation build. Accounts, matching, and study
                spaces are in active development—no live user records or metrics
                are displayed here.
              </p>
            </div>

            <div className="lg:col-span-5">
              <Card className="overflow-hidden">
                <CardHeader className="border-b border-line bg-panel-alt/60 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] leading-[16px] font-medium text-ink-muted">
                      Learning Mission anatomy
                    </span>
                    <span className="font-code text-[12px] leading-[16px] text-ink-muted">
                      Illustrative only
                    </span>
                  </div>
                  <CardTitle className="mt-2 text-[20px] leading-[28px]">
                    Goal &amp; scope boundary
                  </CardTitle>
                  <CardDescription>
                    How StudyOS separates private study work from shared spaces.
                  </CardDescription>
                </CardHeader>

                <CardContent className="space-y-4 pt-5">
                  <div className="rounded-[var(--radius-sm)] border border-line bg-canvas p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[14px] leading-[20px] font-medium text-ink">
                        Personal notes &amp; reflection
                      </span>
                      <ScopePill scope="personal" />
                    </div>
                    <p className="mt-2 text-[14px] leading-[20px] text-ink-muted">
                      Milestones, session reflections, and draft notes remain
                      visible only to you unless you deliberately share them.
                    </p>
                  </div>

                  <div className="rounded-[var(--radius-sm)] border border-line bg-canvas p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[14px] leading-[20px] font-medium text-ink">
                        Shared resources &amp; discussion
                      </span>
                      <ScopePill scope="space" spaceName="Algorithms" />
                    </div>
                    <p className="mt-2 text-[14px] leading-[20px] text-ink-muted">
                      Group channels and cited Q&amp;A only access resources
                      explicitly authorized for members of that space.
                    </p>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </section>

        <section id="how-it-works" className="border-b border-line bg-panel">
          <div className="mx-auto w-full max-w-[1280px] px-4 py-14 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <h2 className="text-[20px] leading-[28px] font-semibold tracking-tight text-ink sm:text-[24px] sm:leading-[32px]">
                Built around Learning Missions, not social feeds
              </h2>
              <p className="mt-2 text-[16px] leading-[24px] text-ink-muted">
                Every workflow in StudyOS anchors to a concrete goal—linking
                next tasks, reading sources, focus blocks, and optional peers
                without turning studying into a popularity contest.
              </p>
            </div>

            <div className="mt-8 grid gap-6 md:grid-cols-3">
              {principles.map((item) => (
                <Card key={item.title} subtle>
                  <CardHeader>
                    <CardTitle className="text-[16px] leading-[24px]">
                      {item.title}
                    </CardTitle>
                    <CardDescription className="text-[14px] leading-[22px]">
                      {item.description}
                    </CardDescription>
                  </CardHeader>
                </Card>
              ))}
            </div>
          </div>
        </section>

        <section id="modules" className="border-b border-line bg-canvas">
          <div className="mx-auto w-full max-w-[1280px] px-4 py-14 sm:px-6 lg:px-8">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="max-w-2xl">
                <h2 className="text-[20px] leading-[28px] font-semibold tracking-tight text-ink sm:text-[24px] sm:leading-[32px]">
                  Platform status and roadmap
                </h2>
                <p className="mt-2 text-[16px] leading-[24px] text-ink-muted">
                  Clear separation between what is implemented in this alpha
                  foundation and modules scheduled for upcoming epics.
                </p>
              </div>
            </div>

            <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {modules.map((mod) => {
                const Icon = mod.icon;
                const isActive = mod.status === 'active';
                return (
                  <Card key={mod.name} className="flex flex-col">
                    <CardHeader className="flex-1">
                      <div className="flex items-start justify-between gap-3">
                        <div
                          className="flex h-9 w-9 items-center justify-center rounded-[var(--radius-sm)] border border-line bg-panel-alt text-ink"
                          aria-hidden="true"
                        >
                          <Icon className="h-4 w-4" />
                        </div>
                        <span
                          className={
                            isActive
                              ? 'inline-flex items-center rounded-full border border-ok/40 bg-panel-alt px-2.5 py-0.5 text-[12px] leading-[16px] font-medium text-ok'
                              : 'inline-flex items-center rounded-full border border-line bg-panel-alt px-2.5 py-0.5 text-[12px] leading-[16px] font-medium text-ink-muted'
                          }
                        >
                          {mod.statusLabel}
                        </span>
                      </div>
                      <div className="mt-4 flex items-baseline justify-between gap-2">
                        <CardTitle className="text-[18px] leading-[26px]">
                          {mod.name}
                        </CardTitle>
                        <span className="font-code text-[12px] leading-[16px] text-ink-muted">
                          {mod.epic}
                        </span>
                      </div>
                      <CardDescription className="mt-1 text-[14px] leading-[22px]">
                        {mod.description}
                      </CardDescription>
                    </CardHeader>
                  </Card>
                );
              })}
            </div>
          </div>
        </section>

        <section id="privacy" className="bg-panel">
          <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 py-14 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:px-8">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 text-[14px] leading-[20px] font-medium text-ok">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>Privacy &amp; accessibility baseline</span>
              </div>
              <h2 className="mt-2 text-[20px] leading-[28px] font-semibold tracking-tight text-ink">
                Explicit visibility, keyboard-first navigation, high contrast
              </h2>
              <p className="mt-2 text-[14px] leading-[22px] text-ink-muted">
                Every shared surface pairs icons with clear text labels rather
                than color alone. Reduced-motion preferences are respected,
                light and dark tokens are checked against WCAG contrast targets,
                and adult-only onboarding with terms consent lands in{' '}
                <span className="font-code text-ink">EPIC-01</span>.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-3">
              <ScopePill scope="personal" />
              <ScopePill scope="space" spaceName="Algorithms" />
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line bg-canvas">
        <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-3 px-4 py-6 text-[12px] leading-[16px] text-ink-muted sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <p>
            StudyOS alpha foundation · No ads, no tracking scripts, no
            fabricated metrics.
          </p>
          <div className="flex items-center gap-4">
            <a href="#main-content" className="hover:text-ink">
              Back to top
            </a>
            <Link href="/auth" className="hover:text-ink">
              Sign in roadmap
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
