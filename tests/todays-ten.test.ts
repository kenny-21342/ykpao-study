import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dayNumber, difficultyMix, minutesFor, pickSet, targetBand } from '../lib/todays-ten.ts';
import { compareSyllabusTopics } from '../lib/syllabus-order.ts';

test('target grades map to a band on their own scale', () => {
  assert.equal(targetBand('7', 'IB'), 'high');
  assert.equal(targetBand('4', 'IB'), 'mid');
  assert.equal(targetBand('A', 'IB'), null); // off the IB scale: no guess
  assert.equal(targetBand('a*', 'CAIE'), 'high');
  assert.equal(targetBand('C', 'CAIE'), 'mid');
  assert.equal(targetBand('9', 'CAIE'), 'high'); // IGCSE 9-1
  assert.equal(targetBand(null, 'CAIE'), null);
});

test('a higher target asks for harder questions', () => {
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  assert.ok(sum(difficultyMix('high')) > sum(difficultyMix(null)));
  assert.ok(sum(difficultyMix(null)) > sum(difficultyMix('low')));
});

test('the set fills the mark budget, nearest difficulty, weak topics first', () => {
  const candidates = [
    { id: 1, marks: 3, difficulty: 2, weak: false },
    { id: 2, marks: 3, difficulty: 3, weak: false },
    { id: 3, marks: 3, difficulty: 3, weak: true },
    { id: 4, marks: 4, difficulty: 4, weak: false },
    { id: 5, marks: 2, difficulty: 5, weak: false },
  ];
  const set = pickSet(candidates, [2, 3, 3, 4]);
  assert.deepEqual(set.map((c) => c.id), [1, 2, 3, 5]); // 4 overshoots the budget, 5 fits
  assert.ok(set.reduce((n, c) => n + c.marks, 0) >= 9);
});

test('an empty pool gives an empty set', () => {
  assert.deepEqual(pickSet([], [2, 3]), []);
});

test('days and minutes', () => {
  assert.equal(dayNumber('1970-01-02'), 1);
  assert.equal(minutesFor(9), 10);
  assert.equal(minutesFor(2), 5);
});

test('syllabus topics sort in guide order', () => {
  const names = ['B1.1 Carbohydrates', 'A2.3 Viruses', 'A2.10 X', 'A2.2 Cells', 'Evolution', 'AHL 1.2 Y', 'SL 1.2 Arithmetic'];
  assert.deepEqual([...names].sort(compareSyllabusTopics), [
    'SL 1.2 Arithmetic', 'AHL 1.2 Y', 'A2.2 Cells', 'A2.3 Viruses', 'A2.10 X', 'B1.1 Carbohydrates', 'Evolution',
  ]);
});
