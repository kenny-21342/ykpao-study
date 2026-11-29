/**
 * Set totalMarks per question from a [{id, marks, was}] file.
 *
 *   node --env-file=.env scripts/apply-question-marks.mjs FILE            # report only
 *   node --env-file=.env scripts/apply-question-marks.mjs FILE --apply
 *
 * A question changes only while its totalMarks is still `was` (0 matches 0 or
 * NULL), so a value someone set after the file was read is never overwritten.
 * Previous values go to backups/question-marks-before-<ts>.json first.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';

import { pgConfig } from '../lib/db-ssl.ts';

const [file] = process.argv.slice(2);
const apply = process.argv.includes('--apply');
if (!file) { console.error('usage: apply-question-marks.mjs FILE [--apply]'); process.exit(1); }
const rows = JSON.parse(readFileSync(file, 'utf8')).filter((r) => Number.isInteger(r.marks) && r.marks > 0);
const client = new pg.Client(pgConfig(process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL));
await client.connect();
const ids = rows.map((r) => r.id);
const { rows: before } = await client.query(
  `SELECT id, "totalMarks" FROM bank_questions WHERE id = ANY($1::int[])`, [ids]);
const current = new Map(before.map((r) => [r.id, r.totalMarks ?? 0]));
const ready = rows.filter((r) => current.has(r.id) && current.get(r.id) === (r.was ?? 0));
console.log(`${rows.length} in file: ${ready.length} still at their expected value, ${rows.length - ready.length} changed since or missing (left alone)`);
if (!apply) { await client.end(); process.exit(0); }
const backup = `backups/question-marks-before-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
writeFileSync(backup, JSON.stringify(before.filter((r) => ready.some((x) => x.id === r.id))));
await client.query('BEGIN');
const res = await client.query(
  `UPDATE bank_questions q SET "totalMarks" = v.marks
     FROM unnest($1::int[], $2::int[], $3::int[]) AS v(id, marks, was)
    WHERE q.id = v.id AND coalesce(q."totalMarks", 0) = v.was`,
  [ready.map((r) => r.id), ready.map((r) => r.marks), ready.map((r) => r.was ?? 0)]);
await client.query('COMMIT');
console.log(`set ${res.rowCount} totals; previous values in ${backup}`);
await client.end();
