/**
 * Load a grade-boundary CSV (the admin upload format) into grade_boundaries.
 *
 *   node --env-file=.env scripts/apply-grade-boundaries.mjs FILE.csv --source published            # report
 *   node --env-file=.env scripts/apply-grade-boundaries.mjs FILE.csv --source published --trial    # write, roll back
 *   node --env-file=.env scripts/apply-grade-boundaries.mjs FILE.csv --source published --apply
 *
 * The CSV is validated by the same parser the admin upload uses
 * (lib/grade-boundary-import.ts), so a row the admin page would reject is
 * rejected here too. Rows are matched on the full identity (board, subject,
 * level, year, session, paperNumber, grade) with NULLs compared as equal --
 * which is why this is find-then-write and not ON CONFLICT -- then updated or
 * inserted in one transaction (matched in memory, written in bulk). Every existing row for the boards and subjects
 * in the file is written to backups/grade-boundaries-before-<ts>.json first.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';

import { pgConfig } from '../lib/db-ssl.ts';
import { parseGradeBoundaryCsv } from '../lib/grade-boundary-import.ts';

const args = process.argv.slice(2);
const file = args[0];
const sourceAt = args.indexOf('--source');
const source = sourceAt >= 0 ? args[sourceAt + 1] : null;
const apply = args.includes('--apply');
const trial = args.includes('--trial');
if (!file || !['published', 'school', 'estimate'].includes(source ?? '')) {
  console.error('usage: apply-grade-boundaries.mjs FILE.csv --source published|school|estimate [--trial|--apply]');
  process.exit(1);
}

const { rows, errors } = parseGradeBoundaryCsv(readFileSync(file, 'utf8'), source);
if (errors.length) {
  console.error(`${errors.length} rows rejected:\n  ${errors.slice(0, 20).join('\n  ')}`);
  process.exit(1);
}
const subjects = [...new Set(rows.map((r) => `${r.board} ${r.subjectCode}`))];
console.log(`${rows.length} rows for ${subjects.length} subjects, source ${source}`);

const client = new pg.Client(pgConfig(process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL));
await client.connect();

const boards = [...new Set(rows.map((r) => r.board))];
const codes = [...new Set(rows.map((r) => r.subjectCode))];
const { rows: existing } = await client.query(
  `SELECT * FROM grade_boundaries WHERE board = ANY($1) AND "subjectCode" = ANY($2)`, [boards, codes]);
console.log(`${existing.length} rows already on file for these subjects`);

if (!apply && !trial) {
  console.log('report only. --trial or --apply to write.');
  await client.end();
  process.exit(0);
}
if (apply) {
  const path = `backups/grade-boundaries-before-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(path, JSON.stringify(existing));
  console.log(`backup: ${path}`);
}

// Match against the rows already read above, in memory: one round trip per
// row is ~10 minutes for a CAIE load from outside the database's region.
const keyOf = (r) => [r.board, r.subjectCode, r.level ?? '', r.year ?? '', r.session ?? '', r.paperNumber ?? '', r.grade].join('|');
const existingByKey = new Map(existing.map((r) => [keyOf(r), r]));
const toInsert = [];
const toUpdate = [];
for (const r of rows) {
  const found = existingByKey.get(keyOf(r));
  if (!found) toInsert.push(r);
  else if (found.minMark !== r.minMark || found.totalMarks !== r.totalMarks || found.source !== r.source) toUpdate.push({ id: found.id, ...r });
}
const col = (list, f) => list.map(f);

await client.query('BEGIN');
try {
  if (toInsert.length) {
    await client.query(
      `INSERT INTO grade_boundaries (board, "subjectCode", level, year, session, "paperNumber", grade, "minMark", "totalMarks", source, "updatedAt")
       SELECT *, now() FROM unnest($1::text[], $2::text[], $3::text[], $4::int[], $5::text[], $6::int[], $7::text[], $8::int[], $9::int[], $10::text[])`,
      [col(toInsert, (r) => r.board), col(toInsert, (r) => r.subjectCode), col(toInsert, (r) => r.level ?? null),
        col(toInsert, (r) => r.year ?? null), col(toInsert, (r) => r.session ?? null), col(toInsert, (r) => r.paperNumber ?? null),
        col(toInsert, (r) => r.grade), col(toInsert, (r) => r.minMark), col(toInsert, (r) => r.totalMarks), col(toInsert, (r) => r.source)]);
  }
  if (toUpdate.length) {
    await client.query(
      `UPDATE grade_boundaries g SET "minMark" = v.min, "totalMarks" = v.total, source = v.source, "updatedAt" = now()
         FROM unnest($1::int[], $2::int[], $3::int[], $4::text[]) AS v(id, min, total, source) WHERE g.id = v.id`,
      [col(toUpdate, (r) => r.id), col(toUpdate, (r) => r.minMark), col(toUpdate, (r) => r.totalMarks), col(toUpdate, (r) => r.source)]);
  }
  await client.query(trial ? 'ROLLBACK' : 'COMMIT');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
}
const inserted = toInsert.length;
const updated = toUpdate.length;
console.log(`${trial ? 'TRIAL (rolled back)' : 'applied'}: ${inserted} inserted, ${updated} updated`);
await client.end();
