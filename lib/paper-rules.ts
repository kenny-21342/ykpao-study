/**
 * Paper answer rules, as read off the real papers' covers.
 *
 * Data from `scripts/read_paper_rules.py` (`ops/syllabus/paper-rules.json`),
 * keyed by bank subject code, then `bank_subjects.level`, then paper number.
 * The logic lives in `lib/paper-rules-shape.ts`; this only looks things up.
 */
import rules from '../ops/syllabus/paper-rules.json';
import { currentEra, type RuleEra } from '@/lib/paper-rules-shape';

export * from '@/lib/paper-rules-shape';

const DATA = rules as unknown as Record<string, Record<string, Record<string, RuleEra[]>>>;

/** The rules a paper is sat under now, or null when no cover could be read for it. */
export function currentPaperRules(bankCode: string, level: string, paperNumber: number): RuleEra | null {
  return currentEra(DATA[bankCode]?.[level]?.[String(paperNumber)]);
}
