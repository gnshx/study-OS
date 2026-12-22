import { IsoDateTimeSchema, UuidSchema } from '@studyos/contracts';
import { z } from 'zod';
import { apiFetch } from './api-client';
import { getSessionCsrfToken } from './session';

export const LEARNGRAPH_QUERY_KEYS = {
  all: ['learngraph'] as const,
};

export const MasteryStatusSchema = z.enum([
  'understood',
  'partial',
  'needs_practice',
  'not_assessed',
]);
export type MasteryStatus = z.infer<typeof MasteryStatusSchema>;

export const MASTERY_STATUS_LABELS: Record<MasteryStatus, string> = {
  understood: 'Understood',
  partial: 'Partial',
  needs_practice: 'Needs practice',
  not_assessed: 'Not assessed',
};

export const ConceptMasteryViewSchema = z
  .object({
    id: UuidSchema,
    userId: UuidSchema.optional(),
    topicSlug: z.string().min(1),
    conceptLabel: z.string().min(1),
    status: MasteryStatusSchema,
    evidenceCount: z.number().int().min(0),
    correctCount: z.number().int().min(0),
    misconceptionNote: z.string().nullable().optional(),
    updatedAt: IsoDateTimeSchema.optional(),
  })
  .passthrough();
export type ConceptMasteryView = z.infer<typeof ConceptMasteryViewSchema>;

export const LearnGraphSummarySchema = z.object({
  understood: z.number().int().min(0),
  partial: z.number().int().min(0),
  needsPractice: z.number().int().min(0),
  notAssessed: z.number().int().min(0),
});

export const LearnGraphResponseSchema = z.object({
  data: z.array(ConceptMasteryViewSchema),
  summary: LearnGraphSummarySchema,
});
export type LearnGraphResponse = z.infer<typeof LearnGraphResponseSchema>;

export const ConceptEvidenceInputSchema = z
  .object({
    topicSlug: z.string().trim().min(1, 'Topic slug is required').max(100),
    conceptLabel: z.string().trim().min(1, 'Concept label is required').max(160),
    correct: z.boolean(),
    misconceptionNote: z.string().trim().max(500).optional(),
  })
  .strict();
export type ConceptEvidenceInput = z.infer<typeof ConceptEvidenceInputSchema>;

const OkSchema = z.object({ ok: z.boolean() }).passthrough();

function resolveCsrfToken(explicit?: string): string | undefined {
  return explicit ?? getSessionCsrfToken();
}

export async function getLearnGraph(signal?: AbortSignal) {
  return apiFetch('/api/v1/learngraph', {
    schema: LearnGraphResponseSchema,
    signal,
  });
}

export async function recordConceptEvidence(
  input: ConceptEvidenceInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<ConceptMasteryView> {
  const validated = ConceptEvidenceInputSchema.parse(input);
  return apiFetch('/api/v1/learngraph/evidence', {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: ConceptMasteryViewSchema,
    signal,
  });
}

export async function deleteConceptMastery(
  conceptId: string,
  csrfToken?: string,
  signal?: AbortSignal,
) {
  const validId = UuidSchema.parse(conceptId);
  return apiFetch(`/api/v1/learngraph/${encodeURIComponent(validId)}`, {
    method: 'DELETE',
    csrfToken: resolveCsrfToken(csrfToken),
    schema: z.union([OkSchema, z.undefined()]),
    signal,
  });
}
