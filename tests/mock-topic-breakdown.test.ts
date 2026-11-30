import assert from 'node:assert/strict';
import { test } from 'node:test';

import { topicBreakdown } from '../lib/mock-topic-breakdown.ts';

test('a one-topic question puts all its marks on that topic', () => {
  const rows = topicBreakdown([{ marks: 6, score: 2, topics: [{ name: 'Calculus', share: 1 }] }]);
  assert.deepEqual(rows, [{ topic: 'Calculus', available: 6, earned: 2, lost: 4, questions: 1 }]);
});

test('a mixed question is split by each topic\'s share of the marks', () => {
  const rows = topicBreakdown([
    { marks: 10, score: 5, topics: [{ name: 'A', share: 0.6 }, { name: 'B', share: 0.4 }] },
  ]);
  const a = rows.find((r) => r.topic === 'A')!;
  const b = rows.find((r) => r.topic === 'B')!;
  assert.equal(a.available, 6);
  assert.equal(b.available, 4);
  assert.equal(a.lost + b.lost, 5);
});

test('old model confidences are normalised per question', () => {
  const rows = topicBreakdown([{ marks: 4, score: 0, topics: [{ name: 'A', share: 0.9 }, { name: 'B', share: 0.9 }] }]);
  assert.deepEqual(rows.map((r) => r.available), [2, 2]);
});

test('ungraded items, retired content and duplicate links are left out', () => {
  const rows = topicBreakdown([
    { marks: 5, score: null, topics: [{ name: 'A', share: 1 }] },
    { marks: 5, score: 5, topics: [{ name: 'Retired syllabus content', share: 1 }] },
    { marks: 4, score: 1, topics: [{ name: 'B', share: 1 }, { name: 'B', share: 1 }] },
  ]);
  assert.deepEqual(rows, [{ topic: 'B', available: 4, earned: 1, lost: 3, questions: 1 }]);
});

test('the topic that lost the most marks comes first', () => {
  const rows = topicBreakdown([
    { marks: 4, score: 3, topics: [{ name: 'Easy', share: 1 }] },
    { marks: 4, score: 0, topics: [{ name: 'Hard', share: 1 }] },
  ]);
  assert.deepEqual(rows.map((r) => r.topic), ['Hard', 'Easy']);
});
