import assert from 'node:assert/strict';
import { test } from 'node:test';

import { currentEra, parseExamSections, planSections, scoreUnderRules, sectionMarks, type RuleEra, type ShapeRow } from '../lib/paper-rules-shape.ts';

const era = (rules: RuleEra['rules'], instructions: string[], headings: string[] = []): RuleEra => ({
  fromYear: 2022, toYear: 2025, papers: 4, rules, instructions, sectionHeadings: headings,
});

test('the current era is the one reaching the latest year', () => {
  const old = { ...era([{ section: 'A', answer: 1, note: null }], []), fromYear: 2016, toYear: 2021 };
  const now = era([{ section: null, answer: 1, note: null }], ['Answer one question.']);
  assert.equal(currentEra([now, old]), now);
  assert.equal(currentEra([]), null);
});

test('"Answer one question" offers the real paper\'s three essays and counts one', () => {
  const rows: ShapeRow[] = [1, 2].flatMap((paperId) => [1, 2, 3].map((rootNumber) => ({ paperId, rootNumber, section: null, marks: 25 })));
  const plans = planSections(era([{ section: null, answer: 1, note: null }], ['Answer one question.']), rows)!;
  assert.equal(plans.length, 1);
  assert.equal(plans[0].answer, 1);
  assert.equal(plans[0].slots.length, 3);
  assert.equal(plans[0].instruction, 'Answer one question.');
  assert.equal(sectionMarks(1, plans[0].slots.map((s) => s.marks)), 25);
});

test('sections follow the printed rules and the questions placed in them', () => {
  const rows: ShapeRow[] = [1, 2, 3].flatMap((paperId) => [
    { paperId, rootNumber: 1, section: 'A', marks: 10 },
    { paperId, rootNumber: 2, section: 'A', marks: 12 },
    { paperId, rootNumber: 3, section: 'B', marks: 15 },
    { paperId, rootNumber: 4, section: 'B', marks: 15 },
    { paperId, rootNumber: 5, section: 'B', marks: 15 },
  ]);
  const rules = era(
    [{ section: 'A', answer: 'all', note: null }, { section: 'B', answer: 2, note: null }],
    ['Section A: answer all questions.', 'Section B: answer two questions.'],
  );
  const plans = planSections(rules, rows)!;
  assert.deepEqual(plans.map((p) => [p.title, p.answer, p.slots.length]), [['Section A', 'all', 2], ['Section B', 2, 3]]);
  assert.equal(plans[1].instruction, 'Section B: answer two questions.');
});

test('sections the extraction could not place become one section under the cover\'s instructions', () => {
  const rows: ShapeRow[] = [1, 2].flatMap((paperId) => [1, 2, 3, 4].map((rootNumber) => ({ paperId, rootNumber, section: rootNumber === 4 ? 'B' : null, marks: 25 })));
  const rules = era(
    [{ section: 'A', answer: 1, note: null }, { section: 'B', answer: 1, note: null }],
    ['Section A: answer one question.', 'Section B: answer one question.'],
  );
  const plans = planSections(rules, rows)!;
  assert.equal(plans.length, 1);
  assert.equal(plans[0].answer, 2);
  assert.equal(plans[0].slots.length, 4);
  assert.equal(plans[0].instruction, 'Section A: answer one question. Section B: answer one question.');
  // An "answer all" section cannot be merged into a choice, so that is refused.
  assert.equal(planSections(era([{ section: 'A', answer: 'all', note: null }, { section: 'B', answer: 1, note: null }], []), rows), null);
});

test('one question from each section', () => {
  const rows: ShapeRow[] = [1, 2].flatMap((paperId) => ['A', 'A', 'B', 'B', 'C', 'C'].map((section, i) => ({ paperId, rootNumber: i + 1, section, marks: 25 })));
  const plans = planSections(era([{ section: null, answer: 3, note: 'one-per-section' }], ['Answer three questions in total, one from each section.'], ['A', 'B', 'C']), rows)!;
  assert.deepEqual(plans.map((p) => [p.title, p.answer, p.slots.length]), [['Section A', 1, 2], ['Section B', 1, 2], ['Section C', 1, 2]]);
});

test('a choice section scores its best answers only', () => {
  const sections = [{ title: 'Section A', instruction: '', answer: 'all' as const, marks: 20 }, { title: 'Section B', instruction: '', answer: 1, marks: 25 }];
  const items = [
    { sectionTitle: 'Section A', score: 8 }, { sectionTitle: 'Section A', score: 7 },
    { sectionTitle: 'Section B', score: 12 }, { sectionTitle: 'Section B', score: 18 }, { sectionTitle: 'Section B', score: null },
  ];
  assert.equal(scoreUnderRules(items, sections), 8 + 7 + 18);
  assert.equal(scoreUnderRules(items, null), 8 + 7 + 12 + 18);
});

test('stored sections are read defensively', () => {
  assert.equal(parseExamSections(null), null);
  assert.equal(parseExamSections([{ title: 'x', instruction: 'y', answer: 0, marks: 1 }]), null);
  assert.deepEqual(parseExamSections([{ title: 'x', instruction: 'y', answer: 'all', marks: 1 }]), [{ title: 'x', instruction: 'y', answer: 'all', marks: 1 }]);
});
