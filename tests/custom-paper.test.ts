import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildCustomPaperPrompt, countMatches, FLOOR_SHARE, groupTopics, onTopicShare, paperListLabel,
  readCustomPaperReply, selectCustomPaper, suggestedMinutes, topicListLabel,
  type CustomOptions, type PoolQuestion,
} from '../lib/custom-paper.ts';

const CALC = 'SL 5.4 Tangents and normals';
const DIFF_EQ = 'AHL 5.18 First order differential equations';
const STATS = 'SL 4.8 Binomial distribution';

const q = (id: number, paperNumber: number, topics: Record<string, number>, paperId = id): PoolQuestion => ({
  id, paperNumber, paperId, year: 2022, keyed: false,
  marks: Object.values(topics).reduce((a, b) => a + b, 0),
  topics: Object.entries(topics).map(([name, marks]) => ({ name, marks })),
});

const P2 = { paperNumber: 2, marks: 110, minutes: 120 };
const P3 = { paperNumber: 3, marks: 55, minutes: 75 };

const pool = [
  ...[5, 6, 7, 8, 12, 15, 18, 20].map((marks, i) => q(i + 1, 2, { [CALC]: marks })),
  ...[25, 28, 30].map((marks, i) => q(i + 20, 3, { [DIFF_EQ]: marks })),
  ...[6, 14, 20].map((marks, i) => q(i + 40, 2, { [STATS]: marks })),
  q(60, 2, { [STATS]: 18, [CALC]: 2 }),
];

const pick = (over: Partial<Parameters<typeof selectCustomPaper>[0]> = {}) => selectCustomPaper({
  pool, papers: [P2, P3], topics: [CALC, DIFF_EQ], targetMarks: 90, maxItems: 60, maxUnkeyedItems: 12, ...over,
});

test('topics sit under the guide\'s own headings, SL and AHL together, in number order', () => {
  const groups = groupTopics('ib-mathematics-analysis-and-approaches', [DIFF_EQ, STATS, 'SL 5.10 Indefinite integrals', CALC]);
  assert.deepEqual(groups.map((g) => [g.key, g.label]), [['4', 'Statistics and probability'], ['5', 'Calculus']]);
  assert.deepEqual(groups[1].topics, [CALC, 'SL 5.10 Indefinite integrals', DIFF_EQ]);
});

test('other numbering styles group too, and unnumbered topics stay one list', () => {
  assert.equal(groupTopics('physics', ['A.1 Kinematics'])[0].label, 'Space, time and motion');
  assert.deepEqual(groupTopics('biology', ['A2.1 Origins of cells', 'A1.1 Water']).map((g) => [g.label, g.topics]), [['Unity and diversity', ['A1.1 Water', 'A2.1 Origins of cells']]]);
  assert.equal(groupTopics('chemistry', ['Reactivity 1.1 Measuring enthalpy changes'])[0].key, 'Reactivity 1');
  assert.deepEqual(groupTopics('9709', ['Integration', 'Algebra']).map((g) => [g.label, g.topics]), [['Topics', ['Algebra', 'Integration']]]);
});

test('a question is on topic by its marks, not its tags', () => {
  assert.equal(onTopicShare(pool.at(-1)!, new Set([CALC])), 0.1);
  assert.equal(onTopicShare(pool.at(-1)!, new Set()), 1);
  assert.deepEqual(countMatches(pool, [2, 3], [CALC, DIFF_EQ]).map((c) => c.questions), [8, 3]);
});

test('a combined paper draws from every paper named and only from the topics', () => {
  const paper = pick();
  assert.deepEqual(paper.papers.map((p) => p.paperNumber), [2, 3]);
  assert.ok(paper.totalMarks >= 80 && paper.totalMarks <= 90, `${paper.totalMarks} marks`);
  assert.equal(paper.onTopicMarks, paper.totalMarks);
  const ids = paper.papers.flatMap((p) => p.questions.map((x) => x.id));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id) => id < 40));
});

test('too few questions gives a shorter paper, never an off-topic one', () => {
  const paper = pick({ topics: [DIFF_EQ], targetMarks: 160 });
  assert.equal(paper.totalMarks, 83);
  assert.deepEqual(paper.papers.map((p) => p.paperNumber), [3]);
  assert.ok(FLOOR_SHARE > 0.1);
});

test('a small target still includes each paper once', () => {
  const paper = pick({ targetMarks: 20 });
  assert.deepEqual(paper.papers.map((p) => p.questions.length), [1, 1]);
});

test('questions the student has had are used last, and the caps hold', () => {
  const seen = new Set([20, 21]);
  assert.deepEqual(pick({ seen }).papers[1].questions.map((x) => x.id), [22]);
  const capped = pick({ targetMarks: 160, maxUnkeyedItems: 4 });
  assert.ok(capped.papers.flatMap((p) => p.questions).length <= 4);
});

test('two draws differ, and sizes are the bank\'s own mix', () => {
  const big = Array.from({ length: 200 }, (_, i) => q(1000 + i, 2, { [`Topic ${i % 8}`]: 3 + (i % 9) }));
  const draw = () => selectCustomPaper({ pool: big, papers: [P2], topics: [], targetMarks: 75, maxItems: 60, maxUnkeyedItems: 12 });
  const [a, b] = [draw(), draw()];
  assert.equal(a.totalMarks, 75);
  assert.notDeepEqual(a.papers[0].questions.map((x) => x.id), b.papers[0].questions.map((x) => x.id));
  assert.ok(new Set(a.papers[0].questions.map((x) => x.marks)).size >= 3);
});

test('time follows the real papers\' pace', () => {
  assert.equal(suggestedMinutes([P2, P3], 165), 195);
  assert.equal(suggestedMinutes([{ paperNumber: 1, marks: null, minutes: null }], 50), 60);
});

test('labels', () => {
  const groups = groupTopics('mathematics', [CALC, DIFF_EQ, STATS]);
  assert.equal(paperListLabel([3, 2]), 'Papers 2 and 3');
  assert.equal(topicListLabel(groups, [CALC, DIFF_EQ]), 'Calculus');
  assert.equal(topicListLabel(groups, [CALC]), CALC);
  assert.equal(topicListLabel(groups, []), 'all topics');
});

const options: CustomOptions = {
  levels: ['HL', 'SL'], level: 'HL', papers: [{ paperNumber: 1, marks: 110, minutes: 120 }, P2, P3],
  groups: groupTopics('mathematics', [CALC, DIFF_EQ, STATS]),
};

test('the model\'s reply is held to the options', () => {
  const read = readCustomPaperReply(options, {
    level: 'hl', papers: [2, '3', 9], groups: ['5', '77'], topics: [0, 99], marks: 9000, minutes: 0, cannotDo: ['hard only', 3, ''],
  });
  assert.deepEqual(read, {
    level: 'HL', paperNumbers: [2, 3], topics: [STATS, CALC, DIFF_EQ], totalMarks: 160, durationMinutes: null, cannotDo: ['77', 'hard only'],
  });
  for (const group of ['Calculus', ' calculus ', '5 = Calculus', 5]) {
    assert.deepEqual(readCustomPaperReply(options, { groups: [group] }).topics, [CALC, DIFF_EQ]);
  }
  assert.deepEqual(readCustomPaperReply(options, 'nonsense').paperNumbers, []);
});

test('the prompt numbers topics the way the reply is read, and quotes the request', () => {
  const prompt = buildCustomPaperPrompt('Maths', options, 'paper 2 "and" 3');
  assert.match(prompt, /1: SL 5\.4 Tangents/);
  assert.deepEqual(readCustomPaperReply(options, { topics: [1] }).topics, [CALC]);
  assert.ok(prompt.includes('Request: "paper 2 \\"and\\" 3"'));
});
