'use client';

import type {
  AvailabilityWindow,
  DeclaredLevel,
  StudyStyle,
} from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, LogOut } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { AuthRequiredCard } from '@/components/shell/auth-required-card';
import {
  ApiStatusBadge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ErrorPanel,
  ScopePill,
  ThemeToggle,
  buttonVariants,
  cn,
} from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import {
  DECLARED_LEVEL_LABELS,
  SESSION_QUERY_KEYS,
  STUDY_STYLE_LABELS,
  WEEKDAY_LABELS,
  detectBrowserTimezone,
  getMe,
  getTopics,
  logoutSession,
  updateProfile,
} from '@/lib/session';

interface OnboardingErrors {
  displayName?: string;
  languages?: string;
  timezone?: string;
  topicIds?: string;
  availability?: string;
}

const DECLARED_LEVEL_OPTIONS: ReadonlyArray<DeclaredLevel> = [
  'beginner',
  'intermediate',
  'advanced',
  'research',
];

const STUDY_STYLE_OPTIONS: ReadonlyArray<StudyStyle> = [
  'quiet_focus',
  'structured_checkins',
  'collaborative_discussion',
  'flexible',
];

function parseLanguageTags(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function OnboardingClient() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const nameId = useId();
  const nameErrorId = useId();
  const levelId = useId();
  const styleId = useId();
  const languagesId = useId();
  const languagesHelpId = useId();
  const languagesErrorId = useId();
  const timezoneId = useId();
  const timezoneErrorId = useId();
  const availToggleId = useId();
  const weekdayId = useId();
  const startId = useId();
  const endId = useId();
  const availErrorId = useId();
  const discoverableId = useId();
  const discoverableDescId = useId();

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const topicsQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.topics,
    queryFn: ({ signal }) => getTopics(signal),
    retry: false,
  });

  const [initialized, setInitialized] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [declaredLevel, setDeclaredLevel] = useState<DeclaredLevel | ''>('');
  const [style, setStyle] = useState<StudyStyle>('quiet_focus');
  const [topicIds, setTopicIds] = useState<string[]>([]);
  const [languagesInput, setLanguagesInput] = useState('en');
  const [timezone, setTimezone] = useState('UTC');
  const [includeAvailability, setIncludeAvailability] = useState(false);
  const [weekday, setWeekday] = useState(1);
  const [localStart, setLocalStart] = useState('18:00');
  const [localEnd, setLocalEnd] = useState('20:00');
  const [discoverable, setDiscoverable] = useState(false);

  const [errors, setErrors] = useState<OnboardingErrors>({});
  const [submitError, setSubmitError] = useState<{
    message: string;
    requestId?: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    if (!meQuery.data || initialized) {
      return;
    }
    const { profile } = meQuery.data;
    const browserTz = detectBrowserTimezone();
    setDisplayName(profile.displayName);
    setDeclaredLevel(profile.declaredLevel ?? '');
    setStyle(profile.style);
    setTopicIds(profile.topicIds);
    setLanguagesInput(
      profile.languages.length > 0 ? profile.languages.join(', ') : 'en',
    );
    setTimezone(profile.timezone || browserTz);
    setDiscoverable(profile.discoverable);

    const existingWindow = profile.availabilityWindows[0];
    if (existingWindow) {
      setIncludeAvailability(true);
      setWeekday(existingWindow.weekday);
      setLocalStart(existingWindow.localStart);
      setLocalEnd(existingWindow.localEnd);
    }

    setInitialized(true);
  }, [meQuery.data, initialized]);

  function toggleTopic(topicId: string): void {
    setTopicIds((prev) => {
      if (prev.includes(topicId)) {
        const next = prev.filter((id) => id !== topicId);
        if (next.length <= 30 && errors.topicIds) {
          setErrors((old) => ({ ...old, topicIds: undefined }));
        }
        return next;
      }
      if (prev.length >= 30) {
        setErrors((old) => ({
          ...old,
          topicIds: 'You can select up to 30 topics.',
        }));
        return prev;
      }
      return [...prev, topicId];
    });
  }

  function validateField(field: keyof OnboardingErrors): string | undefined {
    if (field === 'displayName') {
      const trimmed = displayName.trim();
      if (trimmed.length === 0) {
        return 'Display name is required.';
      }
      if (trimmed.length > 80) {
        return 'Display name must be 80 characters or fewer.';
      }
    }
    if (field === 'languages') {
      const tags = parseLanguageTags(languagesInput);
      if (tags.length > 10) {
        return 'Enter up to 10 language tags.';
      }
      const invalid = tags.find((tag) => tag.length < 2 || tag.length > 35);
      if (invalid) {
        return `Language tag "${invalid}" must be between 2 and 35 characters (for example: en, es, fr-CA).`;
      }
    }
    if (field === 'timezone') {
      const trimmed = timezone.trim();
      if (trimmed.length === 0) {
        return 'Timezone is required (for example: UTC or America/New_York).';
      }
      if (trimmed.length > 64) {
        return 'Timezone must be 64 characters or fewer.';
      }
    }
    if (field === 'topicIds') {
      if (topicIds.length > 30) {
        return 'You can select up to 30 topics.';
      }
    }
    if (field === 'availability' && includeAvailability) {
      const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
      if (!timeRe.test(localStart) || !timeRe.test(localEnd)) {
        return 'Enter start and end times in 24-hour HH:MM format.';
      }
      if (localStart >= localEnd) {
        return 'End time must be later than start time.';
      }
    }
    return undefined;
  }

  function validateAll(): OnboardingErrors {
    const next: OnboardingErrors = {};
    const fields: Array<keyof OnboardingErrors> = [
      'displayName',
      'languages',
      'timezone',
      'topicIds',
      'availability',
    ];
    for (const field of fields) {
      const msg = validateField(field);
      if (msg) {
        next[field] = msg;
      }
    }
    return next;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSubmitError(null);

    const nextErrors = validateAll();
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    const parsedLanguages = parseLanguageTags(languagesInput);
    const trimmedTz = timezone.trim();
    const availabilityWindows: AvailabilityWindow[] = includeAvailability
      ? [
          {
            weekday,
            localStart,
            localEnd,
            timezone: trimmedTz,
          },
        ]
      : [];

    setSaving(true);
    try {
      const updated = await updateProfile({
        displayName: displayName.trim(),
        declaredLevel: declaredLevel === '' ? null : declaredLevel,
        style,
        topicIds,
        languages: parsedLanguages,
        timezone: trimmedTz,
        discoverable,
        availabilityWindows,
      });
      queryClient.setQueryData(SESSION_QUERY_KEYS.me, updated);
      router.push('/home');
    } catch (error) {
      if (error instanceof ApiError) {
        setSubmitError({
          message: error.message,
          requestId: error.requestId !== 'client' ? error.requestId : undefined,
        });
      } else {
        setSubmitError({
          message:
            error instanceof Error
              ? error.message
              : 'Could not save your profile right now.',
        });
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleSignOut(): Promise<void> {
    setSigningOut(true);
    try {
      await logoutSession();
    } catch {
      // Clear local query cache regardless of API status.
    } finally {
      await queryClient.cancelQueries();
      queryClient.clear();
      setSigningOut(false);
      router.push('/auth');
    }
  }

  const isUnauthorized =
    meQuery.error instanceof ApiError && meQuery.error.status === 401;
  const errorEntries = Object.entries(errors).filter(
    (entry): entry is [keyof OnboardingErrors, string] =>
      typeof entry[1] === 'string',
  );

  const topics = topicsQuery.data?.data ?? [];

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <header className="border-b border-line bg-panel">
        <div className="mx-auto flex h-14 w-full max-w-[1040px] items-center justify-between gap-3 px-4 sm:px-6">
          <Link
            href="/home"
            className="text-[16px] leading-[24px] font-semibold tracking-tight text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            StudyOS
          </Link>
          <div className="flex items-center gap-2">
            <ApiStatusBadge className="hidden sm:inline-flex" />
            <ThemeToggle />
            {meQuery.isSuccess && (
              <button
                type="button"
                onClick={() => {
                  void handleSignOut();
                }}
                disabled={signingOut}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-[var(--radius-sm)] border border-line bg-panel px-2.5 py-1.5 text-[12px] leading-[16px] font-medium text-ink hover:bg-panel-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-55"
              >
                <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{signingOut ? 'Signing out...' : 'Sign out'}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main
        id="main-content"
        className="mx-auto w-full max-w-[760px] flex-1 px-4 py-10 sm:px-6"
      >
        {meQuery.isPending && (
          <Card aria-busy="true" aria-label="Loading profile setup">
            <CardHeader>
              <div className="h-6 w-52 animate-pulse rounded bg-panel-alt" />
              <div className="mt-2 h-4 w-full animate-pulse rounded bg-panel-alt" />
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="h-11 w-full animate-pulse rounded bg-panel-alt" />
              <div className="h-11 w-full animate-pulse rounded bg-panel-alt" />
              <div className="h-24 w-full animate-pulse rounded bg-panel-alt" />
            </CardContent>
          </Card>
        )}

        {isUnauthorized && (
          <AuthRequiredCard
            title="Sign in to set up your profile"
            description="Complete sign-in and adult-only attestation before configuring your StudyOS profile."
          />
        )}

        {meQuery.isError && !isUnauthorized && (
          <ErrorPanel
            title="Could not load your profile"
            message={
              meQuery.error instanceof ApiError
                ? meQuery.error.message
                : 'Unable to fetch your account details.'
            }
            requestId={
              meQuery.error instanceof ApiError
                ? meQuery.error.requestId
                : undefined
            }
            onRetry={() => {
              void meQuery.refetch();
            }}
          />
        )}

        {meQuery.isSuccess && (
          <>
            <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
                  Set up your study profile
                </h1>
                <p className="mt-2 text-[14px] leading-[22px] text-ink-muted">
                  Choose a few topics and preferences so StudyOS fits how you
                  work. Optional fields can be skipped or changed anytime in
                  Settings.
                </p>
              </div>
              <ScopePill
                scope="personal"
                className="mt-1"
              />
            </div>

            <Card>
              <CardHeader>
                <CardTitle className="text-[20px] leading-[28px]">
                  Personal details &amp; visibility
                </CardTitle>
                <CardDescription>
                  No profile photo is required. Discovery visibility stays
                  private (<span className="font-medium text-ink">Only me</span>
                  ) until you explicitly turn it on.
                </CardDescription>
              </CardHeader>

              <CardContent>
                <form onSubmit={handleSubmit} noValidate className="space-y-6">
                  {errorEntries.length > 0 && (
                    <div
                      role="alert"
                      className="rounded-[var(--radius-sm)] border border-err/50 bg-panel-alt p-3.5 text-[14px] leading-[20px] text-ink"
                    >
                      <p className="font-semibold text-err">
                        Please review the highlighted fields:
                      </p>
                      <ul className="mt-1.5 list-disc space-y-1 pl-5 text-ink-muted">
                        {errorEntries.map(([field, message]) => (
                          <li key={field}>{message}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor={nameId}
                      className="block text-[14px] leading-[20px] font-medium text-ink"
                    >
                      Display name <span className="text-err">*</span>
                    </label>
                    <input
                      id={nameId}
                      type="text"
                      required
                      maxLength={80}
                      value={displayName}
                      onChange={(event) => {
                        setDisplayName(event.target.value);
                        if (errors.displayName) {
                          setErrors((prev) => ({
                            ...prev,
                            displayName: undefined,
                          }));
                        }
                      }}
                      onBlur={() => {
                        const msg = validateField('displayName');
                        setErrors((prev) => ({ ...prev, displayName: msg }));
                      }}
                      aria-invalid={Boolean(errors.displayName)}
                      aria-describedby={errors.displayName ? nameErrorId : undefined}
                      className="mt-1.5 min-h-11 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    />
                    {errors.displayName && (
                      <p
                        id={nameErrorId}
                        className="mt-1.5 text-[12px] leading-[16px] font-medium text-err"
                      >
                        {errors.displayName}
                      </p>
                    )}
                  </div>

                  <div className="grid gap-5 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor={levelId}
                        className="block text-[14px] leading-[20px] font-medium text-ink"
                      >
                        Declared level (optional)
                      </label>
                      <select
                        id={levelId}
                        value={declaredLevel}
                        onChange={(event) =>
                          setDeclaredLevel(event.target.value as DeclaredLevel | '')
                        }
                        className="mt-1.5 min-h-11 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      >
                        <option value="">Prefer not to say</option>
                        {DECLARED_LEVEL_OPTIONS.map((option) => (
                          <option key={option} value={option}>
                            {DECLARED_LEVEL_LABELS[option]}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor={styleId}
                        className="block text-[14px] leading-[20px] font-medium text-ink"
                      >
                        Preferred study style
                      </label>
                      <select
                        id={styleId}
                        value={style}
                        onChange={(event) =>
                          setStyle(event.target.value as StudyStyle)
                        }
                        className="mt-1.5 min-h-11 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      >
                        {STUDY_STYLE_OPTIONS.map((option) => (
                          <option key={option} value={option}>
                            {STUDY_STYLE_LABELS[option]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <fieldset>
                    <legend className="text-[14px] leading-[20px] font-medium text-ink">
                      Study topics (optional, up to 30)
                    </legend>
                    <p className="mt-1 text-[12px] leading-[16px] text-ink-muted">
                      Selected: {topicIds.length} / 30
                    </p>

                    {topicsQuery.isPending && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <div className="h-9 w-28 animate-pulse rounded-full bg-panel-alt" />
                        <div className="h-9 w-36 animate-pulse rounded-full bg-panel-alt" />
                        <div className="h-9 w-24 animate-pulse rounded-full bg-panel-alt" />
                      </div>
                    )}

                    {topicsQuery.isError && (
                      <p className="mt-3 rounded-[var(--radius-sm)] border border-warn/50 bg-panel-alt p-3 text-[13px] leading-[19px] text-ink-muted">
                        Could not load the topic catalog right now. You can skip
                        topics for now and add them later in Settings.
                      </p>
                    )}

                    {topicsQuery.isSuccess && topics.length === 0 && (
                      <p className="mt-3 rounded-[var(--radius-sm)] border border-line bg-panel-alt p-3 text-[13px] leading-[19px] text-ink-muted">
                        No topics are currently available in the catalog. You
                        can continue without selecting any topics.
                      </p>
                    )}

                    {topicsQuery.isSuccess && topics.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {topics.map((topic) => {
                          const selected = topicIds.includes(topic.id);
                          return (
                            <button
                              key={topic.id}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => toggleTopic(topic.id)}
                              className={cn(
                                'inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[13px] leading-[18px] font-medium transition-colors duration-[var(--duration-fast)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                                selected
                                  ? 'border-accent bg-accent text-on-accent'
                                  : 'border-line bg-canvas text-ink hover:bg-panel-alt',
                              )}
                            >
                              {selected && (
                                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              )}
                              <span>{topic.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {errors.topicIds && (
                      <p className="mt-2 text-[12px] leading-[16px] font-medium text-err">
                        {errors.topicIds}
                      </p>
                    )}
                  </fieldset>

                  <div className="grid gap-5 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor={languagesId}
                        className="block text-[14px] leading-[20px] font-medium text-ink"
                      >
                        Languages (optional)
                      </label>
                      <p
                        id={languagesHelpId}
                        className="mt-1 text-[12px] leading-[16px] text-ink-muted"
                      >
                        Comma-separated BCP-47 tags (for example: en, es).
                      </p>
                      <input
                        id={languagesId}
                        type="text"
                        value={languagesInput}
                        onChange={(event) => {
                          setLanguagesInput(event.target.value);
                          if (errors.languages) {
                            setErrors((prev) => ({
                              ...prev,
                              languages: undefined,
                            }));
                          }
                        }}
                        onBlur={() => {
                          const msg = validateField('languages');
                          setErrors((prev) => ({ ...prev, languages: msg }));
                        }}
                        aria-invalid={Boolean(errors.languages)}
                        aria-describedby={
                          errors.languages
                            ? `${languagesHelpId} ${languagesErrorId}`
                            : languagesHelpId
                        }
                        className="mt-1.5 min-h-11 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                      {errors.languages && (
                        <p
                          id={languagesErrorId}
                          className="mt-1.5 text-[12px] leading-[16px] font-medium text-err"
                        >
                          {errors.languages}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor={timezoneId}
                        className="block text-[14px] leading-[20px] font-medium text-ink"
                      >
                        Timezone (IANA) <span className="text-err">*</span>
                      </label>
                      <p className="mt-1 text-[12px] leading-[16px] text-ink-muted">
                        Detected from your browser. Used for planner windows.
                      </p>
                      <input
                        id={timezoneId}
                        type="text"
                        required
                        maxLength={64}
                        value={timezone}
                        onChange={(event) => {
                          setTimezone(event.target.value);
                          if (errors.timezone) {
                            setErrors((prev) => ({
                              ...prev,
                              timezone: undefined,
                            }));
                          }
                        }}
                        onBlur={() => {
                          const msg = validateField('timezone');
                          setErrors((prev) => ({ ...prev, timezone: msg }));
                        }}
                        aria-invalid={Boolean(errors.timezone)}
                        aria-describedby={
                          errors.timezone ? timezoneErrorId : undefined
                        }
                        className="mt-1.5 min-h-11 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                      {errors.timezone && (
                        <p
                          id={timezoneErrorId}
                          className="mt-1.5 text-[12px] leading-[16px] font-medium text-err"
                        >
                          {errors.timezone}
                        </p>
                      )}
                    </div>
                  </div>

                  <fieldset className="rounded-[var(--radius-sm)] border border-line bg-panel-alt p-4">
                    <legend className="px-1 text-[14px] leading-[20px] font-semibold text-ink">
                      Weekly availability window (optional)
                    </legend>
                    <label
                      htmlFor={availToggleId}
                      className="flex min-h-[28px] cursor-pointer items-start gap-3 text-[14px] leading-[20px] text-ink"
                    >
                      <input
                        id={availToggleId}
                        type="checkbox"
                        checked={includeAvailability}
                        onChange={(event) => {
                          setIncludeAvailability(event.target.checked);
                          if (!event.target.checked && errors.availability) {
                            setErrors((prev) => ({
                              ...prev,
                              availability: undefined,
                            }));
                          }
                        }}
                        className="mt-0.5 h-4 w-4 shrink-0 rounded border-line accent-[var(--color-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                      <span>Add one typical weekly study window</span>
                    </label>
                    <p className="mt-1.5 pl-7 text-[12px] leading-[18px] text-ink-muted">
                      Exact schedules are never shown publicly. Only overlap
                      flags are used if you opt in to discovery.
                    </p>

                    {includeAvailability && (
                      <div className="mt-4 grid gap-4 sm:grid-cols-3">
                        <div>
                          <label
                            htmlFor={weekdayId}
                            className="block text-[13px] leading-[18px] font-medium text-ink"
                          >
                            Weekday
                          </label>
                          <select
                            id={weekdayId}
                            value={weekday}
                            onChange={(event) =>
                              setWeekday(Number(event.target.value))
                            }
                            className="mt-1 min-h-11 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                          >
                            {WEEKDAY_LABELS.map((label, index) => (
                              <option key={label} value={index}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor={startId}
                            className="block text-[13px] leading-[18px] font-medium text-ink"
                          >
                            Start time (local)
                          </label>
                          <input
                            id={startId}
                            type="time"
                            value={localStart}
                            onChange={(event) => {
                              setLocalStart(event.target.value);
                              if (errors.availability) {
                                setErrors((prev) => ({
                                  ...prev,
                                  availability: undefined,
                                }));
                              }
                            }}
                            onBlur={() => {
                              const msg = validateField('availability');
                              setErrors((prev) => ({
                                ...prev,
                                availability: msg,
                              }));
                            }}
                            aria-invalid={Boolean(errors.availability)}
                            aria-describedby={
                              errors.availability ? availErrorId : undefined
                            }
                            className="mt-1 min-h-11 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={endId}
                            className="block text-[13px] leading-[18px] font-medium text-ink"
                          >
                            End time (local)
                          </label>
                          <input
                            id={endId}
                            type="time"
                            value={localEnd}
                            onChange={(event) => {
                              setLocalEnd(event.target.value);
                              if (errors.availability) {
                                setErrors((prev) => ({
                                  ...prev,
                                  availability: undefined,
                                }));
                              }
                            }}
                            onBlur={() => {
                              const msg = validateField('availability');
                              setErrors((prev) => ({
                                ...prev,
                                availability: msg,
                              }));
                            }}
                            aria-invalid={Boolean(errors.availability)}
                            aria-describedby={
                              errors.availability ? availErrorId : undefined
                            }
                            className="mt-1 min-h-11 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                          />
                        </div>
                      </div>
                    )}

                    {errors.availability && (
                      <p
                        id={availErrorId}
                        role="alert"
                        className="mt-2.5 text-[12px] leading-[16px] font-medium text-err"
                      >
                        {errors.availability}
                      </p>
                    )}
                  </fieldset>

                  <div className="rounded-[var(--radius-sm)] border border-line bg-panel-alt p-4">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <label
                          htmlFor={discoverableId}
                          className="text-[14px] leading-[20px] font-semibold text-ink"
                        >
                          Allow study partner discovery
                        </label>
                        <p
                          id={discoverableDescId}
                          className="mt-1 text-[13px] leading-[19px] text-ink-muted"
                        >
                          Off by default (private). When enabled, signed-in
                          adults can see your display name, topics, study style,
                          and goals marked discoverable—never your email, exact
                          availability windows, or birth date.
                        </p>
                      </div>

                      <button
                        id={discoverableId}
                        type="button"
                        role="switch"
                        aria-checked={discoverable}
                        aria-describedby={discoverableDescId}
                        onClick={() => setDiscoverable((prev) => !prev)}
                        className={cn(
                          'relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-[var(--duration-fast)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                          discoverable
                            ? 'border-accent bg-accent'
                            : 'border-line bg-canvas',
                        )}
                      >
                        <span className="sr-only">
                          {discoverable
                            ? 'Profile is discoverable'
                            : 'Profile is private'}
                        </span>
                        <span
                          aria-hidden="true"
                          className={cn(
                            'inline-block h-5 w-5 rounded-full transition-transform duration-[var(--duration-fast)]',
                            discoverable
                              ? 'translate-x-6 bg-on-accent'
                              : 'translate-x-1 bg-ink-muted',
                          )}
                        />
                      </button>
                    </div>
                  </div>

                  {submitError && (
                    <ErrorPanel
                      title="Could not save profile"
                      message={submitError.message}
                      requestId={submitError.requestId}
                    />
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
                    <Link
                      href="/home"
                      className={buttonVariants({
                        variant: 'secondary',
                        size: 'md',
                      })}
                    >
                      Skip for now
                    </Link>

                    <Button
                      type="submit"
                      variant="primary"
                      size="lg"
                      loading={saving}
                    >
                      <span>Save and continue</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </>
        )}
      </main>
    </div>
  );
}
