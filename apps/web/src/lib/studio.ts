import { IsoDateTimeSchema, UuidSchema } from '@studyos/contracts';
import { z } from 'zod';
import { apiFetch } from './api-client';
import { getSessionCsrfToken } from './session';

export const STUDIO_QUERY_KEYS = {
  artifacts: (notebookId: string) => ['studio', 'artifacts', notebookId] as const,
  reviews: (artifactId: string) => ['studio', 'reviews', artifactId] as const,
};

export const StudioArtifactKindSchema = z.enum([
  'summary',
  'flashcards',
  'quiz',
  'mind_map',
  'study_guide',
]);
export type StudioArtifactKind = z.infer<typeof StudioArtifactKindSchema>;

export const STUDIO_ARTIFACT_LABELS: Record<StudioArtifactKind, string> = {
  summary: 'Summary',
  flashcards: 'Flashcards',
  quiz: 'Quiz',
  mind_map: 'Mind Map',
  study_guide: 'Study Guide',
};

export const FlashcardRatingSchema = z.enum(['again', 'hard', 'good', 'easy']);
export type FlashcardRating = z.infer<typeof FlashcardRatingSchema>;

export const StudyArtifactViewSchema = z
  .object({
    id: UuidSchema,
    notebookId: UuidSchema,
    kind: StudioArtifactKindSchema,
    title: z.string().min(1),
    status: z.string().optional(),
    modelId: z.string().nullable().optional(),
    content: z.record(z.string(), z.unknown()).optional(),
    contentJson: z.record(z.string(), z.unknown()).optional(),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema.optional(),
  })
  .passthrough()
  .transform((row) => ({
    ...row,
    content: row.content ?? row.contentJson ?? {},
  }));
export type StudyArtifactView = z.infer<typeof StudyArtifactViewSchema>;

export const ArtifactListResponseSchema = z.object({
  data: z.array(StudyArtifactViewSchema),
});

export const GenerateArtifactInputSchema = z
  .object({
    kind: StudioArtifactKindSchema,
    title: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
export type GenerateArtifactInput = z.infer<typeof GenerateArtifactInputSchema>;

export const FlashcardReviewViewSchema = z
  .object({
    id: UuidSchema.optional(),
    artifactId: UuidSchema,
    cardIndex: z.number().int().min(0),
    easeFactor: z.number(),
    intervalDays: z.number().int().min(0),
    repetitions: z.number().int().min(0),
    dueAt: IsoDateTimeSchema,
    lastRating: FlashcardRatingSchema.nullable().optional(),
  })
  .passthrough();
export type FlashcardReviewView = z.infer<typeof FlashcardReviewViewSchema>;

export const FlashcardReviewListResponseSchema = z.object({
  data: z.array(FlashcardReviewViewSchema),
});

export const FlashcardReviewInputSchema = z
  .object({
    cardIndex: z.number().int().min(0),
    rating: FlashcardRatingSchema,
  })
  .strict();
export type FlashcardReviewInput = z.infer<typeof FlashcardReviewInputSchema>;

const OkSchema = z.object({ ok: z.boolean() }).passthrough();

function resolveCsrfToken(explicit?: string): string | undefined {
  return explicit ?? getSessionCsrfToken();
}

export async function listArtifacts(notebookId: string, signal?: AbortSignal) {
  const validId = UuidSchema.parse(notebookId);
  return apiFetch(`/api/v1/notebooks/${encodeURIComponent(validId)}/artifacts`, {
    schema: ArtifactListResponseSchema,
    signal,
  });
}

export async function generateArtifact(
  notebookId: string,
  input: GenerateArtifactInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<StudyArtifactView> {
  const validId = UuidSchema.parse(notebookId);
  const validated = GenerateArtifactInputSchema.parse(input);
  return apiFetch(`/api/v1/notebooks/${encodeURIComponent(validId)}/artifacts`, {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: StudyArtifactViewSchema,
    signal,
  });
}

export async function deleteArtifact(
  artifactId: string,
  csrfToken?: string,
  signal?: AbortSignal,
) {
  const validId = UuidSchema.parse(artifactId);
  return apiFetch(`/api/v1/artifacts/${encodeURIComponent(validId)}`, {
    method: 'DELETE',
    csrfToken: resolveCsrfToken(csrfToken),
    schema: z.union([OkSchema, z.undefined()]),
    signal,
  });
}

export async function listArtifactReviews(artifactId: string, signal?: AbortSignal) {
  const validId = UuidSchema.parse(artifactId);
  return apiFetch(`/api/v1/artifacts/${encodeURIComponent(validId)}/reviews`, {
    schema: FlashcardReviewListResponseSchema,
    signal,
  });
}

export async function submitFlashcardReview(
  artifactId: string,
  input: FlashcardReviewInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<FlashcardReviewView> {
  const validId = UuidSchema.parse(artifactId);
  const validated = FlashcardReviewInputSchema.parse(input);
  return apiFetch(`/api/v1/artifacts/${encodeURIComponent(validId)}/reviews`, {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: FlashcardReviewViewSchema,
    signal,
  });
}
