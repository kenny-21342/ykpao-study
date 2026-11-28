/**
 * Write the sections and marks scripts/derive_from_crops.py read off the PDFs.
 *
 *   node --env-file=.env scripts/apply-crop-derived.mjs            # report only
 *   node --env-file=.env scripts/apply-crop-derived.mjs --apply
 *
 * A section is only ever set to a letter, never cleared (a crop that starts a
 * little above its heading is not evidence the question has no section). Marks
 * only fill a 0 or missing totalMarks -- the derive step never offers others.
 * Previous values go to backups/crop-derived-before-<ts>.json first.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';

import { pgConfig } from '../lib/db-ssl.ts';

const apply = process.argv.includes('--apply');
const changes = JSON.parse(readFileSync('backups/crop-derived.json', 'utf8'));
const sections = changes.filter((c) => typeof c.section === 'string');
const marks = changes.filter((c) => Number.isInteger(c.marks));
console.log(`${sections.length} sections to set, ${marks.length} mark totals to fill`);
if (!apply) process.exit(0);

const client = new pg.Client(pgConfig(process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL));
await client.connect();
const ids = [...new Set([...sections, ...marks].map((c) => c.id))];
const { rows: before } = await client.query(
  `SELECT id, section, "totalMarks" FROM bank_questions WHERE id = ANY($1::int[])`, [ids]);
const backup = `backups/crop-derived-before-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
writeFileSync(backup, JSON.stringify(before));
await client.query('BEGIN');
const s = await client.query(
  `UPDATE bank_questions q SET section = v.section
     FROM unnest($1::int[], $2::text[]) AS v(id, section) WHERE q.id = v.id`,
  [sections.map((c) => c.id), sections.map((c) => c.section)]);
const m = await client.query(
  `UPDATE bank_questions q SET "totalMarks" = v.marks
     FROM unnest($1::int[], $2::int[]) AS v(id, marks)
    WHERE q.id = v.id AND coalesce(q."totalMarks", 0) = 0`,
  [marks.map((c) => c.id), marks.map((c) => c.marks)]);
await client.query('COMMIT');
console.log(`set ${s.rowCount} sections, filled ${m.rowCount} mark totals; previous values in ${backup}`);
await client.end();
