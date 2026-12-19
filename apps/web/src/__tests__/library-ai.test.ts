import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BuddyProposalConfirmResponseSchema,
  GroundedAnswerSchema,
  NotebookCreateSchema,
  buildCitationHref,
  confirmBuddyProposal,
  deleteBuddyMemory,
  formatModelLabel,
  resolveBuddyResultLink,
  upsertBuddyMemory,
  validateBuddyMemoryKey,
} from '@/lib/ai';
import { CSRF_HEADER_NAME } from '@/lib/api-client';
import {
  MAX_PDF_BYTES,
  ResourceLinkCreateSchema,
  ResourceUploadRequestSchema,
  buildPdfViewerUrl,
  createResourceLink,
  shareResourceCopy,
  uploadFileToPresignedUrl,
  validatePdfUploadSelection,
} from '@/lib/library';
import { clearSessionCsrfToken, setSessionCsrfToken } from '@/lib/session';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const RESOURCE_ID = '22222222-2222-4222-8222-222222222222';
const VERSION_ID = '33333333-3333-4333-8333-333333333333';
const CHUNK_ID = '44444444-4444-4444-8444-444444444444';
const SPACE_ID = '55555555-5555-4555-8555-555555555555';
const PROPOSAL_ID = '66666666-6666-4666-8666-666666666666';
const SESSION_ID = '77777777-7777-4777-8777-777777777777';
const NOW = '2026-12-19T12:00:00Z';

function buildResource(overrides?: Record<string, unknown>) {
  return {
    id: RESOURCE_ID,
    uploaderId: USER_ID,
    scope: 'personal' as const,
    spaceId: null,
    title: 'Linear Algebra Notes',
    kind: 'pdf' as const,
    sourceUrl: null,
    lifecycle: 'ready' as const,
    currentVersionId: VERSION_ID,
    deletedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function getCapturedCall(fetchMock: ReturnType<typeof vi.fn>, index = 0) {
  const call = fetchMock.mock.calls[index];
  if (!call) {
    throw new Error(`Expected fetch call at index ${index}`);
  }
  return {
    url: String(call[0]),
    init: (call[1] ?? {}) as RequestInit,
  };
}

describe('library upload request size and MIME validation', () => {
  it('accepts valid application/pdf uploads up to MAX_PDF_BYTES', () => {
    expect(
      ResourceUploadRequestSchema.safeParse({
        fileName: 'lecture-1.pdf',
        mime: 'application/pdf',
        declaredSizeBytes: MAX_PDF_BYTES,
        scope: 'personal',
        spaceId: null,
        title: 'Lecture 1',
      }).success,
    ).toBe(true);

    expect(
      validatePdfUploadSelection({
        name: 'lecture-1.pdf',
        type: 'application/pdf',
        size: 1024,
      }),
    ).toBeNull();
  });

  it('rejects oversized PDFs, zero-byte files, and non-PDF MIMEs', () => {
    expect(
      ResourceUploadRequestSchema.safeParse({
        fileName: 'too-big.pdf',
        mime: 'application/pdf',
        declaredSizeBytes: MAX_PDF_BYTES + 1,
        scope: 'personal',
        spaceId: null,
        title: 'Too Big',
      }).success,
    ).toBe(false);

    expect(
      ResourceUploadRequestSchema.safeParse({
        fileName: 'notes.txt',
        mime: 'text/plain',
        declaredSizeBytes: 100,
        scope: 'personal',
        spaceId: null,
        title: 'Text Notes',
      }).success,
    ).toBe(false);

    expect(
      validatePdfUploadSelection({
        name: 'oversized.pdf',
        type: 'application/pdf',
        size: MAX_PDF_BYTES + 1,
      }),
    ).toMatch(/20 MB/i);

    expect(
      validatePdfUploadSelection({
        name: 'empty.pdf',
        type: 'application/pdf',
        size: 0,
      }),
    ).toMatch(/empty/i);

    expect(
      validatePdfUploadSelection({
        name: 'script.html',
        type: 'text/html',
        size: 256,
      }),
    ).toMatch(/PDF/i);
  });
});

describe('resource link URL validation', () => {
  it('accepts http and https URLs', () => {
    expect(
      ResourceLinkCreateSchema.safeParse({
        url: 'https://example.edu/notes/chapter-1',
        title: 'Chapter 1',
        scope: 'personal',
        spaceId: null,
      }).success,
    ).toBe(true);

    expect(
      ResourceLinkCreateSchema.safeParse({
        url: 'http://localhost:8080/paper.pdf',
        title: 'Local paper',
        scope: 'personal',
        spaceId: null,
      }).success,
    ).toBe(true);
  });

  it('rejects javascript:, data:, and ftp: URLs', () => {
    for (const badUrl of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'ftp://example.edu/file.pdf',
    ]) {
      expect(
        ResourceLinkCreateSchema.safeParse({
          url: badUrl,
          title: 'Unsafe link',
          scope: 'personal',
          spaceId: null,
        }).success,
      ).toBe(false);
    }
  });
});

describe('GroundedAnswerSchema', () => {
  const sampleCitation = {
    ordinal: 1,
    resourceId: RESOURCE_ID,
    versionId: VERSION_ID,
    chunkId: CHUNK_ID,
    pageStart: 4,
    pageEnd: 4,
    excerpt: 'An eigenvector satisfies A v = lambda v.',
  };

  it('accepts grounded answers with at least one citation', () => {
    const parsed = GroundedAnswerSchema.safeParse({
      status: 'grounded',
      answer: 'An eigenvector satisfies A v = lambda v [1].',
      citations: [sampleCitation],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects grounded answers with zero citations', () => {
    expect(
      GroundedAnswerSchema.safeParse({
        status: 'grounded',
        answer: 'No sources attached.',
        citations: [],
      }).success,
    ).toBe(false);
  });

  it('accepts abstained answers with empty citations and rejects citations on abstention', () => {
    expect(
      GroundedAnswerSchema.safeParse({
        status: 'abstained',
        answer: 'Attached sources do not contain enough evidence.',
        citations: [],
      }).success,
    ).toBe(true);

    expect(
      GroundedAnswerSchema.safeParse({
        status: 'abstained',
        answer: 'Should not have citations.',
        citations: [sampleCitation],
      }).success,
    ).toBe(false);

    expect(
      GroundedAnswerSchema.safeParse({
        status: 'failed',
        answer: 'Retrieval failed.',
        citations: [],
      }).success,
    ).toBe(true);
  });
});

describe('citation URL builder and viewer URL helper', () => {
  it('builds /resources/:id?page=N#page=N for cited pages', () => {
    expect(
      buildCitationHref({ resourceId: RESOURCE_ID, pageStart: 7 }),
    ).toBe(`/resources/${RESOURCE_ID}?page=7#page=7`);

    expect(
      buildCitationHref({ resourceId: RESOURCE_ID, pageStart: null }),
    ).toBe(`/resources/${RESOURCE_ID}`);
  });

  it('returns null when citationUnavailable is true or resourceId is missing', () => {
    expect(
      buildCitationHref({
        resourceId: RESOURCE_ID,
        pageStart: 3,
        citationUnavailable: true,
      }),
    ).toBeNull();

    expect(
      buildCitationHref({
        resourceId: null,
        pageStart: 3,
        citationUnavailable: false,
      }),
    ).toBeNull();
  });

  it('appends #page=N without altering presigned query string', () => {
    const signed =
      'https://storage.example.local/bucket/doc.pdf?X-Amz-Signature=abc123&X-Amz-Expires=60';
    expect(buildPdfViewerUrl(signed, 5)).toBe(`${signed}#page=5`);
    expect(buildPdfViewerUrl(signed, null)).toBe(signed);
  });

  it('formats extractive-local-v1 honestly', () => {
    expect(formatModelLabel('extractive-local-v1')).toContain(
      'local cited retrieval',
    );
  });
});

describe('presigned PUT upload security boundary', () => {
  afterEach(() => {
    clearSessionCsrfToken();
    vi.unstubAllGlobals();
  });

  it('omits credentials and X-CSRF-Token when uploading to presigned URL', async () => {
    setSessionCsrfToken('secret-app-csrf-token');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const bytes = new Blob(['%PDF-1.4\n'], { type: 'application/pdf' });
    await uploadFileToPresignedUrl(
      'https://minio.local:9000/studyos/upload?X-Amz-Signature=test',
      bytes,
      'application/pdf',
    );

    const call = getCapturedCall(fetchMock, 0);
    expect(call.init.method).toBe('PUT');
    expect(call.init.credentials).toBe('omit');
    const headers = new Headers(call.init.headers);
    expect(headers.get('Content-Type')).toBe('application/pdf');
    expect(headers.get(CSRF_HEADER_NAME)).toBeNull();
  });

  it('rejects non-http/https presigned URLs before calling fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      uploadFileToPresignedUrl(
        'javascript:alert(1)',
        new Blob(['%PDF-1.4'], { type: 'application/pdf' }),
      ),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Buddy proposal confirm shape and app API CSRF headers', () => {
  afterEach(() => {
    clearSessionCsrfToken();
    vi.unstubAllGlobals();
  });

  it('validates BuddyProposalConfirmResponseSchema for string and object resultRef', () => {
    const baseProposal = {
      id: PROPOSAL_ID,
      userId: USER_ID,
      actionType: 'create_focus_session',
      inputJson: { title: 'Review eigenvalues', durationSeconds: 1500 },
      expectedVersion: null,
      expiresAt: NOW,
      status: 'applied' as const,
    };

    const stringRef = BuddyProposalConfirmResponseSchema.parse({
      proposal: { ...baseProposal, resultRef: `focus_session:${SESSION_ID}` },
      resultRef: `focus_session:${SESSION_ID}`,
    });
    expect(resolveBuddyResultLink(stringRef.proposal.actionType, stringRef.resultRef)).toEqual({
      href: `/focus/${SESSION_ID}`,
      label: 'Open focus session',
    });

    const objectRef = BuddyProposalConfirmResponseSchema.parse({
      proposal: { ...baseProposal, resultRef: { type: 'focus_session', id: SESSION_ID } },
      applied: true,
      idempotentReplay: false,
      result: { type: 'focus_session', id: SESSION_ID },
    });
    expect(resolveBuddyResultLink(objectRef.proposal.actionType, objectRef.resultRef)).toEqual({
      href: `/focus/${SESSION_ID}`,
      label: 'Open focus session',
    });

    const taskRef = resolveBuddyResultLink('create_task', {
      type: 'task',
      id: RESOURCE_ID,
      milestoneId: VERSION_ID,
    });
    expect(taskRef).toEqual({ href: '/missions', label: 'View missions' });
  });

  it('attaches X-CSRF-Token on library and buddy app mutations', async () => {
    setSessionCsrfToken('csrf-phase4-token');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify(
            buildResource({
              kind: 'link',
              sourceUrl: 'https://example.edu/notes',
              currentVersionId: null,
            }),
          ),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify(
            buildResource({
              scope: 'space',
              spaceId: SPACE_ID,
              title: 'Shared Copy',
            }),
          ),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            key: 'exam_date',
            valueJson: { value: '2027-01-15' },
            sourceRef: 'user_manual',
            consentVersion: 'v1',
            updatedAt: NOW,
            expiresAt: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            proposal: {
              id: PROPOSAL_ID,
              userId: USER_ID,
              actionType: 'create_focus_session',
              inputJson: { durationSeconds: 1500 },
              expectedVersion: null,
              expiresAt: NOW,
              status: 'applied',
              resultRef: `focus_session:${SESSION_ID}`,
            },
            resultRef: `focus_session:${SESSION_ID}`,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    await createResourceLink({
      url: 'https://example.edu/notes',
      title: 'Notes',
      scope: 'personal',
      spaceId: null,
    });
    expect(
      new Headers(getCapturedCall(fetchMock, 0).init.headers).get(
        CSRF_HEADER_NAME,
      ),
    ).toBe('csrf-phase4-token');

    await shareResourceCopy(RESOURCE_ID, {
      destinationSpaceId: SPACE_ID,
      confirm: true,
      title: 'Shared Copy',
    });
    expect(
      new Headers(getCapturedCall(fetchMock, 1).init.headers).get(
        CSRF_HEADER_NAME,
      ),
    ).toBe('csrf-phase4-token');

    await upsertBuddyMemory('exam_date', {
      valueJson: { value: '2027-01-15' },
      sourceRef: 'user_manual',
    });
    expect(
      new Headers(getCapturedCall(fetchMock, 2).init.headers).get(
        CSRF_HEADER_NAME,
      ),
    ).toBe('csrf-phase4-token');

    await confirmBuddyProposal(PROPOSAL_ID);
    expect(
      new Headers(getCapturedCall(fetchMock, 3).init.headers).get(
        CSRF_HEADER_NAME,
      ),
    ).toBe('csrf-phase4-token');
  });

  it('enforces NotebookCreate title max 160 and safe Buddy memory keys', async () => {
    expect(
      NotebookCreateSchema.safeParse({
        scope: 'personal',
        spaceId: null,
        title: 'a'.repeat(160),
      }).success,
    ).toBe(true);
    expect(
      NotebookCreateSchema.safeParse({
        scope: 'personal',
        spaceId: null,
        title: 'a'.repeat(161),
      }).success,
    ).toBe(false);

    expect(validateBuddyMemoryKey('exam_date:2027-01.v1')).toBe('exam_date:2027-01.v1');
    for (const badKey of ['', '.', '..', 'a/b', 'a\\b', 'bad key', 'x'.repeat(101)]) {
      expect(() => validateBuddyMemoryKey(badKey)).toThrow();
    }

    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      upsertBuddyMemory('..', { valueJson: { x: 1 } }),
    ).rejects.toThrow();
    await expect(deleteBuddyMemory('.')).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
