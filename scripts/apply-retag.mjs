/**
 * Push a current-guide re-tag (`tag_parts --from-json --current`) to production,
 * REPLACING each question's topics.
 *
 *   node --env-file=.env scripts/apply-retag.mjs RESULTS.jsonl            # report only
 *   node --env-file=.env scripts/apply-retag.mjs RESULTS.jsonl --trial    # first batches, rolled back
 *   node --env-file=.env scripts/apply-retag.mjs RESULTS.jsonl --apply
 *   node --env-file=.env scripts/apply-retag.mjs RESULTS.jsonl --apply --from 24   # resume
 *
 * Kenny, 28 Nov: "tag all past questions against current guide, or if not
 * possible, tag it as 'Retired syllabus content'". So unlike
 * apply-part-results.mjs (additive), this removes the old links: a question
 * keeps only the current guide's topics its parts name.
 *
 * Per question in RESULTS (a question with no usable topic is left alone):
 *  topics  Every existing bank_question_topics link is deleted and one link per
 *          new topic name is written, to that name under every subject row
 *          sharing the question's board and code (its level and the combined
 *          HLSL row), creating the bank_topics row where it is missing.
 *          confidence = the topic's share of the question's marks (parts
 *          without marks count 1), so the "main topic" pickers -- which order
 *          by confidence -- choose the topic most of the marks are on.
 *  parts   For multi-part results, part rows are upserted by label: topic,
 *          rationale, model and prompt version replaced; difficulty replaced
 *          only where it was the model's (difficultySource 'llm'), so a human's
 *          rating survives. Part rows whose label the result no longer has are
 *          deleted. One-part results ("whole") and withdrawn subjects (no model)
 *          leave part rows as they are, apart from their topic.
 *
 * Every deleted link and every part row before its change is appended to
 * backups/retag-before-<ts>.jsonl BEFORE the change, which is all an undo needs.
 * Each batch is one transaction; a re-run is idempotent.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import pg from 'pg';

import { pgConfig } from '../lib/db-ssl.ts';

const args = process.argv.slice(2);
const source = args[0];
const apply = args.includes('--apply');
const trial = args.includes('--trial');
if (!source) { console.error('usage: apply-retag.mjs RESULTS.jsonl [--trial|--apply]'); process.exit(1); }
const WHOLE = 'whole';
const BATCH = 300;
const TRIAL_BATCHES = 2;
const backupPath = `backups/retag-before-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`;
const backup = (entry) => { if (apply) appendFileSync(backupPath, `${JSON.stringify(entry)}\n`); };
const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

// Last result per question wins (a resumed run may repeat one).
const results = new Map();
for (const line of readFileSync(source, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  // Postgres text cannot hold NUL, and a model rationale occasionally carries one.
  const row = JSON.parse(line, (_, v) => (typeof v === 'string' ? v.replaceAll('\u0000', '') : v));
  results.set(row.questionId, row);
}
const work = [];
let noTopic = 0;
for (const row of results.values()) {
  const weights = new Map();
  for (const part of row.parts ?? []) {
    if (!part.topic) continue;
    weights.set(part.topic, (weights.get(part.topic) ?? 0) + (part.marks > 0 ? part.marks : 1));
  }
  if (weights.size === 0) { noTopic += 1; continue; }
  const total = [...weights.values()].reduce((a, b) => a + b, 0);
  // A result can repeat a label (a misread paper); there is one row per label, so the first wins.
  const seen = new Set();
  const realParts = (row.parts ?? []).filter((p) => p.label !== WHOLE && !seen.has(p.label) && seen.add(p.label));
  work.push({
    id: row.questionId,
    topics: [...weights].map(([name, w]) => ({ name, confidence: Math.round((w / total) * 1000) / 1000 })),
    parts: row.model && realParts.length >= 2 ? realParts : null,
    topicOnlyParts: !row.model && realParts.length >= 2 ? realParts : null,
    model: row.model,
    promptVersion: row.promptVersion,
  });
}
log(`${results.size} results: ${work.length} questions to re-tag, ${noTopic} with no usable topic (left alone)`);

const client = new pg.Client({ ...pgConfig(process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL), connectionTimeoutMillis: 30_000 });
await client.connect();

const totals = { linksDeleted: 0, linksWritten: 0, topicsCreated: 0, partsUpserted: 0, partsDeleted: 0, missing: 0 };
const createdNames = new Set();
const batches = [];
for (let i = 0; i < work.length; i += BATCH) batches.push(work.slice(i, i + BATCH));
const limit = trial ? Math.min(TRIAL_BATCHES, batches.length) : apply ? batches.length : 0;

// --from N resumes at batch N (1-based) after a failure; earlier batches are already committed.
const from = args.includes('--from') ? Number(args[args.indexOf('--from') + 1]) - 1 : 0;
if (!Number.isInteger(from) || from < 0) { console.error('--from needs a batch number'); process.exit(1); }

for (let b = from; b < limit; b += 1) {
  const batch = batches[b];
  const ids = batch.map((w) => w.id);
  await client.query('BEGIN');
  try {
    // The question's board and code: its topics go under every sibling subject row.
    const { rows: subj } = await client.query(
      `SELECT q.id, s.board, s.code FROM bank_questions q JOIN bank_papers p ON p.id = q."paperId"
         JOIN bank_subjects s ON s.id = p."subjectId" WHERE q.id = ANY($1::int[])`, [ids]);
    const subjOf = new Map(subj.map((r) => [r.id, r]));
    totals.missing += ids.length - subj.length;

    const pairs = []; // [questionId, name, confidence]
    for (const w of batch) if (subjOf.has(w.id)) for (const t of w.topics) pairs.push([w.id, t.name, t.confidence]);
    const qids = pairs.map((p) => p[0]); const names = pairs.map((p) => p[1]); const confs = pairs.map((p) => p[2]);

    const created = await client.query(
      `INSERT INTO bank_topics ("subjectId", name)
       SELECT DISTINCT ts.id, v.name
         FROM unnest($1::int[], $2::text[]) AS v(qid, name)
         JOIN bank_questions q ON q.id = v.qid JOIN bank_papers p ON p.id = q."paperId"
         JOIN bank_subjects s ON s.id = p."subjectId"
         JOIN bank_subjects ts ON ts.board = s.board AND ts.code = s.code
       ON CONFLICT ("subjectId", name) DO NOTHING RETURNING id, "subjectId", name`, [qids, names]);
    totals.topicsCreated += created.rowCount;
    for (const row of created.rows) { createdNames.add(row.name); backup({ kind: 'topic-created', ...row }); }

    const old = await client.query(
      `DELETE FROM bank_question_topics t USING bank_topics bt
        WHERE t."questionId" = ANY($1::int[]) AND bt.id = t."topicId"
        RETURNING t."questionId", t."topicId", t.confidence, t."createdAt", bt.name`, [[...subjOf.keys()]]);
    for (const row of old.rows) backup({ kind: 'link', ...row });
    totals.linksDeleted += old.rowCount;

    const linked = await client.query(
      `INSERT INTO bank_question_topics ("questionId", "topicId", confidence)
       SELECT DISTINCT ON (v.qid, bt.id) v.qid, bt.id, v.conf
         FROM unnest($1::int[], $2::text[], $3::float8[]) AS v(qid, name, conf)
         JOIN bank_questions q ON q.id = v.qid JOIN bank_papers p ON p.id = q."paperId"
         JOIN bank_subjects s ON s.id = p."subjectId"
         JOIN bank_subjects ts ON ts.board = s.board AND ts.code = s.code
         JOIN bank_topics bt ON bt."subjectId" = ts.id AND bt.name = v.name
       ON CONFLICT DO NOTHING`, [qids, names, confs]);
    totals.linksWritten += linked.rowCount;

    // Part rows.
    const withParts = batch.filter((w) => subjOf.has(w.id) && (w.parts || w.topicOnlyParts));
    if (withParts.length) {
      const before = await client.query(
        `SELECT * FROM bank_question_parts WHERE "questionId" = ANY($1::int[])`, [withParts.map((w) => w.id)]);
      for (const row of before.rows) backup({ kind: 'part', ...row });
      const P = { q: [], label: [], ord: [], marks: [], topic: [], diff: [], why: [], model: [], pv: [], full: [] };
      for (const w of withParts) {
        for (const part of (w.parts ?? w.topicOnlyParts)) {
          P.q.push(w.id); P.label.push(part.label); P.ord.push(part.ordering ?? 0);
          P.marks.push(Number.isInteger(part.marks) ? part.marks : null); P.topic.push(part.topic ?? null);
          P.diff.push(Number.isInteger(part.difficulty) ? part.difficulty : null);
          P.why.push(part.rationale ?? null); P.model.push(w.model ?? null); P.pv.push(w.promptVersion ?? null);
          P.full.push(Boolean(w.parts));
        }
      }
      const up = await client.query(
        `INSERT INTO bank_question_parts ("questionId", label, ordering, marks, topic, difficulty, rationale, model, "promptVersion")
         SELECT v.q, v.label, v.ord, v.marks, v.topic, v.diff, v.why, v.model, v.pv
           FROM unnest($1::int[], $2::text[], $3::int[], $4::int[], $5::text[], $6::int[], $7::text[], $8::text[], $9::text[], $10::bool[])
                AS v(q, label, ord, marks, topic, diff, why, model, pv, isfull)
          WHERE v.isfull
         ON CONFLICT ("questionId", label) DO UPDATE SET
           topic = EXCLUDED.topic, rationale = EXCLUDED.rationale, model = EXCLUDED.model,
           "promptVersion" = EXCLUDED."promptVersion", ordering = EXCLUDED.ordering,
           marks = COALESCE(EXCLUDED.marks, bank_question_parts.marks),
           difficulty = CASE WHEN coalesce(bank_question_parts."difficultySource", 'llm') = 'llm'
                             THEN COALESCE(EXCLUDED.difficulty, bank_question_parts.difficulty)
                             ELSE bank_question_parts.difficulty END`,
        [P.q, P.label, P.ord, P.marks, P.topic, P.diff, P.why, P.model, P.pv, P.full]);
      // A withdrawn subject's parts keep everything but their topic.
      const topicOnly = await client.query(
        `UPDATE bank_question_parts bp SET topic = v.topic
           FROM unnest($1::int[], $2::text[], $3::text[], $4::bool[]) AS v(q, label, topic, isfull)
          WHERE NOT v.isfull AND bp."questionId" = v.q AND bp.label = v.label`,
        [P.q, P.label, P.topic, P.full]);
      totals.partsUpserted += up.rowCount + topicOnly.rowCount;
      const gone = await client.query(
        `DELETE FROM bank_question_parts bp
          WHERE bp."questionId" = ANY($1::int[])
            AND NOT EXISTS (SELECT 1 FROM unnest($2::int[], $3::text[]) AS v(q, label) WHERE v.q = bp."questionId" AND v.label = bp.label)`,
        [withParts.filter((w) => w.parts).map((w) => w.id), P.q, P.label]);
      totals.partsDeleted += gone.rowCount;
    }
    await client.query(trial ? 'ROLLBACK' : 'COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
  if ((b + 1) % 10 === 0 || b + 1 === limit) log(`batch ${b + 1}/${limit} ${JSON.stringify(totals)}`);
}

if (!limit) {
  const names = new Map();
  for (const w of work) for (const t of w.topics) names.set(t.name, (names.get(t.name) ?? 0) + 1);
  const retired = names.get('Retired syllabus content') ?? 0;
  log(`report only: ${names.size} distinct topic names; ${retired} questions carry "Retired syllabus content". --trial or --apply to write.`);
} else {
  log(`${trial ? 'TRIAL (rolled back)' : 'applied'}: ${JSON.stringify(totals)}${createdNames.size ? `; new topic names: ${createdNames.size}` : ''}`);
  if (apply) log(`undo data: ${backupPath}`);
}
await client.end();
