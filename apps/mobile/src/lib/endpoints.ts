import { apiRequest } from './api-client';

export const DEFAULT_TERMS_VERSION = '2026-12-01';

// ── Auth ──────────────────────────────────────────────────────────────────────

export type AuthMode = 'dev_fixture' | 'oidc';

export interface AuthModeResponse {
  authMode: AuthMode;
}

export interface DevTokenRequest {
  email: string;
  displayName?: string;
}

export interface DevTokenResponse {
  identityToken: string;
  expiresInSeconds: number;
}

export interface AuthBootstrapRequest {
  identityToken?: string;
  adultAttested: true;
  termsVersion: string;
}

export interface SessionUser {
  id: string;
  email: string | null;
  emailVerified: boolean;
  status: 'active' | 'suspended' | 'deleting' | 'deleted';
  role: 'user' | 'moderator' | 'admin';
  onboardingComplete: boolean;
  adultAttestedAt: string;
  termsVersion: string;
  termsAcceptedAt: string;
  createdAt: string;
}

export interface AuthBootstrapResponse {
  user: SessionUser;
  onboardingRequired: boolean;
  csrfToken?: string;
}

export interface OidcStartResponse {
  authorizationUrl: string;
  state: string;
  codeChallengeMethod: 'S256';
}

export interface OidcExchangeRequest {
  code: string;
  state: string;
  adultAttested: true;
  termsAccepted: true;
  termsVersion: string;
}

// ── Profile / Me ──────────────────────────────────────────────────────────────

export interface GoalItem {
  id: string;
  userId: string;
  goalType: 'exam_prep' | 'coursework' | 'skill_building' | 'research' | 'project' | 'other';
  title: string;
  intent: string;
  active: boolean;
  visibility: 'private' | 'discoverable';
  createdAt: string;
  updatedAt: string;
}

export interface Profile {
  userId: string;
  displayName: string;
  avatarResourceId: string | null;
  universityLabel: string | null;
  fieldOfStudy: string | null;
  declaredLevel: 'beginner' | 'intermediate' | 'advanced' | 'research' | null;
  bio: string;
  timezone: string;
  style: 'quiet_focus' | 'structured_checkins' | 'collaborative_discussion' | 'flexible';
  discoverable: boolean;
  topicIds: string[];
  languages: string[];
  goals: GoalItem[];
  createdAt: string;
  updatedAt: string;
}

export interface PreferencesResponse {
  notificationJson: Record<string, boolean>;
  quietHoursJson: { enabled: boolean; startLocal: string; endLocal: string } | null;
  theme: 'light' | 'dark' | 'system';
  memoryConsent: boolean;
  timezone: string;
}

export interface MeResponse {
  user: SessionUser;
  profile: Profile;
  preferences: PreferencesResponse;
}

// ── Discover ──────────────────────────────────────────────────────────────────

export interface DiscoverableGoal {
  goalType: 'exam_prep' | 'coursework' | 'skill_building' | 'research' | 'project' | 'other';
  title: string;
  intent: string;
}

export interface PublicProfileProjection {
  userId: string;
  displayName: string;
  avatarResourceId: string | null;
  universityLabel: string | null;
  fieldOfStudy: string | null;
  declaredLevel: 'beginner' | 'intermediate' | 'advanced' | 'research' | null;
  bio: string;
  style: 'quiet_focus' | 'structured_checkins' | 'collaborative_discussion' | 'flexible';
  topicIds: string[];
  languages: string[];
  discoverableGoals: DiscoverableGoal[];
  matchReasons?: string[];
  hasScheduleOverlap?: boolean;
}

export interface DiscoverResponse {
  data: PublicProfileProjection[];
  nextCursor: string | null;
}

// ── Missions ──────────────────────────────────────────────────────────────────

export interface MissionSummary {
  id: string;
  scope: 'personal' | 'space';
  ownerId: string;
  spaceId: string | null;
  title: string;
  description: string;
  outcome: string;
  status: 'draft' | 'active' | 'completed' | 'archived';
  startAt: string | null;
  dueAt: string | null;
  version: number;
  totalRequiredTasks: number;
  completedRequiredTasks: number;
  createdAt: string;
  updatedAt: string;
}

// ── Focus Sessions ────────────────────────────────────────────────────────────

export type FocusSessionState = 'scheduled' | 'running' | 'paused' | 'completed' | 'cancelled';
export type FocusActionName = 'start' | 'pause' | 'resume' | 'finish' | 'cancel';
export type FocusCompletionSelfReport =
  | 'completed_goal'
  | 'partial_progress'
  | 'blocked'
  | 'ended_early';

export interface FocusSession {
  id: string;
  creatorId: string;
  scope: 'personal' | 'space' | 'mission';
  spaceId: string | null;
  missionId: string | null;
  title: string;
  goal: string;
  state: FocusSessionState;
  plannedStartAt: string;
  durationSeconds: number;
  startedAt: string | null;
  runningSince: string | null;
  accumulatedSeconds: number;
  finishedAt: string | null;
  serverTime: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface FocusParticipantView {
  sessionId: string;
  userId: string;
  completionState: 'joined' | 'left' | 'reflected';
  selfReport: FocusCompletionSelfReport | null;
  reflectionPrivate: string | null;
  joinedAt: string;
  leftAt: string | null;
  updatedAt: string;
}

export interface FocusSessionDetail extends FocusSession {
  participant: FocusParticipantView | null;
  resources: Array<{
    id: string;
    scope: 'personal' | 'space';
    spaceId: string | null;
    title: string;
    kind: 'pdf' | 'link' | 'image';
    lifecycle: string;
    currentVersionId: string | null;
  }>;
}

export interface FocusSessionListResponse {
  data: FocusSession[];
  serverTime: string;
}

export interface FocusSessionCreateInput {
  scope: 'personal' | 'space' | 'mission';
  spaceId?: string | null;
  missionId?: string | null;
  title: string;
  goal?: string;
  durationSeconds: number;
}

// ── Spaces ────────────────────────────────────────────────────────────────────

export interface SpaceSummary {
  id: string;
  title: string;
  slug: string;
  description: string;
  visibility: 'public' | 'private';
  joinPolicy: 'open' | 'invite' | 'approval';
  status: 'active' | 'closed';
  memberCount: number;
  role?: 'owner' | 'admin' | 'moderator' | 'member';
  createdAt: string;
  updatedAt: string;
}

export interface SpacesListResponse {
  data: SpaceSummary[];
  nextCursor: string | null;
}

// ── Library Resources ─────────────────────────────────────────────────────────

export interface ResourceVersionSummary {
  id: string;
  resourceId: string;
  versionNum: number;
  mime: string;
  sizeBytes: number;
  sha256: string | null;
  state: string;
  pageCount: number | null;
  extractionModel: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ResourceDetail {
  id: string;
  uploaderId: string;
  scope: 'personal' | 'space';
  spaceId: string | null;
  sourceProvenanceResourceId: string | null;
  title: string;
  kind: 'pdf' | 'link' | 'image';
  sourceUrl: string | null;
  lifecycle: string;
  currentVersionId: string | null;
  deletedAt: string | null;
  version: ResourceVersionSummary | null;
  createdAt: string;
  updatedAt: string;
}

// ── Buddy (memory, suggestions, proposals) ────────────────────────────────────

export interface BuddyMemoryRecord {
  key: string;
  valueJson: Record<string, unknown>;
  sourceRef: string | null;
  consentVersion: string;
  updatedAt: string;
  expiresAt: string | null;
}

export interface BuddyMemoryListResponse {
  consentEnabled: boolean;
  items: BuddyMemoryRecord[];
}

export interface BuddyProposalView {
  id: string;
  userId: string;
  actionType: string;
  inputJson: Record<string, unknown>;
  expectedVersion: number | null;
  expiresAt: string;
  status: 'proposed' | 'applied' | 'rejected' | 'expired';
  resultRef: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface BuddySuggestionResponse {
  suggestionText: string;
  rationale: string;
  contextUsed: {
    missionCount: number;
    openTaskCount: number;
    recentSessions: number;
    memoryEnabled: boolean;
  };
  proposal: BuddyProposalView;
}

export interface BuddyProposalConfirmResponse {
  proposal: BuddyProposalView;
  applied: true;
  idempotentReplay: boolean;
  result: Record<string, unknown>;
}

// ── Grounded AI Notebooks & Threads ───────────────────────────────────────────

export interface NotebookView {
  id: string;
  ownerId: string;
  scope: 'personal' | 'space';
  spaceId: string | null;
  title: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface AiThreadView {
  id: string;
  ownerId: string;
  notebookId: string | null;
  purpose: 'qa' | 'buddy';
  createdAt: string;
  updatedAt: string;
}

export interface NotebookDetail extends NotebookView {
  resources: Array<{
    id: string;
    scope: 'personal' | 'space';
    spaceId: string | null;
    title: string;
    kind: 'pdf' | 'link' | 'image';
    lifecycle: string;
    pinnedVersionId: string | null;
    currentVersionId: string | null;
  }>;
  threads: AiThreadView[];
}

export interface ThreadCitationView {
  ordinal: number;
  resourceId: string | null;
  versionId: string;
  chunkId: string;
  pageStart: number | null;
  pageEnd: number | null;
  excerpt?: string;
  citationUnavailable: boolean;
}

export interface ThreadMessageView {
  id: string;
  threadId: string;
  role: 'user' | 'assistant';
  content: string;
  answerStatus: 'grounded' | 'abstained' | 'failed' | null;
  modelId: string | null;
  jobId: string | null;
  citations: ThreadCitationView[];
  createdAt: string;
}

export interface AiMessageAnswerResponse {
  status: 'grounded' | 'abstained' | 'failed';
  answer: string;
  citations: Array<{
    ordinal: number;
    resourceId: string;
    versionId: string;
    chunkId: string;
    pageStart: number | null;
    pageEnd: number | null;
    excerpt: string;
  }>;
  messageId: string;
  jobId: string;
  modelId: string;
  remainingDailyQueries: number;
}

// ── Notifications ─────────────────────────────────────────────────────────────

export interface PushDeviceResponse {
  id: string;
  platform: 'android' | 'ios' | 'web';
  active: boolean;
  createdAt: string;
}

// ── API Surface ───────────────────────────────────────────────────────────────

export const mobileApi = {
  // Auth
  getAuthMode: () => apiRequest<AuthModeResponse>('/auth/mode'),
  devToken: (body: DevTokenRequest) =>
    apiRequest<DevTokenResponse>('/auth/dev-token', { method: 'POST', body }),
  bootstrap: (body: AuthBootstrapRequest) =>
    apiRequest<AuthBootstrapResponse>('/auth/bootstrap', { method: 'POST', body }),
  logout: () => apiRequest<{ ok: true }>('/auth/logout', { method: 'POST' }),
  oidcStart: (platform: 'mobile' | 'web' = 'mobile') =>
    apiRequest<OidcStartResponse>(`/auth/oidc/start?platform=${encodeURIComponent(platform)}`),
  oidcExchange: (body: OidcExchangeRequest) =>
    apiRequest<AuthBootstrapResponse>('/auth/oidc/exchange', { method: 'POST', body }),

  // Me
  getMe: () => apiRequest<MeResponse>('/me'),

  // Discover
  discoverPartners: (cursor?: string) => {
    const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return apiRequest<DiscoverResponse>(`/discover${qs}`);
  },
  requestConnection: (recipientId: string, introMessage: string, idempotencyKey?: string) =>
    apiRequest<{ id: string }>('/connections', {
      method: 'POST',
      body: { recipientId, introMessage },
      idempotencyKey,
    }),

  // Missions
  listMissions: () => apiRequest<{ data: MissionSummary[] }>('/missions'),
  joinMission: (id: string) =>
    apiRequest<{ missionId: string; userId: string; status: 'active'; joined: true }>(
      `/missions/${encodeURIComponent(id)}/join`,
      { method: 'POST' },
    ),

  // Focus Sessions
  listSessions: (state?: FocusSessionState) => {
    const qs = state ? `?state=${encodeURIComponent(state)}` : '';
    return apiRequest<FocusSessionListResponse>(`/sessions${qs}`);
  },
  getSession: (id: string) =>
    apiRequest<FocusSessionDetail>(`/sessions/${encodeURIComponent(id)}`),
  createSession: (body: FocusSessionCreateInput) =>
    apiRequest<FocusSession>('/sessions', {
      method: 'POST',
      body: {
        scope: body.scope,
        spaceId: body.spaceId ?? null,
        missionId: body.missionId ?? null,
        title: body.title,
        goal: body.goal ?? '',
        durationSeconds: body.durationSeconds,
      },
    }),
  sessionAction: (id: string, action: FocusActionName, expectedVersion: number) =>
    apiRequest<FocusSession>(`/sessions/${encodeURIComponent(id)}/actions`, {
      method: 'POST',
      body: { action, expectedVersion },
    }),
  startSession: (id: string, expectedVersion: number) =>
    mobileApi.sessionAction(id, 'start', expectedVersion),
  pauseSession: (id: string, expectedVersion: number) =>
    mobileApi.sessionAction(id, 'pause', expectedVersion),
  resumeSession: (id: string, expectedVersion: number) =>
    mobileApi.sessionAction(id, 'resume', expectedVersion),
  finishSession: (id: string, expectedVersion: number) =>
    mobileApi.sessionAction(id, 'finish', expectedVersion),
  cancelSession: (id: string, expectedVersion: number) =>
    mobileApi.sessionAction(id, 'cancel', expectedVersion),
  putSessionReflection: (
    id: string,
    selfReport: FocusCompletionSelfReport,
    reflectionPrivate: string | null,
  ) =>
    apiRequest<FocusParticipantView>(`/sessions/${encodeURIComponent(id)}/reflection`, {
      method: 'PUT',
      body: { selfReport, reflectionPrivate },
    }),

  // Spaces
  listSpaces: (tab: 'mine' | 'discover' = 'mine') =>
    apiRequest<SpacesListResponse>(`/spaces?tab=${encodeURIComponent(tab)}`),
  joinSpace: (spaceId: string, idempotencyKey?: string) =>
    apiRequest<Record<string, unknown>>(`/spaces/${encodeURIComponent(spaceId)}/join`, {
      method: 'POST',
      body: {},
      idempotencyKey,
    }),

  // Library
  listResources: () => apiRequest<{ data: ResourceDetail[] }>('/resources'),

  // Buddy (exact buddy.controller.ts routes)
  getBuddyMemory: () => apiRequest<BuddyMemoryListResponse>('/buddy/memory'),
  upsertBuddyMemory: (
    key: string,
    valueJson: Record<string, unknown>,
    sourceRef?: string | null,
  ) =>
    apiRequest<BuddyMemoryRecord>(`/buddy/memory/${encodeURIComponent(key)}`, {
      method: 'PATCH',
      body: { valueJson, sourceRef: sourceRef ?? null },
    }),
  deleteBuddyMemory: (key: string) =>
    apiRequest<{ key: string; deleted: boolean }>(`/buddy/memory/${encodeURIComponent(key)}`, {
      method: 'DELETE',
    }),
  createBuddySuggestion: (prompt?: string) =>
    apiRequest<BuddySuggestionResponse>('/buddy/suggestions', {
      method: 'POST',
      body: prompt && prompt.trim().length > 0 ? { prompt: prompt.trim() } : {},
    }),
  listBuddyProposals: () =>
    apiRequest<{ data: BuddyProposalView[] }>('/buddy/proposals'),
  confirmBuddyProposal: (id: string, idempotencyKey?: string) =>
    apiRequest<BuddyProposalConfirmResponse>(
      `/buddy/proposals/${encodeURIComponent(id)}/confirm`,
      { method: 'POST', idempotencyKey },
    ),
  rejectBuddyProposal: (id: string) =>
    apiRequest<BuddyProposalView>(`/buddy/proposals/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
    }),

  // Notebooks & Threads (grounded AI Q&A / Buddy chat)
  listNotebooks: () => apiRequest<{ data: NotebookView[] }>('/notebooks'),
  createNotebook: (title: string) =>
    apiRequest<NotebookView>('/notebooks', {
      method: 'POST',
      body: { scope: 'personal', spaceId: null, title },
    }),
  getNotebook: (id: string) =>
    apiRequest<NotebookDetail>(`/notebooks/${encodeURIComponent(id)}`),
  createThread: (notebookId: string, purpose: 'qa' | 'buddy' = 'buddy') =>
    apiRequest<AiThreadView>(`/notebooks/${encodeURIComponent(notebookId)}/threads`, {
      method: 'POST',
      body: { notebookId, purpose },
    }),
  listThreadMessages: (threadId: string) =>
    apiRequest<{ data: ThreadMessageView[] }>(
      `/threads/${encodeURIComponent(threadId)}/messages`,
    ),
  postThreadMessage: (threadId: string, content: string, idempotencyKey?: string) =>
    apiRequest<AiMessageAnswerResponse>(
      `/threads/${encodeURIComponent(threadId)}/messages`,
      { method: 'POST', body: { content }, idempotencyKey },
    ),

  // Notifications
  registerPushDevice: (token: string, platform: 'android' | 'ios' | 'web' = 'android') =>
    apiRequest<PushDeviceResponse>('/notifications/devices', {
      method: 'POST',
      body: { token, platform },
    }),
};
