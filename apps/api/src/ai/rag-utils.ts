import { createHash } from 'node:crypto';

export const ABSTENTION_MESSAGE =
  "I don't have enough verified evidence in the selected sources to answer that question.";

export const RRF_K = 60;
export const MAX_CONTEXT_CHUNKS = 6;
export const MAX_CONTEXT_WORD_BUDGET = 6000;
export const MAX_EXCERPT_CHARS = 400;

const CONTROL_CHARS_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
const ANGLE_BRACKETS_RE = /[<>]/g;
const CITATION_MARKER_RE = /\[\s*\d+\s*\]/g;
const TOKEN_RE = /[\p{L}\p{N}]+/gu;
const SENTENCE_SPLIT_RE = /(?<=[.!?])\s+|\n+/;

const STOPWORDS = new Set([
  'a', 'about', 'after', 'all', 'also', 'an', 'and', 'any', 'are', 'as', 'at',
  'be', 'because', 'been', 'before', 'being', 'between', 'both', 'but', 'by',
  'can', 'could', 'did', 'do', 'does', 'done', 'each', 'for', 'from', 'had',
  'has', 'have', 'having', 'he', 'her', 'here', 'his', 'how', 'if', 'in',
  'into', 'is', 'it', 'its', 'just', 'may', 'might', 'more', 'most', 'must',
  'no', 'not', 'of', 'on', 'only', 'or', 'other', 'our', 'out', 'over',
  'should', 'so', 'some', 'such', 'than', 'that', 'the', 'their', 'them',
  'then', 'there', 'these', 'they', 'this', 'those', 'through', 'to', 'under',
  'up', 'use', 'used', 'using', 'very', 'was', 'we', 'were', 'what', 'when',
  'where', 'which', 'while', 'who', 'will', 'with', 'would', 'you', 'your',
]);

const QUESTION_META_STOPWORDS = new Set([
  'according', 'define', 'describe', 'explain', 'find', 'give', 'list',
  'mean', 'mention', 'say', 'said', 'show', 'state', 'summarize', 'tell',
]);

export interface RetrievalChunk {
  chunkId: string;
  resourceId: string;
  versionId: string;
  pageStart: number | null;
  pageEnd: number | null;
  heading: string | null;
  text: string;
  chunkIndex: number;
}

export interface RankedChunk extends RetrievalChunk {
  rrfScore: number;
  lexicalRank: number | null;
  vectorRank: number | null;
}

export interface ExtractiveDraft {
  rawStatus: 'grounded' | 'abstained';
  answerText: string;
  citedChunkIds: string[];
}

export function extractContentTokens(text: string, includeQuestionMeta = false): Set<string> {
  const stripped = text.replace(CITATION_MARKER_RE, ' ');
  const matches = stripped.toLowerCase().match(TOKEN_RE) ?? [];
  const result = new Set<string>();
  for (const tok of matches) {
    if (tok.length < 2 || STOPWORDS.has(tok)) {
      continue;
    }
    if (includeQuestionMeta && QUESTION_META_STOPWORDS.has(tok)) {
      continue;
    }
    result.add(tok);
  }
  return result;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return 0;
  }
  return trimmed.split(/\s+/).length;
}

export function formatVectorLiteral(vector: readonly number[]): string {
  for (const value of vector) {
    if (!Number.isFinite(value)) {
      throw new Error('Embedding vector contains non-finite value');
    }
  }
  return `[${vector.join(',')}]`;
}

export function computeSha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

export function reconstructExcerpt(
  chunkText: string,
  answerTokens: Set<string>,
  maxChars: number = MAX_EXCERPT_CHARS,
): string {
  const cleaned = chunkText
    .replace(CONTROL_CHARS_RE, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (cleaned.length === 0) {
    return '';
  }
  if (cleaned.length <= maxChars) {
    return cleaned;
  }

  const segments = cleaned
    .split(SENTENCE_SPLIT_RE)
    .map((seg) => seg.trim())
    .filter((seg) => seg.length > 0);

  let candidate = cleaned;
  if (segments.length > 0 && answerTokens.size > 0) {
    let bestSeg = segments[0]!;
    let bestOverlap = countOverlap(extractContentTokens(bestSeg), answerTokens);
    for (let i = 1; i < segments.length; i += 1) {
      const seg = segments[i]!;
      const overlap = countOverlap(extractContentTokens(seg), answerTokens);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        bestSeg = seg;
      }
    }
    if (bestOverlap > 0) {
      candidate = bestSeg;
    }
  }

  if (candidate.length <= maxChars) {
    return candidate;
  }

  let cutoff = candidate.lastIndexOf(' ', maxChars - 3);
  if (cutoff < Math.floor(maxChars / 2)) {
    cutoff = maxChars - 3;
  }
  return `${candidate.slice(0, cutoff).trimEnd()}...`;
}

export function reciprocalRankFuse(
  lexicalRows: readonly RetrievalChunk[],
  vectorRows: readonly RetrievalChunk[],
  k: number = RRF_K,
  maxChunks: number = MAX_CONTEXT_CHUNKS,
  maxWordBudget: number = MAX_CONTEXT_WORD_BUDGET,
): RankedChunk[] {
  const byId = new Map<string, RankedChunk>();

  lexicalRows.forEach((row, index) => {
    const rank = index + 1;
    const score = 1 / (k + rank);
    const existing = byId.get(row.chunkId);
    if (existing) {
      existing.rrfScore += score;
      existing.lexicalRank = existing.lexicalRank ?? rank;
    } else {
      byId.set(row.chunkId, {
        ...row,
        rrfScore: score,
        lexicalRank: rank,
        vectorRank: null,
      });
    }
  });

  vectorRows.forEach((row, index) => {
    const rank = index + 1;
    const score = 1 / (k + rank);
    const existing = byId.get(row.chunkId);
    if (existing) {
      existing.rrfScore += score;
      existing.vectorRank = existing.vectorRank ?? rank;
    } else {
      byId.set(row.chunkId, {
        ...row,
        rrfScore: score,
        lexicalRank: null,
        vectorRank: rank,
      });
    }
  });

  const sorted = [...byId.values()].sort((a, b) => {
    if (b.rrfScore !== a.rrfScore) {
      return b.rrfScore - a.rrfScore;
    }
    const aLex = a.lexicalRank !== null ? 1 : 0;
    const bLex = b.lexicalRank !== null ? 1 : 0;
    if (bLex !== aLex) {
      return bLex - aLex;
    }
    return a.chunkId.localeCompare(b.chunkId);
  });

  const selected: RankedChunk[] = [];
  let usedWords = 0;
  for (const candidate of sorted) {
    if (selected.length >= maxChunks) {
      break;
    }
    const words = countWords(candidate.text);
    if (selected.length > 0 && usedWords + words > maxWordBudget) {
      continue;
    }
    selected.push(candidate);
    usedWords += words;
  }

  return selected;
}

export function buildExtractiveAnswer(
  question: string,
  chunks: readonly RankedChunk[],
): ExtractiveDraft {
  if (chunks.length === 0) {
    return { rawStatus: 'abstained', answerText: ABSTENTION_MESSAGE, citedChunkIds: [] };
  }

  const questionTokens = extractContentTokens(question, true);
  if (questionTokens.size === 0) {
    return { rawStatus: 'abstained', answerText: ABSTENTION_MESSAGE, citedChunkIds: [] };
  }

  interface ScoredSentence {
    chunkId: string;
    sentence: string;
    overlap: number;
    rrfScore: number;
    coverage: number;
    isLexicalHit: boolean;
  }

  const candidates: ScoredSentence[] = [];
  for (const chunk of chunks) {
    const cleaned = chunk.text
      .replace(CONTROL_CHARS_RE, '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .trim();
    if (cleaned.length === 0) {
      continue;
    }
    const sentences = cleaned
      .split(SENTENCE_SPLIT_RE)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const sentence of sentences) {
      const sentenceTokens = extractContentTokens(sentence);
      if (sentenceTokens.size === 0) {
        continue;
      }
      const overlap = countOverlap(questionTokens, sentenceTokens);
      if (overlap === 0) {
        continue;
      }
      candidates.push({
        chunkId: chunk.chunkId,
        sentence,
        overlap,
        rrfScore: chunk.rrfScore,
        coverage: overlap / questionTokens.size,
        isLexicalHit: chunk.lexicalRank !== null,
      });
    }
  }

  if (candidates.length === 0) {
    return { rawStatus: 'abstained', answerText: ABSTENTION_MESSAGE, citedChunkIds: [] };
  }

  candidates.sort((a, b) => {
    if (b.overlap !== a.overlap) {
      return b.overlap - a.overlap;
    }
    if (b.isLexicalHit !== a.isLexicalHit) {
      return Number(b.isLexicalHit) - Number(a.isLexicalHit);
    }
    return b.rrfScore - a.rrfScore;
  });

  const best = candidates[0]!;
  const minMatched = questionTokens.size >= 3 ? 2 : 1;
  const minCoverage = 0.5;
  if (best.overlap < minMatched || best.coverage < minCoverage) {
    return { rawStatus: 'abstained', answerText: ABSTENTION_MESSAGE, citedChunkIds: [] };
  }

  const chosen: ScoredSentence[] = [best];
  const citedChunkIds: string[] = [best.chunkId];
  const bestChunk = best.chunkId;

  for (let i = 1; i < candidates.length && chosen.length < 2; i += 1) {
    const next = candidates[i]!;
    if (next.sentence === best.sentence) {
      continue;
    }
    if (next.overlap >= minMatched && next.coverage >= minCoverage) {
      chosen.push(next);
      if (!citedChunkIds.includes(next.chunkId) && next.chunkId !== bestChunk) {
        citedChunkIds.push(next.chunkId);
      }
    }
  }

  const parts = chosen.map((item) => {
    const ordinal = citedChunkIds.indexOf(item.chunkId) + 1;
    const trimmed = item.sentence
      .replace(ANGLE_BRACKETS_RE, '')
      .slice(0, 800)
      .trim();
    return `${trimmed} [${ordinal}]`;
  });

  return {
    rawStatus: 'grounded',
    answerText: parts.join(' ').slice(0, 4000),
    citedChunkIds,
  };
}

function countOverlap(a: Set<string>, b: Set<string>): number {
  let count = 0;
  for (const token of a) {
    if (b.has(token)) {
      count += 1;
    }
  }
  return count;
}
