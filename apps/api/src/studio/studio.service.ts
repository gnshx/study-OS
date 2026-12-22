import { Inject, Injectable } from '@nestjs/common';
import { z } from '@studyos/contracts';
import {
  type AiWorkerClientLike,
  type StudioKind,
  StudioKindSchema,
} from '../ai/ai-worker-client.js';
import { AppError } from '../common/app-error.js';
import { AI_WORKER_CLIENT, DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import { toIsoString } from '../me/profile-mappers.js';

export const FlashcardRatingSchema = z.enum(['again', 'hard', 'good', 'easy']);
export type FlashcardRating = z.infer<typeof FlashcardRatingSchema>;

export const CreateStudyArtifactSchema = z
  .object({
    kind: StudioKindSchema,
    title: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
export type CreateStudyArtifact = z.infer<typeof CreateStudyArtifactSchema>;

export const SubmitFlashcardReviewSchema = z
  .object({
    cardIndex: z.number().int().min(0).max(500),
    rating: FlashcardRatingSchema,
  })
  .strict();
export type SubmitFlashcardReview = z.infer<typeof SubmitFlashcardReviewSchema>;

export interface StudyArtifactView {
  id: string;
  notebookId: string;
  ownerId: string;
  kind: StudioKind;
  title: string;
  contentJson: Record<string, unknown>;
  sourceVersionIds: string[];
  modelId: string;
  createdAt: string;
  updatedAt: string;
}

export interface FlashcardReviewView {
  id: string;
  artifactId: string;
  cardIndex: number;
  userId: string;
  easeFactor: number;
  intervalDays: number;
  repetitions: number;
  dueAt: string;
  lastRating: FlashcardRating | null;
  updatedAt: string;
}

export interface Sm2State {
  easeFactor: number;
  intervalDays: number;
  repetitions: number;
  dueAt: Date;
}

const DEFAULT_TITLES: Record<StudioKind, string> = {
  summary: 'Notebook Summary',
  flashcards: 'Flashcard Deck',
  quiz: 'Practice Quiz',
  mind_map: 'Concept Mind Map',
  study_guide: 'Study Guide',
};

export function computeSm2Next(
  prev: { easeFactor: number; intervalDays: number; repetitions: number },
  rating: FlashcardRating,
  now: Date = new Date(),
): Sm2State {
  const qualityMap: Record<FlashcardRating, number> = {
    again: 1,
    hard: 3,
    good: 4,
    easy: 5,
  };
  const q = qualityMap[rating];
  let repetitions = prev.repetitions;
  let intervalDays = prev.intervalDays;
  let easeFactor = prev.easeFactor;

  if (q < 3) {
    repetitions = 0;
    intervalDays = 1;
  } else {
    if (repetitions === 0) {
      intervalDays = 1;
    } else if (repetitions === 1) {
      intervalDays = 6;
    } else {
      intervalDays = Math.max(1, Math.round(intervalDays * easeFactor));
    }
    if (rating === 'hard') {
      intervalDays = Math.max(1, Math.round(intervalDays * 0.8));
    } else if (rating === 'easy') {
      intervalDays = Math.max(1, Math.round(intervalDays * 1.3));
    }
    repetitions += 1;
  }

  easeFactor = Number(
    Math.max(1.3, easeFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))).toFixed(2),
  );

  const dueAt = new Date(now.getTime() + intervalDays * 24 * 60 * 60 * 1000);
  return { easeFactor, intervalDays, repetitions, dueAt };
}

function mapArtifactRow(row: {
  id: string;
  notebook_id: string;
  owner_id: string;
  kind: StudioKind;
  title: string;
  content_json: Record<string, unknown>;
  source_version_ids: string[];
  model_id: string;
  created_at: Date | string;
  updated_at: Date | string;
}): StudyArtifactView {
  return {
    id: row.id,
    notebookId: row.notebook_id,
    ownerId: row.owner_id,
    kind: row.kind,
    title: row.title,
    contentJson: row.content_json ?? {},
    sourceVersionIds: Array.isArray(row.source_version_ids) ? row.source_version_ids : [],
    modelId: row.model_id,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function mapReviewRow(row: {
  id: string;
  artifact_id: string;
  card_index: number;
  user_id: string;
  ease_factor: string | number;
  interval_days: number;
  repetitions: number;
  due_at: Date | string;
  last_rating: FlashcardRating | null;
  updated_at: Date | string;
}): FlashcardReviewView {
  return {
    id: row.id,
    artifactId: row.artifact_id,
    cardIndex: row.card_index,
    userId: row.user_id,
    easeFactor: Number(row.ease_factor),
    intervalDays: row.interval_days,
    repetitions: row.repetitions,
    dueAt: toIsoString(row.due_at),
    lastRating: row.last_rating,
    updatedAt: toIsoString(row.updated_at),
  };
}

@Injectable()
export class StudioService {
  public constructor(
    @Inject(DATABASE_SERVICE) private readonly database: DatabaseService,
    @Inject(AI_WORKER_CLIENT) private readonly aiWorkerClient: AiWorkerClientLike,
  ) {}

  private async assertNotebookAccess(
    notebookId: string,
    actorId: string,
  ): Promise<{ id: string; scope: 'personal' | 'space'; space_id: string | null; title: string }> {
    const res = await this.database.query<{
      id: string;
      scope: 'personal' | 'space';
      space_id: string | null;
      title: string;
    }>(
      `SELECT n.id, n.scope, n.space_id, n.title
       FROM notebooks n
       WHERE n.id = $1
         AND (
           (n.scope = 'personal' AND n.owner_id = $2)
           OR (
             n.scope = 'space'
             AND EXISTS (
               SELECT 1 FROM space_members sm
               WHERE sm.space_id = n.space_id AND sm.user_id = $2 AND sm.status = 'active'
             )
           )
         )
       LIMIT 1`,
      [notebookId, actorId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new AppError(404, 'NOT_FOUND', 'Notebook not found');
    }
    return row;
  }

  public async listArtifacts(
    actorId: string,
    notebookId: string,
  ): Promise<{ data: StudyArtifactView[] }> {
    await this.assertNotebookAccess(notebookId, actorId);
    const res = await this.database.query<{
      id: string;
      notebook_id: string;
      owner_id: string;
      kind: StudioKind;
      title: string;
      content_json: Record<string, unknown>;
      source_version_ids: string[];
      model_id: string;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `SELECT id, notebook_id, owner_id, kind, title, content_json,
              source_version_ids, model_id, created_at, updated_at
       FROM study_artifacts
       WHERE notebook_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [notebookId],
    );
    return { data: res.rows.map(mapArtifactRow) };
  }

  public async generateArtifact(
    actorId: string,
    notebookId: string,
    input: CreateStudyArtifact,
  ): Promise<StudyArtifactView> {
    const notebook = await this.assertNotebookAccess(notebookId, actorId);

    const chunksRes = await this.database.query<{
      chunk_id: string;
      resource_id: string;
      version_id: string;
      page_start: number | null;
      page_end: number | null;
      heading: string | null;
      text: string;
    }>(
      `SELECT rc.id AS chunk_id,
              rv.resource_id,
              rc.version_id,
              rc.page_start,
              rc.page_end,
              rc.heading,
              rc.text
       FROM notebook_resources nr
       JOIN resources r ON r.id = nr.resource_id
       JOIN resource_versions rv ON rv.id = COALESCE(nr.pinned_version_id, r.current_version_id)
       JOIN resource_chunks rc ON rc.version_id = rv.id
       WHERE nr.notebook_id = $1
         AND r.deleted_at IS NULL
         AND r.lifecycle = 'ready'
         AND rv.state = 'ready'
         AND (
           (r.scope = 'personal' AND r.uploader_id = $2)
           OR (
             r.scope = 'space'
             AND EXISTS (
               SELECT 1 FROM space_members sm
               WHERE sm.space_id = r.space_id AND sm.user_id = $2 AND sm.status = 'active'
             )
           )
         )
         AND (
           $3 = 'personal'
           OR (r.scope = 'space' AND r.space_id = $4)
         )
       ORDER BY rv.id ASC, rc.chunk_index ASC
       LIMIT 40`,
      [notebookId, actorId, notebook.scope, notebook.space_id],
    );

    const title = input.title ?? `${notebook.title} — ${DEFAULT_TITLES[input.kind]}`.slice(0, 200);
    const sourceVersionIds = Array.from(new Set(chunksRes.rows.map((r) => r.version_id)));

    let generated;
    try {
      generated = await this.aiWorkerClient.generateStudioArtifact({
        kind: input.kind,
        title,
        authorizedChunks: chunksRes.rows.map((row) => ({
          chunkId: row.chunk_id,
          resourceId: row.resource_id,
          versionId: row.version_id,
          pageStart: row.page_start ?? 1,
          pageEnd: row.page_end ?? row.page_start ?? 1,
          heading: row.heading,
          text: row.text,
        })),
      });
    } catch (error) {
      if (error instanceof AppError && error.status === 502) {
        throw error;
      }
      throw new AppError(502, 'SERVICE_UNAVAILABLE', 'AI worker studio generation unavailable');
    }

    const contentJson = {
      ...generated.content,
      status: generated.status,
      provider: generated.provider,
    };

    const inserted = await this.database.query<{
      id: string;
      notebook_id: string;
      owner_id: string;
      kind: StudioKind;
      title: string;
      content_json: Record<string, unknown>;
      source_version_ids: string[];
      model_id: string;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `INSERT INTO study_artifacts (
         notebook_id, owner_id, kind, title, content_json, source_version_ids, model_id
       ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::uuid[], $7)
       RETURNING id, notebook_id, owner_id, kind, title, content_json,
                 source_version_ids, model_id, created_at, updated_at`,
      [notebookId, actorId, input.kind, title, JSON.stringify(contentJson), sourceVersionIds, generated.modelId],
    );

    return mapArtifactRow(inserted.rows[0]!);
  }

  public async deleteArtifact(actorId: string, artifactId: string): Promise<{ ok: true; id: string }> {
    const res = await this.database.query<{ id: string }>(
      `DELETE FROM study_artifacts WHERE id = $1 AND owner_id = $2 RETURNING id`,
      [artifactId, actorId],
    );
    if (!res.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Artifact not found');
    }
    return { ok: true, id: res.rows[0].id };
  }

  public async listReviews(
    actorId: string,
    artifactId: string,
  ): Promise<{ data: FlashcardReviewView[] }> {
    const artRes = await this.database.query<{ notebook_id: string }>(
      `SELECT notebook_id FROM study_artifacts WHERE id = $1 LIMIT 1`,
      [artifactId],
    );
    if (!artRes.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Artifact not found');
    }
    await this.assertNotebookAccess(artRes.rows[0].notebook_id, actorId);

    const res = await this.database.query<{
      id: string;
      artifact_id: string;
      card_index: number;
      user_id: string;
      ease_factor: string | number;
      interval_days: number;
      repetitions: number;
      due_at: Date | string;
      last_rating: FlashcardRating | null;
      updated_at: Date | string;
    }>(
      `SELECT id, artifact_id, card_index, user_id, ease_factor, interval_days,
              repetitions, due_at, last_rating, updated_at
       FROM flashcard_reviews
       WHERE artifact_id = $1 AND user_id = $2
       ORDER BY card_index ASC`,
      [artifactId, actorId],
    );

    return { data: res.rows.map(mapReviewRow) };
  }

  public async submitReview(
    actorId: string,
    artifactId: string,
    input: SubmitFlashcardReview,
  ): Promise<FlashcardReviewView> {
    const artRes = await this.database.query<{ notebook_id: string }>(
      `SELECT notebook_id FROM study_artifacts WHERE id = $1 LIMIT 1`,
      [artifactId],
    );
    if (!artRes.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Artifact not found');
    }
    await this.assertNotebookAccess(artRes.rows[0].notebook_id, actorId);

    return this.database.withTransaction(async (client) => {
      const existingRes = await client.query<{
        ease_factor: string | number;
        interval_days: number;
        repetitions: number;
      }>(
        `SELECT ease_factor, interval_days, repetitions
         FROM flashcard_reviews
         WHERE artifact_id = $1 AND card_index = $2 AND user_id = $3
         FOR UPDATE`,
        [artifactId, input.cardIndex, actorId],
      );
      const prev = existingRes.rows[0]
        ? {
            easeFactor: Number(existingRes.rows[0].ease_factor),
            intervalDays: existingRes.rows[0].interval_days,
            repetitions: existingRes.rows[0].repetitions,
          }
        : { easeFactor: 2.5, intervalDays: 0, repetitions: 0 };

      const next = computeSm2Next(prev, input.rating);
      const upserted = await client.query<{
        id: string;
        artifact_id: string;
        card_index: number;
        user_id: string;
        ease_factor: string | number;
        interval_days: number;
        repetitions: number;
        due_at: Date | string;
        last_rating: FlashcardRating | null;
        updated_at: Date | string;
      }>(
        `INSERT INTO flashcard_reviews (
           artifact_id, card_index, user_id, ease_factor, interval_days,
           repetitions, due_at, last_rating
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8)
         ON CONFLICT (artifact_id, card_index, user_id)
         DO UPDATE SET
           ease_factor = EXCLUDED.ease_factor,
           interval_days = EXCLUDED.interval_days,
           repetitions = EXCLUDED.repetitions,
           due_at = EXCLUDED.due_at,
           last_rating = EXCLUDED.last_rating,
           updated_at = now()
         RETURNING id, artifact_id, card_index, user_id, ease_factor, interval_days,
                   repetitions, due_at, last_rating, updated_at`,
        [
          artifactId,
          input.cardIndex,
          actorId,
          next.easeFactor,
          next.intervalDays,
          next.repetitions,
          next.dueAt.toISOString(),
          input.rating,
        ],
      );
      return mapReviewRow(upserted.rows[0]!);
    });
  }
}
