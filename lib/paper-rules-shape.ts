/**
 * A real paper's answer rules, and what they mean for a generated one.
 *
 * Mock exams copied a paper's shape -- how many questions, of what marks -- but
 * not its rules, so IB Economics HL Paper 1 came out as three compulsory 25-mark
 * essays (75 marks) where the real paper says "Answer one question" and is worth
 * 25. The rules are printed on every cover, per year, and
 * `scripts/read_paper_rules.py` reads them into `ops/syllabus/paper-rules.json`
 * as eras: runs of consecutive years under one rule set. A syllabus change is a
 * new era, so a generated paper follows the paper as it is sat now, built only
 * from questions written under the same rules.
 *
 * Pure and import-free, so the plain node test runner can load it; the JSON and
 * the database live in `lib/paper-rules.ts` and `lib/mock-exam-selection.ts`.
 */

/** One printed rule: "Section B: answer two questions" is {section: 'B', answer: 2}. */
export type PaperRule = {
  section: string | null;
  answer: 'all' | number;
  /** "one-per-section", "different-topics", or the cover's own wording for anything rarer. */
  note: string | null;
};

export type RuleEra = {
  fromYear: number;
  toYear: number;
  papers: number;
  rules: PaperRule[];
  /** The cover's sentences, shown to the student verbatim. */
  instructions: string[];
  /** Section letters found as headings inside the paper, in order. */
  sectionHeadings: string[];
};

/** A section of a generated paper, as stored on `mock_exams.sections`. */
export type ExamSection = {
  title: string;
  instruction: string;
  answer: 'all' | number;
  /** Marks this section counts towards the paper: all of it, or the best `answer` questions. */
  marks: number;
};

/** The era a paper is sat under now: the one reaching the latest year. */
export function currentEra(eras: readonly RuleEra[] | undefined | null): RuleEra | null {
  if (!eras || eras.length === 0) return null;
  return [...eras].sort((a, b) => b.toYear - a.toYear || b.papers - a.papers)[0];
}

/**
 * Whether the rules change anything a measured shape gets wrong: a choice
 * ("answer one question") or more than one section. A paper that is simply
 * "Answer all questions" keeps the measured template, which is already scaled to
 * the board's official total.
 */
export function needsSections(era: RuleEra): boolean {
  return era.rules.some((rule) => rule.answer !== 'all' || rule.section !== null || rule.note === 'one-per-section');
}

/** One question of the era's real papers, for measuring the shape of each section. */
export type ShapeRow = { paperId: number; rootNumber: number; section: string | null; marks: number | null };

export type SectionPlan = {
  /** Section letter the questions must carry, or null for the whole paper. */
  letter: string | null;
  title: string;
  instruction: string;
  answer: 'all' | number;
  /** Marks for each question offered, in order. */
  slots: { position: number; marks: number }[];
};

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
};

/** Share of an era's questions that must carry a section before sections are trusted. */
export const MIN_SECTION_COVERAGE = 0.8;

/**
 * Turn an era's rules and its real papers into a plan, section by section.
 *
 * Each section offers as many questions as the real papers' sections do (the
 * median), and each position is worth the median marks there, so "Section B:
 * answer two questions" over papers that print three becomes three questions,
 * of which two count. Returns null when the rules name sections the extracted
 * questions cannot be placed in; the caller then builds an unsectioned paper.
 */
export function planSections(era: RuleEra, rows: readonly ShapeRow[]): SectionPlan[] | null {
  if (rows.length === 0) return null;
  const lettered = era.rules.some((rule) => rule.section) || era.rules.some((rule) => rule.note === 'one-per-section');
  if (!lettered) return planLettered(era, rows);
  const placed = rows.filter((row) => row.section).length;
  const plans = placed / rows.length >= MIN_SECTION_COVERAGE ? planLettered(era, rows) : null;
  if (plans) return plans;
  // The questions cannot be put in their sections (headings the PDF reader
  // missed, or too few placed), so offer them as one section under the cover's
  // own instructions, counting the total the rules ask for -- still the real
  // paper's choice, if not its layout.
  const counts = era.rules.filter((rule) => rule.section || rule.note !== 'one-per-section').map((rule) => rule.answer);
  const oneEach = era.rules.find((rule) => rule.note === 'one-per-section');
  if (counts.some((count) => count === 'all')) return null;
  const total = oneEach ? (oneEach.answer as number) : (counts as number[]).reduce((a, b) => a + b, 0);
  if (!total) return null;
  return planLettered({
    ...era,
    rules: [{ section: null, answer: total, note: null }],
    instructions: [era.instructions.join(' ')],
    sectionHeadings: [],
  }, rows.map((row) => ({ ...row, section: null })));
}

function planLettered(era: RuleEra, rows: readonly ShapeRow[]): SectionPlan[] | null {
  // The sections the rules describe, in order.
  type Wanted = { letter: string | null; answer: 'all' | number; instruction: string };
  const wanted: Wanted[] = [];
  const oneEach = era.rules.find((rule) => rule.note === 'one-per-section' && rule.section === null);
  if (oneEach) {
    const letters = era.sectionHeadings.length > 0
      ? era.sectionHeadings
      : [...new Set(rows.map((row) => row.section).filter((s): s is string => Boolean(s)))].sort();
    if (letters.length === 0) return null;
    for (const letter of letters) wanted.push({ letter, answer: 1, instruction: 'Answer one question from this section.' });
  } else {
    for (const rule of era.rules) {
      const sentence = (era.rules.length === 1 && !rule.section && era.instructions.length ? era.instructions.join(' ') : undefined)
        ?? era.instructions.find((s) => (rule.section ? new RegExp(`section\\s+${rule.section}\\b`, 'i').test(s) : !/section\s+[a-d]\b/i.test(s)))
        ?? (rule.answer === 'all' ? 'Answer all questions.' : `Answer ${rule.answer} question${rule.answer === 1 ? '' : 's'}.`);
      wanted.push({ letter: rule.section, answer: rule.answer, instruction: sentence.trim() });
    }
  }

  // Group the real papers' questions by (paper, section) for the shape.
  const plans: SectionPlan[] = [];
  for (const want of wanted) {
    const byPaper = new Map<number, ShapeRow[]>();
    for (const row of rows) {
      if (want.letter && row.section !== want.letter) continue;
      const list = byPaper.get(row.paperId) ?? [];
      list.push(row);
      byPaper.set(row.paperId, list);
    }
    if (byPaper.size === 0) return null;
    const papers = [...byPaper.values()].map((list) => list.sort((a, b) => a.rootNumber - b.rootNumber));
    const count = Math.max(1, median(papers.map((list) => list.length)));
    const slots: SectionPlan['slots'] = [];
    for (let position = 0; position < count; position += 1) {
      const marks = papers.map((list) => list[position]?.marks).filter((m): m is number => typeof m === 'number' && m > 0);
      const fallback = papers.flat().map((row) => row.marks).filter((m): m is number => typeof m === 'number' && m > 0);
      slots.push({ position: position + 1, marks: Math.max(1, Math.round(median(marks.length ? marks : fallback.length ? fallback : [1]))) });
    }
    // A choice section offers at least one more question than it asks for, as the real one does.
    const answer = want.answer;
    if (typeof answer === 'number' && slots.length <= answer) {
      while (slots.length < answer + 1) slots.push({ position: slots.length + 1, marks: slots[slots.length - 1].marks });
    }
    plans.push({
      letter: want.letter,
      title: want.letter ? `Section ${want.letter}` : 'Section A',
      instruction: want.instruction,
      answer,
      slots,
    });
  }
  // An unlettered single section is the whole paper; call it what the cover does.
  if (plans.length === 1 && !plans[0].letter) plans[0].title = 'Questions';
  return plans;
}

/** Marks a section counts: everything, or its best `answer` questions. */
export function sectionMarks(answer: 'all' | number, marks: readonly number[]): number {
  if (answer === 'all') return marks.reduce((sum, m) => sum + m, 0);
  return [...marks].sort((a, b) => b - a).slice(0, answer).reduce((sum, m) => sum + m, 0);
}

/**
 * A finished paper's score under its rules.
 *
 * In a choice section only the best `answer` questions count -- a student who
 * answers all three essays where the paper asks for one is scored on the best,
 * not on the sum. Papers without stored sections count every item, as before.
 */
export function scoreUnderRules(
  items: readonly { sectionTitle: string; score: number | null | undefined }[],
  sections: readonly ExamSection[] | null | undefined,
): number {
  if (!sections || sections.length === 0) return items.reduce((sum, item) => sum + (item.score ?? 0), 0);
  let total = 0;
  for (const section of sections) {
    total += sectionMarks(section.answer, items.filter((item) => item.sectionTitle === section.title).map((item) => item.score ?? 0));
  }
  // Items outside every stored section (should not happen) still count.
  const titles = new Set(sections.map((section) => section.title));
  total += items.filter((item) => !titles.has(item.sectionTitle)).reduce((sum, item) => sum + (item.score ?? 0), 0);
  return total;
}

/** Read `mock_exams.sections` defensively: anything malformed is "no sections". */
export function parseExamSections(value: unknown): ExamSection[] | null {
  if (!Array.isArray(value)) return null;
  const out: ExamSection[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') return null;
    const { title, instruction, answer, marks } = entry as Record<string, unknown>;
    if (typeof title !== 'string' || typeof instruction !== 'string' || typeof marks !== 'number') return null;
    if (answer !== 'all' && !(typeof answer === 'number' && Number.isInteger(answer) && answer > 0)) return null;
    out.push({ title, instruction, answer: answer as 'all' | number, marks });
  }
  return out.length ? out : null;
}
