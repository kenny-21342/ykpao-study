/**
 * Give questions on "all questions are worth equal marks" papers their mark.
 *
 *   node --env-file=.env scripts/apply-equal-marks.mjs            # report only
 *   node --env-file=.env scripts/apply-equal-marks.mjs --apply
 *   node --env-file=.env scripts/apply-equal-marks.mjs backups/ib-essay-marks.json --apply
 *
 * Reads backups/equal-marks.json, or the file named ([sourcePath,
 * marksPerQuestion], from scripts/read_equal_marks.py or read_ib_essay_marks.py) and sets bank_questions."totalMarks" where it is
 * 0 or null -- a mark the reader did find is never overwritten. The previous
 * values go to backups/equal-marks-before-<ts>.json first.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';

import { pgConfig } from '../lib/db-ssl.ts';

const apply = process.argv.includes('--apply');
const source = process.argv.slice(2).find((arg) => !arg.startsWith('--')) ?? 'backups/equal-marks.json';
const rows = JSON.parse(readFileSync(source, 'utf8'));
const client = new pg.Client(pgConfig(process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL));
await client.connect();
const { rows: hits } = await client.query(
  `SELECT q.id, q."totalMarks" AS before, v.marks
     FROM unnest($1::text[], $2::int[]) AS v(path, marks)
     JOIN bank_papers p ON p."sourcePath" = v.path
     JOIN bank_questions q ON q."paperId" = p.id
    WHERE coalesce(q."totalMarks", 0) = 0`,
  [rows.map((r) => r[0]), rows.map((r) => r[1])],
);
console.log(`${rows.length} papers; ${hits.length} questions lack a mark and get one`);
if (apply && hits.length) {
  const backup = `backups/equal-marks-before-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(backup, JSON.stringify(hits.map(({ id, before }) => ({ id, before }))));
  const { rowCount } = await client.query(
    `UPDATE bank_questions q SET "totalMarks" = v.marks
       FROM unnest($1::int[], $2::int[]) AS v(id, marks) WHERE q.id = v.id`,
    [hits.map((h) => h.id), hits.map((h) => h.marks)],
  );
  console.log(`updated ${rowCount}; previous values in ${backup}`);
}
await client.end();
