import { Inject, Injectable } from '@nestjs/common';
import { z } from '@studyos/contracts';
import { AppError } from '../common/app-error.js';
import { DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import { toIsoString } from '../me/profile-mappers.js';
import { slugifyTopic } from '../radar/radar.service.js';

export type MasteryStatus = 'not_assessed' | 'needs_practice' | 'partial' | 'understood';

export const RecordConceptEvidenceSchema = z
  .object({
    topicSlug: z.string().trim().min(1).max(120),
    conceptLabel: z.string().trim().min(1).max(200),
    correct: z.boolean(),
    misconceptionNote: z.string().trim().max(500).nullable().optional(),
  })
  .strict();
export type RecordConceptEvidence = z.infer<typeof RecordConceptEvidenceSchema>;

export interface ConceptMasteryView {
  id: string;
  userId: string;
  topicSlug: string;
  conceptLabel: string;
  status: MasteryStatus;
  evidenceCount: number;
  correctCount: number;
  misconceptionNote: string | null;
  lastAssessedAt: string | null;
  updatedAt: string;
}

export function computeMasteryStatus(evidenceCount: number, correctCount: number): MasteryStatus {
  if (evidenceCount <= 0) {
    return 'not_assessed';
  }
  const ratio = correctCount / evidenceCount;
  if (evidenceCount >= 2 && ratio >= 0.8) {
    return 'understood';
  }
  if (ratio >= 0.5) {
    return 'partial';
  }
  return 'needs_practice';
}

function mapMasteryRow(row: {
  id: string;
  user_id: string;
  topic_slug: string;
  concept_label: string;
  status: MasteryStatus;
  evidence_count: number;
  correct_count: number;
  misconception_note: string | null;
  last_assessed_at: Date | string | null;
  updated_at: Date | string;
}): ConceptMasteryView {
  return {
    id: row.id,
    userId: row.user_id,
    topicSlug: row.topic_slug,
    conceptLabel: row.concept_label,
    status: row.status,
    evidenceCount: row.evidence_count,
    correctCount: row.correct_count,
    misconceptionNote: row.misconception_note,
    lastAssessedAt: row.last_assessed_at ? toIsoString(row.last_assessed_at) : null,
    updatedAt: toIsoString(row.updated_at),
  };
}

@Injectable()
export class LearnGraphService {
  public constructor(@Inject(DATABASE_SERVICE) private readonly database: DatabaseService) {}

  public async getLearnGraph(actorId: string): Promise<{
    data: ConceptMasteryView[];
    summary: {
      understood: number;
      partial: number;
      needsPractice: number;
      notAssessed: number;
    };
  }> {
    const res = await this.database.query<{
      id: string;
      user_id: string;
      topic_slug: string;
      concept_label: string;
      status: MasteryStatus;
      evidence_count: number;
      correct_count: number;
      misconception_note: string | null;
      last_assessed_at: Date | string | null;
      updated_at: Date | string;
    }>(
      `SELECT id, user_id, topic_slug, concept_label, status, evidence_count,
              correct_count, misconception_note, last_assessed_at, updated_at
       FROM concept_mastery
       WHERE user_id = $1
       ORDER BY updated_at DESC
       LIMIT 200`,
      [actorId],
    );

    const data = res.rows.map(mapMasteryRow);
    const summary = {
      understood: 0,
      partial: 0,
      needsPractice: 0,
      notAssessed: 0,
    };
    for (const item of data) {
      if (item.status === 'understood') summary.understood += 1;
      else if (item.status === 'partial') summary.partial += 1;
      else if (item.status === 'needs_practice') summary.needsPractice += 1;
      else summary.notAssessed += 1;
    }
    return { data, summary };
  }

  public async recordEvidence(
    actorId: string,
    input: RecordConceptEvidence,
  ): Promise<ConceptMasteryView> {
    const topicSlug = slugifyTopic(input.topicSlug);

    return this.database.withTransaction(async (client) => {
      const existingRes = await client.query<{
        id: string;
        evidence_count: number;
        correct_count: number;
        misconception_note: string | null;
      }>(
        `SELECT id, evidence_count, correct_count, misconception_note
         FROM concept_mastery
         WHERE user_id = $1 AND topic_slug = $2 AND concept_label = $3
         FOR UPDATE`,
        [actorId, topicSlug, input.conceptLabel],
      );

      const prev = existingRes.rows[0];
      const evidenceCount = (prev?.evidence_count ?? 0) + 1;
      const correctCount = (prev?.correct_count ?? 0) + (input.correct ? 1 : 0);
      const status = computeMasteryStatus(evidenceCount, correctCount);
      const misconceptionNote =
        input.misconceptionNote !== undefined
          ? input.misconceptionNote
          : (prev?.misconception_note ?? null);

      const upserted = await client.query<{
        id: string;
        user_id: string;
        topic_slug: string;
        concept_label: string;
        status: MasteryStatus;
        evidence_count: number;
        correct_count: number;
        misconception_note: string | null;
        last_assessed_at: Date | string | null;
        updated_at: Date | string;
      }>(
        `INSERT INTO concept_mastery (
           user_id, topic_slug, concept_label, status, evidence_count,
           correct_count, misconception_note, last_assessed_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, now())
         ON CONFLICT (user_id, topic_slug, concept_label)
         DO UPDATE SET
           status = EXCLUDED.status,
           evidence_count = EXCLUDED.evidence_count,
           correct_count = EXCLUDED.correct_count,
           misconception_note = EXCLUDED.misconception_note,
           last_assessed_at = now(),
           updated_at = now()
         RETURNING id, user_id, topic_slug, concept_label, status, evidence_count,
                   correct_count, misconception_note, last_assessed_at, updated_at`,
        [actorId, topicSlug, input.conceptLabel, status, evidenceCount, correctCount, misconceptionNote],
      );
      return mapMasteryRow(upserted.rows[0]!);
    });
  }

  public async deleteConcept(actorId: string, conceptId: string): Promise<{ ok: true; id: string }> {
    const res = await this.database.query<{ id: string }>(
      `DELETE FROM concept_mastery WHERE id = $1 AND user_id = $2 RETURNING id`,
      [conceptId, actorId],
    );
    if (!res.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Concept mastery entry not found');
    }
    return { ok: true, id: res.rows[0].id };
  }
}
