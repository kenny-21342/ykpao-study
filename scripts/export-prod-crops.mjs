/**
 * Every question-paper question's crops as PRODUCTION holds them, for
 * scripts/derive_from_crops.py (sections and marks read off the real PDF).
 *
 *   node --env-file=.env scripts/export-prod-crops.mjs backups/prod-crops.json
 *
 * Production's crops are the ones students see, and they can differ from the
 * local store's: IB Biology 2025 Paper 2 TZ2 questions 3-7 are cropped right in
 * production but, locally, point at the acknowledgements page, so placing them
 * by the local crops filed real Section A questions under Section B. Read-only.
 */
import { writeFileSync } from 'node:fs';
import pg from 'pg';

import { pgConfig } from '../lib/db-ssl.ts';

const out = process.argv[2] ?? 'backups/prod-crops.json';
const client = new pg.Client({ ...pgConfig(process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL), connectionTimeoutMillis: 30_000 });
await client.connect();
const { rows } = await client.query(`
  SELECT q.id, p."sourcePath" AS path, q."rootNumber" AS root, q."totalMarks" AS marks, q.section, q.status,
         json_agg(json_build_array(st.page, a.bbox) ORDER BY st.ordering) AS strips
    FROM bank_questions q
    JOIN bank_papers p ON p.id = q."paperId"
    JOIN bank_question_strips st ON st."questionId" = q.id
    JOIN bank_assets a ON a.id = st."assetId"
   WHERE p."docType" = 'qp' AND p."sourcePath" IS NOT NULL
   GROUP BY q.id, p."sourcePath"`);
await client.end();
writeFileSync(out, JSON.stringify(rows));
console.log(`${rows.length} questions with crops -> ${out}`);
