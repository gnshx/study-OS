import { apiRequest } from './api-client';

export interface ProfileSummary {
  userId: string;
  displayName: string;
  role: string;
  timezone: string;
  studyGoal?: string | null;
}

export interface MissionSummary {
  id: string;
  title: string;
  scope: 'personal' | 'space';
  status: 'active' | 'paused' | 'completed';
  targetDate?: string | null;
}

export interface FocusSessionSummary {
  id: string;
  title: string;
  scope: 'personal' | 'mission' | 'space';
  status: 'scheduled' | 'active' | 'paused' | 'ended';
  durationMinutes: number;
  remainingSeconds?: number | null;
  missionId?: string | null;
}

export interface SpaceSummary {
  id: string;
  name: string;
  description?: string | null;
  visibility: 'public' | 'private';
}

export interface DiscoverCandidate {
  userId: string;
  displayName: string;
  academicStage?: string | null;
  sharedTopics: string[];
  matchReasons: string[];
}

export interface ResourceSummary {
  id: string;
  title: string;
  scope: 'personal' | 'space';
  lifecycle: string;
  pageCount?: number | null;
}

export const mobileApi = {
  getMe: () => apiRequest<ProfileSummary>('/me'),
  listMissions: () => apiRequest<{ missions: MissionSummary[] }>('/missions'),
  listSessions: () => apiRequest<{ sessions: FocusSessionSummary[] }>('/sessions'),
  getSession: (id: string) => apiRequest<FocusSessionSummary>(`/sessions/${encodeURIComponent(id)}`),
  pauseSession: (id: string) => apiRequest<FocusSessionSummary>(`/sessions/${encodeURIComponent(id)}/pause`, { method: 'POST' }),
  resumeSession: (id: string) => apiRequest<FocusSessionSummary>(`/sessions/${encodeURIComponent(id)}/resume`, { method: 'POST' }),
  endSession: (id: string, outcome: 'completed_goal' | 'partial_progress' | 'blocked' | 'ended_early') =>
    apiRequest<FocusSessionSummary>(`/sessions/${encodeURIComponent(id)}/end`, {
      method: 'POST',
      body: { outcome },
    }),
  listSpaces: () => apiRequest<{ spaces: SpaceSummary[] }>('/spaces'),
  discoverPartners: () => apiRequest<{ candidates: DiscoverCandidate[] }>('/discover/partners'),
  listResources: () => apiRequest<{ resources: ResourceSummary[] }>('/resources'),
  registerPushDevice: (token: string, platform: 'android' | 'ios' = 'android') =>
    apiRequest<{ id: string; platform: string }>('/notifications/devices', {
      method: 'POST',
      body: { token, platform },
    }),
};
