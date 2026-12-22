import { afterEach, describe, expect, it, vi } from 'vitest';
import { CSRF_HEADER_NAME } from '@/lib/api-client';
import {
  deleteConceptMastery,
  getLearnGraph,
  recordConceptEvidence,
} from '@/lib/learngraph';
import {
  clearRadarPresence,
  deleteSkill,
  listRadar,
  listSkills,
  upsertRadarPresence,
  upsertSkill,
} from '@/lib/radar';
import {
  addExperiment,
  addHypothesis,
  addPaper,
  createResearchProject,
  deletePaper,
  deleteResearchProject,
  getResearchProject,
  listResearchProjects,
  updateHypothesis,
} from '@/lib/research';
import { clearSessionCsrfToken, setSessionCsrfToken } from '@/lib/session';
import {
  deleteArtifact,
  generateArtifact,
  listArtifactReviews,
  listArtifacts,
  submitFlashcardReview,
} from '@/lib/studio';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const NOTEBOOK_ID = '22222222-2222-4222-8222-222222222222';
const ARTIFACT_ID = '33333333-3333-4333-8333-333333333333';
const PROJECT_ID = '44444444-4444-4444-8444-444444444444';
const PAPER_ID = '55555555-5555-4555-8555-555555555555';
const HYP_ID = '66666666-6666-4666-8666-666666666666';
const EXP_ID = '77777777-7777-4777-8777-777777777777';
const SKILL_ID = '88888888-8888-4888-8888-888888888888';
const CONCEPT_ID = '99999999-9999-4999-8999-999999999999';
const NOW = '2026-12-22T10:00:00.000Z';

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Stage 2 ecosystem web helpers', () => {
  afterEach(() => {
    clearSessionCsrfToken();
    vi.unstubAllGlobals();
  });

  it('calls radar and skill exchange endpoints with CSRF tokens', async () => {
    setSessionCsrfToken('csrf-eco');
    const presence = {
      userId: USER_ID,
      displayName: 'Alex',
      topicLabel: 'Graphs',
      topicSlug: 'graphs',
      mode: 'quiet_focus',
      focusSessionId: null,
      note: 'BFS/DFS',
      expiresAt: NOW,
    };
    const skill = {
      id: SKILL_ID,
      userId: USER_ID,
      displayName: 'Alex',
      kind: 'teach' as const,
      topicLabel: 'Graphs',
      topicSlug: 'graphs',
      level: 'advanced',
      note: null,
      createdAt: NOW,
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonRes({ data: [presence] }))
      .mockResolvedValueOnce(jsonRes(presence))
      .mockResolvedValueOnce(jsonRes({ ok: true }))
      .mockResolvedValueOnce(jsonRes({ data: [skill] }))
      .mockResolvedValueOnce(jsonRes(skill, 201))
      .mockResolvedValueOnce(jsonRes({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    expect((await listRadar()).data).toHaveLength(1);
    expect((await upsertRadarPresence({ topicLabel: 'Graphs', mode: 'quiet_focus', durationMinutes: 45 })).topicSlug).toBe('graphs');
    expect((await clearRadarPresence()).ok).toBe(true);
    expect((await listSkills({ kind: 'teach', topicSlug: 'graphs' })).data).toHaveLength(1);
    expect((await upsertSkill({ kind: 'teach', topicLabel: 'Graphs', level: 'advanced' })).id).toBe(SKILL_ID);
    await deleteSkill(SKILL_ID);

    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/api/v1/radar');
    expect(String(fetchMock.mock.calls[3]?.[0])).toContain('/api/v1/skills?kind=teach&topicSlug=graphs');
    expect(new Headers((fetchMock.mock.calls[1]?.[1] as RequestInit).headers).get(CSRF_HEADER_NAME)).toBe('csrf-eco');
  });

  it('calls studio artifact and SM-2 flashcard review endpoints', async () => {
    setSessionCsrfToken('csrf-eco');
    const artifact = {
      id: ARTIFACT_ID,
      notebookId: NOTEBOOK_ID,
      kind: 'flashcards' as const,
      title: 'Graphs — Flashcards',
      status: 'ready',
      modelId: 'studio-local-v1',
      contentJson: { cards: [{ front: 'Q', back: 'A' }] },
      createdAt: NOW,
    };
    const review = {
      artifactId: ARTIFACT_ID,
      cardIndex: 0,
      easeFactor: 2.5,
      intervalDays: 1,
      repetitions: 1,
      dueAt: NOW,
      lastRating: 'good' as const,
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonRes({ data: [artifact] }))
      .mockResolvedValueOnce(jsonRes(artifact, 201))
      .mockResolvedValueOnce(jsonRes({ data: [review] }))
      .mockResolvedValueOnce(jsonRes(review, 200))
      .mockResolvedValueOnce(jsonRes({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    const listed = await listArtifacts(NOTEBOOK_ID);
    expect(listed.data[0]?.content).toEqual({ cards: [{ front: 'Q', back: 'A' }] });
    expect((await generateArtifact(NOTEBOOK_ID, { kind: 'flashcards' })).modelId).toBe('studio-local-v1');
    expect((await listArtifactReviews(ARTIFACT_ID)).data).toHaveLength(1);
    expect((await submitFlashcardReview(ARTIFACT_ID, { cardIndex: 0, rating: 'good' })).intervalDays).toBe(1);
    await deleteArtifact(ARTIFACT_ID);
  });

  it('calls research project, paper, hypothesis, and experiment endpoints', async () => {
    setSessionCsrfToken('csrf-eco');
    const project = {
      id: PROJECT_ID,
      ownerId: USER_ID,
      spaceId: null,
      title: 'RAG Study',
      summary: 'Notes',
      status: 'active',
      createdAt: NOW,
      updatedAt: NOW,
    };
    const paper = { id: PAPER_ID, projectId: PROJECT_ID, title: 'Paper A', year: 2025 };
    const hyp = { id: HYP_ID, projectId: PROJECT_ID, statement: 'H1', status: 'draft' };
    const exp = { id: EXP_ID, projectId: PROJECT_ID, title: 'Run 1', metricsJson: { f1: 0.9 } };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonRes({ data: [project] }))
      .mockResolvedValueOnce(jsonRes(project, 201))
      .mockResolvedValueOnce(jsonRes({ project, papers: [paper], hypotheses: [hyp], experiments: [exp] }))
      .mockResolvedValueOnce(jsonRes(paper, 201))
      .mockResolvedValueOnce(jsonRes({ ok: true }))
      .mockResolvedValueOnce(jsonRes(hyp, 201))
      .mockResolvedValueOnce(jsonRes({ ...hyp, status: 'testing' }))
      .mockResolvedValueOnce(jsonRes(exp, 201))
      .mockResolvedValueOnce(jsonRes({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    expect((await listResearchProjects()).data).toHaveLength(1);
    expect((await createResearchProject({ title: 'RAG Study' })).id).toBe(PROJECT_ID);
    expect((await getResearchProject(PROJECT_ID)).papers).toHaveLength(1);
    expect((await addPaper(PROJECT_ID, { title: 'Paper A', year: 2025 })).id).toBe(PAPER_ID);
    await deletePaper(PROJECT_ID, PAPER_ID);
    expect((await addHypothesis(PROJECT_ID, { statement: 'H1' })).id).toBe(HYP_ID);
    expect((await updateHypothesis(PROJECT_ID, HYP_ID, { status: 'testing' })).status).toBe('testing');
    expect((await addExperiment(PROJECT_ID, { title: 'Run 1', metricsJson: { f1: 0.9 } })).id).toBe(EXP_ID);
    await deleteResearchProject(PROJECT_ID);
  });

  it('calls learngraph summary, evidence, and delete endpoints', async () => {
    setSessionCsrfToken('csrf-eco');
    const concept = {
      id: CONCEPT_ID,
      userId: USER_ID,
      topicSlug: 'linear-algebra',
      conceptLabel: 'Eigenvalues',
      status: 'understood' as const,
      evidenceCount: 3,
      correctCount: 3,
      misconceptionNote: null,
      updatedAt: NOW,
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonRes({
          data: [concept],
          summary: { understood: 1, partial: 0, needsPractice: 0, notAssessed: 0 },
        }),
      )
      .mockResolvedValueOnce(jsonRes(concept))
      .mockResolvedValueOnce(jsonRes({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    expect((await getLearnGraph()).summary.understood).toBe(1);
    expect(
      (
        await recordConceptEvidence({
          topicSlug: 'linear-algebra',
          conceptLabel: 'Eigenvalues',
          correct: true,
        })
      ).status,
    ).toBe('understood');
    await deleteConceptMastery(CONCEPT_ID);
  });
});
