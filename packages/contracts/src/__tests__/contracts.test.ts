import { describe, expect, it } from 'vitest';
import {
  AiMessageCreateSchema,
  AiThreadCreateSchema,
  AvailabilityWindowSchema,
  BuddyMemoryItemSchema,
  buildOpenApiDocument,
  computeRemainingSeconds,
  createPaginatedResponseSchema,
  ErrorEnvelopeSchema,
  FocusReflectionSchema,
  FocusSessionCreateSchema,
  GroundedAnswerSchema,
  MAX_AI_MESSAGE_CHARS,
  MAX_PDF_BYTES,
  NotebookCreateSchema,
  PaginationQuerySchema,
  PublicProfileProjectionSchema,
  ResourceLinkCreateSchema,
  ResourceUploadRequestSchema,
  UuidSchema,
} from '../index.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const SPACE_ID = '22222222-2222-4222-8222-222222222222';
const MISSION_ID = '33333333-3333-4333-8333-333333333333';
const RESOURCE_ID = '44444444-4444-4444-8444-444444444444';
const VERSION_ID = '55555555-5555-4555-8555-555555555555';
const CHUNK_ID = '66666666-6666-4666-8666-666666666666';

describe('common contracts', () => {
  it('validates the canonical error envelope', () => {
    const valid = ErrorEnvelopeSchema.parse({
      error: {
        code: 'VERSION_CONFLICT',
        message: 'This item changed. Refresh and try again.',
        requestId: 'req_example',
        details: { currentVersion: 4 },
      },
    });
    expect(valid.error.code).toBe('VERSION_CONFLICT');

    expect(() =>
      ErrorEnvelopeSchema.parse({
        error: {
          code: 'UNKNOWN_CODE',
          message: 'Oops',
          requestId: 'req_1',
        },
      }),
    ).toThrow();
  });

  it('enforces pagination defaults and bounds', () => {
    expect(PaginationQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(PaginationQuerySchema.parse({ limit: '50', cursor: 'abc' })).toEqual({
      limit: 50,
      cursor: 'abc',
    });
    expect(() => PaginationQuerySchema.parse({ limit: 0 })).toThrow();
    expect(() => PaginationQuerySchema.parse({ limit: 101 })).toThrow();

    const paginated = createPaginatedResponseSchema(UuidSchema).parse({
      data: [USER_ID],
      nextCursor: null,
    });
    expect(paginated.data).toHaveLength(1);
  });
});

describe('profile contracts', () => {
  it('validates availability window start < end', () => {
    expect(
      AvailabilityWindowSchema.parse({
        weekday: 1,
        localStart: '09:00',
        localEnd: '11:30',
        timezone: 'UTC',
      }).weekday,
    ).toBe(1);

    expect(() =>
      AvailabilityWindowSchema.parse({
        weekday: 1,
        localStart: '12:00',
        localEnd: '12:00',
        timezone: 'UTC',
      }),
    ).toThrow(/earlier/);

    expect(() =>
      AvailabilityWindowSchema.parse({
        weekday: 1,
        localStart: '15:00',
        localEnd: '10:00',
        timezone: 'UTC',
      }),
    ).toThrow(/earlier/);
  });

  it('rejects private fields in PublicProfileProjectionSchema', () => {
    expect(() =>
      PublicProfileProjectionSchema.parse({
        userId: USER_ID,
        displayName: 'Alex',
        avatarResourceId: null,
        universityLabel: 'State U',
        fieldOfStudy: 'CS',
        declaredLevel: 'intermediate',
        bio: 'Preparing for exams',
        style: 'quiet_focus',
        topicIds: [],
        languages: ['en'],
        discoverableGoals: [],
        email: 'alex@example.edu',
      }),
    ).toThrow();
  });
});

describe('library and AI contracts', () => {
  it('accepts http/https links and rejects javascript:/data:/file: schemes', () => {
    expect(
      ResourceLinkCreateSchema.parse({
        url: 'https://arxiv.org/abs/1706.03762',
        title: 'Attention paper',
        scope: 'personal',
        spaceId: null,
      }).url,
    ).toBe('https://arxiv.org/abs/1706.03762');

    expect(
      ResourceLinkCreateSchema.parse({
        url: 'http://localhost:8080/notes',
        title: 'Local notes',
        scope: 'space',
        spaceId: SPACE_ID,
      }).scope,
    ).toBe('space');

    for (const badUrl of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'ftp://example.com/file.pdf',
      'https://user:pass@example.com/file.pdf',
      'https://token@example.com/file.pdf',
    ]) {
      expect(() =>
        ResourceLinkCreateSchema.parse({
          url: badUrl,
          title: 'Bad link',
          scope: 'personal',
          spaceId: null,
        }),
      ).toThrow(/http or https/);
    }
  });

  it('aligns notebook title, focus reflection, and buddy memory key caps with DB and API', () => {
    expect(
      NotebookCreateSchema.parse({
        scope: 'personal',
        spaceId: null,
        title: 't'.repeat(160),
      }).title,
    ).toHaveLength(160);
    expect(() =>
      NotebookCreateSchema.parse({
        scope: 'personal',
        spaceId: null,
        title: 't'.repeat(161),
      }),
    ).toThrow();

    expect(
      FocusReflectionSchema.parse({
        selfReport: 'completed_goal',
        reflectionPrivate: 'r'.repeat(2000),
      }).reflectionPrivate,
    ).toHaveLength(2000);
    expect(() =>
      FocusReflectionSchema.parse({
        selfReport: 'completed_goal',
        reflectionPrivate: 'r'.repeat(2001),
      }),
    ).toThrow();

    expect(
      BuddyMemoryItemSchema.parse({
        key: 'k'.repeat(120),
        valueJson: { goal: 'focus' },
        sourceRef: null,
        consentVersion: 'v1',
        updatedAt: '2026-12-19T09:00:00Z',
        expiresAt: null,
      }).key,
    ).toHaveLength(120);
    expect(() =>
      BuddyMemoryItemSchema.parse({
        key: 'k'.repeat(121),
        valueJson: { goal: 'focus' },
        sourceRef: null,
        consentVersion: 'v1',
        updatedAt: '2026-12-19T09:00:00Z',
        expiresAt: null,
      }),
    ).toThrow();
  });

  it('enforces PDF upload MIME and 20MB limit', () => {
    expect(
      ResourceUploadRequestSchema.parse({
        fileName: 'notes.pdf',
        mime: 'application/pdf',
        declaredSizeBytes: MAX_PDF_BYTES,
        scope: 'personal',
        spaceId: null,
        title: 'Notes',
      }).declaredSizeBytes,
    ).toBe(MAX_PDF_BYTES);

    expect(() =>
      ResourceUploadRequestSchema.parse({
        fileName: 'big.pdf',
        mime: 'application/pdf',
        declaredSizeBytes: MAX_PDF_BYTES + 1,
        scope: 'personal',
        spaceId: null,
        title: 'Big',
      }),
    ).toThrow();

    expect(() =>
      ResourceUploadRequestSchema.parse({
        fileName: 'archive.zip',
        mime: 'application/zip',
        declaredSizeBytes: 1024,
        scope: 'personal',
        spaceId: null,
        title: 'Zip',
      }),
    ).toThrow();
  });

  it('enforces AI message length, ADR-001 buddy thread rule, and grounded answer citations', () => {
    expect(
      AiThreadCreateSchema.parse({ purpose: 'buddy', notebookId: null }).purpose,
    ).toBe('buddy');
    expect(() =>
      AiThreadCreateSchema.parse({ purpose: 'qa', notebookId: null }),
    ).toThrow(/notebookId/);

    expect(() =>
      AiMessageCreateSchema.parse({ content: 'a'.repeat(MAX_AI_MESSAGE_CHARS + 1) }),
    ).toThrow();

    expect(
      GroundedAnswerSchema.parse({
        status: 'abstained',
        answer: 'No supporting excerpt found.',
        citations: [],
      }).status,
    ).toBe('abstained');

    expect(() =>
      GroundedAnswerSchema.parse({
        status: 'grounded',
        answer: 'Unsupported claim.',
        citations: [],
      }),
    ).toThrow();

    expect(
      GroundedAnswerSchema.parse({
        status: 'grounded',
        answer: 'Supported claim [1].',
        citations: [
          {
            ordinal: 1,
            resourceId: RESOURCE_ID,
            versionId: VERSION_ID,
            chunkId: CHUNK_ID,
            pageStart: 9,
            pageEnd: 9,
            excerpt: 'Illustrative source excerpt.',
          },
        ],
      }).citations,
    ).toHaveLength(1);
  });
});

describe('focus contracts and timer math', () => {
  it('validates focus scope parent invariants and duration bounds', () => {
    expect(
      FocusSessionCreateSchema.parse({
        scope: 'mission',
        spaceId: null,
        missionId: MISSION_ID,
        title: 'Proof practice',
        durationSeconds: 1500,
      }).scope,
    ).toBe('mission');

    expect(() =>
      FocusSessionCreateSchema.parse({
        scope: 'mission',
        spaceId: SPACE_ID,
        missionId: MISSION_ID,
        title: 'Invalid dual scope',
        durationSeconds: 1500,
      }),
    ).toThrow();

    expect(() =>
      FocusSessionCreateSchema.parse({
        scope: 'personal',
        spaceId: null,
        missionId: null,
        title: 'Too short',
        durationSeconds: 30,
      }),
    ).toThrow();
  });

  it('computes remaining seconds for running, paused, clamped, and completed states', () => {
    const runningSince = '2026-12-19T05:30:00.000Z';
    const twoMinutesLaterMs = Date.parse('2026-12-19T05:32:00.000Z');
    const oneHourLaterMs = Date.parse('2026-12-19T06:30:00.000Z');

    // Running: 1500 - 300 - 120 = 1080
    expect(
      computeRemainingSeconds(
        {
          state: 'running',
          durationSeconds: 1500,
          accumulatedSeconds: 300,
          runningSince,
        },
        twoMinutesLaterMs,
      ),
    ).toBe(1080);

    // Paused ignores elapsed wall clock time
    expect(
      computeRemainingSeconds(
        {
          state: 'paused',
          durationSeconds: 1500,
          accumulatedSeconds: 480,
          runningSince: null,
        },
        oneHourLaterMs,
      ),
    ).toBe(1020);

    // Overdue running session clamps cleanly at 0
    expect(
      computeRemainingSeconds(
        {
          state: 'running',
          durationSeconds: 1500,
          accumulatedSeconds: 300,
          runningSince,
        },
        oneHourLaterMs,
      ),
    ).toBe(0);

    // Completed and cancelled always return 0
    expect(
      computeRemainingSeconds(
        {
          state: 'completed',
          durationSeconds: 1500,
          accumulatedSeconds: 300,
          runningSince: null,
        },
        twoMinutesLaterMs,
      ),
    ).toBe(0);

    expect(
      computeRemainingSeconds(
        {
          state: 'cancelled',
          durationSeconds: 1500,
          accumulatedSeconds: 0,
          runningSince: null,
        },
        twoMinutesLaterMs,
      ),
    ).toBe(0);
  });
});

describe('OpenAPI generation', () => {
  it('builds a valid OpenAPI 3.1.0 document containing foundation routes and schemas', () => {
    const doc = buildOpenApiDocument();
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.title).toBe('StudyOS API');
    expect(doc.paths?.['/health']).toBeUndefined();
    expect(doc.paths?.['/api/v1/health']).toBeDefined();
    expect(doc.paths?.['/api/v1/auth/dev-token']).toBeDefined();
    expect(doc.paths?.['/api/v1/auth/bootstrap']).toBeDefined();
    expect(doc.paths?.['/api/v1/auth/logout']).toBeDefined();
    expect(doc.paths?.['/api/v1/topics']).toBeDefined();
    expect(doc.paths?.['/api/v1/missions']).toBeDefined();
    expect(doc.paths?.['/api/v1/sessions']).toBeDefined();
    expect(doc.paths?.['/api/v1/sessions/{id}/join']).toBeDefined();
    expect(doc.paths?.['/api/v1/sessions/{id}/leave']).toBeDefined();
    expect(doc.paths?.['/api/v1/spaces/{id}/join']).toBeDefined();
    expect(doc.paths?.['/api/v1/spaces/{id}/leave']).toBeDefined();
    expect(doc.paths?.['/api/v1/spaces/{id}/transfer']).toBeDefined();
    expect(doc.paths?.['/api/v1/spaces/{id}/close']).toBeDefined();
    expect(doc.paths?.['/api/v1/resources/links']).toBeDefined();
    expect(doc.paths?.['/api/v1/threads/{id}/messages']).toBeDefined();
    expect(doc.paths?.['/api/v1/reports']).toBeDefined();
    expect(doc.paths?.['/api/v1/appeals/mine']).toBeDefined();
    expect(doc.paths?.['/api/v1/me/data-requests']).toBeDefined();
    expect(doc.paths?.['/api/v1/me/data-requests/{id}/export']).toBeDefined();
    expect(doc.paths?.['/api/v1/telemetry/events']).toBeDefined();
    expect(doc.paths?.['/api/v1/auth/mode']).toBeDefined();
    expect(doc.paths?.['/api/v1/me/goals']).toBeDefined();
    expect(doc.paths?.['/api/v1/me/goals/{id}']).toBeDefined();
    expect(doc.paths?.['/api/v1/blocks']).toBeDefined();
    expect(doc.paths?.['/api/v1/blocks/{userId}']).toBeDefined();
    expect(doc.paths?.['/api/v1/spaces/{id}']).toBeDefined();
    expect(doc.paths?.['/api/v1/spaces/{id}/join-requests']).toBeDefined();
    expect(doc.paths?.['/api/v1/spaces/{id}/members/{userId}']).toBeDefined();
    expect(doc.paths?.['/api/v1/spaces/{id}/channels']).toBeDefined();
    expect(doc.paths?.['/api/v1/messages/{id}']).toBeDefined();
    expect(doc.paths?.['/api/v1/notifications']).toBeDefined();
    expect(doc.paths?.['/api/v1/notifications/{id}/read']).toBeDefined();
    expect(doc.paths?.['/api/v1/notifications/devices']).toBeDefined();
    expect(doc.paths?.['/api/v1/notifications/devices/{id}']).toBeDefined();
    expect(doc.paths?.['/api/v1/missions/{id}']).toBeDefined();
    expect(doc.paths?.['/api/v1/missions/{id}/join']).toBeDefined();
    expect(doc.paths?.['/api/v1/missions/{id}/leave']).toBeDefined();
    expect(doc.paths?.['/api/v1/missions/{id}/resources']).toBeDefined();
    expect(doc.paths?.['/api/v1/missions/{id}/resources/{resourceId}']).toBeDefined();
    expect(doc.paths?.['/api/v1/sessions/{id}']).toBeDefined();
    expect(doc.paths?.['/api/v1/sessions/{id}/resources']).toBeDefined();
    expect(doc.paths?.['/api/v1/sessions/{id}/resources/{resourceId}']).toBeDefined();
    expect(doc.paths?.['/api/v1/resources']).toBeDefined();
    expect(doc.paths?.['/api/v1/resources/{id}']).toBeDefined();
    expect(doc.paths?.['/api/v1/resources/{id}/complete-upload']).toBeDefined();
    expect(doc.paths?.['/api/v1/resources/{id}/read-url']).toBeDefined();
    expect(doc.paths?.['/api/v1/resources/{id}/notes']).toBeDefined();
    expect(doc.paths?.['/api/v1/notes/{id}']).toBeDefined();
    expect(doc.paths?.['/api/v1/notebooks']).toBeDefined();
    expect(doc.paths?.['/api/v1/notebooks/{id}']).toBeDefined();
    expect(doc.paths?.['/api/v1/notebooks/{id}/resources']).toBeDefined();
    expect(doc.paths?.['/api/v1/threads/{id}/messages']).toBeDefined();
    expect(doc.paths?.['/api/v1/buddy/memory']).toBeDefined();
    expect(doc.paths?.['/api/v1/buddy/memory/{key}']).toBeDefined();
    expect(doc.paths?.['/api/v1/buddy/suggestions']).toBeDefined();
    expect(doc.paths?.['/api/v1/buddy/proposals']).toBeDefined();
    expect(doc.paths?.['/api/v1/buddy/proposals/{id}/confirm']).toBeDefined();
    expect(doc.paths?.['/api/v1/buddy/proposals/{id}/reject']).toBeDefined();
    expect(doc.paths?.['/api/v1/jobs/{id}']).toBeDefined();
    expect(doc.paths?.['/api/v1/jobs/{id}/cancel']).toBeDefined();
    expect(doc.paths?.['/api/v1/admin/reports']).toBeDefined();
    expect(doc.paths?.['/api/v1/admin/appeals']).toBeDefined();
    expect(doc.paths?.['/api/v1/admin/appeals/{id}/review']).toBeDefined();
    expect(doc.components?.schemas?.ErrorEnvelope).toBeDefined();
    expect(doc.components?.schemas?.FocusSession).toBeDefined();
    expect(doc.components?.schemas?.GroundedAnswer).toBeDefined();
  });
});
