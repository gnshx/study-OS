import { Inject, Injectable } from '@nestjs/common';
import { UuidSchema, z } from '@studyos/contracts';
import { AppError } from '../common/app-error.js';
import { DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import { toIsoString } from '../me/profile-mappers.js';

export const ResearchProjectStatusSchema = z.enum(['active', 'paused', 'published', 'archived']);
export const ResearchPaperStatusSchema = z.enum(['to_read', 'reading', 'synthesized']);
export const ResearchHypothesisStatusSchema = z.enum([
  'open',
  'testing',
  'supported',
  'refuted',
  'inconclusive',
]);
export const ResearchExperimentStatusSchema = z.enum([
  'planned',
  'running',
  'completed',
  'failed',
]);

export const ResearchProjectCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    summary: z.string().trim().max(4000).optional(),
    spaceId: UuidSchema.nullable().optional(),
    status: ResearchProjectStatusSchema.optional(),
  })
  .strict();
export type ResearchProjectCreate = z.infer<typeof ResearchProjectCreateSchema>;

export const ResearchPaperCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(300),
    authors: z.string().trim().max(500).optional(),
    year: z.number().int().min(1900).max(2100).nullable().optional(),
    venue: z.string().trim().max(200).nullable().optional(),
    doiOrArxiv: z.string().trim().max(200).nullable().optional(),
    methodology: z.string().trim().max(2000).optional(),
    keyFindings: z.string().trim().max(2000).optional(),
    limitations: z.string().trim().max(2000).optional(),
    status: ResearchPaperStatusSchema.optional(),
  })
  .strict();
export type ResearchPaperCreate = z.infer<typeof ResearchPaperCreateSchema>;

export const ResearchHypothesisCreateSchema = z
  .object({
    statement: z.string().trim().min(1).max(1000),
    status: ResearchHypothesisStatusSchema.optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();
export type ResearchHypothesisCreate = z.infer<typeof ResearchHypothesisCreateSchema>;

export const ResearchHypothesisPatchSchema = z
  .object({
    statement: z.string().trim().min(1).max(1000).optional(),
    status: ResearchHypothesisStatusSchema.optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();
export type ResearchHypothesisPatch = z.infer<typeof ResearchHypothesisPatchSchema>;

export const ResearchExperimentCreateSchema = z
  .object({
    hypothesisId: UuidSchema.nullable().optional(),
    title: z.string().trim().min(1).max(200),
    configJson: z.record(z.string(), z.unknown()).optional(),
    metricsJson: z.record(z.string(), z.unknown()).optional(),
    status: ResearchExperimentStatusSchema.optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();
export type ResearchExperimentCreate = z.infer<typeof ResearchExperimentCreateSchema>;

export interface ResearchProjectView {
  id: string;
  ownerId: string;
  spaceId: string | null;
  title: string;
  summary: string;
  status: z.infer<typeof ResearchProjectStatusSchema>;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchPaperView {
  id: string;
  projectId: string;
  addedBy: string;
  title: string;
  authors: string;
  year: number | null;
  venue: string | null;
  doiOrArxiv: string | null;
  methodology: string;
  keyFindings: string;
  limitations: string;
  status: z.infer<typeof ResearchPaperStatusSchema>;
  createdAt: string;
}

export interface ResearchHypothesisView {
  id: string;
  projectId: string;
  createdBy: string;
  statement: string;
  status: z.infer<typeof ResearchHypothesisStatusSchema>;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchExperimentView {
  id: string;
  projectId: string;
  hypothesisId: string | null;
  createdBy: string;
  title: string;
  configJson: Record<string, unknown>;
  metricsJson: Record<string, unknown>;
  status: z.infer<typeof ResearchExperimentStatusSchema>;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

function mapProject(row: {
  id: string;
  owner_id: string;
  space_id: string | null;
  title: string;
  summary: string;
  status: z.infer<typeof ResearchProjectStatusSchema>;
  created_at: Date | string;
  updated_at: Date | string;
}): ResearchProjectView {
  return {
    id: row.id,
    ownerId: row.owner_id,
    spaceId: row.space_id,
    title: row.title,
    summary: row.summary,
    status: row.status,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

@Injectable()
export class ResearchService {
  public constructor(@Inject(DATABASE_SERVICE) private readonly database: DatabaseService) {}

  private async assertProjectAccess(projectId: string, actorId: string): Promise<ResearchProjectView> {
    const res = await this.database.query<{
      id: string;
      owner_id: string;
      space_id: string | null;
      title: string;
      summary: string;
      status: z.infer<typeof ResearchProjectStatusSchema>;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `SELECT p.id, p.owner_id, p.space_id, p.title, p.summary, p.status, p.created_at, p.updated_at
       FROM research_projects p
       WHERE p.id = $1
         AND (
           p.owner_id = $2
           OR (
             p.space_id IS NOT NULL
             AND EXISTS (
               SELECT 1 FROM space_members sm
               WHERE sm.space_id = p.space_id AND sm.user_id = $2 AND sm.status = 'active'
             )
           )
         )
       LIMIT 1`,
      [projectId, actorId],
    );
    if (!res.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Research project not found');
    }
    return mapProject(res.rows[0]);
  }

  public async listProjects(actorId: string): Promise<{ data: ResearchProjectView[] }> {
    const res = await this.database.query<{
      id: string;
      owner_id: string;
      space_id: string | null;
      title: string;
      summary: string;
      status: z.infer<typeof ResearchProjectStatusSchema>;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `SELECT p.id, p.owner_id, p.space_id, p.title, p.summary, p.status, p.created_at, p.updated_at
       FROM research_projects p
       WHERE p.owner_id = $1
          OR (
            p.space_id IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM space_members sm
              WHERE sm.space_id = p.space_id AND sm.user_id = $1 AND sm.status = 'active'
            )
          )
       ORDER BY p.updated_at DESC
       LIMIT 100`,
      [actorId],
    );
    return { data: res.rows.map(mapProject) };
  }

  public async createProject(
    actorId: string,
    input: ResearchProjectCreate,
  ): Promise<ResearchProjectView> {
    if (input.spaceId) {
      const memberRes = await this.database.query<{ exists: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM space_members
           WHERE space_id = $1 AND user_id = $2 AND status = 'active'
         ) AS exists`,
        [input.spaceId, actorId],
      );
      if (!memberRes.rows[0]?.exists) {
        throw new AppError(404, 'NOT_FOUND', 'Space not found');
      }
    }

    const res = await this.database.query<{
      id: string;
      owner_id: string;
      space_id: string | null;
      title: string;
      summary: string;
      status: z.infer<typeof ResearchProjectStatusSchema>;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `INSERT INTO research_projects (owner_id, space_id, title, summary, status)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, owner_id, space_id, title, summary, status, created_at, updated_at`,
      [
        actorId,
        input.spaceId ?? null,
        input.title,
        input.summary ?? '',
        input.status ?? 'active',
      ],
    );
    return mapProject(res.rows[0]!);
  }

  public async getProjectDetail(actorId: string, projectId: string): Promise<{
    project: ResearchProjectView;
    papers: ResearchPaperView[];
    hypotheses: ResearchHypothesisView[];
    experiments: ResearchExperimentView[];
  }> {
    const project = await this.assertProjectAccess(projectId, actorId);
    const [papersRes, hypRes, expRes] = await Promise.all([
      this.database.query<{
        id: string;
        project_id: string;
        added_by: string;
        title: string;
        authors: string;
        year: number | null;
        venue: string | null;
        doi_or_arxiv: string | null;
        methodology: string;
        key_findings: string;
        limitations: string;
        status: z.infer<typeof ResearchPaperStatusSchema>;
        created_at: Date | string;
      }>(
        `SELECT id, project_id, added_by, title, authors, year, venue, doi_or_arxiv,
                methodology, key_findings, limitations, status, created_at
         FROM research_papers
         WHERE project_id = $1
         ORDER BY created_at DESC`,
        [projectId],
      ),
      this.database.query<{
        id: string;
        project_id: string;
        created_by: string;
        statement: string;
        status: z.infer<typeof ResearchHypothesisStatusSchema>;
        notes: string;
        created_at: Date | string;
        updated_at: Date | string;
      }>(
        `SELECT id, project_id, created_by, statement, status, notes, created_at, updated_at
         FROM research_hypotheses
         WHERE project_id = $1
         ORDER BY created_at DESC`,
        [projectId],
      ),
      this.database.query<{
        id: string;
        project_id: string;
        hypothesis_id: string | null;
        created_by: string;
        title: string;
        config_json: Record<string, unknown>;
        metrics_json: Record<string, unknown>;
        status: z.infer<typeof ResearchExperimentStatusSchema>;
        notes: string;
        created_at: Date | string;
        updated_at: Date | string;
      }>(
        `SELECT id, project_id, hypothesis_id, created_by, title, config_json, metrics_json,
                status, notes, created_at, updated_at
         FROM research_experiments
         WHERE project_id = $1
         ORDER BY created_at DESC`,
        [projectId],
      ),
    ]);

    return {
      project,
      papers: papersRes.rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        addedBy: r.added_by,
        title: r.title,
        authors: r.authors,
        year: r.year,
        venue: r.venue,
        doiOrArxiv: r.doi_or_arxiv,
        methodology: r.methodology,
        keyFindings: r.key_findings,
        limitations: r.limitations,
        status: r.status,
        createdAt: toIsoString(r.created_at),
      })),
      hypotheses: hypRes.rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        createdBy: r.created_by,
        statement: r.statement,
        status: r.status,
        notes: r.notes,
        createdAt: toIsoString(r.created_at),
        updatedAt: toIsoString(r.updated_at),
      })),
      experiments: expRes.rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        hypothesisId: r.hypothesis_id,
        createdBy: r.created_by,
        title: r.title,
        configJson: r.config_json ?? {},
        metricsJson: r.metrics_json ?? {},
        status: r.status,
        notes: r.notes,
        createdAt: toIsoString(r.created_at),
        updatedAt: toIsoString(r.updated_at),
      })),
    };
  }

  public async deleteProject(actorId: string, projectId: string): Promise<{ ok: true; id: string }> {
    const res = await this.database.query<{ id: string }>(
      `DELETE FROM research_projects WHERE id = $1 AND owner_id = $2 RETURNING id`,
      [projectId, actorId],
    );
    if (!res.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Research project not found');
    }
    return { ok: true, id: res.rows[0].id };
  }

  public async addPaper(
    actorId: string,
    projectId: string,
    input: ResearchPaperCreate,
  ): Promise<ResearchPaperView> {
    await this.assertProjectAccess(projectId, actorId);
    const res = await this.database.query<{
      id: string;
      project_id: string;
      added_by: string;
      title: string;
      authors: string;
      year: number | null;
      venue: string | null;
      doi_or_arxiv: string | null;
      methodology: string;
      key_findings: string;
      limitations: string;
      status: z.infer<typeof ResearchPaperStatusSchema>;
      created_at: Date | string;
    }>(
      `INSERT INTO research_papers (
         project_id, added_by, title, authors, year, venue, doi_or_arxiv,
         methodology, key_findings, limitations, status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id, project_id, added_by, title, authors, year, venue, doi_or_arxiv,
                 methodology, key_findings, limitations, status, created_at`,
      [
        projectId,
        actorId,
        input.title,
        input.authors ?? '',
        input.year ?? null,
        input.venue ?? null,
        input.doiOrArxiv ?? null,
        input.methodology ?? '',
        input.keyFindings ?? '',
        input.limitations ?? '',
        input.status ?? 'to_read',
      ],
    );
    const r = res.rows[0]!;
    return {
      id: r.id,
      projectId: r.project_id,
      addedBy: r.added_by,
      title: r.title,
      authors: r.authors,
      year: r.year,
      venue: r.venue,
      doiOrArxiv: r.doi_or_arxiv,
      methodology: r.methodology,
      keyFindings: r.key_findings,
      limitations: r.limitations,
      status: r.status,
      createdAt: toIsoString(r.created_at),
    };
  }

  public async deletePaper(
    actorId: string,
    projectId: string,
    paperId: string,
  ): Promise<{ ok: true; id: string }> {
    await this.assertProjectAccess(projectId, actorId);
    const res = await this.database.query<{ id: string }>(
      `DELETE FROM research_papers WHERE id = $1 AND project_id = $2 RETURNING id`,
      [paperId, projectId],
    );
    if (!res.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Paper not found');
    }
    return { ok: true, id: res.rows[0].id };
  }

  public async addHypothesis(
    actorId: string,
    projectId: string,
    input: ResearchHypothesisCreate,
  ): Promise<ResearchHypothesisView> {
    await this.assertProjectAccess(projectId, actorId);
    const res = await this.database.query<{
      id: string;
      project_id: string;
      created_by: string;
      statement: string;
      status: z.infer<typeof ResearchHypothesisStatusSchema>;
      notes: string;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `INSERT INTO research_hypotheses (project_id, created_by, statement, status, notes)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, project_id, created_by, statement, status, notes, created_at, updated_at`,
      [projectId, actorId, input.statement, input.status ?? 'open', input.notes ?? ''],
    );
    const r = res.rows[0]!;
    return {
      id: r.id,
      projectId: r.project_id,
      createdBy: r.created_by,
      statement: r.statement,
      status: r.status,
      notes: r.notes,
      createdAt: toIsoString(r.created_at),
      updatedAt: toIsoString(r.updated_at),
    };
  }

  public async updateHypothesis(
    actorId: string,
    projectId: string,
    hypothesisId: string,
    input: ResearchHypothesisPatch,
  ): Promise<ResearchHypothesisView> {
    await this.assertProjectAccess(projectId, actorId);
    const res = await this.database.query<{
      id: string;
      project_id: string;
      created_by: string;
      statement: string;
      status: z.infer<typeof ResearchHypothesisStatusSchema>;
      notes: string;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `UPDATE research_hypotheses
       SET statement = COALESCE($3, statement),
           status = COALESCE($4, status),
           notes = COALESCE($5, notes),
           updated_at = now()
       WHERE id = $1 AND project_id = $2
       RETURNING id, project_id, created_by, statement, status, notes, created_at, updated_at`,
      [hypothesisId, projectId, input.statement ?? null, input.status ?? null, input.notes ?? null],
    );
    const r = res.rows[0];
    if (!r) {
      throw new AppError(404, 'NOT_FOUND', 'Hypothesis not found');
    }
    return {
      id: r.id,
      projectId: r.project_id,
      createdBy: r.created_by,
      statement: r.statement,
      status: r.status,
      notes: r.notes,
      createdAt: toIsoString(r.created_at),
      updatedAt: toIsoString(r.updated_at),
    };
  }

  public async addExperiment(
    actorId: string,
    projectId: string,
    input: ResearchExperimentCreate,
  ): Promise<ResearchExperimentView> {
    await this.assertProjectAccess(projectId, actorId);
    if (input.hypothesisId) {
      const hRes = await this.database.query<{ id: string }>(
        `SELECT id FROM research_hypotheses WHERE id = $1 AND project_id = $2 LIMIT 1`,
        [input.hypothesisId, projectId],
      );
      if (!hRes.rows[0]) {
        throw new AppError(404, 'NOT_FOUND', 'Hypothesis not found in this project');
      }
    }

    const res = await this.database.query<{
      id: string;
      project_id: string;
      hypothesis_id: string | null;
      created_by: string;
      title: string;
      config_json: Record<string, unknown>;
      metrics_json: Record<string, unknown>;
      status: z.infer<typeof ResearchExperimentStatusSchema>;
      notes: string;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `INSERT INTO research_experiments (
         project_id, hypothesis_id, created_by, title, config_json, metrics_json, status, notes
       ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8)
       RETURNING id, project_id, hypothesis_id, created_by, title, config_json, metrics_json,
                 status, notes, created_at, updated_at`,
      [
        projectId,
        input.hypothesisId ?? null,
        actorId,
        input.title,
        JSON.stringify(input.configJson ?? {}),
        JSON.stringify(input.metricsJson ?? {}),
        input.status ?? 'planned',
        input.notes ?? '',
      ],
    );
    const r = res.rows[0]!;
    return {
      id: r.id,
      projectId: r.project_id,
      hypothesisId: r.hypothesis_id,
      createdBy: r.created_by,
      title: r.title,
      configJson: r.config_json ?? {},
      metricsJson: r.metrics_json ?? {},
      status: r.status,
      notes: r.notes,
      createdAt: toIsoString(r.created_at),
      updatedAt: toIsoString(r.updated_at),
    };
  }
}
