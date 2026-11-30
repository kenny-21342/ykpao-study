/**
 * Where a submitted mock's marks went, by syllabus topic.
 *
 * A mock item is scored as a whole question, not part by part, so a question
 * that spans two topics cannot say which part lost the marks. Each question's
 * marks are therefore spread over its topics by the share of the question each
 * topic carries -- the link's `confidence`, which the re-tag writes as the
 * topic's share of the question's marks (scripts/apply-retag.mjs). Older links
 * hold a model confidence instead, so shares are normalised per question.
 * The result is labelled as an estimate in the UI for that reason.
 */

export type BreakdownItem = {
  /** Marks available for the question. */
  marks: number;
  /** Marks awarded; null when the item was not graded. */
  score: number | null;
  topics: Array<{ name: string; share: number }>;
};

export type TopicBreakdownRow = {
  topic: string;
  available: number;
  earned: number;
  lost: number;
  /** How many questions touched this topic. */
  questions: number;
};

/** Never a topic a student can act on: content the current guide dropped. */
const IGNORED = new Set(['Retired syllabus content']);

const round1 = (value: number) => Math.round(value * 10) / 10;

export function topicBreakdown(items: BreakdownItem[]): TopicBreakdownRow[] {
  const totals = new Map<string, { available: number; earned: number; questions: number }>();
  for (const item of items) {
    if (item.score == null || !(item.marks > 0)) continue;
    // One share per topic name: a topic linked under both the HL and the
    // combined subject row arrives twice.
    const shares = new Map<string, number>();
    for (const topic of item.topics) {
      if (IGNORED.has(topic.name) || !(topic.share > 0)) continue;
      shares.set(topic.name, Math.max(shares.get(topic.name) ?? 0, topic.share));
    }
    const sum = [...shares.values()].reduce((a, b) => a + b, 0);
    if (sum <= 0) continue;
    const earned = Math.max(0, Math.min(item.score, item.marks));
    for (const [name, share] of shares) {
      const part = share / sum;
      const row = totals.get(name) ?? { available: 0, earned: 0, questions: 0 };
      row.available += item.marks * part;
      row.earned += earned * part;
      row.questions += 1;
      totals.set(name, row);
    }
  }
  return [...totals.entries()]
    .map(([topic, row]) => ({
      topic,
      available: round1(row.available),
      earned: round1(row.earned),
      lost: round1(row.available - row.earned),
      questions: row.questions,
    }))
    .sort((a, b) => b.lost - a.lost || b.available - a.available || a.topic.localeCompare(b.topic));
}
