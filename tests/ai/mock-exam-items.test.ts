import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeExamItem } from '../../lib/mock-exam-items';

const item = (question: number | null, markScheme: number | null) => normalizeExamItem({
  question: null,
  bankQuestion: {
    rootNumber: 1, bodyMd: '', totalMarks: question, strips: [],
    markScheme: { answerMd: 'x', answerLetter: null, totalMarks: markScheme, status: 'published', strips: [] },
  },
})!.marks;

test('a question is worth its own printed total, not the one read from the mark scheme', () => {
  assert.equal(item(15, 0), 15);
  assert.equal(item(27, 1), 27);
});

test('the mark scheme fills in only when the question has no total', () => {
  assert.equal(item(null, 6), 6);
  assert.equal(item(0, 6), 6);
  assert.equal(item(null, null), 0);
});
