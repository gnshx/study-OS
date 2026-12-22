import {
  AuthBootstrapRequestSchema,
  AuthBootstrapResponseSchema,
  DataRequestCreateSchema,
  DataRequestSchema,
  GoalSchema,
  GoalTypeSchema,
  GoalVisibilitySchema,
  LocalTimeSchema,
  PreferencesUpdateSchema,
  ProfileSchema,
  ProfileUpdateSchema,
  SessionUserSchema,
  ThemeSchema,
  UuidSchema,
  type AuthBootstrapRequest,
  type AuthBootstrapResponse,
  type DataRequest,
  type DataRequestCreate,
  type Goal,
  type GoalType,
  type GoalVisibility,
  type PreferencesUpdate,
  type ProfileUpdate,
  type Theme,
} from '@studyos/contracts';
import { z } from 'zod';
import { apiFetch, registerUnauthorizedHandler } from './api-client';

export const CURRENT_TERMS_VERSION = '2026-12-19';
export const THEME_STORAGE_KEY = 'studyos-theme';

export const SESSION_QUERY_KEYS = {
  authMode: ['auth-mode'] as const,
  me: ['me'] as const,
  topics: ['topics'] as const,
};

export const AuthModeSchema = z.object({
  authMode: z.enum(['dev_fixture', 'oidc']),
});
export type AuthModeResponse = z.infer<typeof AuthModeSchema>;

export const DevTokenRequestSchema = z
  .object({
    email: z.string().trim().email('Enter a valid email address'),
    displayName: z.string().trim().min(1).max(80).optional(),
  })
  .strict();
export type DevTokenRequest = z.infer<typeof DevTokenRequestSchema>;

export const DevTokenResponseSchema = z.object({
  identityToken: z.string().min(1),
  expiresInSeconds: z.number().int().positive(),
});
export type DevTokenResponse = z.infer<typeof DevTokenResponseSchema>;

export const OidcStartResponseSchema = z.object({
  authorizationUrl: z
    .string()
    .url()
    .refine(
      (raw) => {
        const parsed = new URL(raw);
        return (
          (parsed.protocol === 'https:' ||
            (process.env.NODE_ENV !== 'production' && parsed.protocol === 'http:')) &&
          parsed.username === '' &&
          parsed.password === ''
        );
      },
      { message: 'OIDC authorization URL must use HTTPS without embedded credentials' },
    ),
  state: z.string().min(1).max(256),
  codeChallengeMethod: z.literal('S256'),
});
export type OidcStartResponse = z.infer<typeof OidcStartResponseSchema>;

export const OidcExchangeRequestSchema = z
  .object({
    code: z.string().trim().min(1).max(2048),
    state: z.string().trim().min(1).max(256),
    adultAttested: z.literal(true, {
      errorMap: () => ({ message: 'Adult (18+) attestation is required' }),
    }),
    termsAccepted: z.literal(true, {
      errorMap: () => ({ message: 'Terms acceptance is required' }),
    }),
    termsVersion: z.string().trim().min(1).max(64),
  })
  .strict();
export type OidcExchangeRequest = z.infer<typeof OidcExchangeRequestSchema>;

export const LogoutResponseSchema = z.object({
  ok: z.literal(true),
});
export type LogoutResponse = z.infer<typeof LogoutResponseSchema>;

export const TopicItemSchema = z.object({
  id: UuidSchema,
  slug: z.string().min(1),
  label: z.string().min(1),
  discipline: z.string().min(1),
  parentId: UuidSchema.nullable(),
});
export type TopicItem = z.infer<typeof TopicItemSchema>;

export const TopicsListSchema = z.object({
  data: z.array(TopicItemSchema),
});
export type TopicsListResponse = z.infer<typeof TopicsListSchema>;

export const QuietHoursSchema = z.object({
  enabled: z.boolean(),
  startLocal: LocalTimeSchema,
  endLocal: LocalTimeSchema,
});
export type QuietHours = z.infer<typeof QuietHoursSchema>;

const RawQuietHoursSchema = z.union([
  QuietHoursSchema,
  z.object({}).strict(),
  z.null(),
]);

function normalizeQuietHours(
  value: z.infer<typeof RawQuietHoursSchema>,
): QuietHours | null {
  if (value !== null && 'enabled' in value) {
    return value;
  }
  return null;
}

export const UserPreferencesSchema = z.object({
  notificationJson: z.record(z.string(), z.boolean()),
  quietHoursJson: QuietHoursSchema.nullable(),
  theme: ThemeSchema,
  memoryConsent: z.boolean(),
  timezone: z.string().min(1).max(64),
});
export type UserPreferences = z.infer<typeof UserPreferencesSchema>;

const RawUserPreferencesSchema = z.object({
  notificationJson: z.record(z.string(), z.boolean()),
  quietHoursJson: RawQuietHoursSchema,
  theme: ThemeSchema,
  memoryConsent: z.boolean(),
  timezone: z.string().min(1).max(64),
});

const RawPreferencesResponseSchema = RawUserPreferencesSchema.extend({
  discoverable: z.boolean(),
});

export const PreferencesResponseSchema = RawPreferencesResponseSchema.transform(
  (raw) => ({
    ...raw,
    quietHoursJson: normalizeQuietHours(raw.quietHoursJson),
  }),
);
export type PreferencesResponse = z.infer<typeof PreferencesResponseSchema>;

const RawMeResponseSchema = z.object({
  user: SessionUserSchema,
  profile: ProfileSchema,
  preferences: RawUserPreferencesSchema,
});

export const MeResponseSchema = RawMeResponseSchema.transform((raw) => ({
  user: raw.user,
  profile: raw.profile,
  preferences: {
    ...raw.preferences,
    quietHoursJson: normalizeQuietHours(raw.preferences.quietHoursJson),
  },
}));
export type MeResponse = z.infer<typeof MeResponseSchema>;

function normalizeMeResponse(
  raw: z.infer<typeof RawMeResponseSchema>,
): MeResponse {
  return {
    user: raw.user,
    profile: raw.profile,
    preferences: {
      ...raw.preferences,
      quietHoursJson: normalizeQuietHours(raw.preferences.quietHoursJson),
    },
  };
}

function normalizePreferencesResponse(
  raw: z.infer<typeof RawPreferencesResponseSchema>,
): PreferencesResponse {
  return {
    ...raw,
    quietHoursJson: normalizeQuietHours(raw.quietHoursJson),
  };
}

export const GoalCreateInputSchema = z
  .object({
    goalType: GoalTypeSchema,
    title: z.string().trim().min(1, 'Goal title is required').max(160),
    intent: z.string().trim().max(400).optional(),
    visibility: GoalVisibilitySchema.optional(),
  })
  .strict();
export type GoalCreateInput = z.infer<typeof GoalCreateInputSchema>;

export const DeleteGoalResponseSchema = z.union([
  z.object({ ok: z.boolean() }),
  z.undefined(),
]);
export type DeleteGoalResponse = z.infer<typeof DeleteGoalResponseSchema>;

// Keep the latest CSRF token strictly in memory so session tokens are never
// persisted in Web Storage. `studyos_session` remains an HttpOnly cookie.
let inMemoryCsrfToken: string | undefined;

export function setSessionCsrfToken(token: string | undefined): void {
  const normalized = token?.trim();
  inMemoryCsrfToken = normalized && normalized.length > 0 ? normalized : undefined;
}

export function getSessionCsrfToken(): string | undefined {
  return inMemoryCsrfToken;
}

export function clearSessionCsrfToken(): void {
  inMemoryCsrfToken = undefined;
}

registerUnauthorizedHandler(clearSessionCsrfToken);

function resolveCsrfToken(explicit?: string): string | undefined {
  return explicit ?? inMemoryCsrfToken;
}

export async function getAuthMode(signal?: AbortSignal): Promise<AuthModeResponse> {
  return apiFetch('/api/v1/auth/mode', {
    schema: AuthModeSchema,
    signal,
  });
}

export async function requestDevToken(
  input: DevTokenRequest,
  signal?: AbortSignal,
): Promise<DevTokenResponse> {
  const validated = DevTokenRequestSchema.parse(input);
  return apiFetch('/api/v1/auth/dev-token', {
    method: 'POST',
    body: validated,
    schema: DevTokenResponseSchema,
    signal,
  });
}

export async function startOidcAuth(
  platform: 'web' | 'mobile' = 'web',
  signal?: AbortSignal,
): Promise<OidcStartResponse> {
  return apiFetch(
    `/api/v1/auth/oidc/start?platform=${encodeURIComponent(platform)}`,
    {
      schema: OidcStartResponseSchema,
      signal,
    },
  );
}

export async function exchangeOidcCode(
  input: OidcExchangeRequest,
  signal?: AbortSignal,
): Promise<AuthBootstrapResponse> {
  const validated = OidcExchangeRequestSchema.parse(input);
  const response = await apiFetch('/api/v1/auth/oidc/exchange', {
    method: 'POST',
    body: validated,
    schema: AuthBootstrapResponseSchema,
    signal,
  });
  if (response.csrfToken) {
    setSessionCsrfToken(response.csrfToken);
  }
  return response;
}

export async function bootstrapSession(
  input: AuthBootstrapRequest,
  signal?: AbortSignal,
): Promise<AuthBootstrapResponse> {
  const validated = AuthBootstrapRequestSchema.parse(input);
  const response = await apiFetch('/api/v1/auth/bootstrap', {
    method: 'POST',
    body: validated,
    schema: AuthBootstrapResponseSchema,
    signal,
  });
  if (response.csrfToken) {
    setSessionCsrfToken(response.csrfToken);
  }
  return response;
}

export async function logoutSession(
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<LogoutResponse> {
  try {
    return await apiFetch('/api/v1/auth/logout', {
      method: 'POST',
      csrfToken: resolveCsrfToken(csrfToken),
      schema: LogoutResponseSchema,
      signal,
    });
  } finally {
    clearSessionCsrfToken();
  }
}

export async function getTopics(signal?: AbortSignal): Promise<TopicsListResponse> {
  return apiFetch('/api/v1/topics', {
    schema: TopicsListSchema,
    signal,
  });
}

export async function getMe(signal?: AbortSignal): Promise<MeResponse> {
  const raw = await apiFetch('/api/v1/me', {
    schema: RawMeResponseSchema,
    signal,
  });
  return normalizeMeResponse(raw);
}

export async function updateProfile(
  input: ProfileUpdate,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<MeResponse> {
  const validated = ProfileUpdateSchema.parse(input);
  const raw = await apiFetch('/api/v1/me/profile', {
    method: 'PATCH',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: RawMeResponseSchema,
    signal,
  });
  return normalizeMeResponse(raw);
}

export async function updatePreferences(
  input: PreferencesUpdate,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<PreferencesResponse> {
  const validated = PreferencesUpdateSchema.parse(input);
  const raw = await apiFetch('/api/v1/me/preferences', {
    method: 'PATCH',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: RawPreferencesResponseSchema,
    signal,
  });
  return normalizePreferencesResponse(raw);
}

export async function createGoal(
  input: GoalCreateInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<Goal> {
  const validated = GoalCreateInputSchema.parse(input);
  return apiFetch('/api/v1/me/goals', {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: GoalSchema,
    signal,
  });
}

export async function deleteGoal(
  goalId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<DeleteGoalResponse> {
  const validId = UuidSchema.parse(goalId);
  return apiFetch(`/api/v1/me/goals/${encodeURIComponent(validId)}`, {
    method: 'DELETE',
    csrfToken: resolveCsrfToken(csrfToken),
    schema: DeleteGoalResponseSchema,
    signal,
  });
}

export async function createDataRequest(
  input: DataRequestCreate,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<DataRequest> {
  const validated = DataRequestCreateSchema.parse(input);
  return apiFetch('/api/v1/me/data-requests', {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: DataRequestSchema,
    signal,
  });
}

export function getInitials(displayName: string): string {
  const parts = displayName
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);
  if (parts.length === 0) {
    return 'SO';
  }
  const first = parts[0]?.[0] ?? '';
  const second = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : (parts[0]?.[1] ?? '');
  return `${first}${second}`.toUpperCase();
}

export function detectBrowserTimezone(): string {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return resolved && resolved.trim().length > 0 ? resolved : 'UTC';
  } catch {
    return 'UTC';
  }
}

export function applyThemePreference(theme: Theme): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return;
  }
  const prefersDark =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolvedDark = theme === 'dark' || (theme === 'system' && prefersDark);
  const root = document.documentElement;
  root.setAttribute('data-theme', resolvedDark ? 'dark' : 'light');
  if (resolvedDark) {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  try {
    if (theme === 'system') {
      window.localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    }
  } catch {
    // Ignore storage access errors in restricted browsing contexts.
  }
}

export const GOAL_TYPE_LABELS: Record<GoalType, string> = {
  exam_prep: 'Exam prep',
  coursework: 'Coursework',
  skill_building: 'Skill building',
  research: 'Research',
  project: 'Project',
  other: 'Other',
};

export const GOAL_VISIBILITY_LABELS: Record<GoalVisibility, string> = {
  private: 'Only me',
  discoverable: 'Discoverable',
};

export const DECLARED_LEVEL_LABELS = {
  beginner: 'Beginner',
  intermediate: 'Intermediate',
  advanced: 'Advanced',
  research: 'Research',
} as const;

export const STUDY_STYLE_LABELS = {
  quiet_focus: 'Quiet focus',
  structured_checkins: 'Structured check-ins',
  collaborative_discussion: 'Collaborative discussion',
  flexible: 'Flexible',
} as const;

export const WEEKDAY_LABELS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export interface RoadmapModuleMeta {
  key: 'discover' | 'spaces' | 'missions' | 'library' | 'planner' | 'buddy';
  title: string;
  epic: string;
  ticket: string;
  summary: string;
  details: string;
}

export const ROADMAP_MODULES: Record<RoadmapModuleMeta['key'], RoadmapModuleMeta> = {
  discover: {
    key: 'discover',
    title: 'Discover',
    epic: 'EPIC-03',
    ticket: 'MATCH-01 / MATCH-02',
    summary: 'Opt-in academic study partner discovery with explained match reasons.',
    details:
      'Partner matching is scheduled for EPIC-03. Profiles remain private by default until you explicitly opt in from Settings, and public projections never include email addresses, exact schedules, or birth dates.',
  },
  spaces: {
    key: 'spaces',
    title: 'Spaces',
    epic: 'EPIC-04',
    ticket: 'SPACE-01 / SPACE-02 / CHAT-01',
    summary: 'Moderated study groups with dedicated channels and explicit sharing boundaries.',
    details:
      'Collaborative spaces and channel messaging land in EPIC-04. Every shared resource will remain separate from your private library unless you confirm a share action.',
  },
  missions: {
    key: 'missions',
    title: 'Missions & FocusOS',
    epic: 'EPIC-02',
    ticket: 'MIS-01 / FOCUS-02',
    summary: 'Structured Learning Missions linked to milestones, tasks, and server-timed focus sessions.',
    details:
      'Mission catalogs and the distraction-quiet FocusOS timer arrive in EPIC-02. Personal goals you add on Home today will be ready to organize into Learning Missions.',
  },
  library: {
    key: 'library',
    title: 'Library & Knowledge Q&A',
    epic: 'EPIC-06 / EPIC-07',
    ticket: 'LIB-01 / LIB-02 / AI-01',
    summary: 'Private-by-default document storage, PDF reader, and citation-grounded Q&A.',
    details:
      'Document uploads, processing status, and source-grounded Q&A with explicit abstention are planned for EPIC-06 and EPIC-07.',
  },
  planner: {
    key: 'planner',
    title: 'Planner',
    epic: 'EPIC-02',
    ticket: 'PLAN-01',
    summary: 'Day and week agenda view synced to your timezone with DST-safe scheduling.',
    details:
      'The agenda and session scheduling view lands alongside Missions in EPIC-02. Your preferred timezone is already saved in your profile.',
  },
  buddy: {
    key: 'buddy',
    title: 'StudyBuddy',
    epic: 'EPIC-08',
    ticket: 'AI-02',
    summary: 'Context-aware study guidance that explains every proposal and asks before applying.',
    details:
      'StudyBuddy launches in EPIC-08. Your memory consent preference in Settings is off by default and will govern whether Buddy remembers study context.',
  },
};
