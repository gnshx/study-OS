import type { GoalType, StudyStyle } from '@studyos/contracts';

export const MATCH_WEIGHTS = {
  topic: 0.35,
  goal: 0.3,
  availability: 0.2,
  style: 0.1,
  language: 0.05,
} as const;

export const OVERLAP_FULL_SCORE_MINUTES = 120;
const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

export interface MatchAvailabilityWindow {
  /** 0 = Sunday .. 6 = Saturday */
  weekday: number;
  /** 24-hour local time HH:MM */
  localStart: string;
  /** 24-hour local time HH:MM */
  localEnd: string;
  /** IANA timezone identifier, e.g. 'America/New_York' */
  timezone: string;
}

export interface MatchProfileInput {
  userId: string;
  topicIds: string[];
  topicLabels?: Record<string, string>;
  goalTypes: GoalType[];
  studyStyle: StudyStyle | null;
  languages: string[];
  availabilityWindows: MatchAvailabilityWindow[];
}

export interface MatchResult {
  userId: string;
  /** Internal ranking score in [0, 1]; never exposed as a percentage to users. */
  internalScore: number;
  /** Weights used after missing-feature renormalization (useful for diagnostics/tests). */
  appliedWeights: Partial<Record<keyof typeof MATCH_WEIGHTS, number>>;
  hasScheduleOverlap: boolean;
  /** Internal overlap minutes over the 7-day reference window; never exposed directly. */
  overlapMinutes: number;
  matchReasons: string[];
}

const GOAL_TYPE_LABELS: Record<GoalType, string> = {
  exam_prep: 'exam prep',
  coursework: 'coursework',
  skill_building: 'skill building',
  research: 'research',
  project: 'project work',
  other: 'self-study',
};

const STYLE_LABELS: Record<StudyStyle, string> = {
  quiet_focus: 'quiet focus',
  structured_checkins: 'structured check-ins',
  collaborative_discussion: 'collaborative discussion',
  flexible: 'flexible study',
};

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function getDateTimeFormatter(timeZone: string): Intl.DateTimeFormat | null {
  const cached = dtfCache.get(timeZone);
  if (cached) {
    return cached;
  }
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    dtfCache.set(timeZone, formatter);
    return formatter;
  } catch {
    return null;
  }
}

function getTzOffsetMs(utcMs: number, formatter: Intl.DateTimeFormat): number {
  const parts = formatter.formatToParts(new Date(utcMs));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const part of parts) {
    if (part.type === 'year') year = Number(part.value);
    else if (part.type === 'month') month = Number(part.value);
    else if (part.type === 'day') day = Number(part.value);
    else if (part.type === 'hour') hour = Number(part.value) % 24;
    else if (part.type === 'minute') minute = Number(part.value);
    else if (part.type === 'second') second = Number(part.value);
  }
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  return asUtc - utcMs;
}

/**
 * Converts a wall-clock date/time in an IANA timezone to UTC epoch milliseconds,
 * resolving DST offsets with a two-pass check.
 */
export function zonedWallTimeToUtcMs(
  year: number,
  month1Based: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): number | null {
  const formatter = getDateTimeFormatter(timeZone);
  if (!formatter) {
    return null;
  }
  const naiveUtc = Date.UTC(year, month1Based - 1, day, hour, minute, 0);
  const offset1 = getTzOffsetMs(naiveUtc, formatter);
  const firstPass = naiveUtc - offset1;
  const offset2 = getTzOffsetMs(firstPass, formatter);
  return naiveUtc - offset2;
}

function parseHhMm(value: string): { hour: number; minute: number } | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) {
    return null;
  }
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

type Interval = [number, number];

function mergeIntervals(intervals: Interval[]): Interval[] {
  if (intervals.length <= 1) {
    return intervals;
  }
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged: Interval[] = [sorted[0]!];
  for (let i = 1; i < sorted.length; i += 1) {
    const current = sorted[i]!;
    const last = merged[merged.length - 1]!;
    if (current[0] <= last[1]) {
      last[1] = Math.max(last[1], current[1]);
    } else {
      merged.push([current[0], current[1]]);
    }
  }
  return merged;
}

function expandWindowsToUtcIntervals(
  windows: MatchAvailabilityWindow[],
  weekStartUtcMs: number,
  weekEndUtcMs: number,
): Interval[] {
  const intervals: Interval[] = [];
  // Scan -1..+7 days so windows crossing UTC midnight near week edges align properly.
  for (let dayOffset = -1; dayOffset <= 7; dayOffset += 1) {
    const dayDate = new Date(weekStartUtcMs + dayOffset * MS_PER_DAY);
    const weekday = dayDate.getUTCDay();
    const year = dayDate.getUTCFullYear();
    const month = dayDate.getUTCMonth() + 1;
    const day = dayDate.getUTCDate();

    for (const window of windows) {
      if (window.weekday !== weekday) {
        continue;
      }
      const startParts = parseHhMm(window.localStart);
      const endParts = parseHhMm(window.localEnd);
      if (!startParts || !endParts) {
        continue;
      }
      const startUtc = zonedWallTimeToUtcMs(
        year,
        month,
        day,
        startParts.hour,
        startParts.minute,
        window.timezone,
      );
      const endUtc = zonedWallTimeToUtcMs(
        year,
        month,
        day,
        endParts.hour,
        endParts.minute,
        window.timezone,
      );
      if (startUtc === null || endUtc === null || endUtc <= startUtc) {
        continue;
      }
      const clippedStart = Math.max(startUtc, weekStartUtcMs);
      const clippedEnd = Math.min(endUtc, weekEndUtcMs);
      if (clippedEnd > clippedStart) {
        intervals.push([clippedStart, clippedEnd]);
      }
    }
  }
  return mergeIntervals(intervals);
}

/**
 * Computes exact DST-aware overlap minutes between two sets of weekly availability
 * windows across the 7-day UTC window starting at 00:00 UTC of `referenceDate`.
 */
export function computeWeeklyOverlapMinutes(
  windowsA: MatchAvailabilityWindow[],
  windowsB: MatchAvailabilityWindow[],
  referenceDate: Date = new Date(),
): number {
  if (windowsA.length === 0 || windowsB.length === 0) {
    return 0;
  }
  const weekStartUtcMs = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate(),
  );
  const weekEndUtcMs = weekStartUtcMs + 7 * MS_PER_DAY;

  const aIntervals = expandWindowsToUtcIntervals(windowsA, weekStartUtcMs, weekEndUtcMs);
  const bIntervals = expandWindowsToUtcIntervals(windowsB, weekStartUtcMs, weekEndUtcMs);

  let overlapMs = 0;
  let i = 0;
  let j = 0;
  while (i < aIntervals.length && j < bIntervals.length) {
    const a = aIntervals[i]!;
    const b = bIntervals[j]!;
    const start = Math.max(a[0], b[0]);
    const end = Math.min(a[1], b[1]);
    if (end > start) {
      overlapMs += end - start;
    }
    if (a[1] < b[1]) {
      i += 1;
    } else {
      j += 1;
    }
  }

  return Math.round(overlapMs / MS_PER_MINUTE);
}

function normalizeLanguage(tag: string): string {
  return tag.trim().toLowerCase().split('-')[0] ?? tag.trim().toLowerCase();
}

function jaccard<T>(a: Set<T>, b: Set<T>): number {
  if (a.size === 0 || b.size === 0) {
    return 0;
  }
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) {
      intersection += 1;
    }
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Pure explainable partner-matching function.
 * - Weights: topic 0.35, goal 0.30, availability 0.20, style 0.10, language 0.05.
 * - Missing features are excluded and remaining weights renormalized to sum to 1.
 * - Excludes candidates with zero academic overlap (no shared topic AND no shared goal type).
 * - Never exposes raw private availability windows, fake percentages, or protected attributes.
 */
export function computeExplainableMatch(
  actor: MatchProfileInput,
  candidate: MatchProfileInput,
  referenceDate: Date = new Date(),
): MatchResult | null {
  const actorTopics = new Set(actor.topicIds);
  const candidateTopics = new Set(candidate.topicIds);
  const sharedTopicIds: string[] = [];
  for (const topicId of actorTopics) {
    if (candidateTopics.has(topicId)) {
      sharedTopicIds.push(topicId);
    }
  }

  const actorGoals = new Set(actor.goalTypes);
  const candidateGoals = new Set(candidate.goalTypes);
  const sharedGoalTypes: GoalType[] = [];
  for (const goalType of actorGoals) {
    if (candidateGoals.has(goalType)) {
      sharedGoalTypes.push(goalType);
    }
  }

  // Academic overlap gate: require at least one shared topic OR one shared goal type.
  if (sharedTopicIds.length === 0 && sharedGoalTypes.length === 0) {
    return null;
  }

  const activeSignals: Array<{ key: keyof typeof MATCH_WEIGHTS; score: number }> = [];

  if (actorTopics.size > 0 && candidateTopics.size > 0) {
    activeSignals.push({ key: 'topic', score: jaccard(actorTopics, candidateTopics) });
  }

  if (actorGoals.size > 0 && candidateGoals.size > 0) {
    activeSignals.push({ key: 'goal', score: jaccard(actorGoals, candidateGoals) });
  }

  let overlapMinutes = 0;
  let hasScheduleOverlap = false;
  if (actor.availabilityWindows.length > 0 && candidate.availabilityWindows.length > 0) {
    overlapMinutes = computeWeeklyOverlapMinutes(
      actor.availabilityWindows,
      candidate.availabilityWindows,
      referenceDate,
    );
    hasScheduleOverlap = overlapMinutes > 0;
    const availScore = Math.min(1, overlapMinutes / OVERLAP_FULL_SCORE_MINUTES);
    activeSignals.push({ key: 'availability', score: availScore });
  }

  if (actor.studyStyle !== null && candidate.studyStyle !== null) {
    const styleScore =
      actor.studyStyle === candidate.studyStyle
        ? 1
        : actor.studyStyle === 'flexible' || candidate.studyStyle === 'flexible'
          ? 0.5
          : 0;
    activeSignals.push({ key: 'style', score: styleScore });
  }

  const actorLangs = new Set(actor.languages.map(normalizeLanguage));
  const candidateLangs = new Set(candidate.languages.map(normalizeLanguage));
  if (actorLangs.size > 0 && candidateLangs.size > 0) {
    activeSignals.push({ key: 'language', score: jaccard(actorLangs, candidateLangs) });
  }

  let totalWeight = 0;
  for (const signal of activeSignals) {
    totalWeight += MATCH_WEIGHTS[signal.key];
  }

  const appliedWeights: Partial<Record<keyof typeof MATCH_WEIGHTS, number>> = {};
  let weightedSum = 0;
  for (const signal of activeSignals) {
    const normalizedWeight = totalWeight > 0 ? MATCH_WEIGHTS[signal.key] / totalWeight : 0;
    appliedWeights[signal.key] = normalizedWeight;
    weightedSum += normalizedWeight * signal.score;
  }

  const reasons: string[] = [];
  if (sharedTopicIds.length === 1) {
    const tid = sharedTopicIds[0]!;
    const label = candidate.topicLabels?.[tid] ?? actor.topicLabels?.[tid];
    reasons.push(label ? `Shared topic: ${label}`.slice(0, 120) : 'Shared study topic');
  } else if (sharedTopicIds.length > 1) {
    reasons.push(`${sharedTopicIds.length} shared study topics`);
  }

  if (sharedGoalTypes.length > 0 && reasons.length < 3) {
    const primaryGoal = sharedGoalTypes[0]!;
    reasons.push(`Both working on ${GOAL_TYPE_LABELS[primaryGoal]}`.slice(0, 120));
  }

  if (hasScheduleOverlap && reasons.length < 3) {
    reasons.push('Overlapping study schedule');
  }

  if (
    actor.studyStyle !== null &&
    candidate.studyStyle !== null &&
    actor.studyStyle === candidate.studyStyle &&
    reasons.length < 3
  ) {
    reasons.push(`Same study style: ${STYLE_LABELS[actor.studyStyle]}`.slice(0, 120));
  }

  if (reasons.length < 3) {
    let sharedLang = false;
    for (const lang of actorLangs) {
      if (candidateLangs.has(lang)) {
        sharedLang = true;
        break;
      }
    }
    if (sharedLang) {
      reasons.push('Common study language');
    }
  }

  return {
    userId: candidate.userId,
    internalScore: weightedSum,
    appliedWeights,
    hasScheduleOverlap,
    overlapMinutes,
    matchReasons: reasons.slice(0, 3),
  };
}
