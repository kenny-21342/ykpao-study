/**
 * Clear production's mark schemes on questions whose mark-scheme papers were re-extracted,
 * so apply-mark-scheme-links.mjs (insert-only) can put the corrected rows in their place.
 *
 * Some IB mark-scheme PDFs had their general marking notes filed as answers to
 * questions 1, 2, 3, ... and the real answers glued together under the last heading.
 * Those papers were re-extracted (pdf_extraction.bank, the "msnotes" run). Production
 * still holds the old rows, and apply-mark-scheme-links.mjs never replaces an existing
 * mark scheme, so the old rows must go first.
 *
 *   node --env-file=.env scripts/clear-reextracted-mark-schemes.mjs --source DB --cleared FILE           # report
 *   node --env-file=.env scripts/clear-reextracted-mark-schemes.mjs --source DB --cleared FILE --apply   # back up, delete
 *
 * --cleared is a JSON list of [oldMarkSchemeId, markSchemePaperId, root, questionId|null]
 * rows from the source store: the rows the re-extraction removed. Questions are
 * resolved to production by (question paper sourcePath, rootNumber). The cleared
 * questions, plus every question the source now links to a mark scheme on those
 * mark-scheme papers, have their production mark scheme deleted.
 *
 * Every deleted row, with its strips and assets, is written to backups/ first.
 * Strips and assets go with the row (ON DELETE CASCADE).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import pg from 'pg';

import { pgConfig } from '../lib/db-ssl.ts';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const arg = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const sourcePath = arg('--source');
const clearedPath = arg('--cleared');
if (!sourcePath || !clearedPath) {
  console.error('Usage: --source <sqlite> --cleared <json> [--apply]');
  process.exit(1);
}
const url = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
if (!url || url.includes('-pooler')) {
  console.error('Set DIRECT_DATABASE_URL (or DATABASE_URL) to the direct, non-pooler endpoint.');
  process.exit(1);
}

const cleared = JSON.parse(readFileSync(clearedPath, 'utf8'));
const msPapers = [...new Set(cleared.map((r) => r[1]))];
const src = new Database(sourcePath, { readonly: true });

const questionKey = src.prepare(`
  SELECT p.source_path AS path, q.root_number AS root
  FROM bank_questions q JOIN bank_papers p ON p.id = q.paper_id WHERE q.id = ?`);
const keys = new Map();
for (const [, , , questionId] of cleared) {
  if (questionId == null) continue;
  const k = questionKey.get(questionId);
  if (k) keys.set(`${k.path}#${k.root}`, k);
}
const relinked = src.prepare(`
  SELECT p.source_path AS path, q.root_number AS root
  FROM bank_mark_schemes m
  JOIN bank_questions q ON q.id = m.question_id
  JOIN bank_papers p ON p.id = q.paper_id
  WHERE m.paper_id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(msPapers));
for (const k of relinked) keys.set(`${k.path}#${k.root}`, k);
console.log(`${msPapers.length} re-extracted mark-scheme papers; ${keys.size} questions to clear in production`);

const client = new pg.Client(pgConfig(url));
try {
  await client.connect();
  const paths = [...new Set([...keys.values()].map((k) => k.path))];
  const { rows: prodQs } = await client.query(`
    SELECT q.id, p."sourcePath" AS path, q."rootNumber" AS root
    FROM bank_questions q JOIN bank_papers p ON p.id = q."paperId"
    WHERE p."sourcePath" = ANY($1::text[])`, [paths]);
  const questionIds = prodQs.filter((q) => keys.has(`${q.path}#${q.root}`)).map((q) => q.id);
  const { rows: ms } = await client.query(
    'SELECT * FROM bank_mark_schemes WHERE "questionId" = ANY($1::int[])', [questionIds]);
  const ids = ms.map((r) => r.id);
  const { rows: strips } = await client.query(
    'SELECT * FROM bank_mark_scheme_strips WHERE "markSchemeId" = ANY($1::int[])', [ids]);
  const { rows: assets } = await client.query(
    'SELECT * FROM bank_mark_scheme_assets WHERE "markSchemeId" = ANY($1::int[])', [ids]);
  console.log(`${questionIds.length} of them exist in production; ${ms.length} have a mark scheme `
    + `(${ms.filter((r) => r.status === 'published').length} published), ${strips.length} strips`);

  if (!apply) {
    console.log('Report only. Re-run with --apply to back up and delete.');
    process.exit(0);
  }
  mkdirSync('backups', { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = join('backups', `reextracted-mark-schemes-${stamp}.json`);
  writeFileSync(backup, JSON.stringify({ markSchemes: ms, strips, assets }));
  console.log(`backup: ${backup}`);
  await client.query('BEGIN');
  const { rowCount } = await client.query('DELETE FROM bank_mark_schemes WHERE id = ANY($1::int[])', [ids]);
  await client.query('COMMIT');
  console.log(`deleted ${rowCount} mark schemes`);
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  console.error('Failed:', error.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => undefined);
  src.close();
}
