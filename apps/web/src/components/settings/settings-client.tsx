'use client';

import type {
  DataRequest,
  DeclaredLevel,
  StudyStyle,
  Theme,
} from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  LogOut,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { AppShell } from '@/components/shell/app-shell';
import { AuthRequiredCard } from '@/components/shell/auth-required-card';
import { ConfirmDialog } from '@/components/shell/confirm-dialog';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ErrorPanel,
  ScopePill,
  buttonVariants,
  cn,
} from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import {
  SAFETY_QUERY_KEYS,
  downloadDataExport,
  listMyAppeals,
  listMyDataRequests,
  submitAppeal,
} from '@/lib/safety';
import {
  DECLARED_LEVEL_LABELS,
  SESSION_QUERY_KEYS,
  STUDY_STYLE_LABELS,
  applyThemePreference,
  clearSessionCsrfToken,
  createDataRequest,
  getMe,
  getTopics,
  logoutSession,
  updatePreferences,
  updateProfile,
} from '@/lib/session';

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

const THEME_OPTIONS: ReadonlyArray<{ value: Theme; label: string; description: string }> = [
  { value: 'light', label: 'Light', description: 'Soft light canvas (#F6F7FB).' },
  { value: 'dark', label: 'Dark', description: 'Low-glare dark canvas (#10131A).' },
  { value: 'system', label: 'System', description: 'Match your device setting.' },
];

const NOTIFICATION_LABELS = {
  emailDigest: 'Weekly study summary email',
  sessionReminders: 'Upcoming focus session reminders',
  connectionRequests: 'New partner connection requests',
} as const;

type KnownNotificationKey = keyof typeof NOTIFICATION_LABELS;

function parseLanguageTags(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function SettingsClient() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const nameId = useId();
  const nameErrorId = useId();
  const uniId = useId();
  const fieldId = useId();
  const levelId = useId();
  const styleId = useId();
  const bioId = useId();
  const languagesId = useId();
  const languagesErrorId = useId();
  const timezoneId = useId();
  const timezoneErrorId = useId();
  const discoverableId = useId();
  const discoverableDescId = useId();
  const memoryId = useId();
  const memoryDescId = useId();
  const quietStartId = useId();
  const quietEndId = useId();
  const appealActionId = useId();
  const appealExplanationId = useId();

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const topicsQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.topics,
    queryFn: ({ signal }) => getTopics(signal),
    enabled: meQuery.isSuccess,
    retry: false,
  });

  const dataRequestsQuery = useQuery({
    queryKey: SAFETY_QUERY_KEYS.myDataRequests,
    queryFn: ({ signal }) => listMyDataRequests(signal),
    enabled: meQuery.isSuccess,
    retry: false,
  });

  const myAppealsQuery = useQuery({
    queryKey: SAFETY_QUERY_KEYS.myAppeals,
    queryFn: ({ signal }) => listMyAppeals(signal),
    enabled: meQuery.isSuccess,
    retry: false,
  });

  const [initialized, setInitialized] = useState(false);

  // Profile fields
  const [displayName, setDisplayName] = useState('');
  const [universityLabel, setUniversityLabel] = useState('');
  const [fieldOfStudy, setFieldOfStudy] = useState('');
  const [declaredLevel, setDeclaredLevel] = useState<DeclaredLevel | ''>('');
  const [style, setStyle] = useState<StudyStyle>('quiet_focus');
  const [bio, setBio] = useState('');
  const [languagesInput, setLanguagesInput] = useState('en');
  const [timezone, setTimezone] = useState('UTC');
  const [topicIds, setTopicIds] = useState<string[]>([]);
  const [profileErrors, setProfileErrors] = useState<{
    displayName?: string;
    languages?: string;
    timezone?: string;
  }>({});
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<{
    kind: 'ok' | 'err';
    message: string;
  } | null>(null);

  // Preferences fields
  const [discoverable, setDiscoverable] = useState(false);
  const [memoryConsent, setMemoryConsent] = useState(false);
  const [theme, setTheme] = useState<Theme>('system');
  const [notificationJson, setNotificationJson] = useState<Record<string, boolean>>({});
  const [quietEnabled, setQuietEnabled] = useState(false);
  const [quietStart, setQuietStart] = useState('22:00');
  const [quietEnd, setQuietEnd] = useState('07:00');
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [prefsFeedback, setPrefsFeedback] = useState<{
    kind: 'ok' | 'err';
    message: string;
  } | null>(null);

  // Session & data request state
  const [signingOut, setSigningOut] = useState(false);
  const [activeDialog, setActiveDialog] = useState<'export' | 'delete' | null>(null);
  const [requestLoading, setRequestLoading] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [lastExportRequest, setLastExportRequest] = useState<DataRequest | null>(null);
  const [downloadingExportId, setDownloadingExportId] = useState<string | null>(null);
  const [exportDownloadFeedback, setExportDownloadFeedback] = useState<{
    kind: 'ok' | 'err';
    message: string;
  } | null>(null);
  const [deletedRequest, setDeletedRequest] = useState<DataRequest | null>(null);

  // Moderation appeals state
  const [appealActionRef, setAppealActionRef] = useState('');
  const [appealExplanation, setAppealExplanation] = useState('');
  const [appealSubmitting, setAppealSubmitting] = useState(false);
  const [appealFeedback, setAppealFeedback] = useState<{
    kind: 'ok' | 'err';
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!meQuery.data || initialized) {
      return;
    }
    const { profile, preferences } = meQuery.data;
    setDisplayName(profile.displayName);
    setUniversityLabel(profile.universityLabel ?? '');
    setFieldOfStudy(profile.fieldOfStudy ?? '');
    setDeclaredLevel(profile.declaredLevel ?? '');
    setStyle(profile.style);
    setBio(profile.bio);
    setLanguagesInput(profile.languages.join(', '));
    setTimezone(profile.timezone);
    setTopicIds(profile.topicIds);

    setDiscoverable(profile.discoverable);
    setMemoryConsent(preferences.memoryConsent);
    setTheme(preferences.theme);
    setNotificationJson({ ...preferences.notificationJson });
    if (preferences.quietHoursJson) {
      setQuietEnabled(preferences.quietHoursJson.enabled);
      setQuietStart(preferences.quietHoursJson.startLocal);
      setQuietEnd(preferences.quietHoursJson.endLocal);
    }

    setInitialized(true);
  }, [meQuery.data, initialized]);

  function toggleTopic(topicId: string): void {
    setTopicIds((prev) => {
      if (prev.includes(topicId)) {
        return prev.filter((id) => id !== topicId);
      }
      if (prev.length >= 30) {
        return prev;
      }
      return [...prev, topicId];
    });
  }

  async function handleSaveProfile(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setProfileFeedback(null);

    const nextErrors: { displayName?: string; languages?: string; timezone?: string } = {};
    const trimmedName = displayName.trim();
    if (trimmedName.length === 0) {
      nextErrors.displayName = 'Display name is required.';
    } else if (trimmedName.length > 80) {
      nextErrors.displayName = 'Display name must be 80 characters or fewer.';
    }

    const parsedLanguages = parseLanguageTags(languagesInput);
    if (parsedLanguages.length > 10) {
      nextErrors.languages = 'Enter up to 10 language tags.';
    } else {
      const invalidLang = parsedLanguages.find(
        (tag) => tag.length < 2 || tag.length > 35,
      );
      if (invalidLang) {
        nextErrors.languages = `Language tag "${invalidLang}" must be between 2 and 35 characters.`;
      }
    }

    const trimmedTz = timezone.trim();
    if (trimmedTz.length === 0) {
      nextErrors.timezone = 'Timezone is required.';
    }

    setProfileErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    setProfileSaving(true);
    try {
      const updated = await updateProfile({
        displayName: trimmedName,
        universityLabel:
          universityLabel.trim().length > 0 ? universityLabel.trim() : null,
        fieldOfStudy: fieldOfStudy.trim().length > 0 ? fieldOfStudy.trim() : null,
        declaredLevel: declaredLevel === '' ? null : declaredLevel,
        style,
        bio: bio.trim(),
        languages: parsedLanguages,
        timezone: trimmedTz,
        topicIds,
      });
      queryClient.setQueryData(SESSION_QUERY_KEYS.me, updated);
      setProfileFeedback({ kind: 'ok', message: 'Profile changes saved.' });
    } catch (error) {
      setProfileFeedback({
        kind: 'err',
        message:
          error instanceof ApiError
            ? error.message
            : 'Could not save profile changes right now.',
      });
    } finally {
      setProfileSaving(false);
    }
  }

  async function handleSavePreferences(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setPrefsFeedback(null);

    const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (quietEnabled && (!timeRe.test(quietStart) || !timeRe.test(quietEnd))) {
      setPrefsFeedback({
        kind: 'err',
        message: 'Quiet hours must use valid 24-hour HH:MM times.',
      });
      return;
    }

    setPrefsSaving(true);
    try {
      const updated = await updatePreferences({
        discoverable,
        memoryConsent,
        theme,
        notificationJson,
        quietHoursJson: {
          enabled: quietEnabled,
          startLocal: quietStart,
          endLocal: quietEnd,
        },
        timezone: timezone.trim() || undefined,
      });
      applyThemePreference(updated.theme);
      await queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEYS.me });
      setPrefsFeedback({
        kind: 'ok',
        message: 'Privacy and preferences saved.',
      });
    } catch (error) {
      setPrefsFeedback({
        kind: 'err',
        message:
          error instanceof ApiError
            ? error.message
            : 'Could not save preferences right now.',
      });
    } finally {
      setPrefsSaving(false);
    }
  }

  async function handleSignOut(): Promise<void> {
    setSigningOut(true);
    try {
      await logoutSession();
    } catch {
      // Clear local cache even if session cookie was already invalidated.
    } finally {
      await queryClient.cancelQueries();
      queryClient.clear();
      setSigningOut(false);
      router.push('/auth');
    }
  }

  async function handleDownloadExport(requestId: string): Promise<void> {
    setExportDownloadFeedback(null);
    setDownloadingExportId(requestId);
    try {
      const bundle = await downloadDataExport(requestId);
      const blob = new Blob([JSON.stringify(bundle, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `studyos-export-${requestId}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      await queryClient.invalidateQueries({ queryKey: SAFETY_QUERY_KEYS.myDataRequests });
      setExportDownloadFeedback({
        kind: 'ok',
        message: 'Export JSON downloaded.',
      });
    } catch (error) {
      setExportDownloadFeedback({
        kind: 'err',
        message:
          error instanceof ApiError
            ? error.message
            : 'Could not download your data export right now.',
      });
    } finally {
      setDownloadingExportId(null);
    }
  }

  async function handleSubmitAppeal(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setAppealFeedback(null);
    const trimmedActionId = appealActionRef.trim();
    const trimmedExplanation = appealExplanation.trim();
    if (!trimmedActionId) {
      setAppealFeedback({ kind: 'err', message: 'Enter the moderation action ID to appeal.' });
      return;
    }
    if (trimmedExplanation.length < 10) {
      setAppealFeedback({
        kind: 'err',
        message: 'Explanation must be at least 10 characters.',
      });
      return;
    }
    setAppealSubmitting(true);
    try {
      await submitAppeal({
        actionId: trimmedActionId,
        explanation: trimmedExplanation,
      });
      setAppealActionRef('');
      setAppealExplanation('');
      await queryClient.invalidateQueries({ queryKey: SAFETY_QUERY_KEYS.myAppeals });
      setAppealFeedback({
        kind: 'ok',
        message: 'Appeal submitted for moderator review.',
      });
    } catch (error) {
      setAppealFeedback({
        kind: 'err',
        message:
          error instanceof ApiError
            ? error.message
            : 'Could not submit your appeal right now.',
      });
    } finally {
      setAppealSubmitting(false);
    }
  }

  async function handleConfirmDataRequest(reason?: string): Promise<void> {
    if (!activeDialog) {
      return;
    }
    setRequestError(null);
    setRequestLoading(true);
    try {
      const result = await createDataRequest({
        type: activeDialog,
        confirm: true,
        reason,
      });
      if (activeDialog === 'export') {
        setLastExportRequest(result);
        setActiveDialog(null);
        await queryClient.invalidateQueries({ queryKey: SAFETY_QUERY_KEYS.myDataRequests });
      } else {
        clearSessionCsrfToken();
        await queryClient.cancelQueries();
        queryClient.clear();
        setDeletedRequest(result);
        setActiveDialog(null);
      }
    } catch (error) {
      setRequestError(
        error instanceof ApiError
          ? error.message
          : 'Could not submit your request. Please try again.',
      );
    } finally {
      setRequestLoading(false);
    }
  }

  const isUnauthorized =
    meQuery.error instanceof ApiError && meQuery.error.status === 401;
  const topics = topicsQuery.data?.data ?? [];

  if (deletedRequest) {
    return (
      <AppShell activeNavKey="settings">
        <Card className="mx-auto max-w-xl">
          <CardHeader>
            <div className="flex items-center gap-2 text-ok">
              <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span className="text-[14px] leading-[20px] font-semibold">
                Account deletion requested
              </span>
            </div>
            <CardTitle className="mt-2 text-[24px] leading-[32px]">
              Your account has been disabled
            </CardTitle>
            <CardDescription className="text-[14px] leading-[22px]">
              Your active session has been signed out and your account is now
              queued for deletion.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-[13px] leading-[19px] text-ink-muted">
            <p className="rounded-[var(--radius-sm)] border border-line bg-panel-alt p-3.5 font-code text-[12px] text-ink">
              Request ID: {deletedRequest.id} · State: {deletedRequest.state}
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                href="/"
                className={buttonVariants({ variant: 'primary', size: 'md' })}
              >
                Return to overview
              </Link>
              <Link
                href="/auth"
                className={buttonVariants({ variant: 'secondary', size: 'md' })}
              >
                Sign in page
              </Link>
            </div>
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  return (
    <AppShell
      activeNavKey="settings"
      user={meQuery.data?.user ?? null}
      displayName={meQuery.data?.profile.displayName ?? null}
    >
      {meQuery.isPending && (
        <div
          aria-busy="true"
          aria-label="Loading account settings"
          className="space-y-6"
        >
          <div className="h-9 w-56 animate-pulse rounded bg-panel-alt" />
          <div className="h-64 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
          <div className="h-52 animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
        </div>
      )}

      {isUnauthorized && (
        <AuthRequiredCard
          title="Sign in to open Settings"
          description="Your profile, privacy toggles, and data export or deletion controls require an authenticated session."
        />
      )}

      {meQuery.isError && !isUnauthorized && (
        <ErrorPanel
          title="Could not load Settings"
          message={
            meQuery.error instanceof ApiError
              ? meQuery.error.message
              : 'Unable to fetch your settings right now.'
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
        <div className="max-w-3xl space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
                Settings &amp; privacy
              </h1>
              <p className="mt-1 text-[14px] leading-[20px] text-ink-muted">
                Manage your profile, discovery visibility, StudyBuddy memory
                consent, appearance, and data rights.
              </p>
            </div>
            <ScopePill scope="personal" />
          </div>

          {/* Profile section */}
          <Card>
            <CardHeader>
              <CardTitle className="text-[20px] leading-[28px]">
                Profile details
              </CardTitle>
              <CardDescription>
                Keep your academic profile accurate. Your email and exact
                availability windows are never exposed in public discovery.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSaveProfile} noValidate className="space-y-5">
                <div className="grid gap-4 sm:grid-cols-2">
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
                        if (profileErrors.displayName) {
                          setProfileErrors((prev) => ({
                            ...prev,
                            displayName: undefined,
                          }));
                        }
                      }}
                      aria-invalid={Boolean(profileErrors.displayName)}
                      aria-describedby={
                        profileErrors.displayName ? nameErrorId : undefined
                      }
                      className="mt-1.5 min-h-11 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    />
                    {profileErrors.displayName && (
                      <p
                        id={nameErrorId}
                        role="alert"
                        className="mt-1 text-[12px] leading-[16px] font-medium text-err"
                      >
                        {profileErrors.displayName}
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
                    <input
                      id={timezoneId}
                      type="text"
                      required
                      maxLength={64}
                      value={timezone}
                      onChange={(event) => {
                        setTimezone(event.target.value);
                        if (profileErrors.timezone) {
                          setProfileErrors((prev) => ({
                            ...prev,
                            timezone: undefined,
                          }));
                        }
                      }}
                      aria-invalid={Boolean(profileErrors.timezone)}
                      aria-describedby={
                        profileErrors.timezone ? timezoneErrorId : undefined
                      }
                      className="mt-1.5 min-h-11 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    />
                    {profileErrors.timezone && (
                      <p
                        id={timezoneErrorId}
                        role="alert"
                        className="mt-1 text-[12px] leading-[16px] font-medium text-err"
                      >
                        {profileErrors.timezone}
                      </p>
                    )}
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={uniId}
                      className="block text-[14px] leading-[20px] font-medium text-ink"
                    >
                      Institution or group (optional)
                    </label>
                    <input
                      id={uniId}
                      type="text"
                      maxLength={120}
                      value={universityLabel}
                      onChange={(event) => setUniversityLabel(event.target.value)}
                      className="mt-1.5 min-h-11 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={fieldId}
                      className="block text-[14px] leading-[20px] font-medium text-ink"
                    >
                      Field of study (optional)
                    </label>
                    <input
                      id={fieldId}
                      type="text"
                      maxLength={120}
                      value={fieldOfStudy}
                      onChange={(event) => setFieldOfStudy(event.target.value)}
                      className="mt-1.5 min-h-11 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={levelId}
                      className="block text-[14px] leading-[20px] font-medium text-ink"
                    >
                      Declared level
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
                      Study style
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

                <div>
                  <label
                    htmlFor={languagesId}
                    className="block text-[14px] leading-[20px] font-medium text-ink"
                  >
                    Languages (comma-separated BCP-47 tags)
                  </label>
                  <input
                    id={languagesId}
                    type="text"
                    value={languagesInput}
                    onChange={(event) => {
                      setLanguagesInput(event.target.value);
                      if (profileErrors.languages) {
                        setProfileErrors((prev) => ({
                          ...prev,
                          languages: undefined,
                        }));
                      }
                    }}
                    aria-invalid={Boolean(profileErrors.languages)}
                    aria-describedby={
                      profileErrors.languages ? languagesErrorId : undefined
                    }
                    className="mt-1.5 min-h-11 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  />
                  {profileErrors.languages && (
                    <p
                      id={languagesErrorId}
                      role="alert"
                      className="mt-1 text-[12px] leading-[16px] font-medium text-err"
                    >
                      {profileErrors.languages}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor={bioId}
                    className="block text-[14px] leading-[20px] font-medium text-ink"
                  >
                    Short academic bio (optional)
                  </label>
                  <textarea
                    id={bioId}
                    rows={3}
                    maxLength={500}
                    value={bio}
                    onChange={(event) => setBio(event.target.value)}
                    className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  />
                </div>

                {topics.length > 0 && (
                  <fieldset>
                    <legend className="text-[14px] leading-[20px] font-medium text-ink">
                      Study topics ({topicIds.length} / 30)
                    </legend>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {topics.map((topic) => {
                        const selected = topicIds.includes(topic.id);
                        return (
                          <button
                            key={topic.id}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => toggleTopic(topic.id)}
                            className={cn(
                              'inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] leading-[16px] font-medium transition-colors duration-[var(--duration-fast)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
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
                  </fieldset>
                )}

                {profileFeedback && (
                  <p
                    role={profileFeedback.kind === 'err' ? 'alert' : 'status'}
                    className={cn(
                      'rounded-[var(--radius-sm)] border px-3.5 py-2.5 text-[14px] leading-[20px]',
                      profileFeedback.kind === 'ok'
                        ? 'border-ok/40 bg-panel-alt text-ok'
                        : 'border-err/50 bg-panel-alt text-err',
                    )}
                  >
                    {profileFeedback.message}
                  </p>
                )}

                <div>
                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    loading={profileSaving}
                  >
                    Save profile
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {/* Privacy, Memory, Theme & Notifications */}
          <Card>
            <CardHeader>
              <CardTitle className="text-[20px] leading-[28px]">
                Privacy, memory &amp; appearance
              </CardTitle>
              <CardDescription>
                Control who can find you, whether StudyBuddy can retain study
                context, and how StudyOS looks and notifies you.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={handleSavePreferences}
                noValidate
                className="space-y-5"
              >
                <div className="space-y-3 rounded-[var(--radius-sm)] border border-line bg-panel-alt p-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <label
                        htmlFor={discoverableId}
                        className="text-[14px] leading-[20px] font-semibold text-ink"
                      >
                        Discoverable in partner matching
                      </label>
                      <p
                        id={discoverableDescId}
                        className="mt-1 text-[13px] leading-[19px] text-ink-muted"
                      >
                        When off (default), your profile stays completely
                        private. When on, only display name, topics, study
                        style, bio, and goals marked discoverable appear in the
                        public projection—never your email, exact schedule, or
                        birth date.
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
                          ? 'Profile discovery enabled'
                          : 'Profile discovery disabled'}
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

                  <div className="border-t border-line pt-3">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <label
                          htmlFor={memoryId}
                          className="text-[14px] leading-[20px] font-semibold text-ink"
                        >
                          StudyBuddy memory consent
                        </label>
                        <p
                          id={memoryDescId}
                          className="mt-1 text-[13px] leading-[19px] text-ink-muted"
                        >
                          Off by default. Turning on memory consent lets
                          StudyBuddy retain inspectable study context you can
                          view, edit, or clear at any time. It never acts
                          silently or messages other learners.
                        </p>
                      </div>
                      <button
                        id={memoryId}
                        type="button"
                        role="switch"
                        aria-checked={memoryConsent}
                        aria-describedby={memoryDescId}
                        onClick={() => setMemoryConsent((prev) => !prev)}
                        className={cn(
                          'relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-[var(--duration-fast)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                          memoryConsent
                            ? 'border-accent bg-accent'
                            : 'border-line bg-canvas',
                        )}
                      >
                        <span className="sr-only">
                          {memoryConsent
                            ? 'StudyBuddy memory consent enabled'
                            : 'StudyBuddy memory consent disabled'}
                        </span>
                        <span
                          aria-hidden="true"
                          className={cn(
                            'inline-block h-5 w-5 rounded-full transition-transform duration-[var(--duration-fast)]',
                            memoryConsent
                              ? 'translate-x-6 bg-on-accent'
                              : 'translate-x-1 bg-ink-muted',
                          )}
                        />
                      </button>
                    </div>
                  </div>
                </div>

                <fieldset>
                  <legend className="text-[14px] leading-[20px] font-semibold text-ink">
                    Appearance theme
                  </legend>
                  <p className="mt-1 text-[12px] leading-[16px] text-ink-muted">
                    Previews immediately. Click Save preferences below to store
                    this setting on your account.
                  </p>
                  <div className="mt-2.5 grid gap-2.5 sm:grid-cols-3">
                    {THEME_OPTIONS.map((option) => {
                      const active = theme === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            setTheme(option.value);
                            applyThemePreference(option.value);
                          }}
                          className={cn(
                            'rounded-[var(--radius-sm)] border p-3 text-left transition-colors duration-[var(--duration-fast)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                            active
                              ? 'border-accent bg-panel-alt text-ink'
                              : 'border-line bg-canvas text-ink-muted hover:bg-panel-alt hover:text-ink',
                          )}
                        >
                          <p className="text-[14px] leading-[20px] font-medium text-ink">
                            {option.label}
                          </p>
                          <p className="mt-0.5 text-[12px] leading-[16px] text-ink-muted">
                            {option.description}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                <fieldset className="space-y-2.5">
                  <legend className="text-[14px] leading-[20px] font-semibold text-ink">
                    Notifications (opt-in preferences)
                  </legend>
                  {(Object.keys(NOTIFICATION_LABELS) as KnownNotificationKey[]).map(
                    (key) => (
                      <label
                        key={key}
                        className="flex min-h-[28px] cursor-pointer items-center gap-3 text-[14px] leading-[20px] text-ink"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(notificationJson[key])}
                          onChange={(event) =>
                            setNotificationJson((prev) => ({
                              ...prev,
                              [key]: event.target.checked,
                            }))
                          }
                          className="h-4 w-4 shrink-0 rounded border-line accent-[var(--color-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        />
                        <span>{NOTIFICATION_LABELS[key]}</span>
                      </label>
                    ),
                  )}
                </fieldset>

                <fieldset className="rounded-[var(--radius-sm)] border border-line bg-panel-alt p-4">
                  <legend className="px-1 text-[14px] leading-[20px] font-semibold text-ink">
                    Quiet hours
                  </legend>
                  <label className="flex min-h-[28px] cursor-pointer items-center gap-3 text-[14px] leading-[20px] text-ink">
                    <input
                      type="checkbox"
                      checked={quietEnabled}
                      onChange={(event) => setQuietEnabled(event.target.checked)}
                      className="h-4 w-4 shrink-0 rounded border-line accent-[var(--color-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    />
                    <span>Pause non-urgent notifications during quiet hours</span>
                  </label>
                  {quietEnabled && (
                    <div className="mt-3 grid gap-4 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor={quietStartId}
                          className="block text-[13px] leading-[18px] font-medium text-ink"
                        >
                          Start (local time)
                        </label>
                        <input
                          id={quietStartId}
                          type="time"
                          value={quietStart}
                          onChange={(event) => setQuietStart(event.target.value)}
                          className="mt-1 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={quietEndId}
                          className="block text-[13px] leading-[18px] font-medium text-ink"
                        >
                          End (local time)
                        </label>
                        <input
                          id={quietEndId}
                          type="time"
                          value={quietEnd}
                          onChange={(event) => setQuietEnd(event.target.value)}
                          className="mt-1 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        />
                      </div>
                    </div>
                  )}
                </fieldset>

                {prefsFeedback && (
                  <p
                    role={prefsFeedback.kind === 'err' ? 'alert' : 'status'}
                    className={cn(
                      'rounded-[var(--radius-sm)] border px-3.5 py-2.5 text-[14px] leading-[20px]',
                      prefsFeedback.kind === 'ok'
                        ? 'border-ok/40 bg-panel-alt text-ok'
                        : 'border-err/50 bg-panel-alt text-err',
                    )}
                  >
                    {prefsFeedback.message}
                  </p>
                )}

                <div>
                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    loading={prefsSaving}
                  >
                    Save preferences
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {/* Account & session */}
          <Card>
            <CardHeader>
              <CardTitle className="text-[20px] leading-[28px]">
                Account &amp; session
              </CardTitle>
              <CardDescription>
                Current identity status and accepted Terms version.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <dl className="grid gap-3 text-[14px] leading-[20px] sm:grid-cols-2">
                <div>
                  <dt className="text-[12px] leading-[16px] text-ink-muted">
                    Email
                  </dt>
                  <dd className="mt-0.5 font-medium text-ink">
                    {meQuery.data.user.email ?? 'Not provided'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[12px] leading-[16px] text-ink-muted">
                    Account status
                  </dt>
                  <dd className="mt-0.5 font-medium capitalize text-ink">
                    {meQuery.data.user.status}
                  </dd>
                </div>
                <div>
                  <dt className="text-[12px] leading-[16px] text-ink-muted">
                    Terms version accepted
                  </dt>
                  <dd className="mt-0.5 font-code text-[12px] text-ink">
                    {meQuery.data.user.termsVersion}
                  </dd>
                </div>
                <div>
                  <dt className="text-[12px] leading-[16px] text-ink-muted">
                    Role
                  </dt>
                  <dd className="mt-0.5 font-medium capitalize text-ink">
                    {meQuery.data.user.role}
                  </dd>
                </div>
              </dl>

              <div className="border-t border-line pt-4">
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  loading={signingOut}
                  onClick={() => {
                    void handleSignOut();
                  }}
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  <span>Sign out</span>
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Moderation Appeals */}
          <Card>
            <CardHeader>
              <CardTitle className="text-[20px] leading-[28px]">
                My appeals
              </CardTitle>
              <CardDescription>
                Review submitted moderation appeals or contest a moderation
                action using its action ID.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {myAppealsQuery.isLoading ? (
                <p className="text-[14px] text-ink-muted">Loading appeals...</p>
              ) : myAppealsQuery.isError ? (
                <ErrorPanel
                  title="Could not load appeals"
                  message={
                    myAppealsQuery.error instanceof ApiError
                      ? myAppealsQuery.error.message
                      : 'Unable to fetch your appeals right now.'
                  }
                  onRetry={() => {
                    void myAppealsQuery.refetch();
                  }}
                />
              ) : (myAppealsQuery.data?.data ?? []).length === 0 ? (
                <p className="rounded-[var(--radius-sm)] border border-dashed border-line bg-canvas p-3.5 text-[13px] text-ink-muted">
                  You have not submitted any moderation appeals.
                </p>
              ) : (
                <ul className="space-y-3" aria-label="My moderation appeals">
                  {(myAppealsQuery.data?.data ?? []).map((appeal) => (
                    <li
                      key={appeal.id}
                      className="space-y-1.5 rounded-[var(--radius-sm)] border border-line bg-panel-alt/50 p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-code text-[12px] text-ink-muted">
                          Action: {appeal.actionId}
                        </span>
                        <span className="rounded-full border border-line bg-panel px-2.5 py-0.5 text-[12px] capitalize text-ink">
                          {appeal.state}
                        </span>
                      </div>
                      <p className="text-[14px] text-ink">{appeal.explanation}</p>
                      {appeal.resolution && (
                        <p className="text-[13px] text-ink-muted">
                          Resolution: {appeal.resolution}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              <form
                onSubmit={(event) => {
                  void handleSubmitAppeal(event);
                }}
                noValidate
                className="space-y-3 border-t border-line pt-4"
              >
                <p className="text-[14px] font-semibold text-ink">
                  Submit an appeal
                </p>
                <div>
                  <label
                    htmlFor={appealActionId}
                    className="block text-[13px] font-medium text-ink"
                  >
                    Moderation action ID
                  </label>
                  <input
                    id={appealActionId}
                    type="text"
                    value={appealActionRef}
                    onChange={(event) => setAppealActionRef(event.target.value)}
                    placeholder="UUID of the moderation action"
                    className="mt-1 min-h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 font-code text-[13px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  />
                </div>
                <div>
                  <label
                    htmlFor={appealExplanationId}
                    className="block text-[13px] font-medium text-ink"
                  >
                    Explanation (min 10 characters)
                  </label>
                  <textarea
                    id={appealExplanationId}
                    rows={3}
                    maxLength={2000}
                    value={appealExplanation}
                    onChange={(event) => setAppealExplanation(event.target.value)}
                    placeholder="Explain clearly why this action should be reviewed."
                    className="mt-1 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  />
                </div>
                {appealFeedback && (
                  <p
                    role={appealFeedback.kind === 'err' ? 'alert' : 'status'}
                    className={cn(
                      'rounded-[var(--radius-sm)] border px-3.5 py-2.5 text-[13px]',
                      appealFeedback.kind === 'ok'
                        ? 'border-ok/40 bg-panel-alt text-ok'
                        : 'border-err/50 bg-panel-alt text-err',
                    )}
                  >
                    {appealFeedback.message}
                  </p>
                )}
                <Button type="submit" variant="secondary" size="sm" loading={appealSubmitting}>
                  Submit appeal
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* Data requests & destructive controls */}
          <Card className="border-err/40">
            <CardHeader>
              <div className="flex items-center gap-2 text-err">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="text-[12px] leading-[16px] font-semibold uppercase tracking-wide">
                  Data export &amp; account deletion
                </span>
              </div>
              <CardTitle className="mt-1 text-[20px] leading-[28px]">
                Your data rights
              </CardTitle>
              <CardDescription>
                Both requests require explicit confirmation. Account deletion
                immediately disables your account and ends active sessions.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {lastExportRequest && (
                <div
                  role="status"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] border border-ok/40 bg-panel-alt p-3.5 text-[13px] leading-[19px] text-ok"
                >
                  <span>
                    Data export requested (ID:{' '}
                    <span className="font-code">{lastExportRequest.id}</span> ·
                    state: <span className="font-code">{lastExportRequest.state}</span>
                    ).
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={downloadingExportId === lastExportRequest.id}
                    onClick={() => {
                      void handleDownloadExport(lastExportRequest.id);
                    }}
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>Download Export JSON</span>
                  </Button>
                </div>
              )}

              {exportDownloadFeedback && (
                <p
                  role={exportDownloadFeedback.kind === 'err' ? 'alert' : 'status'}
                  className={cn(
                    'rounded-[var(--radius-sm)] border px-3.5 py-2.5 text-[13px]',
                    exportDownloadFeedback.kind === 'ok'
                      ? 'border-ok/40 bg-panel-alt text-ok'
                      : 'border-err/50 bg-panel-alt text-err',
                  )}
                >
                  {exportDownloadFeedback.message}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  onClick={() => {
                    setRequestError(null);
                    setActiveDialog('export');
                  }}
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Request data export</span>
                </Button>

                <Button
                  type="button"
                  variant="destructive"
                  size="md"
                  onClick={() => {
                    setRequestError(null);
                    setActiveDialog('delete');
                  }}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  <span>Delete account</span>
                </Button>
              </div>

              <div className="border-t border-line pt-4">
                <p className="mb-2 text-[13px] font-semibold text-ink">
                  Recent data requests
                </p>
                {dataRequestsQuery.isLoading ? (
                  <p className="text-[13px] text-ink-muted">Loading requests...</p>
                ) : dataRequestsQuery.isError ? (
                  <ErrorPanel
                    title="Could not load data requests"
                    message={
                      dataRequestsQuery.error instanceof ApiError
                        ? dataRequestsQuery.error.message
                        : 'Unable to load your data request history.'
                    }
                    onRetry={() => {
                      void dataRequestsQuery.refetch();
                    }}
                  />
                ) : (dataRequestsQuery.data?.data ?? []).length === 0 ? (
                  <p className="text-[13px] text-ink-muted">
                    No export or deletion requests submitted yet.
                  </p>
                ) : (
                  <ul className="space-y-2.5" aria-label="My data requests">
                    {(dataRequestsQuery.data?.data ?? []).map((req) => (
                      <li
                        key={req.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-line bg-panel-alt/50 px-3.5 py-2.5 text-[13px]"
                      >
                        <div className="space-y-0.5">
                          <p className="font-medium capitalize text-ink">
                            {req.type} request ·{' '}
                            <span className="font-code text-[12px] text-ink-muted">
                              {req.state}
                            </span>
                          </p>
                          <p className="font-code text-[11px] text-ink-muted">
                            {req.id}
                          </p>
                        </div>
                        {req.type === 'export' && (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            loading={downloadingExportId === req.id}
                            onClick={() => {
                              void handleDownloadExport(req.id);
                            }}
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Download Export JSON</span>
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </CardContent>
          </Card>

          <ConfirmDialog
            open={activeDialog === 'export'}
            title="Request a data export?"
            description="We will queue a portable export of your StudyOS profile, preferences, and goals. Processing is tracked through the returned request ID."
            confirmCheckboxLabel="I confirm I want to request an export of my account data."
            confirmButtonLabel="Submit export request"
            reasonHelperText="Optional note explaining what you need exported."
            loading={requestLoading}
            errorMessage={requestError}
            onClose={() => {
              if (!requestLoading) {
                setActiveDialog(null);
              }
            }}
            onConfirm={(reason) => {
              void handleConfirmDataRequest(reason);
            }}
          />

          <ConfirmDialog
            open={activeDialog === 'delete'}
            title="Delete your StudyOS account?"
            description="Submitting this request immediately disables your account and ends your active sessions, then queues account data for deletion. This action cannot be undone from the web app."
            confirmCheckboxLabel="I understand deleting my account immediately disables access and signs me out."
            confirmButtonLabel="Delete account"
            reasonHelperText="Optional feedback on why you are deleting your account."
            destructive
            loading={requestLoading}
            errorMessage={requestError}
            onClose={() => {
              if (!requestLoading) {
                setActiveDialog(null);
              }
            }}
            onConfirm={(reason) => {
              void handleConfirmDataRequest(reason);
            }}
          />
        </div>
      )}
    </AppShell>
  );
}
