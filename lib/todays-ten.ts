/**
 * "Today's 10 minutes": a short, fixed set of questions for the day.
 *
 * Pure functions only -- app/api/today does the database work. The set is
 * sized in marks (about one mark a minute, the pace both boards' papers are
 * written to), and its difficulty follows the student's own target grade for
 * the course: someone aiming for a 7 gets the harder end, someone aiming for a
 * pass gets questions they can finish. With no target set, the middle.
 *
 * Only `UserCourse.targetGrade` is read. The global LearningProfile value
 * defaults to 'A' and cannot be told apart from a real answer.
 */

/** Marks that fit in ten minutes. */
export const MARK_BUDGET = 10;
export const MAX_QUESTIONS = 4;
/** Longer questions do not fit a ten-minute set. */
export const MAX_QUESTION_MARKS = 6;

export type TargetBand = 'high' | 'mid' | 'low';

const CAIE_BANDS: Record<string, TargetBand> = {
  'A*': 'high', A: 'high', B: 'mid', C: 'mid', D: 'low', E: 'low', F: 'low', G: 'low',
};
const IB_BANDS: Record<string, TargetBand> = {
  '7': 'high', '6': 'high', '5': 'mid', '4': 'mid', '3': 'low', '2': 'low', '1': 'low',
};
// IGCSE 9-1 grading.
const NUMERIC_91: Record<string, TargetBand> = {
  '9': 'high', '8': 'high', '7': 'high', '6': 'mid', '5': 'mid', '4': 'mid', '3': 'low', '2': 'low', '1': 'low',
};

/** Where a target grade sits on its board's scale; null when unset or off the scale. */
export function targetBand(grade: string | null | undefined, board: 'IB' | 'CAIE'): TargetBand | null {
  const value = (grade ?? '').trim().toUpperCase();
  if (!value) return null;
  if (board === 'IB') return IB_BANDS[value] ?? null;
  return CAIE_BANDS[value] ?? NUMERIC_91[value] ?? null;
}

/** The difficulty (1-5) wanted for each slot, easiest first. */
export function difficultyMix(band: TargetBand | null): number[] {
  if (band === 'high') return [3, 4, 4, 5];
  if (band === 'low') return [1, 2, 2, 3];
  return [2, 3, 3, 4];
}

export type Candidate = {
  id: number;
  marks: number;
  difficulty: number;
  /** In one of the student's weak topics for this subject. */
  weak: boolean;
};

/**
 * Fill the slots in order from `candidates`, which arrive already shuffled
 * by the day's seed. Each slot takes the closest difficulty available,
 * preferring a weak-topic question when one is equally close, and the set
 * stops once the mark budget is reached. The result is sorted easiest first.
 */
export function pickSet(candidates: Candidate[], mix: number[], budget = MARK_BUDGET): Candidate[] {
  const chosen: Candidate[] = [];
  const used = new Set<number>();
  let marks = 0;
  for (const want of mix) {
    if (chosen.length >= MAX_QUESTIONS || marks >= budget) break;
    let best: Candidate | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const candidate of candidates) {
      if (used.has(candidate.id)) continue;
      // A question that overshoots the budget by more than two marks is skipped
      // unless the set is still empty.
      if (chosen.length > 0 && marks + candidate.marks > budget + 2) continue;
      const score = Math.abs(candidate.difficulty - want) * 2 + (candidate.weak ? 0 : 1);
      if (score < bestScore) {
        best = candidate;
        bestScore = score;
        if (score === 0) break;
      }
    }
    if (!best) break;
    chosen.push(best);
    used.add(best.id);
    marks += best.marks;
  }
  return chosen.sort((a, b) => a.difficulty - b.difficulty || a.id - b.id);
}

/** Days since 1970-01-01 for a YYYY-MM-DD date: rotates the course each day. */
export function dayNumber(localDate: string): number {
  return Math.floor(Date.parse(`${localDate}T00:00:00Z`) / 86_400_000);
}

/** Minutes the set should take, rounded to the nearest five, at least five. */
export function minutesFor(marks: number): number {
  return Math.max(5, Math.round(marks / 5) * 5);
}
