import {
  ChannelStatusSchema,
  ChannelTypeSchema,
  ConnectionActionSchema,
  ConnectionCreateSchema,
  ConnectionStatusSchema,
  GoalTypeSchema,
  InviteCreateSchema,
  IsoDateTimeSchema,
  JoinRequestActionSchema,
  MemberRoleSchema,
  MemberStatusSchema,
  MessageCreateSchema,
  MessageUpdateSchema,
  PublicProfileProjectionSchema,
  ReadAckSchema,
  SpaceCreateSchema,
  SpaceJoinPolicySchema,
  SpaceStatusSchema,
  SpaceVisibilitySchema,
  StudyStyleSchema,
  UuidSchema,
  type ChannelStatus,
  type ChannelType,
  type ConnectionAction,
  type ConnectionCreate,
  type ConnectionStatus,
  type GoalType,
  type InviteCreate,
  type JoinRequestAction,
  type MemberRole,
  type MemberStatus,
  type MessageCreate,
  type MessageUpdate,
  type PublicProfileProjection,
  type ReadAck,
  type SpaceCreate,
  type SpaceJoinPolicy,
  type SpaceStatus,
  type SpaceVisibility,
  type StudyStyle,
} from '@studyos/contracts';
import { z } from 'zod';
import { apiFetch } from './api-client';
import { getSessionCsrfToken } from './session';

export const SOCIAL_QUERY_KEYS = {
  spacesAll: ['spaces'] as const,
  spaces: (tab: 'mine' | 'discover') => ['spaces', tab] as const,
  spaceDetail: (spaceId: string) => ['spaces', 'detail', spaceId] as const,
  joinRequests: (spaceId: string) =>
    ['spaces', 'join-requests', spaceId] as const,
  discover: (filters: DiscoverFilters) => ['discover', filters] as const,
  connections: ['connections'] as const,
  blocks: ['blocks'] as const,
  messages: (channelId: string) => ['messages', channelId] as const,
  notificationsAll: ['notifications'] as const,
  notifications: (unreadOnly: boolean) =>
    ['notifications', unreadOnly ? 'unread' : 'all'] as const,
};

function resolveCsrfToken(explicit?: string): string | undefined {
  return explicit ?? getSessionCsrfToken();
}

/**
 * Generates an RFC-4122 v4 UUID for idempotent client message submission.
 * A single UUID is kept per draft and reused on retry until acknowledged.
 */
export function generateClientMessageId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.getRandomValues === 'function'
  ) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

// ---------------------------------------------------------------------------
// Spaces
// ---------------------------------------------------------------------------

export const SpaceRecordSchema = z.object({
  id: UuidSchema,
  ownerId: UuidSchema,
  title: z.string().trim().min(1).max(120),
  slug: z.string().trim().min(1).max(80),
  description: z.string().max(2000),
  rules: z.string().max(4000),
  visibility: SpaceVisibilitySchema,
  joinPolicy: SpaceJoinPolicySchema,
  status: SpaceStatusSchema,
  version: z.number().int().min(1),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type SpaceRecord = z.infer<typeof SpaceRecordSchema>;

export const SpaceSummarySchema = z
  .object({
    id: UuidSchema,
    ownerId: UuidSchema.optional(),
    title: z.string().trim().min(1).max(120),
    slug: z.string().trim().min(1).max(80),
    description: z.string().max(2000),
    rules: z.string().max(4000).default(''),
    visibility: SpaceVisibilitySchema,
    joinPolicy: SpaceJoinPolicySchema,
    status: SpaceStatusSchema,
    version: z.number().int().min(1).optional(),
    role: MemberRoleSchema.nullable().optional(),
    myRole: MemberRoleSchema.nullable().optional(),
    memberCount: z.number().int().min(0).optional(),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .transform((row) => ({
    ...row,
    myRole: row.myRole ?? row.role ?? null,
  }));
export type SpaceSummary = z.infer<typeof SpaceSummarySchema>;

export const SpacesListResponseSchema = z.object({
  data: z.array(SpaceSummarySchema),
  nextCursor: z.string().min(1).nullable().optional(),
});
export type SpacesListResponse = z.infer<typeof SpacesListResponseSchema>;

export const ChannelRecordSchema = z.object({
  id: UuidSchema,
  spaceId: UuidSchema.nullable(),
  connectionId: UuidSchema.nullable(),
  type: ChannelTypeSchema,
  title: z.string().trim().min(1).max(120),
  nextSequence: z.number().int().min(1),
  status: ChannelStatusSchema,
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type ChannelRecord = z.infer<typeof ChannelRecordSchema>;

export const SpaceMemberRecordSchema = z.object({
  userId: UuidSchema,
  displayName: z.string().min(1),
  role: MemberRoleSchema,
  status: MemberStatusSchema,
  joinedAt: IsoDateTimeSchema.optional(),
});
export type SpaceMemberRecord = z.infer<typeof SpaceMemberRecordSchema>;

export const SpaceDetailResponseSchema = z
  .object({
    isMember: z.boolean().optional(),
    space: SpaceSummarySchema,
    role: MemberRoleSchema.nullable().optional(),
    myRole: MemberRoleSchema.nullable().optional(),
    memberCount: z.number().int().min(0).optional(),
    channels: z.array(ChannelRecordSchema).optional(),
    members: z.array(SpaceMemberRecordSchema).optional(),
  })
  .transform((row) => ({
    isMember: row.isMember ?? (row.myRole ?? row.role ?? null) !== null,
    space: row.space,
    myRole: row.myRole ?? row.role ?? null,
    memberCount: row.memberCount ?? row.space.memberCount ?? row.members?.length ?? 0,
    channels: row.channels,
    members: row.members,
  }));
export type SpaceDetailResponse = z.infer<typeof SpaceDetailResponseSchema>;

export const SpaceInviteRecordSchema = z.object({
  id: UuidSchema,
  spaceId: UuidSchema,
  expiresAt: IsoDateTimeSchema,
  maxUses: z.number().int().min(1),
  uses: z.number().int().min(0).optional(),
  revokedAt: IsoDateTimeSchema.nullable().optional(),
  intendedUserId: UuidSchema.nullable().optional(),
  createdAt: IsoDateTimeSchema.optional(),
});
export type SpaceInviteRecord = z.infer<typeof SpaceInviteRecordSchema>;

export const CreateInviteResponseSchema = z.object({
  invite: SpaceInviteRecordSchema,
  token: z.string().min(1),
});
export type CreateInviteResponse = z.infer<typeof CreateInviteResponseSchema>;

export const JoinSpaceInputSchema = z
  .object({
    token: z.string().trim().min(1).max(256).optional(),
  })
  .strict();
export type JoinSpaceInput = z.infer<typeof JoinSpaceInputSchema>;

export const JoinSpaceResponseSchema = z.object({
  joined: z.boolean().optional(),
  alreadyMember: z.boolean().optional(),
  pendingRequest: z.boolean().optional(),
  status: MemberStatusSchema.optional(),
  role: MemberRoleSchema.optional(),
  membership: z
    .object({
      spaceId: UuidSchema.optional(),
      userId: UuidSchema.optional(),
      role: MemberRoleSchema.optional(),
      status: MemberStatusSchema.optional(),
    })
    .optional(),
  joinRequest: z
    .object({
      id: UuidSchema.optional(),
      spaceId: UuidSchema.optional(),
      status: z.string().optional(),
      createdAt: IsoDateTimeSchema.optional(),
    })
    .optional(),
});
export type JoinSpaceResponse = z.infer<typeof JoinSpaceResponseSchema>;

export const JoinRequestItemSchema = z.object({
  id: UuidSchema,
  spaceId: UuidSchema.optional(),
  userId: UuidSchema,
  displayName: z.string().optional(),
  status: z.enum(['pending', 'approved', 'declined', 'cancelled']).optional(),
  createdAt: IsoDateTimeSchema.optional(),
});
export type JoinRequestItem = z.infer<typeof JoinRequestItemSchema>;

export const JoinRequestsListResponseSchema = z.object({
  data: z.array(JoinRequestItemSchema),
});
export type JoinRequestsListResponse = z.infer<
  typeof JoinRequestsListResponseSchema
>;

export const OkResponseSchema = z.object({
  ok: z.boolean(),
});
export type OkResponse = z.infer<typeof OkResponseSchema>;

export const JoinRequestActionResponseSchema = z
  .union([
    OkResponseSchema,
    z.object({
      id: UuidSchema,
      spaceId: UuidSchema,
      userId: UuidSchema,
      status: z.enum(['pending', 'approved', 'declined', 'cancelled']),
      reviewedAt: IsoDateTimeSchema,
    }),
  ])
  .transform((raw) => {
    if ('ok' in raw) {
      return { ok: raw.ok };
    }
    return { ok: true, ...raw };
  });
export type JoinRequestActionResponse = z.infer<
  typeof JoinRequestActionResponseSchema
>;

export const MemberUpdateInputSchema = z
  .object({
    role: MemberRoleSchema.optional(),
    status: MemberStatusSchema.optional(),
  })
  .strict();
export type MemberUpdateInput = z.infer<typeof MemberUpdateInputSchema>;

const MemberSummaryPatchSchema = z.object({
  userId: UuidSchema,
  role: MemberRoleSchema,
  status: MemberStatusSchema,
  updatedAt: IsoDateTimeSchema.optional(),
});

export const MemberUpdateResponseSchema = z
  .union([
    z.object({
      member: MemberSummaryPatchSchema,
    }),
    MemberSummaryPatchSchema,
  ])
  .transform((raw) => ('member' in raw ? raw : { member: raw }));
export type MemberUpdateResponse = z.infer<typeof MemberUpdateResponseSchema>;

export const TransferOwnershipResponseSchema = z
  .union([
    OkResponseSchema,
    z.object({
      space: SpaceRecordSchema,
      previousOwnerId: UuidSchema,
      newOwnerId: UuidSchema,
    }),
  ])
  .transform((raw) => ('ok' in raw ? { ok: raw.ok } : { ok: true, ...raw }));
export type TransferOwnershipResponse = z.infer<
  typeof TransferOwnershipResponseSchema
>;

export const LeaveSpaceResponseSchema = z
  .union([
    OkResponseSchema,
    z.object({
      left: z.literal(true),
      spaceId: UuidSchema,
    }),
  ])
  .transform((raw) => ('ok' in raw ? { ok: raw.ok } : { ok: true, ...raw }));
export type LeaveSpaceResponse = z.infer<typeof LeaveSpaceResponseSchema>;

export const SpaceChannelCreateSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Channel title is required')
      .max(120, 'Channel title must be 120 characters or fewer'),
    type: z.enum(['discussion', 'resources']),
  })
  .strict();
export type SpaceChannelCreateInput = z.infer<typeof SpaceChannelCreateSchema>;

export async function listSpaces(
  tab: 'mine' | 'discover',
  signal?: AbortSignal,
): Promise<SpacesListResponse> {
  const raw = await apiFetch(`/api/v1/spaces?tab=${encodeURIComponent(tab)}`, {
    schema: z.object({
      data: z.array(z.unknown()),
      nextCursor: z.string().min(1).nullable().optional(),
    }),
    signal,
  });
  return SpacesListResponseSchema.parse(raw);
}

const CreateSpaceResponseSchema = z
  .union([
    z.object({ space: SpaceRecordSchema }).passthrough(),
    SpaceRecordSchema,
  ])
  .transform((val) => ('space' in val ? val.space : val));

export async function createSpace(
  input: SpaceCreate,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<SpaceRecord> {
  const validated = SpaceCreateSchema.parse(input);
  const raw = await apiFetch('/api/v1/spaces', {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: z.unknown(),
    signal,
  });
  return CreateSpaceResponseSchema.parse(raw);
}

export async function getSpaceDetail(
  spaceId: string,
  signal?: AbortSignal,
): Promise<SpaceDetailResponse> {
  const validId = UuidSchema.parse(spaceId);
  const raw = await apiFetch(`/api/v1/spaces/${encodeURIComponent(validId)}`, {
    schema: z.unknown(),
    signal,
  });
  return SpaceDetailResponseSchema.parse(raw);
}

export async function createSpaceInvite(
  spaceId: string,
  input: InviteCreate,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<CreateInviteResponse> {
  const validId = UuidSchema.parse(spaceId);
  const validated = InviteCreateSchema.parse(input);
  return apiFetch(`/api/v1/spaces/${encodeURIComponent(validId)}/invites`, {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: CreateInviteResponseSchema,
    signal,
  });
}

export async function joinSpace(
  spaceId: string,
  input: JoinSpaceInput = {},
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<JoinSpaceResponse> {
  const validId = UuidSchema.parse(spaceId);
  const validated = JoinSpaceInputSchema.parse(input);
  return apiFetch(`/api/v1/spaces/${encodeURIComponent(validId)}/join`, {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: JoinSpaceResponseSchema,
    signal,
  });
}

export async function listJoinRequests(
  spaceId: string,
  signal?: AbortSignal,
): Promise<JoinRequestsListResponse> {
  const validId = UuidSchema.parse(spaceId);
  return apiFetch(
    `/api/v1/spaces/${encodeURIComponent(validId)}/join-requests`,
    {
      schema: JoinRequestsListResponseSchema,
      signal,
    },
  );
}

export async function actOnJoinRequest(
  spaceId: string,
  requestId: string,
  input: JoinRequestAction,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<JoinRequestActionResponse> {
  const validSpaceId = UuidSchema.parse(spaceId);
  const validRequestId = UuidSchema.parse(requestId);
  const validated = JoinRequestActionSchema.parse(input);
  return apiFetch(
    `/api/v1/spaces/${encodeURIComponent(validSpaceId)}/join-requests/${encodeURIComponent(validRequestId)}/actions`,
    {
      method: 'POST',
      body: validated,
      csrfToken: resolveCsrfToken(csrfToken),
      schema: JoinRequestActionResponseSchema,
      signal,
    },
  );
}

export async function updateSpaceMember(
  spaceId: string,
  userId: string,
  input: MemberUpdateInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<MemberUpdateResponse> {
  const validSpaceId = UuidSchema.parse(spaceId);
  const validUserId = UuidSchema.parse(userId);
  const validated = MemberUpdateInputSchema.parse(input);
  return apiFetch(
    `/api/v1/spaces/${encodeURIComponent(validSpaceId)}/members/${encodeURIComponent(validUserId)}`,
    {
      method: 'PATCH',
      body: validated,
      csrfToken: resolveCsrfToken(csrfToken),
      schema: MemberUpdateResponseSchema,
      signal,
    },
  );
}

export async function transferSpaceOwnership(
  spaceId: string,
  newOwnerUserId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<TransferOwnershipResponse> {
  const validSpaceId = UuidSchema.parse(spaceId);
  const validNewOwnerId = UuidSchema.parse(newOwnerUserId);
  return apiFetch(`/api/v1/spaces/${encodeURIComponent(validSpaceId)}/transfer`, {
    method: 'POST',
    body: { newOwnerUserId: validNewOwnerId },
    csrfToken: resolveCsrfToken(csrfToken),
    schema: TransferOwnershipResponseSchema,
    signal,
  });
}

export async function leaveSpace(
  spaceId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<LeaveSpaceResponse> {
  const validSpaceId = UuidSchema.parse(spaceId);
  return apiFetch(`/api/v1/spaces/${encodeURIComponent(validSpaceId)}/leave`, {
    method: 'POST',
    csrfToken: resolveCsrfToken(csrfToken),
    schema: LeaveSpaceResponseSchema,
    signal,
  });
}

export async function closeSpace(
  spaceId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<OkResponse | SpaceRecord> {
  const validSpaceId = UuidSchema.parse(spaceId);
  return apiFetch(`/api/v1/spaces/${encodeURIComponent(validSpaceId)}/close`, {
    method: 'POST',
    csrfToken: resolveCsrfToken(csrfToken),
    schema: z.union([OkResponseSchema, SpaceRecordSchema]),
    signal,
  });
}

export async function createSpaceChannel(
  spaceId: string,
  input: SpaceChannelCreateInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<ChannelRecord> {
  const validSpaceId = UuidSchema.parse(spaceId);
  const validated = SpaceChannelCreateSchema.parse(input);
  return apiFetch(`/api/v1/spaces/${encodeURIComponent(validSpaceId)}/channels`, {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: ChannelRecordSchema,
    signal,
  });
}

// ---------------------------------------------------------------------------
// Discovery, Connections, Blocks
// ---------------------------------------------------------------------------

export interface DiscoverFilters {
  topicId?: string;
  goalType?: GoalType | '';
  style?: StudyStyle | '';
  language?: string;
  hasOverlap?: boolean;
  cursor?: string;
}

export const DiscoverResponseSchema = z.object({
  data: z.array(PublicProfileProjectionSchema),
  nextCursor: z.string().min(1).nullable(),
});
export type DiscoverResponse = z.infer<typeof DiscoverResponseSchema>;

export const ConnectionPeerSchema = z.object({
  userId: UuidSchema,
  displayName: z.string().min(1),
  fieldOfStudy: z.string().nullable().optional(),
  universityLabel: z.string().nullable().optional(),
  style: StudyStyleSchema.optional(),
});
export type ConnectionPeer = z.infer<typeof ConnectionPeerSchema>;

export const ConnectionRecordSchema = z.object({
  id: UuidSchema,
  userLowId: UuidSchema,
  userHighId: UuidSchema,
  requesterId: UuidSchema,
  status: ConnectionStatusSchema,
  introMessage: z.string().nullable(),
  version: z.number().int().min(1),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type ConnectionRecord = z.infer<typeof ConnectionRecordSchema>;

export const ConnectionWithPeerSchema = ConnectionRecordSchema.extend({
  peer: ConnectionPeerSchema.optional(),
  peerUserId: UuidSchema.optional(),
  peerDisplayName: z.string().optional(),
  dmChannelId: UuidSchema.nullable().optional(),
  channelId: UuidSchema.nullable().optional(),
});
export type ConnectionWithPeer = z.infer<typeof ConnectionWithPeerSchema>;

export const ConnectionsListResponseSchema = z.object({
  data: z.array(ConnectionWithPeerSchema),
});
export type ConnectionsListResponse = z.infer<
  typeof ConnectionsListResponseSchema
>;

export const BlockItemSchema = z.object({
  blockedId: UuidSchema.optional(),
  userId: UuidSchema.optional(),
  targetUserId: UuidSchema.optional(),
  displayName: z.string().optional(),
  createdAt: IsoDateTimeSchema.optional(),
});
export type BlockItem = z.infer<typeof BlockItemSchema>;

export const BlocksListResponseSchema = z.object({
  data: z.array(BlockItemSchema),
});
export type BlocksListResponse = z.infer<typeof BlocksListResponseSchema>;

export function resolveBlockedUserId(item: BlockItem): string | null {
  return item.blockedId ?? item.userId ?? item.targetUserId ?? null;
}

export function resolveConnectionPeerInfo(
  connection: ConnectionWithPeer,
  currentUserId: string,
): { userId: string; displayName: string; fieldOfStudy: string | null } {
  const fallbackPeerId =
    connection.userLowId === currentUserId
      ? connection.userHighId
      : connection.userLowId;
  return {
    userId: connection.peer?.userId ?? connection.peerUserId ?? fallbackPeerId,
    displayName:
      connection.peer?.displayName ??
      connection.peerDisplayName ??
      'Study partner',
    fieldOfStudy: connection.peer?.fieldOfStudy ?? null,
  };
}

export function resolveConnectionDmChannelId(
  connection: ConnectionWithPeer,
): string | null {
  return connection.dmChannelId ?? connection.channelId ?? null;
}

export async function discoverProfiles(
  filters: DiscoverFilters,
  signal?: AbortSignal,
): Promise<DiscoverResponse> {
  const params = new URLSearchParams();
  if (filters.topicId && UuidSchema.safeParse(filters.topicId).success) {
    params.set('topicId', filters.topicId);
  }
  if (filters.goalType && GoalTypeSchema.safeParse(filters.goalType).success) {
    params.set('goalType', filters.goalType);
  }
  if (filters.style && StudyStyleSchema.safeParse(filters.style).success) {
    params.set('style', filters.style);
  }
  if (filters.language && filters.language.trim().length >= 2) {
    params.set('language', filters.language.trim());
  }
  if (filters.hasOverlap === true) {
    params.set('hasOverlap', 'true');
  }
  if (filters.cursor && filters.cursor.trim().length > 0) {
    params.set('cursor', filters.cursor.trim());
  }
  const qs = params.toString();
  return apiFetch(`/api/v1/discover${qs ? `?${qs}` : ''}`, {
    schema: DiscoverResponseSchema,
    signal,
  });
}

export async function listConnections(
  signal?: AbortSignal,
): Promise<ConnectionsListResponse> {
  return apiFetch('/api/v1/connections', {
    schema: ConnectionsListResponseSchema,
    signal,
  });
}

export async function createConnectionRequest(
  input: ConnectionCreate,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<ConnectionRecord> {
  const validated = ConnectionCreateSchema.parse(input);
  return apiFetch('/api/v1/connections', {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: ConnectionRecordSchema,
    signal,
  });
}

export async function performConnectionAction(
  connectionId: string,
  input: ConnectionAction,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<ConnectionWithPeer> {
  const validId = UuidSchema.parse(connectionId);
  const validated = ConnectionActionSchema.parse(input);
  return apiFetch(
    `/api/v1/connections/${encodeURIComponent(validId)}/actions`,
    {
      method: 'POST',
      body: validated,
      csrfToken: resolveCsrfToken(csrfToken),
      schema: ConnectionWithPeerSchema,
      signal,
    },
  );
}

export async function listBlocks(
  signal?: AbortSignal,
): Promise<BlocksListResponse> {
  return apiFetch('/api/v1/blocks', {
    schema: BlocksListResponseSchema,
    signal,
  });
}

export async function blockUser(
  targetUserId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<z.infer<typeof OkResponseSchema> | Record<string, unknown> | undefined> {
  const validId = UuidSchema.parse(targetUserId);
  const raw = await apiFetch('/api/v1/blocks', {
    method: 'POST',
    body: { targetUserId: validId },
    csrfToken: resolveCsrfToken(csrfToken),
    schema: z.unknown(),
    signal,
  });
  return z.union([OkResponseSchema, z.object({}).passthrough(), z.undefined()]).parse(raw);
}

export async function unblockUser(
  targetUserId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<z.infer<typeof OkResponseSchema> | Record<string, unknown> | undefined> {
  const validId = UuidSchema.parse(targetUserId);
  const raw = await apiFetch(`/api/v1/blocks/${encodeURIComponent(validId)}`, {
    method: 'DELETE',
    csrfToken: resolveCsrfToken(csrfToken),
    schema: z.unknown(),
    signal,
  });
  return z.union([OkResponseSchema, z.object({}).passthrough(), z.undefined()]).parse(raw);
}

// ---------------------------------------------------------------------------
// Chat & Notifications
// ---------------------------------------------------------------------------

export const MessageWithAuthorSchema = z.object({
  id: UuidSchema,
  channelId: UuidSchema,
  authorId: UuidSchema,
  authorDisplayName: z.string().optional(),
  sequence: z.number().int().min(1),
  clientMessageId: UuidSchema,
  bodyText: z.string().max(4000).nullable(),
  editedAt: IsoDateTimeSchema.nullable(),
  deletedAt: IsoDateTimeSchema.nullable(),
  revision: z.number().int().min(1),
  createdAt: IsoDateTimeSchema,
});
export type MessageWithAuthor = z.infer<typeof MessageWithAuthorSchema>;

export const MessagesListResponseSchema = z.object({
  data: z.array(MessageWithAuthorSchema),
  lastReadSeq: z.number().int().min(0),
  highWatermark: z.number().int().min(0),
});
export type MessagesListResponse = z.infer<typeof MessagesListResponseSchema>;

export const NotificationItemSchema = z.object({
  id: UuidSchema,
  userId: UuidSchema.optional(),
  type: z.string().min(1),
  objectType: z.string().nullable().optional(),
  objectId: UuidSchema.nullable().optional(),
  readAt: IsoDateTimeSchema.nullable().optional(),
  payloadMinimal: z.record(z.string(), z.unknown()).optional(),
  createdAt: IsoDateTimeSchema,
});
export type NotificationItem = z.infer<typeof NotificationItemSchema>;

export const NotificationsListResponseSchema = z.object({
  data: z.array(NotificationItemSchema),
});
export type NotificationsListResponse = z.infer<
  typeof NotificationsListResponseSchema
>;

export async function listChannelMessages(
  channelId: string,
  options: { beforeSeq?: number; afterSeq?: number; limit?: number } = {},
  signal?: AbortSignal,
): Promise<MessagesListResponse> {
  const validId = UuidSchema.parse(channelId);
  const params = new URLSearchParams();
  if (typeof options.beforeSeq === 'number' && options.beforeSeq > 0) {
    params.set('beforeSeq', String(Math.floor(options.beforeSeq)));
  }
  if (typeof options.afterSeq === 'number' && options.afterSeq >= 0) {
    params.set('afterSeq', String(Math.floor(options.afterSeq)));
  }
  if (typeof options.limit === 'number' && options.limit > 0) {
    params.set('limit', String(Math.floor(options.limit)));
  }
  const qs = params.toString();
  return apiFetch(
    `/api/v1/channels/${encodeURIComponent(validId)}/messages${qs ? `?${qs}` : ''}`,
    {
      schema: MessagesListResponseSchema,
      signal,
    },
  );
}

export async function sendChannelMessage(
  channelId: string,
  input: MessageCreate,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<MessageWithAuthor> {
  const validId = UuidSchema.parse(channelId);
  const validated = MessageCreateSchema.parse(input);
  return apiFetch(`/api/v1/channels/${encodeURIComponent(validId)}/messages`, {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: MessageWithAuthorSchema,
    signal,
  });
}

export async function editMessage(
  messageId: string,
  input: MessageUpdate,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<MessageWithAuthor> {
  const validId = UuidSchema.parse(messageId);
  const validated = MessageUpdateSchema.parse(input);
  return apiFetch(`/api/v1/messages/${encodeURIComponent(validId)}`, {
    method: 'PATCH',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: MessageWithAuthorSchema,
    signal,
  });
}

export async function deleteMessage(
  messageId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<MessageWithAuthor | OkResponse | undefined> {
  const validId = UuidSchema.parse(messageId);
  return apiFetch(`/api/v1/messages/${encodeURIComponent(validId)}`, {
    method: 'DELETE',
    csrfToken: resolveCsrfToken(csrfToken),
    schema: z.union([MessageWithAuthorSchema, OkResponseSchema, z.undefined()]),
    signal,
  });
}

export async function ackChannelRead(
  channelId: string,
  input: ReadAck,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<z.infer<typeof OkResponseSchema> | { lastReadSeq: number } | undefined> {
  const validId = UuidSchema.parse(channelId);
  const validated = ReadAckSchema.parse(input);
  const raw = await apiFetch(`/api/v1/channels/${encodeURIComponent(validId)}/read`, {
    method: 'PUT',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: z.unknown(),
    signal,
  });
  return z
    .union([OkResponseSchema, z.object({ lastReadSeq: z.number().int().min(0) }), z.undefined()])
    .parse(raw);
}

export async function listNotifications(
  unreadOnly = false,
  signal?: AbortSignal,
): Promise<NotificationsListResponse> {
  const qs = unreadOnly ? '?unreadOnly=true' : '';
  return apiFetch(`/api/v1/notifications${qs}`, {
    schema: NotificationsListResponseSchema,
    signal,
  });
}

export async function markNotificationRead(
  notificationId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<z.infer<typeof OkResponseSchema> | Record<string, unknown> | undefined> {
  const validId = UuidSchema.parse(notificationId);
  const raw = await apiFetch(
    `/api/v1/notifications/${encodeURIComponent(validId)}/read`,
    {
      method: 'PUT',
      csrfToken: resolveCsrfToken(csrfToken),
      schema: z.unknown(),
      signal,
    },
  );
  return z.union([OkResponseSchema, z.object({}).passthrough(), z.undefined()]).parse(raw);
}

/**
 * Returns generic, privacy-safe notification titles and target routes.
 * Never exposes message snippets or private payload contents.
 */
export function getSafeNotificationDisplay(item: NotificationItem): {
  title: string;
  href: string | null;
} {
  const normalizedType = item.type.toLowerCase();
  const validObjectId =
    item.objectId && UuidSchema.safeParse(item.objectId).success
      ? item.objectId
      : null;

  if (normalizedType.includes('connection')) {
    if (normalizedType.includes('accept')) {
      return { title: 'Connection accepted', href: '/connections' };
    }
    if (normalizedType.includes('request')) {
      return { title: 'New connection request', href: '/connections' };
    }
    return { title: 'Connection updated', href: '/connections' };
  }

  if (normalizedType.includes('message') || normalizedType.includes('dm')) {
    if (item.objectType === 'connection' || normalizedType.includes('dm')) {
      return {
        title: 'New direct message',
        href: validObjectId ? `/dm/${encodeURIComponent(validObjectId)}` : '/connections',
      };
    }
    return {
      title: 'New channel message',
      href: '/spaces',
    };
  }

  if (normalizedType.includes('join_request') || normalizedType.includes('join.request')) {
    return {
      title: 'Space join request waiting',
      href: validObjectId ? `/spaces/${encodeURIComponent(validObjectId)}` : '/spaces',
    };
  }

  if (normalizedType.includes('space') || normalizedType.includes('invite') || normalizedType.includes('membership')) {
    return {
      title: 'Space membership update',
      href: validObjectId ? `/spaces/${encodeURIComponent(validObjectId)}` : '/spaces',
    };
  }

  if (normalizedType.includes('session')) {
    return {
      title: 'Focus session update',
      href: validObjectId ? `/focus/${encodeURIComponent(validObjectId)}` : '/home',
    };
  }

  return { title: 'Workspace update', href: '/home' };
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

export const SPACE_VISIBILITY_LABELS: Record<SpaceVisibility, string> = {
  public: 'Public',
  private: 'Private',
};

export const SPACE_JOIN_POLICY_LABELS: Record<SpaceJoinPolicy, string> = {
  open: 'Open join',
  invite: 'Invite only',
  approval: 'Approval required',
};

export const SPACE_STATUS_LABELS: Record<SpaceStatus, string> = {
  active: 'Active',
  closed: 'Closed',
};

export const MEMBER_ROLE_LABELS: Record<MemberRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  moderator: 'Moderator',
  member: 'Member',
};

export const MEMBER_STATUS_LABELS: Record<MemberStatus, string> = {
  active: 'Active',
  left: 'Left',
  removed: 'Removed',
  banned: 'Banned',
};

export const CHANNEL_TYPE_LABELS: Record<ChannelType, string> = {
  discussion: 'Discussion',
  resources: 'Resources',
  dm: 'Direct message',
};

export const CHANNEL_STATUS_LABELS: Record<ChannelStatus, string> = {
  active: 'Active',
  closed: 'Closed',
};

export const CONNECTION_STATUS_LABELS: Record<ConnectionStatus, string> = {
  pending: 'Pending',
  accepted: 'Connected',
  declined: 'Declined',
  cancelled: 'Cancelled',
  disconnected: 'Disconnected',
};

export function isSpaceStaff(role: MemberRole | null | undefined): boolean {
  return role === 'owner' || role === 'admin' || role === 'moderator';
}

export function formatMessageTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export type { PublicProfileProjection };
