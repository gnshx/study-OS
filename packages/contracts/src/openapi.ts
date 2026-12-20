import { OpenApiGeneratorV31, OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  AiMessageCreateSchema,
  AiThreadCreateSchema,
  BuddyMemoryItemSchema,
  BuddyProposalSchema,
  GroundedAnswerSchema,
  NotebookCreateSchema,
} from './ai.js';
import {
  AuthBootstrapRequestSchema,
  AuthBootstrapResponseSchema,
  DataRequestCreateSchema,
  DataRequestSchema,
} from './auth.js';
import {
  ChannelSchema,
  MessageCreateSchema,
  MessageSchema,
  MessageUpdateSchema,
  ReadAckSchema,
  WsEventSchema,
} from './chat.js';
import {
  createPaginatedResponseSchema,
  ErrorEnvelopeSchema,
  HealthResponseSchema,
  IdempotencyKeySchema,
  IsoDateTimeSchema,
  PaginationQuerySchema,
  UuidSchema,
} from './common.js';
import {
  BlockCreateSchema,
  ConnectionActionSchema,
  ConnectionCreateSchema,
  ConnectionSchema,
  DiscoverQuerySchema,
} from './connection.js';
import {
  FocusCompletionSelfReportSchema,
  FocusReflectionSchema,
  FocusSessionActionSchema,
  FocusSessionCreateSchema,
  FocusSessionSchema,
  FocusSessionSnapshotSchema,
} from './focus.js';
import {
  PrivateNoteCreateSchema,
  ResourceLinkCreateSchema,
  ResourceSchema,
  ResourceUploadRequestSchema,
  ShareResourceSchema,
} from './library.js';
import {
  MilestoneCreateSchema,
  MilestoneSchema,
  MissionCreateSchema,
  MissionSchema,
  TaskCreateSchema,
  TaskProgressUpdateSchema,
  TaskSchema,
} from './mission.js';
import {
  PreferencesUpdateSchema,
  ProfileSchema,
  ProfileUpdateSchema,
  PublicProfileProjectionSchema,
} from './profile.js';
import { AppealCreateSchema, ModerationActionSchema, ReportCreateSchema } from './safety.js';
import {
  InviteCreateSchema,
  JoinRequestActionSchema,
  MemberRoleSchema,
  SpaceCreateSchema,
  SpaceSchema,
} from './space.js';
import { z } from './zod.js';

const IdParamSchema = z.object({ id: UuidSchema });
const UserIdParamSchema = z.object({ userId: UuidSchema });
const KeyParamSchema = z.object({ key: z.string().trim().min(1).max(120) });
const SpaceJoinRequestParamSchema = z.object({ id: UuidSchema, requestId: UuidSchema });
const SpaceMemberParamSchema = z.object({ id: UuidSchema, userId: UuidSchema });
const ResourceLinkParamSchema = z.object({ id: UuidSchema, resourceId: UuidSchema });
const IdempotencyHeaderSchema = z.object({
  'idempotency-key': IdempotencyKeySchema.optional(),
});

const ResourceLinkAttachBodyOpenApiSchema = z.object({ resourceId: UuidSchema }).strict();
const PushDeviceRegisterBodyOpenApiSchema = z
  .object({
    token: z.string().trim().min(1).max(4096),
    platform: z.enum(['android', 'ios', 'web']),
  })
  .strict();
const NotificationViewOpenApiSchema = z
  .object({
    id: UuidSchema,
    userId: UuidSchema,
    type: z.string().min(1).max(80),
    objectType: z.string().min(1).max(80),
    objectId: UuidSchema,
    readAt: IsoDateTimeSchema.nullable(),
    payloadMinimal: z.record(z.string(), z.unknown()),
    createdAt: IsoDateTimeSchema,
  })
  .strict();
const JobViewOpenApiSchema = z
  .object({
    id: UuidSchema,
    type: z.enum(['ingest', 'ai_answer', 'export', 'delete']),
    state: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']),
    attempt: z.number().int().min(0),
    maxAttempts: z.number().int().min(1),
    errorCode: z.string().nullable(),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
    finishedAt: IsoDateTimeSchema.nullable(),
  })
  .strict();
const GenericRecordOpenApiSchema = z.record(z.string(), z.unknown());
const OkTrueOpenApiSchema = z.object({ ok: z.literal(true) }).strict();

const PlannerQueryObjectSchema = z.object({
  from: IsoDateTimeSchema,
  to: IsoDateTimeSchema,
  timezone: z.string().trim().min(1).max(64),
});

const DevTokenRequestOpenApiSchema = z
  .object({
    email: z.string().trim().email().max(254),
    displayName: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

const TopicOpenApiSchema = z
  .object({
    id: UuidSchema,
    slug: z.string().min(1),
    label: z.string().min(1),
    discipline: z.string().min(1),
    parentId: UuidSchema.nullable(),
  })
  .strict();

const FocusParticipantViewOpenApiSchema = z
  .object({
    sessionId: UuidSchema,
    userId: UuidSchema,
    completionState: z.enum(['joined', 'left', 'reflected']),
    selfReport: FocusCompletionSelfReportSchema.nullable(),
    reflectionPrivate: z.string().trim().max(2000).nullable(),
    joinedAt: IsoDateTimeSchema,
    leftAt: IsoDateTimeSchema.nullable(),
    updatedAt: IsoDateTimeSchema,
  })
  .strict();

const SpaceJoinBodyOpenApiSchema = z
  .object({
    token: z.string().trim().min(1).max(256).optional(),
  })
  .strict();

const SpaceJoinResponseOpenApiSchema = z.union([
  z
    .object({
      joined: z.literal(true),
      alreadyMember: z.boolean(),
      status: z.literal('active'),
      role: MemberRoleSchema,
    })
    .strict(),
  z
    .object({
      joined: z.literal(false),
      pendingRequest: z.literal(true),
      joinRequest: z
        .object({
          id: UuidSchema,
          spaceId: UuidSchema,
          status: z.string().min(1),
          createdAt: IsoDateTimeSchema,
        })
        .strict(),
    })
    .strict(),
]);

const SpaceTransferBodyOpenApiSchema = z
  .object({
    newOwnerUserId: UuidSchema,
  })
  .strict();

const AppealViewOpenApiSchema = z
  .object({
    id: UuidSchema,
    requesterId: UuidSchema,
    actionId: UuidSchema,
    explanation: z.string().min(1).max(2000),
    state: z.enum(['pending', 'reviewed']),
    resolution: z.string().nullable(),
    reviewerId: UuidSchema.nullable(),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .strict();

const TelemetryEventBodyOpenApiSchema = z
  .object({
    eventType: z.string().trim().min(1).max(100),
    dimensions: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export interface OpenApiDocument {
  openapi: string;
  info: {
    title: string;
    version: string;
    description?: string;
  };
  servers?: Array<{
    url: string;
    description?: string;
  }>;
  paths?: Record<string, unknown>;
  components?: {
    schemas?: Record<string, unknown>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

const ErrorResponses = {
  400: {
    description: 'Validation or malformed request error',
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  },
  401: {
    description: 'Authentication required',
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  },
  403: {
    description: 'Forbidden action',
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  },
  404: {
    description: 'Resource not found or inaccessible',
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  },
  409: {
    description: 'Version or idempotency conflict',
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  },
};

export function buildOpenApiRegistry(): OpenAPIRegistry {
  const registry = new OpenAPIRegistry();

  // Register core reusable schemas
  registry.register('ErrorEnvelope', ErrorEnvelopeSchema);
  registry.register('HealthResponse', HealthResponseSchema);
  registry.register('AuthBootstrapRequest', AuthBootstrapRequestSchema);
  registry.register('AuthBootstrapResponse', AuthBootstrapResponseSchema);
  registry.register('DataRequestCreate', DataRequestCreateSchema);
  registry.register('DataRequest', DataRequestSchema);
  registry.register('Profile', ProfileSchema);
  registry.register('PublicProfileProjection', PublicProfileProjectionSchema);
  registry.register('ProfileUpdate', ProfileUpdateSchema);
  registry.register('PreferencesUpdate', PreferencesUpdateSchema);
  registry.register('Mission', MissionSchema);
  registry.register('MissionCreate', MissionCreateSchema);
  registry.register('Milestone', MilestoneSchema);
  registry.register('MilestoneCreate', MilestoneCreateSchema);
  registry.register('Task', TaskSchema);
  registry.register('TaskCreate', TaskCreateSchema);
  registry.register('TaskProgressUpdate', TaskProgressUpdateSchema);
  registry.register('FocusSession', FocusSessionSchema);
  registry.register('FocusSessionSnapshot', FocusSessionSnapshotSchema);
  registry.register('FocusSessionCreate', FocusSessionCreateSchema);
  registry.register('FocusSessionAction', FocusSessionActionSchema);
  registry.register('FocusReflection', FocusReflectionSchema);
  registry.register('Space', SpaceSchema);
  registry.register('SpaceCreate', SpaceCreateSchema);
  registry.register('InviteCreate', InviteCreateSchema);
  registry.register('JoinRequestAction', JoinRequestActionSchema);
  registry.register('Connection', ConnectionSchema);
  registry.register('ConnectionCreate', ConnectionCreateSchema);
  registry.register('ConnectionAction', ConnectionActionSchema);
  registry.register('BlockCreate', BlockCreateSchema);
  registry.register('Channel', ChannelSchema);
  registry.register('Message', MessageSchema);
  registry.register('MessageCreate', MessageCreateSchema);
  registry.register('MessageUpdate', MessageUpdateSchema);
  registry.register('ReadAck', ReadAckSchema);
  registry.register('WsEvent', WsEventSchema);
  registry.register('Resource', ResourceSchema);
  registry.register('ResourceUploadRequest', ResourceUploadRequestSchema);
  registry.register('ResourceLinkCreate', ResourceLinkCreateSchema);
  registry.register('PrivateNoteCreate', PrivateNoteCreateSchema);
  registry.register('ShareResource', ShareResourceSchema);
  registry.register('NotebookCreate', NotebookCreateSchema);
  registry.register('AiThreadCreate', AiThreadCreateSchema);
  registry.register('AiMessageCreate', AiMessageCreateSchema);
  registry.register('GroundedAnswer', GroundedAnswerSchema);
  registry.register('BuddyMemoryItem', BuddyMemoryItemSchema);
  registry.register('BuddyProposal', BuddyProposalSchema);
  registry.register('ReportCreate', ReportCreateSchema);
  registry.register('ModerationAction', ModerationActionSchema);
  registry.register('AppealCreate', AppealCreateSchema);

  // Health
  registry.registerPath({
    method: 'get',
    path: '/api/v1/health',
    tags: ['System'],
    summary: 'Service health check',
    responses: {
      200: {
        description: 'Service healthy',
        content: { 'application/json': { schema: HealthResponseSchema } },
      },
      503: {
        description: 'Service degraded',
        content: { 'application/json': { schema: HealthResponseSchema } },
      },
    },
  });

  // Auth & Profile
  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/dev-token',
    tags: ['Auth'],
    summary: 'Issue a development-only identity token (disabled in staging/production)',
    request: {
      body: { content: { 'application/json': { schema: DevTokenRequestOpenApiSchema } } },
    },
    responses: {
      200: {
        description: 'Development identity token issued',
        content: {
          'application/json': {
            schema: z.object({
              identityToken: z.string().min(1),
              expiresInSeconds: z.number().int().positive(),
            }),
          },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/bootstrap',
    tags: ['Auth'],
    summary: 'Bootstrap internal user account with adult attestation and terms acceptance',
    request: {
      body: { content: { 'application/json': { schema: AuthBootstrapRequestSchema } } },
    },
    responses: {
      200: {
        description: 'Account bootstrapped',
        content: { 'application/json': { schema: AuthBootstrapResponseSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/logout',
    tags: ['Auth'],
    summary: 'Clear authentication cookies and end local session',
    responses: {
      200: {
        description: 'Logged out',
        content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/topics',
    tags: ['Discovery'],
    summary: 'List curated study topics',
    responses: {
      200: {
        description: 'Topics list',
        content: {
          'application/json': { schema: z.object({ data: z.array(TopicOpenApiSchema) }) },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/me',
    tags: ['Profile'],
    summary: 'Get authenticated user profile',
    responses: {
      200: {
        description: 'Current user profile',
        content: { 'application/json': { schema: ProfileSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/me/profile',
    tags: ['Profile'],
    summary: 'Update authenticated user profile',
    request: {
      body: { content: { 'application/json': { schema: ProfileUpdateSchema } } },
    },
    responses: {
      200: {
        description: 'Updated profile',
        content: { 'application/json': { schema: ProfileSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/me/preferences',
    tags: ['Profile'],
    summary: 'Update authenticated user preferences and consent toggles',
    request: {
      body: { content: { 'application/json': { schema: PreferencesUpdateSchema } } },
    },
    responses: {
      200: {
        description: 'Preferences updated',
        content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/me/data-requests',
    tags: ['Privacy'],
    summary: 'List authenticated user export and deletion requests',
    responses: {
      200: {
        description: 'User data requests',
        content: {
          'application/json': { schema: z.object({ data: z.array(DataRequestSchema) }) },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/me/data-requests',
    tags: ['Privacy'],
    summary: 'Create export or account deletion request',
    request: {
      headers: IdempotencyHeaderSchema,
      body: { content: { 'application/json': { schema: DataRequestCreateSchema } } },
    },
    responses: {
      202: {
        description: 'Data request queued',
        content: { 'application/json': { schema: DataRequestSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/me/data-requests/{id}/export',
    tags: ['Privacy'],
    summary: 'Download authorized export bundle for an export request',
    request: {
      params: IdParamSchema,
    },
    responses: {
      200: {
        description: 'Authorized data export bundle',
        content: {
          'application/json': { schema: z.record(z.string(), z.unknown()) },
        },
      },
      ...ErrorResponses,
    },
  });

  // Discovery & Connections
  registry.registerPath({
    method: 'get',
    path: '/api/v1/discover',
    tags: ['Discovery'],
    summary: 'Discover eligible study partners (public projections only)',
    request: { query: DiscoverQuerySchema },
    responses: {
      200: {
        description: 'Paginated public profile projections',
        content: {
          'application/json': {
            schema: createPaginatedResponseSchema(PublicProfileProjectionSchema),
          },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/connections',
    tags: ['Connections'],
    summary: 'List connections for authenticated user',
    request: { query: PaginationQuerySchema },
    responses: {
      200: {
        description: 'Paginated connections',
        content: {
          'application/json': { schema: createPaginatedResponseSchema(ConnectionSchema) },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/connections',
    tags: ['Connections'],
    summary: 'Send connection request',
    request: {
      headers: IdempotencyHeaderSchema,
      body: { content: { 'application/json': { schema: ConnectionCreateSchema } } },
    },
    responses: {
      201: {
        description: 'Connection request created',
        content: { 'application/json': { schema: ConnectionSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/connections/{id}/actions',
    tags: ['Connections'],
    summary: 'Transition connection status',
    request: {
      params: IdParamSchema,
      body: { content: { 'application/json': { schema: ConnectionActionSchema } } },
    },
    responses: {
      200: {
        description: 'Updated connection',
        content: { 'application/json': { schema: ConnectionSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/blocks',
    tags: ['Safety'],
    summary: 'Block another user',
    request: {
      body: { content: { 'application/json': { schema: BlockCreateSchema } } },
    },
    responses: {
      201: {
        description: 'Block recorded',
        content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } },
      },
      ...ErrorResponses,
    },
  });

  // Spaces
  registry.registerPath({
    method: 'get',
    path: '/api/v1/spaces',
    tags: ['Spaces'],
    summary: 'List authorized spaces',
    request: { query: PaginationQuerySchema },
    responses: {
      200: {
        description: 'Paginated spaces',
        content: {
          'application/json': { schema: createPaginatedResponseSchema(SpaceSchema) },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/spaces',
    tags: ['Spaces'],
    summary: 'Create a study space',
    request: {
      headers: IdempotencyHeaderSchema,
      body: { content: { 'application/json': { schema: SpaceCreateSchema } } },
    },
    responses: {
      201: {
        description: 'Space created',
        content: { 'application/json': { schema: SpaceSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/spaces/{id}/invites',
    tags: ['Spaces'],
    summary: 'Create space invite token (returned once)',
    request: {
      params: IdParamSchema,
      body: { content: { 'application/json': { schema: InviteCreateSchema } } },
    },
    responses: {
      201: {
        description: 'Invite created',
        content: {
          'application/json': {
            schema: z.object({
              id: UuidSchema,
              token: z.string().min(1),
              expiresAt: IsoDateTimeSchema,
              maxUses: z.number().int().min(1),
            }),
          },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/spaces/{id}/join',
    tags: ['Spaces'],
    summary: 'Join an open space, redeem an invite token, or submit a join request',
    request: {
      params: IdParamSchema,
      headers: IdempotencyHeaderSchema,
      body: { content: { 'application/json': { schema: SpaceJoinBodyOpenApiSchema } } },
    },
    responses: {
      200: {
        description: 'Joined space or pending join request created',
        content: { 'application/json': { schema: SpaceJoinResponseOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/spaces/{id}/leave',
    tags: ['Spaces'],
    summary: 'Leave a study space',
    request: {
      params: IdParamSchema,
    },
    responses: {
      200: {
        description: 'Left space',
        content: {
          'application/json': {
            schema: z.object({ left: z.literal(true), spaceId: UuidSchema }).strict(),
          },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/spaces/{id}/transfer',
    tags: ['Spaces'],
    summary: 'Transfer space ownership to another active member',
    request: {
      params: IdParamSchema,
      body: { content: { 'application/json': { schema: SpaceTransferBodyOpenApiSchema } } },
    },
    responses: {
      200: {
        description: 'Ownership transferred',
        content: {
          'application/json': {
            schema: z
              .object({
                space: SpaceSchema,
                previousOwnerId: UuidSchema,
                newOwnerId: UuidSchema,
              })
              .strict(),
          },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/spaces/{id}/close',
    tags: ['Spaces'],
    summary: 'Close a study space',
    request: {
      params: IdParamSchema,
    },
    responses: {
      200: {
        description: 'Space closed',
        content: { 'application/json': { schema: SpaceSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/spaces/{id}/join-requests/{requestId}/actions',
    tags: ['Spaces'],
    summary: 'Approve or decline a join request',
    request: {
      params: SpaceJoinRequestParamSchema,
      body: { content: { 'application/json': { schema: JoinRequestActionSchema } } },
    },
    responses: {
      200: {
        description: 'Join request updated',
        content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } },
      },
      ...ErrorResponses,
    },
  });

  // Chat
  registry.registerPath({
    method: 'get',
    path: '/api/v1/channels/{id}/messages',
    tags: ['Chat'],
    summary: 'List messages in sequence order',
    request: {
      params: IdParamSchema,
      query: PaginationQuerySchema,
    },
    responses: {
      200: {
        description: 'Paginated messages',
        content: {
          'application/json': { schema: createPaginatedResponseSchema(MessageSchema) },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/channels/{id}/messages',
    tags: ['Chat'],
    summary: 'Post a message to a channel',
    request: {
      params: IdParamSchema,
      headers: IdempotencyHeaderSchema,
      body: { content: { 'application/json': { schema: MessageCreateSchema } } },
    },
    responses: {
      201: {
        description: 'Message persisted',
        content: { 'application/json': { schema: MessageSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/v1/channels/{id}/read',
    tags: ['Chat'],
    summary: 'Advance monotonic read watermark',
    request: {
      params: IdParamSchema,
      body: { content: { 'application/json': { schema: ReadAckSchema } } },
    },
    responses: {
      200: {
        description: 'Read watermark acknowledged',
        content: { 'application/json': { schema: ReadAckSchema } },
      },
      ...ErrorResponses,
    },
  });

  // Missions & Planner
  registry.registerPath({
    method: 'get',
    path: '/api/v1/missions',
    tags: ['Missions'],
    summary: 'List authorized missions',
    request: { query: PaginationQuerySchema },
    responses: {
      200: {
        description: 'Paginated missions',
        content: {
          'application/json': { schema: createPaginatedResponseSchema(MissionSchema) },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/missions',
    tags: ['Missions'],
    summary: 'Create a personal or space mission',
    request: {
      headers: IdempotencyHeaderSchema,
      body: { content: { 'application/json': { schema: MissionCreateSchema } } },
    },
    responses: {
      201: {
        description: 'Mission created',
        content: { 'application/json': { schema: MissionSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/missions/{id}/milestones',
    tags: ['Missions'],
    summary: 'Create milestone in mission',
    request: {
      params: IdParamSchema,
      body: { content: { 'application/json': { schema: MilestoneCreateSchema } } },
    },
    responses: {
      201: {
        description: 'Milestone created',
        content: { 'application/json': { schema: MilestoneSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/milestones/{id}/tasks',
    tags: ['Missions'],
    summary: 'Create task in milestone',
    request: {
      params: IdParamSchema,
      body: { content: { 'application/json': { schema: TaskCreateSchema } } },
    },
    responses: {
      201: {
        description: 'Task created',
        content: { 'application/json': { schema: TaskSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/v1/tasks/{id}/progress',
    tags: ['Missions'],
    summary: 'Update authenticated user progress on a task',
    request: {
      params: IdParamSchema,
      body: { content: { 'application/json': { schema: TaskProgressUpdateSchema } } },
    },
    responses: {
      200: {
        description: 'Task progress updated',
        content: {
          'application/json': {
            schema: z.object({
              taskId: UuidSchema,
              state: z.enum(['todo', 'in_progress', 'done']),
              version: z.number().int().min(1),
            }),
          },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/planner',
    tags: ['Planner'],
    summary: 'Get authorized due tasks and upcoming sessions for date range',
    request: { query: PlannerQueryObjectSchema },
    responses: {
      200: {
        description: 'Planner agenda',
        content: {
          'application/json': {
            schema: z.object({
              tasks: z.array(TaskSchema),
              sessions: z.array(FocusSessionSchema),
            }),
          },
        },
      },
      ...ErrorResponses,
    },
  });

  // Focus Sessions
  registry.registerPath({
    method: 'post',
    path: '/api/v1/sessions',
    tags: ['Focus'],
    summary: 'Create focus session',
    request: {
      headers: IdempotencyHeaderSchema,
      body: { content: { 'application/json': { schema: FocusSessionCreateSchema } } },
    },
    responses: {
      201: {
        description: 'Focus session created',
        content: { 'application/json': { schema: FocusSessionSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/sessions/{id}/actions',
    tags: ['Focus'],
    summary: 'Transition focus session timer state',
    request: {
      params: IdParamSchema,
      body: { content: { 'application/json': { schema: FocusSessionActionSchema } } },
    },
    responses: {
      200: {
        description: 'Updated session snapshot',
        content: { 'application/json': { schema: FocusSessionSnapshotSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/sessions/{id}/join',
    tags: ['Focus'],
    summary: 'Join a focus session',
    request: {
      params: IdParamSchema,
    },
    responses: {
      200: {
        description: 'Participant record updated',
        content: { 'application/json': { schema: FocusParticipantViewOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/sessions/{id}/leave',
    tags: ['Focus'],
    summary: 'Leave a focus session',
    request: {
      params: IdParamSchema,
    },
    responses: {
      200: {
        description: 'Participant record updated',
        content: { 'application/json': { schema: FocusParticipantViewOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/v1/sessions/{id}/reflection',
    tags: ['Focus'],
    summary: 'Save private session reflection',
    request: {
      params: IdParamSchema,
      headers: IdempotencyHeaderSchema,
      body: { content: { 'application/json': { schema: FocusReflectionSchema } } },
    },
    responses: {
      200: {
        description: 'Reflection saved',
        content: { 'application/json': { schema: FocusParticipantViewOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  // Library
  registry.registerPath({
    method: 'post',
    path: '/api/v1/resources/uploads',
    tags: ['Library'],
    summary: 'Initiate PDF resource upload',
    request: {
      headers: IdempotencyHeaderSchema,
      body: { content: { 'application/json': { schema: ResourceUploadRequestSchema } } },
    },
    responses: {
      201: {
        description: 'Upload target issued',
        content: {
          'application/json': {
            schema: z.object({
              resourceId: UuidSchema,
              versionId: UuidSchema,
              uploadKey: z.string().min(1),
              uploadUrl: z.string().url(),
              expiresAt: IsoDateTimeSchema,
            }),
          },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/resources/links',
    tags: ['Library'],
    summary: 'Save http/https reference link',
    request: {
      body: { content: { 'application/json': { schema: ResourceLinkCreateSchema } } },
    },
    responses: {
      201: {
        description: 'Link resource created',
        content: { 'application/json': { schema: ResourceSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/resources/{id}/notes',
    tags: ['Library'],
    summary: 'Create private note on resource',
    request: {
      params: IdParamSchema,
      body: { content: { 'application/json': { schema: PrivateNoteCreateSchema } } },
    },
    responses: {
      201: {
        description: 'Private note saved',
        content: { 'application/json': { schema: z.object({ id: UuidSchema }) } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/resources/{id}/share',
    tags: ['Library'],
    summary: 'Copy-on-share private resource into authorized space',
    request: {
      params: IdParamSchema,
      body: { content: { 'application/json': { schema: ShareResourceSchema } } },
    },
    responses: {
      201: {
        description: 'Shared copy created',
        content: { 'application/json': { schema: ResourceSchema } },
      },
      ...ErrorResponses,
    },
  });

  // Notebooks & AI
  registry.registerPath({
    method: 'post',
    path: '/api/v1/notebooks',
    tags: ['AI'],
    summary: 'Create personal or space notebook',
    request: {
      body: { content: { 'application/json': { schema: NotebookCreateSchema } } },
    },
    responses: {
      201: {
        description: 'Notebook created',
        content: { 'application/json': { schema: z.object({ id: UuidSchema }) } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/notebooks/{id}/threads',
    tags: ['AI'],
    summary: 'Create personal Q&A or Buddy thread',
    request: {
      params: IdParamSchema,
      body: { content: { 'application/json': { schema: AiThreadCreateSchema } } },
    },
    responses: {
      201: {
        description: 'Thread created',
        content: { 'application/json': { schema: z.object({ id: UuidSchema }) } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/threads/{id}/messages',
    tags: ['AI'],
    summary: 'Submit AI question job',
    request: {
      params: IdParamSchema,
      headers: IdempotencyHeaderSchema,
      body: { content: { 'application/json': { schema: AiMessageCreateSchema } } },
    },
    responses: {
      202: {
        description: 'AI job queued',
        content: { 'application/json': { schema: z.object({ jobId: UuidSchema }) } },
      },
      ...ErrorResponses,
    },
  });

  // Safety & Moderation
  registry.registerPath({
    method: 'post',
    path: '/api/v1/reports',
    tags: ['Safety'],
    summary: 'Submit safety report',
    request: {
      body: { content: { 'application/json': { schema: ReportCreateSchema } } },
    },
    responses: {
      201: {
        description: 'Report acknowledged',
        content: { 'application/json': { schema: z.object({ id: UuidSchema }) } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/admin/reports/{id}/actions',
    tags: ['Moderation'],
    summary: 'Record staff moderation action with audit reason',
    request: {
      params: IdParamSchema,
      body: { content: { 'application/json': { schema: ModerationActionSchema } } },
    },
    responses: {
      200: {
        description: 'Moderation action recorded',
        content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/appeals/mine',
    tags: ['Safety'],
    summary: 'List authenticated user appeals',
    responses: {
      200: {
        description: 'User appeals list',
        content: {
          'application/json': { schema: z.object({ data: z.array(AppealViewOpenApiSchema) }) },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/appeals',
    tags: ['Safety'],
    summary: 'Appeal a moderation action',
    request: {
      body: { content: { 'application/json': { schema: AppealCreateSchema } } },
    },
    responses: {
      201: {
        description: 'Appeal submitted',
        content: { 'application/json': { schema: z.object({ id: UuidSchema }) } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/telemetry/events',
    tags: ['Telemetry'],
    summary: 'Record allow-listed pseudonymous telemetry event',
    request: {
      body: { content: { 'application/json': { schema: TelemetryEventBodyOpenApiSchema } } },
    },
    responses: {
      202: {
        description: 'Telemetry event processed',
        content: {
          'application/json': { schema: z.object({ accepted: z.boolean() }).strict() },
        },
      },
      ...ErrorResponses,
    },
  });

  // Auth mode & personal goals
  registry.registerPath({
    method: 'get',
    path: '/api/v1/auth/mode',
    tags: ['Auth'],
    summary: 'Return active authentication mode',
    responses: {
      200: {
        description: 'Authentication mode',
        content: {
          'application/json': {
            schema: z.object({ authMode: z.enum(['dev_fixture', 'oidc']) }).strict(),
          },
        },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/me/goals',
    tags: ['Profile'],
    summary: 'Create a personal study goal',
    request: {
      body: { content: { 'application/json': { schema: GenericRecordOpenApiSchema } } },
    },
    responses: {
      201: {
        description: 'Goal created',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/me/goals/{id}',
    tags: ['Profile'],
    summary: 'Delete a personal study goal',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Goal deleted',
        content: { 'application/json': { schema: OkTrueOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  // Blocks
  registry.registerPath({
    method: 'get',
    path: '/api/v1/blocks',
    tags: ['Safety'],
    summary: 'List users blocked by the authenticated user',
    responses: {
      200: {
        description: 'Blocked users list',
        content: {
          'application/json': { schema: z.object({ data: z.array(GenericRecordOpenApiSchema) }) },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/blocks/{userId}',
    tags: ['Safety'],
    summary: 'Remove a user block',
    request: { params: UserIdParamSchema },
    responses: {
      200: {
        description: 'Block removed',
        content: { 'application/json': { schema: OkTrueOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  // Spaces detail, moderation & channels
  registry.registerPath({
    method: 'get',
    path: '/api/v1/spaces/{id}',
    tags: ['Spaces'],
    summary: 'Get authorized space detail or public summary',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Space detail or summary',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/spaces/{id}/join-requests',
    tags: ['Spaces'],
    summary: 'List join requests for a space (staff only)',
    request: {
      params: IdParamSchema,
      query: z.object({
        status: z.enum(['pending', 'approved', 'declined', 'cancelled']).optional(),
      }),
    },
    responses: {
      200: {
        description: 'Join requests list',
        content: {
          'application/json': { schema: z.object({ data: z.array(GenericRecordOpenApiSchema) }) },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/spaces/{id}/members/{userId}',
    tags: ['Spaces'],
    summary: 'Update member role or status in a space',
    request: {
      params: SpaceMemberParamSchema,
      body: {
        content: {
          'application/json': {
            schema: z
              .object({
                role: MemberRoleSchema.optional(),
                status: z.enum(['active', 'removed', 'banned']).optional(),
              })
              .strict(),
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Updated member record',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/spaces/{id}/channels',
    tags: ['Chat'],
    summary: 'List channels in a space',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Space channels',
        content: { 'application/json': { schema: z.object({ data: z.array(ChannelSchema) }) } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/spaces/{id}/channels',
    tags: ['Chat'],
    summary: 'Create a channel in a space',
    request: {
      params: IdParamSchema,
      body: {
        content: {
          'application/json': {
            schema: z
              .object({
                type: z.enum(['discussion', 'resources']),
                title: z.string().trim().min(1).max(120),
              })
              .strict(),
          },
        },
      },
    },
    responses: {
      201: {
        description: 'Channel created',
        content: { 'application/json': { schema: ChannelSchema } },
      },
      ...ErrorResponses,
    },
  });

  // Chat messages edit/delete
  registry.registerPath({
    method: 'patch',
    path: '/api/v1/messages/{id}',
    tags: ['Chat'],
    summary: 'Edit own message in an active channel',
    request: {
      params: IdParamSchema,
      body: { content: { 'application/json': { schema: MessageUpdateSchema } } },
    },
    responses: {
      200: {
        description: 'Updated message',
        content: { 'application/json': { schema: MessageSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/messages/{id}',
    tags: ['Chat'],
    summary: 'Tombstone-delete a message (author or space moderator)',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Deleted message tombstone',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  // Notifications & Push Devices
  registry.registerPath({
    method: 'get',
    path: '/api/v1/notifications',
    tags: ['Notifications'],
    summary: 'List in-app notifications for the authenticated user',
    request: {
      query: z.object({ unreadOnly: z.coerce.boolean().optional() }),
    },
    responses: {
      200: {
        description: 'Notifications list',
        content: {
          'application/json': {
            schema: z.object({ data: z.array(NotificationViewOpenApiSchema) }),
          },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/v1/notifications/{id}/read',
    tags: ['Notifications'],
    summary: 'Mark a notification as read',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Notification marked read',
        content: { 'application/json': { schema: OkTrueOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/notifications/devices',
    tags: ['Notifications'],
    summary: 'Register an encrypted push notification device token',
    request: {
      body: { content: { 'application/json': { schema: PushDeviceRegisterBodyOpenApiSchema } } },
    },
    responses: {
      201: {
        description: 'Push device registered',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/notifications/devices/{id}',
    tags: ['Notifications'],
    summary: 'Remove a registered push notification device',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Push device removed',
        content: { 'application/json': { schema: OkTrueOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  // Missions detail, membership & linked resources
  registry.registerPath({
    method: 'get',
    path: '/api/v1/missions/{id}',
    tags: ['Missions'],
    summary: 'Get mission detail with milestones, tasks, progress, and linked resources',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Mission detail',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/missions/{id}',
    tags: ['Missions'],
    summary: 'Update mission metadata or status with optimistic concurrency',
    request: {
      params: IdParamSchema,
      body: { content: { 'application/json': { schema: GenericRecordOpenApiSchema } } },
    },
    responses: {
      200: {
        description: 'Updated mission',
        content: { 'application/json': { schema: MissionSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/missions/{id}/join',
    tags: ['Missions'],
    summary: 'Join an authorized space mission',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Joined mission',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/missions/{id}/leave',
    tags: ['Missions'],
    summary: 'Leave a space mission',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Left mission',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/missions/{id}/resources',
    tags: ['Missions'],
    summary: 'Attach a scope-compatible resource to a mission',
    request: {
      params: IdParamSchema,
      body: { content: { 'application/json': { schema: ResourceLinkAttachBodyOpenApiSchema } } },
    },
    responses: {
      201: {
        description: 'Resource attached to mission',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/missions/{id}/resources/{resourceId}',
    tags: ['Missions'],
    summary: 'Detach a resource from a mission',
    request: { params: ResourceLinkParamSchema },
    responses: {
      200: {
        description: 'Resource detached from mission',
        content: { 'application/json': { schema: OkTrueOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  // Focus sessions list, detail & linked resources
  registry.registerPath({
    method: 'get',
    path: '/api/v1/sessions',
    tags: ['Focus'],
    summary: 'List authorized focus sessions',
    request: {
      query: z.object({
        state: z.enum(['scheduled', 'running', 'paused', 'completed', 'cancelled']).optional(),
      }),
    },
    responses: {
      200: {
        description: 'Focus sessions list with serverTime',
        content: {
          'application/json': {
            schema: z
              .object({
                data: z.array(FocusSessionSchema),
                serverTime: IsoDateTimeSchema,
              })
              .strict(),
          },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/sessions/{id}',
    tags: ['Focus'],
    summary: 'Get focus session detail with participant record and linked resources',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Focus session detail',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/sessions/{id}/resources',
    tags: ['Focus'],
    summary: 'Attach a scope-compatible resource to a focus session',
    request: {
      params: IdParamSchema,
      body: { content: { 'application/json': { schema: ResourceLinkAttachBodyOpenApiSchema } } },
    },
    responses: {
      201: {
        description: 'Resource attached to focus session',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/sessions/{id}/resources/{resourceId}',
    tags: ['Focus'],
    summary: 'Detach a resource from a focus session',
    request: { params: ResourceLinkParamSchema },
    responses: {
      200: {
        description: 'Resource detached from focus session',
        content: { 'application/json': { schema: OkTrueOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  // Library & Notes
  registry.registerPath({
    method: 'get',
    path: '/api/v1/resources',
    tags: ['Library'],
    summary: 'List authorized resources',
    responses: {
      200: {
        description: 'Resources list',
        content: { 'application/json': { schema: z.object({ data: z.array(ResourceSchema) }) } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/resources/{id}',
    tags: ['Library'],
    summary: 'Get authorized resource detail and current version metadata',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Resource detail',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/resources/{id}/complete-upload',
    tags: ['Library'],
    summary: 'Verify uploaded PDF and run ingest pipeline',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Upload completed and processed',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/resources/{id}/read-url',
    tags: ['Library'],
    summary: 'Mint short-lived signed read URL for an authorized PDF resource',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Short-lived signed read URL',
        content: {
          'application/json': {
            schema: z
              .object({
                readUrl: z.string().url(),
                expiresInSeconds: z.number().int().positive(),
              })
              .strict(),
          },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/resources/{id}',
    tags: ['Library'],
    summary: 'Soft-delete an authorized resource and purge storage object best-effort',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Resource deleted',
        content: { 'application/json': { schema: OkTrueOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/resources/{id}/notes',
    tags: ['Library'],
    summary: 'List private notes authored by the caller for a resource',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Private notes list',
        content: {
          'application/json': { schema: z.object({ data: z.array(GenericRecordOpenApiSchema) }) },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/notes/{id}',
    tags: ['Library'],
    summary: 'Update a private note',
    request: {
      params: IdParamSchema,
      body: { content: { 'application/json': { schema: GenericRecordOpenApiSchema } } },
    },
    responses: {
      200: {
        description: 'Updated private note',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/notes/{id}',
    tags: ['Library'],
    summary: 'Delete a private note',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Private note deleted',
        content: { 'application/json': { schema: OkTrueOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  // Notebooks & Threads
  registry.registerPath({
    method: 'get',
    path: '/api/v1/notebooks',
    tags: ['AI'],
    summary: 'List authorized notebooks',
    responses: {
      200: {
        description: 'Notebooks list',
        content: {
          'application/json': { schema: z.object({ data: z.array(GenericRecordOpenApiSchema) }) },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/notebooks/{id}',
    tags: ['AI'],
    summary: 'Get notebook detail with attached resources and threads',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Notebook detail',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/v1/notebooks/{id}/resources',
    tags: ['AI'],
    summary: 'Replace attached resources on a notebook',
    request: {
      params: IdParamSchema,
      body: { content: { 'application/json': { schema: GenericRecordOpenApiSchema } } },
    },
    responses: {
      200: {
        description: 'Notebook resources updated',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/threads/{id}/messages',
    tags: ['AI'],
    summary: 'List messages and post-hoc ACL-checked citations in an AI thread',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Thread messages',
        content: {
          'application/json': { schema: z.object({ data: z.array(GenericRecordOpenApiSchema) }) },
        },
      },
      ...ErrorResponses,
    },
  });

  // Buddy
  registry.registerPath({
    method: 'get',
    path: '/api/v1/buddy/memory',
    tags: ['Buddy'],
    summary: 'List consented StudyBuddy memory items for the authenticated user',
    responses: {
      200: {
        description: 'Buddy memory items',
        content: {
          'application/json': { schema: z.object({ data: z.array(BuddyMemoryItemSchema) }) },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/buddy/memory/{key}',
    tags: ['Buddy'],
    summary: 'Upsert a consented StudyBuddy memory item',
    request: {
      params: KeyParamSchema,
      body: { content: { 'application/json': { schema: GenericRecordOpenApiSchema } } },
    },
    responses: {
      200: {
        description: 'Updated Buddy memory item',
        content: { 'application/json': { schema: BuddyMemoryItemSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/buddy/memory/{key}',
    tags: ['Buddy'],
    summary: 'Delete a StudyBuddy memory item',
    request: { params: KeyParamSchema },
    responses: {
      200: {
        description: 'Buddy memory item deleted',
        content: { 'application/json': { schema: OkTrueOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/buddy/suggestions',
    tags: ['Buddy'],
    summary: 'Generate a StudyBuddy suggestion and optional proposal',
    request: {
      body: { content: { 'application/json': { schema: GenericRecordOpenApiSchema } } },
    },
    responses: {
      201: {
        description: 'Buddy suggestion generated',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/buddy/proposals',
    tags: ['Buddy'],
    summary: 'List StudyBuddy proposals for the authenticated user',
    responses: {
      200: {
        description: 'Buddy proposals',
        content: {
          'application/json': { schema: z.object({ data: z.array(BuddyProposalSchema) }) },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/buddy/proposals/{id}/confirm',
    tags: ['Buddy'],
    summary: 'Explicitly confirm and apply a pending StudyBuddy proposal',
    request: {
      params: IdParamSchema,
      headers: IdempotencyHeaderSchema,
    },
    responses: {
      200: {
        description: 'Proposal applied',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/buddy/proposals/{id}/reject',
    tags: ['Buddy'],
    summary: 'Reject a pending StudyBuddy proposal',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Proposal rejected',
        content: { 'application/json': { schema: GenericRecordOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  // Jobs
  registry.registerPath({
    method: 'get',
    path: '/api/v1/jobs/{id}',
    tags: ['Jobs'],
    summary: 'Get status for an async job requested by the authenticated user',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Job status',
        content: { 'application/json': { schema: JobViewOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/jobs/{id}/cancel',
    tags: ['Jobs'],
    summary: 'Cancel a queued or running job and release reserved usage ledger units',
    request: { params: IdParamSchema },
    responses: {
      200: {
        description: 'Job cancelled',
        content: { 'application/json': { schema: JobViewOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  // Admin Moderation list & appeal review
  registry.registerPath({
    method: 'get',
    path: '/api/v1/admin/reports',
    tags: ['Moderation'],
    summary: 'List safety reports (staff only)',
    request: {
      query: z.object({
        status: z.enum(['open', 'in_review', 'resolved', 'dismissed']).optional(),
      }),
    },
    responses: {
      200: {
        description: 'Reports list',
        content: {
          'application/json': { schema: z.object({ data: z.array(GenericRecordOpenApiSchema) }) },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/admin/appeals',
    tags: ['Moderation'],
    summary: 'List moderation appeals (staff only)',
    responses: {
      200: {
        description: 'Appeals list',
        content: {
          'application/json': { schema: z.object({ data: z.array(AppealViewOpenApiSchema) }) },
        },
      },
      ...ErrorResponses,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/admin/appeals/{id}/review',
    tags: ['Moderation'],
    summary: 'Review and resolve a pending appeal (staff only, no self-review)',
    request: {
      params: IdParamSchema,
      body: {
        content: {
          'application/json': {
            schema: z.object({ resolution: z.string().trim().min(5).max(1000) }).strict(),
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Appeal reviewed',
        content: { 'application/json': { schema: AppealViewOpenApiSchema } },
      },
      ...ErrorResponses,
    },
  });

  return registry;
}

export function buildOpenApiDocument(): OpenApiDocument {
  const registry = buildOpenApiRegistry();
  const generator = new OpenApiGeneratorV31(registry.definitions);
  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'StudyOS API',
      version: '0.1.0',
      description: 'StudyOS v1 REST contract generated from @studyos/contracts Zod schemas.',
    },
    servers: [{ url: 'http://localhost:4000', description: 'Local development API' }],
  }) as unknown as OpenApiDocument;
}
