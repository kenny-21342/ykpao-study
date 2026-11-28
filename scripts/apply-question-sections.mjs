/**
 * SUPERSEDED 28 Nov: this places questions by the LOCAL store's crops, which are
 * wrong for some papers (IB Biology 2025 P2 TZ2 Q3-7). Use
 * scripts/export-prod-crops.mjs -> derive_from_crops.py -> apply-crop-derived.mjs,
 * which reads production's crops; re-running this would undo those fixes.
 *
 * Write each question's printed section into production (bank_questions.section).
 *
 *   node --env-file=.env scripts/apply-question-sections.mjs            # report
 *   node --env-file=.env scripts/apply-question-sections.mjs --apply
 *
 * Input: backups/question-sections.json from scripts/read_paper_rules.py, a list
 * of [source_path, root_number, section|null]. Questions are matched by
 * (paper sourcePath, rootNumber). Only rows whose value changes are written, and
 * the previous values are saved to backups/ first, so a re-run is cheap and the
 * change can be undone.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';

import { pgConfig } from '../lib/db-ssl.ts';

const apply = process.argv.includes('--apply');
const input = process.argv.find((arg) => arg.endsWith('.json')) ?? 'backups/question-sections.json';
const url = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
if (!url) throw new Error('Set DIRECT_DATABASE_URL.');

const rows = JSON.parse(readFileSync(input, 'utf8'));
const want = new Map(rows.map(([path, root, section]) => [`${path}#${root}`, section ?? null]));
const paths = [...new Set(rows.map((row) => row[0]))];

const client = new pg.Client(pgConfig(url));
await client.connect();
try {
  const { rows: prod } = await client.query(
    `SELECT q.id, p."sourcePath" AS path, q."rootNumber" AS root, q.section
       FROM bank_questions q JOIN bank_papers p ON p.id = q."paperId"
      WHERE p."sourcePath" = ANY($1::text[])`,
    [paths],
  );
  const changes = prod
    .filter((q) => want.has(`${q.path}#${q.root}`) && want.get(`${q.path}#${q.root}`) !== q.section)
    .map((q) => ({ id: q.id, before: q.section, after: want.get(`${q.path}#${q.root}`) }));
  const placed = changes.filter((c) => c.after).length;
  console.log(`${rows.length} rows in ${input}; ${prod.length} matching questions in production; ${changes.length} to change (${placed} given a section)`);
  if (!apply) {
    console.log('Report only. Re-run with --apply.');
  } else if (changes.length) {
    const backup = `backups/question-sections-before-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    writeFileSync(backup, JSON.stringify(changes.map(({ id, before }) => [id, before])));
    console.log(`previous values: ${backup}`);
    await client.query('BEGIN');
    const ids = changes.map((c) => c.id);
    const values = changes.map((c) => c.after);
    const { rowCount } = await client.query(
      `UPDATE bank_questions q SET section = v.section
         FROM unnest($1::int[], $2::text[]) AS v(id, section) WHERE q.id = v.id`,
      [ids, values],
    );
    await client.query('COMMIT');
    console.log(`updated ${rowCount}`);
  }
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  console.error('Failed:', error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
