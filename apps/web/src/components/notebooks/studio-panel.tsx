'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookOpenCheck,
  CheckCircle2,
  GitBranch,
  Layers,
  ListChecks,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ErrorPanel,
  cn,
} from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import { LEARNGRAPH_QUERY_KEYS, recordConceptEvidence } from '@/lib/learngraph';
import {
  STUDIO_ARTIFACT_LABELS,
  STUDIO_QUERY_KEYS,
  StudioArtifactKindSchema,
  deleteArtifact,
  generateArtifact,
  listArtifactReviews,
  listArtifacts,
  submitFlashcardReview,
  type FlashcardRating,
  type StudioArtifactKind,
  type StudyArtifactView,
} from '@/lib/studio';

interface BulletItem {
  text: string;
  chunkId?: string;
  pageStart?: number | null;
}

interface FlashcardItem {
  front: string;
  back: string;
  chunkId?: string;
  pageStart?: number | null;
}

interface QuizQuestionItem {
  prompt: string;
  options: string[];
  correctIndex: number;
  explanation?: string;
  chunkId?: string;
  pageStart?: number | null;
}

interface MindMapNode {
  label: string;
  chunkId?: string;
  children?: MindMapNode[];
}

interface StudyGuideSection {
  heading: string;
  keyPoints: BulletItem[];
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asPageStart(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export interface StudioPanelProps {
  notebookId: string;
  notebookTitle: string;
}

const ARTIFACT_ICONS: Record<StudioArtifactKind, typeof Sparkles> = {
  summary: BookOpenCheck,
  flashcards: Layers,
  quiz: ListChecks,
  mind_map: GitBranch,
  study_guide: CheckCircle2,
};

export function StudioPanel({ notebookId, notebookTitle }: StudioPanelProps) {
  const queryClient = useQueryClient();
  const [generatingKind, setGeneratingKind] = useState<StudioArtifactKind | null>(null);
  const [selectedArtifactId, setSelectedArtifactId] = useState<string>('');
  const [studioMsg, setStudioMsg] = useState<string | null>(null);
  const [studioErr, setStudioErr] = useState<string | null>(null);

  const artifactsQuery = useQuery({
    queryKey: STUDIO_QUERY_KEYS.artifacts(notebookId),
    queryFn: ({ signal }) => listArtifacts(notebookId, signal),
    retry: false,
  });

  const artifacts = artifactsQuery.data?.data ?? [];
  const activeArtifact =
    artifacts.find((item) => item.id === selectedArtifactId) ?? artifacts[0] ?? null;

  async function handleGenerate(kind: StudioArtifactKind) {
    setStudioErr(null);
    setStudioMsg(null);
    setGeneratingKind(kind);
    try {
      const created = await generateArtifact(notebookId, {
        kind,
        title: `${notebookTitle} — ${STUDIO_ARTIFACT_LABELS[kind]}`,
      });
      setSelectedArtifactId(created.id);
      setStudioMsg(`${STUDIO_ARTIFACT_LABELS[kind]} generated.`);
      await queryClient.invalidateQueries({
        queryKey: STUDIO_QUERY_KEYS.artifacts(notebookId),
      });
    } catch (err) {
      setStudioErr(
        err instanceof ApiError
          ? err.message
          : 'Could not generate Knowledge Studio artifact.',
      );
    } finally {
      setGeneratingKind(null);
    }
  }

  async function handleDelete(artifactId: string) {
    setStudioErr(null);
    setStudioMsg(null);
    try {
      await deleteArtifact(artifactId);
      if (selectedArtifactId === artifactId) {
        setSelectedArtifactId('');
      }
      await queryClient.invalidateQueries({
        queryKey: STUDIO_QUERY_KEYS.artifacts(notebookId),
      });
    } catch (err) {
      setStudioErr(
        err instanceof ApiError ? err.message : 'Could not delete artifact.',
      );
    }
  }

  return (
    <Card>
      <CardHeader className="border-b border-line pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
            <CardTitle className="text-[18px] leading-[24px]">
              Knowledge Studio
            </CardTitle>
          </div>
          <span className="text-[12px] text-ink-muted">
            Grounded strictly in attached notebook sources
          </span>
        </div>
        <CardDescription>
          Generate summaries, SM-2 flashcards, quizzes (updates LearnGraph),
          mind maps, and study guides from your authorized sources.
        </CardDescription>
        <div className="flex flex-wrap gap-2 pt-2">
          {StudioArtifactKindSchema.options.map((kind) => {
            const Icon = ARTIFACT_ICONS[kind];
            return (
              <Button
                key={kind}
                type="button"
                size="sm"
                variant="secondary"
                loading={generatingKind === kind}
                disabled={generatingKind !== null}
                onClick={() => {
                  void handleGenerate(kind);
                }}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{STUDIO_ARTIFACT_LABELS[kind]}</span>
              </Button>
            );
          })}
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-4">
        {studioMsg && <p role="status" className="text-[13px] text-ok">{studioMsg}</p>}
        {studioErr && <ErrorPanel message={studioErr} />}

        {artifactsQuery.isLoading ? (
          <p className="text-[13px] text-ink-muted">Loading artifacts…</p>
        ) : artifactsQuery.isError ? (
          <ErrorPanel
            message="Could not load Knowledge Studio artifacts."
            onRetry={() => {
              void artifactsQuery.refetch();
            }}
          />
        ) : artifacts.length === 0 ? (
          <p className="rounded-[var(--radius-sm)] border border-dashed border-line bg-canvas p-4 text-[13px] text-ink-muted">
            No artifacts generated yet. Choose a format above to synthesize from
            your attached sources.
          </p>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {artifacts.map((item) => {
                const selected = item.id === activeArtifact?.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedArtifactId(item.id)}
                    className={cn(
                      'rounded-full border px-3 py-1 text-[12px] font-medium',
                      selected
                        ? 'border-accent bg-accent text-on-accent'
                        : 'border-line bg-panel text-ink-muted hover:text-ink',
                    )}
                  >
                    {STUDIO_ARTIFACT_LABELS[item.kind]} ·{' '}
                    {new Date(item.createdAt).toLocaleDateString()}
                  </button>
                );
              })}
            </div>

            {activeArtifact && (
              <div className="space-y-3 rounded-[var(--radius-card)] border border-line bg-canvas p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
                  <div>
                    <h3 className="text-[15px] font-semibold text-ink">
                      {activeArtifact.title}
                    </h3>
                    <p className="text-[11px] text-ink-muted">
                      {STUDIO_ARTIFACT_LABELS[activeArtifact.kind]}
                      {activeArtifact.modelId ? ` · ${activeArtifact.modelId}` : ''}
                      {activeArtifact.status ? ` · ${activeArtifact.status}` : ''}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="tertiary"
                    aria-label={`Delete ${activeArtifact.title}`}
                    onClick={() => {
                      void handleDelete(activeArtifact.id);
                    }}
                    className="text-err hover:text-err"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    <span>Delete</span>
                  </Button>
                </div>

                <ArtifactBody
                  artifact={activeArtifact}
                  topicSlug={notebookTitle
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, '-')
                    .replace(/^-|-$/g, '') || 'notebook-study'}
                />
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ArtifactBody({
  artifact,
  topicSlug,
}: {
  artifact: StudyArtifactView;
  topicSlug: string;
}) {
  const content = artifact.content ?? {};

  if (artifact.status === 'insufficient_sources') {
    return (
      <p className="text-[13px] text-warn">
        Insufficient grounded source passages were available to build this artifact.
        Attach ready PDFs and try again.
      </p>
    );
  }

  if (artifact.kind === 'summary') {
    const overview = asString(content.overview);
    const bullets = asArray(content.bullets).map((raw) => {
      const obj = (raw ?? {}) as Record<string, unknown>;
      return {
        text: asString(obj.text),
        chunkId: asString(obj.chunkId) || undefined,
        pageStart: asPageStart(obj.pageStart),
      };
    });
    return (
      <div className="space-y-3 text-[13px] leading-[20px]">
        {overview && <p className="text-ink">{overview}</p>}
        <ul className="list-disc space-y-1.5 pl-5 text-ink">
          {bullets.map((bullet, idx) => (
            <li key={`sum-${idx}`}>
              <span>{bullet.text}</span>
              {bullet.pageStart !== null && bullet.pageStart !== undefined && (
                <span className="ml-1.5 font-code text-[11px] text-ink-muted">
                  (p. {bullet.pageStart})
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  if (artifact.kind === 'flashcards') {
    const cards: FlashcardItem[] = asArray(content.cards).map((raw) => {
      const obj = (raw ?? {}) as Record<string, unknown>;
      return {
        front: asString(obj.front),
        back: asString(obj.back),
        chunkId: asString(obj.chunkId) || undefined,
        pageStart: asPageStart(obj.pageStart),
      };
    });
    return <FlashcardsDeck artifactId={artifact.id} cards={cards} />;
  }

  if (artifact.kind === 'quiz') {
    const questions: QuizQuestionItem[] = asArray(content.questions).map((raw) => {
      const obj = (raw ?? {}) as Record<string, unknown>;
      return {
        prompt: asString(obj.prompt),
        options: asArray(obj.options).map((opt) => asString(opt)),
        correctIndex:
          typeof obj.correctIndex === 'number' ? obj.correctIndex : 0,
        explanation: asString(obj.explanation) || undefined,
        chunkId: asString(obj.chunkId) || undefined,
        pageStart: asPageStart(obj.pageStart),
      };
    });
    return <QuizRunner questions={questions} topicSlug={topicSlug} />;
  }

  if (artifact.kind === 'mind_map') {
    const root = content.root as MindMapNode | undefined;
    if (!root) {
      return <p className="text-[13px] text-ink-muted">No mind map structure returned.</p>;
    }
    return <MindMapTree node={root} depth={0} />;
  }

  const sections: StudyGuideSection[] = asArray(content.sections).map((raw) => {
    const obj = (raw ?? {}) as Record<string, unknown>;
    return {
      heading: asString(obj.heading, 'Section'),
      keyPoints: asArray(obj.keyPoints).map((pt) => {
        const ptObj = (pt ?? {}) as Record<string, unknown>;
        return {
          text: asString(ptObj.text),
          chunkId: asString(ptObj.chunkId) || undefined,
          pageStart: asPageStart(ptObj.pageStart),
        };
      }),
    };
  });
  const checklist = asArray(content.reviewChecklist).map((item) => asString(item));

  return (
    <div className="space-y-4 text-[13px]">
      {sections.map((section, idx) => (
        <div key={`sg-${idx}`} className="space-y-1.5">
          <h4 className="font-semibold text-ink">{section.heading}</h4>
          <ul className="list-disc space-y-1 pl-5 text-ink-muted">
            {section.keyPoints.map((pt, ptIdx) => (
              <li key={`sg-pt-${ptIdx}`}>
                <span className="text-ink">{pt.text}</span>
                {pt.pageStart !== null && pt.pageStart !== undefined && (
                  <span className="ml-1.5 font-code text-[11px] text-ink-muted">
                    (p. {pt.pageStart})
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {checklist.length > 0 && (
        <div className="border-t border-line pt-3">
          <h4 className="mb-1.5 font-semibold text-ink">Review checklist</h4>
          <ul className="space-y-1 text-ink-muted">
            {checklist.map((item, idx) => (
              <li key={`chk-${idx}`}>• {item}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function FlashcardsDeck({
  artifactId,
  cards,
}: {
  artifactId: string;
  cards: FlashcardItem[];
}) {
  const queryClient = useQueryClient();
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [reviewMsg, setReviewMsg] = useState<string | null>(null);
  const [ratingBusy, setRatingBusy] = useState(false);

  const reviewsQuery = useQuery({
    queryKey: STUDIO_QUERY_KEYS.reviews(artifactId),
    queryFn: ({ signal }) => listArtifactReviews(artifactId, signal),
    retry: false,
  });

  if (cards.length === 0) {
    return <p className="text-[13px] text-ink-muted">No flashcards generated.</p>;
  }

  const card = cards[index] ?? cards[0]!;
  const cardReview = (reviewsQuery.data?.data ?? []).find(
    (rev) => rev.cardIndex === index,
  );

  async function handleRate(rating: FlashcardRating) {
    setRatingBusy(true);
    setReviewMsg(null);
    try {
      const saved = await submitFlashcardReview(artifactId, {
        cardIndex: index,
        rating,
      });
      setReviewMsg(
        `Scheduled next review in ${saved.intervalDays} day(s) (ease ${saved.easeFactor.toFixed(2)}).`,
      );
      await queryClient.invalidateQueries({
        queryKey: STUDIO_QUERY_KEYS.reviews(artifactId),
      });
      setFlipped(false);
      setIndex((prev) => (prev + 1) % cards.length);
    } catch (err) {
      setReviewMsg(err instanceof ApiError ? err.message : 'Unable to save review.');
    } finally {
      setRatingBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-muted tabular-nums">
        <span>
          Card {index + 1} of {cards.length}
        </span>
        {cardReview && (
          <span>
            Next due: {new Date(cardReview.dueAt).toLocaleDateString()} · Ease{' '}
            {cardReview.easeFactor.toFixed(2)}
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={() => setFlipped((prev) => !prev)}
        className="flex min-h-[140px] w-full flex-col items-center justify-center gap-2 rounded-[var(--radius-card)] border border-line bg-panel p-5 text-center transition-colors hover:border-accent"
      >
        <span className="text-[11px] font-medium uppercase tracking-wide text-ink-muted">
          {flipped ? 'Answer' : 'Prompt'} (click to flip)
        </span>
        <span className="text-[15px] leading-[22px] text-ink">
          {flipped ? card.back : card.front}
        </span>
        {card.pageStart !== null && card.pageStart !== undefined && (
          <span className="font-code text-[11px] text-ink-muted">
            Source p. {card.pageStart}
          </span>
        )}
      </button>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {(['again', 'hard', 'good', 'easy'] as const).map((rating) => (
            <Button
              key={rating}
              type="button"
              size="sm"
              variant={rating === 'good' ? 'primary' : 'secondary'}
              disabled={ratingBusy}
              onClick={() => {
                void handleRate(rating);
              }}
            >
              <span className="capitalize">{rating}</span>
            </Button>
          ))}
        </div>
        <Button
          type="button"
          size="sm"
          variant="tertiary"
          onClick={() => {
            setFlipped(false);
            setIndex((prev) => (prev + 1) % cards.length);
          }}
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Next
        </Button>
      </div>
      {reviewMsg && <p role="status" className="text-[12px] text-ink-muted">{reviewMsg}</p>}
    </div>
  );
}

function QuizRunner({
  questions,
  topicSlug,
}: {
  questions: QuizQuestionItem[];
  topicSlug: string;
}) {
  const queryClient = useQueryClient();
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, number>>({});
  const [recorded, setRecorded] = useState<Record<number, string>>({});

  if (questions.length === 0) {
    return <p className="text-[13px] text-ink-muted">No quiz questions generated.</p>;
  }

  async function handleSelectOption(
    qIdx: number,
    optIdx: number,
    question: QuizQuestionItem,
  ) {
    if (selectedAnswers[qIdx] !== undefined) return;
    setSelectedAnswers((prev) => ({ ...prev, [qIdx]: optIdx }));
    const correct = optIdx === question.correctIndex;
    try {
      await recordConceptEvidence({
        topicSlug,
        conceptLabel: question.prompt.slice(0, 120),
        correct,
        misconceptionNote: !correct ? question.explanation?.slice(0, 300) : undefined,
      });
      setRecorded((prev) => ({
        ...prev,
        [qIdx]: 'Evidence recorded to LearnGraph.',
      }));
      await queryClient.invalidateQueries({ queryKey: LEARNGRAPH_QUERY_KEYS.all });
    } catch {
      setRecorded((prev) => ({
        ...prev,
        [qIdx]: 'Could not record LearnGraph evidence right now.',
      }));
    }
  }

  return (
    <div className="space-y-4">
      {questions.map((q, qIdx) => {
        const picked = selectedAnswers[qIdx];
        const answered = picked !== undefined;
        const isCorrect = answered && picked === q.correctIndex;
        return (
          <div
            key={`quiz-${qIdx}`}
            className="space-y-2 rounded-[var(--radius-sm)] border border-line bg-panel p-3.5 text-[13px]"
          >
            <p className="font-medium text-ink">
              {qIdx + 1}. {q.prompt}
              {q.pageStart !== null && q.pageStart !== undefined && (
                <span className="ml-1.5 font-code text-[11px] text-ink-muted">
                  (p. {q.pageStart})
                </span>
              )}
            </p>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {q.options.map((opt, optIdx) => {
                const isSelected = picked === optIdx;
                const showCorrect = answered && optIdx === q.correctIndex;
                return (
                  <button
                    key={`opt-${optIdx}`}
                    type="button"
                    disabled={answered}
                    onClick={() => {
                      void handleSelectOption(qIdx, optIdx, q);
                    }}
                    className={cn(
                      'rounded-[var(--radius-sm)] border px-3 py-2 text-left text-[13px] transition-colors',
                      showCorrect
                        ? 'border-ok/60 bg-ok/10 text-ink'
                        : isSelected
                          ? 'border-err/60 bg-err/10 text-ink'
                          : 'border-line bg-canvas text-ink hover:border-accent',
                    )}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
            {answered && (
              <div className="space-y-1 pt-1 text-[12px]">
                <p className={isCorrect ? 'font-medium text-ok' : 'font-medium text-err'}>
                  {isCorrect ? 'Correct!' : 'Needs another review.'}{' '}
                  {q.explanation ?? ''}
                </p>
                {recorded[qIdx] && (
                  <p className="text-ink-muted">{recorded[qIdx]}</p>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function MindMapTree({ node, depth }: { node: MindMapNode; depth: number }) {
  const children = Array.isArray(node.children) ? node.children : [];
  return (
    <div className={cn(depth > 0 && 'ml-4 border-l border-line pl-3')}>
      <p className="py-1 text-[13px] text-ink">
        <span className={depth === 0 ? 'font-semibold' : 'font-medium'}>
          {node.label}
        </span>
      </p>
      {children.length > 0 && (
        <div className="space-y-0.5">
          {children.map((child, idx) => (
            <MindMapTree key={`${depth}-${idx}`} node={child} depth={depth + 1} />
          ))}
        </div>
      )}
    </div>
  );
}
