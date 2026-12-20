import { apiRequest } from "./api-client";

export interface MeProfile {
  userId: string;
  displayName: string;
  studyLevel: string;
  timezone: string;
}

export interface MissionSummary {
  id: string;
  title: string;
  scope: "personal" | "space";
  status: string;
  progressPct: number;
}

export interface ResourceSummary {
  id: string;
  title: string;
  scope: "personal" | "space";
  lifecycle: string;
}

export interface DiscoverCandidate {
  userId: string;
  displayName: string;
  studyLevel: string;
  overlappingMinutes: number;
  reasons: string[];
}

export interface SpaceSummary {
  id: string;
  name: string;
  type: string;
  visibility: string;
}

export interface FocusSessionSummary {
  id: string;
  title: string;
  status: "active" | "paused" | "ended";
  targetMinutes: number;
}

export interface BuddyProposal {
  id: string;
  kind: string;
  summary: string;
}

export const mobileApi = {
  bootstrapAuth: () =>
    apiRequest<{ ok: boolean }>("/auth/bootstrap", {
      method: "POST",
      body: { ageConfirmed18Plus: true, termsAccepted: true },
    }),
  getMe: () => apiRequest<MeProfile>("/me"),
  listMissions: () => apiRequest<{ items: MissionSummary[] }>("/missions"),
  joinMission: (id: string) =>
    apiRequest<{ ok: boolean }>(`/missions/${encodeURIComponent(id)}/join`, { method: "POST" }),
  listResources: () => apiRequest<{ items: ResourceSummary[] }>("/resources"),
  discoverPartners: () => apiRequest<{ items: DiscoverCandidate[] }>("/discover/partners"),
  requestConnection: (recipientId: string, introMessage: string) =>
    apiRequest<{ id: string }>("/connections", {
      method: "POST",
      body: { recipientId, introMessage },
    }),
  listSpaces: () => apiRequest<{ items: SpaceSummary[] }>("/spaces"),
  joinSpace: (spaceId: string) =>
    apiRequest<{ ok: boolean }>(`/spaces/${encodeURIComponent(spaceId)}/join`, { method: "POST" }),
  getSession: (id: string) => apiRequest<FocusSessionSummary>(`/sessions/${encodeURIComponent(id)}`),
  createSession: (input: { title: string; targetMinutes: number }) =>
    apiRequest<FocusSessionSummary>("/sessions", { method: "POST", body: input }),
  transitionSession: (id: string, action: "pause" | "resume" | "end") =>
    apiRequest<FocusSessionSummary>(`/sessions/${encodeURIComponent(id)}/${action}`, {
      method: "POST",
      body: action === "end" ? { outcome: "completed_goal" } : undefined,
    }),
  listBuddyProposals: () => apiRequest<{ items: BuddyProposal[] }>("/buddy/proposals"),
  confirmBuddyProposal: (id: string) =>
    apiRequest<{ ok: boolean }>(`/buddy/proposals/${encodeURIComponent(id)}/confirm`, {
      method: "POST",
    }),
  registerPushDevice: (token: string, platform: "android" | "ios") =>
    apiRequest<{ id: string }>("/notifications/devices", {
      method: "POST",
      body: { token, platform },
    }),
};
