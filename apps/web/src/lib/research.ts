import { IsoDateTimeSchema, UuidSchema } from '@studyos/contracts';
import { z } from 'zod';
import { apiFetch } from './api-client';
import { getSessionCsrfToken } from './session';

export const RESEARCH_QUERY_KEYS = {
  projects: ['research', 'projects'] as const,
  detail: (projectId: string) => ['research', 'projects', projectId] as const,
};

export const ResearchProjectStatusSchema = z.enum(['active', 'completed', 'archived']);
export type ResearchProjectStatus = z.infer<typeof ResearchProjectStatusSchema>;

export const ResearchProjectSchema = z
  .object({
    id: UuidSchema,
    ownerId: UuidSchema,
    spaceId: UuidSchema.nullable().optional(),
    title: z.string().min(1),
    summary: z.string().default(''),
    status: z.string().default('active'),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .passthrough();
export type ResearchProject = z.infer<typeof ResearchProjectSchema>;

export const ResearchPaperSchema = z
  .object({
    id: UuidSchema,
    projectId: UuidSchema,
    title: z.string().min(1),
    authors: z.string().default(''),
    year: z.number().int().min(1900).max(2100).nullable().optional(),
    venue: z.string().default(''),
    methodology: z.string().default(''),
    findings: z.string().default(''),
    limitations: z.string().default(''),
    status: z.string().default('to_read'),
    sourceUrl: z.string().nullable().optional(),
    createdAt: IsoDateTimeSchema.optional(),
  })
  .passthrough();
export type ResearchPaper = z.infer<typeof ResearchPaperSchema>;

export const ResearchHypothesisStatusSchema = z.enum([
  'draft',
  'testing',
  'supported',
  'refuted',
  'inconclusive',
]);
export type ResearchHypothesisStatus = z.infer<typeof ResearchHypothesisStatusSchema>;

export const ResearchHypothesisSchema = z
  .object({
    id: UuidSchema,
    projectId: UuidSchema,
    statement: z.string().min(1),
    rationale: z.string().default(''),
    status: z.string().default('draft'),
    updatedAt: IsoDateTimeSchema.optional(),
  })
  .passthrough();
export type ResearchHypothesis = z.infer<typeof ResearchHypothesisSchema>;

export const ResearchExperimentSchema = z
  .object({
    id: UuidSchema,
    projectId: UuidSchema,
    hypothesisId: UuidSchema.nullable().optional(),
    title: z.string().min(1),
    protocol: z.string().default(''),
    metricsJson: z.record(z.string(), z.unknown()).optional(),
    notes: z.string().default(''),
    status: z.string().default('planned'),
    createdAt: IsoDateTimeSchema.optional(),
  })
  .passthrough();
export type ResearchExperiment = z.infer<typeof ResearchExperimentSchema>;

export const ResearchProjectListResponseSchema = z.object({
  data: z.array(ResearchProjectSchema),
});

export const ResearchProjectDetailResponseSchema = z.object({
  project: ResearchProjectSchema,
  papers: z.array(ResearchPaperSchema),
  hypotheses: z.array(ResearchHypothesisSchema),
  experiments: z.array(ResearchExperimentSchema),
});
export type ResearchProjectDetailResponse = z.infer<
  typeof ResearchProjectDetailResponseSchema
>;

export const ResearchProjectCreateInputSchema = z
  .object({
    title: z.string().trim().min(1, 'Project title is required').max(180),
    summary: z.string().trim().max(2000).optional(),
    spaceId: UuidSchema.nullable().optional(),
    status: ResearchProjectStatusSchema.optional(),
  })
  .strict();
export type ResearchProjectCreateInput = z.infer<
  typeof ResearchProjectCreateInputSchema
>;

export const ResearchPaperCreateInputSchema = z
  .object({
    title: z.string().trim().min(1, 'Paper title is required').max(300),
    authors: z.string().trim().max(400).optional(),
    year: z.number().int().min(1900).max(2100).nullable().optional(),
    venue: z.string().trim().max(200).optional(),
    methodology: z.string().trim().max(1500).optional(),
    findings: z.string().trim().max(2000).optional(),
    limitations: z.string().trim().max(1500).optional(),
    status: z.string().trim().max(40).optional(),
  })
  .strict();
export type ResearchPaperCreateInput = z.infer<typeof ResearchPaperCreateInputSchema>;

export const ResearchHypothesisCreateInputSchema = z
  .object({
    statement: z.string().trim().min(1, 'Statement is required').max(1000),
    rationale: z.string().trim().max(1500).optional(),
    status: ResearchHypothesisStatusSchema.optional(),
  })
  .strict();
export type ResearchHypothesisCreateInput = z.infer<
  typeof ResearchHypothesisCreateInputSchema
>;

export const ResearchHypothesisPatchInputSchema = z
  .object({
    statement: z.string().trim().min(1).max(1000).optional(),
    rationale: z.string().trim().max(1500).optional(),
    status: ResearchHypothesisStatusSchema.optional(),
  })
  .strict();
export type ResearchHypothesisPatchInput = z.infer<
  typeof ResearchHypothesisPatchInputSchema
>;

export const ResearchExperimentCreateInputSchema = z
  .object({
    hypothesisId: UuidSchema.nullable().optional(),
    title: z.string().trim().min(1, 'Experiment title is required').max(200),
    protocol: z.string().trim().max(2000).optional(),
    metricsJson: z.record(z.string(), z.unknown()).optional(),
    notes: z.string().trim().max(2000).optional(),
    status: z.string().trim().max(40).optional(),
  })
  .strict();
export type ResearchExperimentCreateInput = z.infer<
  typeof ResearchExperimentCreateInputSchema
>;

const OkSchema = z.object({ ok: z.boolean() }).passthrough();

function resolveCsrfToken(explicit?: string): string | undefined {
  return explicit ?? getSessionCsrfToken();
}

export async function listResearchProjects(signal?: AbortSignal) {
  return apiFetch('/api/v1/research/projects', {
    schema: ResearchProjectListResponseSchema,
    signal,
  });
}

export async function createResearchProject(
  input: ResearchProjectCreateInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<ResearchProject> {
  const validated = ResearchProjectCreateInputSchema.parse(input);
  return apiFetch('/api/v1/research/projects', {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: ResearchProjectSchema,
    signal,
  });
}

export async function getResearchProject(projectId: string, signal?: AbortSignal) {
  const validId = UuidSchema.parse(projectId);
  return apiFetch(`/api/v1/research/projects/${encodeURIComponent(validId)}`, {
    schema: ResearchProjectDetailResponseSchema,
    signal,
  });
}

export async function deleteResearchProject(
  projectId: string,
  csrfToken?: string,
  signal?: AbortSignal,
) {
  const validId = UuidSchema.parse(projectId);
  return apiFetch(`/api/v1/research/projects/${encodeURIComponent(validId)}`, {
    method: 'DELETE',
    csrfToken: resolveCsrfToken(csrfToken),
    schema: z.union([OkSchema, z.undefined()]),
    signal,
  });
}

export async function addPaper(
  projectId: string,
  input: ResearchPaperCreateInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<ResearchPaper> {
  const validId = UuidSchema.parse(projectId);
  const validated = ResearchPaperCreateInputSchema.parse(input);
  return apiFetch(`/api/v1/research/projects/${encodeURIComponent(validId)}/papers`, {
    method: 'POST',
    body: validated,
    csrfToken: resolveCsrfToken(csrfToken),
    schema: ResearchPaperSchema,
    signal,
  });
}

export async function deletePaper(
  projectId: string,
  paperId: string,
  csrfToken?: string,
  signal?: AbortSignal,
) {
  const validProjectId = UuidSchema.parse(projectId);
  const validPaperId = UuidSchema.parse(paperId);
  return apiFetch(
    `/api/v1/research/projects/${encodeURIComponent(validProjectId)}/papers/${encodeURIComponent(validPaperId)}`,
    {
      method: 'DELETE',
      csrfToken: resolveCsrfToken(csrfToken),
      schema: z.union([OkSchema, z.undefined()]),
      signal,
    },
  );
}

export async function addHypothesis(
  projectId: string,
  input: ResearchHypothesisCreateInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<ResearchHypothesis> {
  const validId = UuidSchema.parse(projectId);
  const validated = ResearchHypothesisCreateInputSchema.parse(input);
  return apiFetch(
    `/api/v1/research/projects/${encodeURIComponent(validId)}/hypotheses`,
    {
      method: 'POST',
      body: validated,
      csrfToken: resolveCsrfToken(csrfToken),
      schema: ResearchHypothesisSchema,
      signal,
    },
  );
}

export async function updateHypothesis(
  projectId: string,
  hypId: string,
  input: ResearchHypothesisPatchInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<ResearchHypothesis> {
  const validProjectId = UuidSchema.parse(projectId);
  const validHypId = UuidSchema.parse(hypId);
  const validated = ResearchHypothesisPatchInputSchema.parse(input);
  return apiFetch(
    `/api/v1/research/projects/${encodeURIComponent(validProjectId)}/hypotheses/${encodeURIComponent(validHypId)}`,
    {
      method: 'PATCH',
      body: validated,
      csrfToken: resolveCsrfToken(csrfToken),
      schema: ResearchHypothesisSchema,
      signal,
    },
  );
}

export async function addExperiment(
  projectId: string,
  input: ResearchExperimentCreateInput,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<ResearchExperiment> {
  const validId = UuidSchema.parse(projectId);
  const validated = ResearchExperimentCreateInputSchema.parse(input);
  return apiFetch(
    `/api/v1/research/projects/${encodeURIComponent(validId)}/experiments`,
    {
      method: 'POST',
      body: validated,
      csrfToken: resolveCsrfToken(csrfToken),
      schema: ResearchExperimentSchema,
      signal,
    },
  );
}
