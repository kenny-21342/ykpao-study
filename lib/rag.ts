import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { corpusCoverageForIntent, planCopilotQuery } from '@/lib/copilot-query';
import type { CopilotIntent, CorpusCoverage } from '@/lib/copilot-types';
import { indexedRoute } from '@/lib/rag-routes';
import { passageMatchesQuery, searchTerms } from '@/lib/rag-terms';

/**
 * RAG (Retrieval-Augmented Generation) context builder.
 *
 * Given a student's question, retrieves the most relevant passages from:
 *   1. Textbook pages (uploaded textbook content stored in the Page model)
 *   2. User + public notes (the Note model)
 *   3. Past paper questions + mark schemes (PastPaperQuestion)
 *
 * Uses Postgres full-text search (tsvector/tsquery) — no vector DB needed.
 * Each source returns text chunks ranked by relevance, which are then fed
 * as context to the LLM.
 */

export type RAGSource = {
  type: 'textbook' | 'note' | 'question' | 'markscheme' | 'resource' | 'syllabus' | 'competition' | 'generated';
  title: string;
  content: string; // truncated to maxCharsPerSource
  url?: string;
  relevance: number; // 0-1 ranking score
  authority?: 'official' | 'personal' | 'school' | 'competition' | 'generated' | 'provisional';
  sourceRecordId?: string;
  pairSourceRecordId?: string;
  citation?: string;
};

export type RAGResult = {
  sources: RAGSource[];
  context: string; // pre-formatted context string for the LLM prompt
  totalFound: number;
  intent: CopilotIntent;
  corpusCoverage: CorpusCoverage;
  queryExpansion?: string;
  filters?: Record<string, unknown>;
};

type CurriculumScope = { board: string; qualification: string; level: string; subjectCode: string };

const MAX_SOURCES = 8;
const MAX_CHARS_PER_SOURCE = 1200;
const MAX_CONTEXT_CHARS = 8000;

/**
 * Search across all knowledge sources for content relevant to the query.
 * Returns ranked sources + a pre-formatted context string.
 */
export async function retrieveContext(
  query: string,
  options: {
    userId?: string;
    subjectCode?: string;
    level?: string;
    includeCompetition?: boolean;
    maxSources?: number;
    courseId?: string;
    curriculumScopes?: CurriculumScope[];
    strictCourseScope?: boolean;
    priorityTopics?: string[];
  } = {}
): Promise<RAGResult> {
  const maxSources = options.maxSources ?? MAX_SOURCES;
  const sanitized = sanitizeQuery(query);
  const plannedIntent = await planCopilotQuery(sanitized || query, { subjectCode: options.subjectCode, level: options.level });
  const primaryScope = options.curriculumScopes?.[0];
  const intent = primaryScope ? {
    ...plannedIntent,
    board: primaryScope.board,
    qualification: primaryScope.qualification,
    level: primaryScope.level,
    subjectCode: options.curriculumScopes?.length === 1 ? primaryScope.subjectCode : undefined,
  } : plannedIntent;
  const corpusCoverage = await corpusCoverageForIntent(intent, options.userId || '');
  if (!sanitized) {
    return { sources: [], context: '', totalFound: 0, intent, corpusCoverage };
  }

  /*
   * A question about what to do next is not a question about content, and the
   * corpus holds no evidence for it. Retrieving anyway is worse than returning
   * nothing: "What should I study today?" cited an IB Psychology question and
   * two 0607 maths questions, because the lexical matcher takes any one term
   * and `study` appears in "Describe one study related to one model of memory"
   * and in "Each student studies at least one of the sciences". The student is
   * then shown an Evidence panel of sources that have nothing to do with the
   * answer, which costs more trust than an absent panel does.
   *
   * The answer itself is unaffected -- it is written from the student's own
   * profile, tasks and weaknesses, not from retrieved chunks.
   */
  if (intent.name === 'planning' || intent.name === 'next-action') {
    return { sources: [], context: '', totalFound: 0, intent, corpusCoverage };
  }

  const indexed = await retrieveIndexedContext(sanitized, intent, {
    userId: options.userId,
    includeCompetition: options.includeCompetition,
    maxSources,
    courseId: options.courseId,
    curriculumScopes: options.curriculumScopes,
    strictCourseScope: options.strictCourseScope,
    priorityTopics: options.priorityTopics,
  });
  if (indexed.sources.length > 0) {
    return { ...indexed, intent, corpusCoverage };
  }

  // Never let the compatibility search mix official material across a
  // requested board, qualification, level, or subject. During rollout a slice
  // may be indexed but empty while its personal materials are still useful.
  const hasStrongMetadata = Boolean(intent.board || intent.qualification || intent.level || intent.subjectCode || intent.subject);
  if (hasStrongMetadata) {
    const [notes, cloudDocuments] = await Promise.all([
      searchNotes(sanitized, options.userId, options.courseId, options.strictCourseScope),
      searchCloudDocuments(sanitized, options.userId, options.strictCourseScope),
    ]);
    const personal = [...notes, ...cloudDocuments].slice(0, maxSources);
    return {
      sources: personal,
      context: formatContext(personal),
      totalFound: personal.length,
      intent,
      corpusCoverage,
    };
  }

  // Run searches in parallel across all sources.
  const [notes, cloudDocuments, questions, markschemes, resources] = await Promise.all([
    searchNotes(sanitized, options.userId, options.courseId, options.strictCourseScope),
    searchCloudDocuments(sanitized, options.userId, options.strictCourseScope),
    searchQuestions(sanitized, options.curriculumScopes?.map((scope) => scope.subjectCode) ?? (options.subjectCode ? [options.subjectCode] : undefined)),
    searchMarkschemes(sanitized, options.curriculumScopes?.map((scope) => scope.subjectCode) ?? (options.subjectCode ? [options.subjectCode] : undefined)),
    searchResources(sanitized),
  ]);

  // Merge, re-rank by relevance, and take top N.
  const legacyTerms = searchTerms(sanitized);
  const all = [...notes, ...cloudDocuments, ...questions, ...markschemes, ...resources]
    .filter((source) => passageMatchesQuery(`${source.title} ${source.content}`, legacyTerms))
    .sort((a, b) => b.relevance - a.relevance)
    .slice(0, maxSources);

  // Build the context string for the LLM.
  const context = formatContext(all);

  return {
    sources: all,
    context,
    totalFound: notes.length + cloudDocuments.length + questions.length + markschemes.length + resources.length,
    intent,
    corpusCoverage,
  };
}

// Pure URL logic, kept in its own Prisma-free module so it can be tested
// without a database; re-exported here because this is where callers look.
export { BANK_QUESTION_ROUTE, bankQuestionIdOf, indexedRoute } from '@/lib/rag-routes';

export type IndexedRow = {
  documentId: string;
  /**
   * The indexer's own key (`bank-question:47552`, `past-paper-question:812`,
   * …). Selected because `sourceType` alone cannot separate the two question
   * corpora, whose `sourceRecordId`s are different id spaces entirely --
   * `indexedRoute` needs the key to know which one it is holding.
   */
  documentKey: string;
  sourceType: string;
  sourceRecordId: string;
  /**
   * The finer-grained kind (`notebook-page`, `question-paper`, `mark-scheme`,
   * …). `sourceType` groups documents by which index path wrote them, which
   * is not always the label a reader wants: a student's own notebook page is
   * indexed under `textbook`.
   */
  documentType: string | null;
  title: string;
  route: string | null;
  content: string;
  metadata: Prisma.JsonValue;
  rank: number;
};

/**
 * Rank `rag_chunks`/`rag_documents` rows against a query, using the same
 * trigram-`similarity()` + `ts_rank_cd` blend the AI copilot's retrieval has
 * always used. Shared with `/api/search` (global search) so the two paths
 * can't quietly drift onto two different notions of "relevant" — search just
 * supplies its own `extraFilters`/`rankBoost` instead of the copilot's
 * intent-based ones.
 *
 * The visibility/access-control filter is baked in here, not left to the
 * caller: it's the one thing that must never differ between the two callers,
 * since getting it wrong is a private-document leak, not a ranking quirk.
 */
export async function scoreRagMatches(
  query: string,
  options: {
    userId?: string;
    includeCompetition?: boolean;
    extraFilters?: Prisma.Sql[];
    rankBoost?: Prisma.Sql;
    limit?: number;
  } = {},
): Promise<IndexedRow[]> {
  if (!options.userId) return [];
  const terms = searchTerms(query);
  const lexemes = terms.map((term) => `${term.replace(/[^a-z0-9-]/gi, '')}:*`).filter((term) => term !== ':*');
  const tsQuery = lexemes.join(' | ');
  if (!tsQuery) return [];
  // Matching *any* term is what keeps a multi-word query from returning
  // nothing, but on its own it ranks a chunk that happens to contain one
  // common word level with one that is actually about the whole phrase --
  // "hydrogen bonding" came back as hydrogen-spectrum physics rather than as
  // chemistry. Rank rows matching every term above those matching only some,
  // without excluding the partial matches.
  const allTermsQuery = lexemes.length > 1 ? lexemes.join(' & ') : null;
  const allTermsBoost = allTermsQuery
    ? Prisma.sql`(CASE WHEN c."searchVector" @@ to_tsquery('english', ${allTermsQuery}) THEN 0.5 ELSE 0 END)`
    : Prisma.sql`0`;

  const filters: Prisma.Sql[] = [
    Prisma.sql`(
      d."visibility" IN ('platform', 'shared')
      OR d."ownerId" = ${options.userId}
      OR d."accessUserIds" @> ARRAY[${options.userId}]::TEXT[]
      OR (${Boolean(options.includeCompetition)} AND d."visibility" = 'locked' AND d."sourceType" = 'competition')
    )`,
    Prisma.sql`(d."visibility" <> 'locked' OR ${Boolean(options.includeCompetition)})`,
    // The index can lag behind a revoked share or a deleted note (a failed
    // refresh is only logged), so notes are also checked against the live rows.
    Prisma.sql`(d."sourceType" <> 'note' OR EXISTS (
      SELECT 1 FROM "notes" n
      WHERE n."id" = d."sourceRecordId" AND (
        n."userId" = ${options.userId}
        OR n."isPublic"
        OR EXISTS (SELECT 1 FROM "note_collaborators" nc WHERE nc."noteId" = n."id" AND nc."userId" = ${options.userId})
      )
    ))`,
    ...(options.extraFilters ?? []),
  ];
  const rankBoost = options.rankBoost ?? Prisma.sql`0`;
  const limit = options.limit ?? 60;

  /**
   * Three matchers, and a separate query for each. Never one query with an
   * `OR` across them.
   *
   * An `OR` spanning `rag_chunks` and `rag_documents` can only be evaluated
   * after the join, so the planner turns the whole condition into a Join
   * Filter and no index on either table applies. Demoting the content-trigram
   * arm to a fallback took the query from 14.05s to ~1.3s, but left the title
   * arm still OR'd across the join -- so the tsvector GIN index was still
   * unreachable and the query had crept back to 2.0-4.7s by 27 Sep. Splitting
   * the arms is what actually reaches the indexes: 0.3-0.7s wall, of which
   * 0.29s is the round trip to the database.
   *
   * The merge is by rank across the branch results, which returned the same
   * top 60 as the single `OR` query for five of six test queries (`osmosis`,
   * `0625 2022`, `newton second law`, `photosynthesis`, `cell membrane`), and
   * 53 of 60 for `biology` -- the difference being tie order among rows
   * sharing a rank, not different matches.
   *
   * **Title matching changed operator, and that is an improvement rather than
   * a cost.** `similarity(d."title", query) > 0.08` cannot use an index, and
   * at that threshold it is not a filter: for `0625 2022` it matched 60,909 of
   * the 100,609 documents, and for `photosynthesis` 337 titles that contain no
   * such word. `query <% d."title"` is `word_similarity`, which asks whether
   * the query matches some run of words *within* the title -- served by the
   * existing `gin_trgm_ops` index on `title`, and far more selective: 9,604
   * documents for `0625 2022`, 4,306 for `biology`, and zero for `osmosis`,
   * `photosynthesis`, `cell membrane` and `newton second law`, which is
   * correct because no title contains them and the lexical branch is what
   * finds those.
   *
   * The content-trigram branch stays a fallback, for the reason it was made
   * one: `similarity(c."content", ...)` over ~124,000 chunks is expensive
   * however it is written (the `%` operator against the `gin_trgm_ops` index
   * measured 13.4s on its own). For `osmosis`, `hydrogen bonding`,
   * `photosynthesis` and `newton second law` the top 60 are identical with and
   * without it -- a chunk matching only on trigrams scores `ts_rank_cd = 0`
   * and never outranks a lexical match -- so it costs seconds to change
   * nothing. But on a misspelling it is the only thing that returns anything
   * at all: `osmossis`, `photosynthsis` and `electrolyis` each match zero rows
   * lexically and 190, 570 and 2,731 rows fuzzily. So it runs only when the
   * cheap branches came back with almost nothing, which is exactly the query
   * that was about to show an empty result set.
   */
  const lexicalMatcher = Prisma.sql`c."searchVector" @@ to_tsquery('english', ${tsQuery})`;
  const titleMatcher = Prisma.sql`${query} <% d."title"`;
  // `similarity` against a whole chunk is tiny even for a true hit (the chunk
  // is long), hence the low 0.045; alone it also admits chunks sharing nothing
  // but common trigrams -- `photosynthesis` scoped to Maths/CS/Econ/Physics
  // returned 30 Maths paper catalogue entries (28 Nov). The word_similarity
  // floor asks whether some run of words in the chunk resembles the query:
  // that cut the 30 to the one real mention and kept every misspelling
  // (`photosynthsis`, `electrolyis`, `osmossis` still 30 rows, now the right
  // subjects first), at the same ~0.5s.
  const contentMatcher = Prisma.sql`similarity(c."content", ${query}) > 0.045 AND word_similarity(${query}, c."content") > 0.5`;

  /** Below this, the cheap branches have effectively failed and fuzzy is worth the wait. */
  const FUZZY_FALLBACK_BELOW = 5;

  const search = (matcher: Prisma.Sql) =>
    prisma.$queryRaw<IndexedRow[]>(Prisma.sql`
      SELECT
        d."id" AS "documentId",
        d."documentKey",
        d."sourceType",
        d."sourceRecordId",
        d."documentType",
        d."title",
        d."route",
        c."content",
        d."metadata",
        (
          ts_rank_cd(c."searchVector", to_tsquery('english', ${tsQuery}))
          + similarity(d."title", ${query}) * 0.35
          + ${allTermsBoost}
          + ${rankBoost}
        )::double precision AS "rank"
      FROM "rag_chunks" c
      JOIN "rag_documents" d ON d."id" = c."documentId"
      WHERE (${Prisma.join(filters, ' AND ')})
        AND ${matcher}
      ORDER BY "rank" DESC, d."indexedAt" DESC
      LIMIT ${limit}
    `);

  /**
   * Top `limit` of the union, keyed by chunk identity.
   *
   * `documentId` is not that key -- a document is chunked, so two rows from
   * different branches can share it and still be different passages. The pair
   * with the chunk's own text is what identifies a row here.
   */
  const mergeBranches = (branches: IndexedRow[][]): IndexedRow[] => {
    const byChunk = new Map<string, IndexedRow>();
    for (const row of branches.flat()) {
      const key = `${row.documentId}\u0000${row.content}`;
      const seen = byChunk.get(key);
      if (!seen || row.rank > seen.rank) byChunk.set(key, row);
    }
    return [...byChunk.values()].sort((a, b) => b.rank - a.rank).slice(0, limit);
  };

  try {
    const cheap = mergeBranches(await Promise.all([search(lexicalMatcher), search(titleMatcher)]));
    if (cheap.length >= FUZZY_FALLBACK_BELOW) return cheap;
    return mergeBranches([cheap, await search(contentMatcher)]);
  } catch (error) {
    console.warn('scoreRagMatches: rag index query failed', error instanceof Error ? error.message : error);
    return [];
  }
}

function sourceType(type: string): RAGSource['type'] {
  if (type === 'cloud-note' || type === 'note') return 'note';
  if (type === 'textbook') return 'textbook';
  if (type === 'markscheme') return 'markscheme';
  if (type === 'question') return 'question';
  if (type === 'syllabus') return 'syllabus';
  if (type === 'competition') return 'competition';
  return 'resource';
}

function sourceAuthority(type: string): NonNullable<RAGSource['authority']> {
  if (type === 'question' || type === 'markscheme' || type === 'syllabus') return 'official';
  if (type === 'note' || type === 'cloud-note' || type === 'textbook') return 'personal';
  if (type === 'competition') return 'competition';
  return 'school';
}

function metadataValue(metadata: Prisma.JsonValue, key: string) {
  return metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata[key] : undefined;
}

async function retrieveIndexedContext(
  query: string,
  intent: CopilotIntent,
  options: {
    userId?: string;
    includeCompetition?: boolean;
    maxSources: number;
    courseId?: string;
    curriculumScopes?: CurriculumScope[];
    strictCourseScope?: boolean;
    priorityTopics?: string[];
  },
): Promise<Pick<RAGResult, 'sources' | 'context' | 'totalFound'>> {
  if (!options.userId) return { sources: [], context: '', totalFound: 0 };
  try {
    const filters: Prisma.Sql[] = [];
    if (options.strictCourseScope) {
      const scopeClauses = (options.curriculumScopes ?? []).map((scope) => Prisma.sql`(
        lower(coalesce(d."board", '')) = lower(${scope.board})
        AND lower(coalesce(d."qualification", '')) = lower(${scope.qualification})
        AND lower(coalesce(d."level", '')) LIKE ${`%${scope.level.toLowerCase()}%`}
        AND lower(coalesce(d."subjectCode", '')) = lower(${scope.subjectCode})
      )`);
      const officialScope = scopeClauses.length > 0 ? Prisma.sql`(${Prisma.join(scopeClauses, ' OR ')})` : Prisma.sql`FALSE`;
      filters.push(Prisma.sql`(
        (d."sourceType" IN ('note', 'cloud-note', 'textbook') AND (
          d."metadata"->>'courseId' = ${options.courseId ?? ''}
          OR d."metadata"->>'crossCourse' = 'true'
        ))
        OR (d."sourceType" NOT IN ('note', 'cloud-note', 'textbook') AND ${officialScope})
      )`);
    } else {
      if (intent.board) filters.push(Prisma.sql`lower(coalesce(d."board", '')) = lower(${intent.board})`);
      if (intent.qualification) filters.push(Prisma.sql`lower(coalesce(d."qualification", '')) = lower(${intent.qualification})`);
      if (intent.level) filters.push(Prisma.sql`lower(coalesce(d."level", '')) LIKE ${`%${intent.level.toLowerCase()}%`}`);
    }
    if (intent.year) filters.push(Prisma.sql`d."year" = ${intent.year}`);
    if (intent.session) filters.push(Prisma.sql`lower(coalesce(d."session", '')) LIKE ${`%${intent.session.toLowerCase()}%`}`);
    if (intent.paper) filters.push(Prisma.sql`lower(coalesce(d."paper", '')) = lower(${intent.paper})`);
    if (!options.strictCourseScope && intent.subjectCode) {
      filters.push(Prisma.sql`lower(coalesce(d."subjectCode", '')) = lower(${intent.subjectCode})`);
    } else if (!options.strictCourseScope && intent.subject) {
      const subjects = await prisma.subject.findMany({
        where: { name: { contains: intent.subject, mode: 'insensitive' } },
        select: { code: true },
        take: 20,
      });
      if (subjects.length > 0) filters.push(Prisma.sql`d."subjectCode" IN (${Prisma.join(subjects.map((subject) => subject.code))})`);
    }
    if (intent.topic) filters.push(Prisma.sql`(lower(coalesce(d."topic", '')) LIKE ${`%${intent.topic.toLowerCase()}%`} OR lower(d."title") LIKE ${`%${intent.topic.toLowerCase()}%`})`);

    const personalTypes = ['note', 'cloud-note', 'textbook'];
    const officialTypes = ['question', 'markscheme', 'syllabus'];
    if (intent.provider === 'competition') filters.push(Prisma.sql`d."sourceType" = 'competition'`);
    else if (intent.provider === 'official' || intent.name === 'assessment') filters.push(Prisma.sql`d."sourceType" IN (${Prisma.join(officialTypes)})`);
    else if (intent.name === 'review') filters.push(Prisma.sql`d."sourceType" IN (${Prisma.join([...officialTypes, ...personalTypes])})`);

    const priorityTopics = [...new Set((options.priorityTopics ?? []).map((topic) => topic.toLowerCase()).filter(Boolean))];
    const masteryBoost = priorityTopics.length > 0
      ? Prisma.sql`CASE WHEN lower(coalesce(d."topic", '')) IN (${Prisma.join(priorityTopics)}) THEN 0.12 ELSE 0 END`
      : Prisma.sql`0`;
    const rankBoost = Prisma.sql`
      ${masteryBoost}
      + CASE
          WHEN ${intent.name} IN ('assessment', 'practice') AND d."sourceType" IN ('question', 'markscheme', 'syllabus') THEN 0.25
          WHEN ${intent.name} = 'explanation' AND d."sourceType" IN ('note', 'cloud-note', 'textbook') THEN 0.20
          ELSE 0
        END
    `;
    const rows = await scoreRagMatches(query, {
      userId: options.userId,
      includeCompetition: options.includeCompetition,
      extraFilters: filters,
      rankBoost,
      limit: 60,
    });
    if (rows.length === 0) return { sources: [], context: '', totalFound: 0 };

    const byDocument = new Map<string, IndexedRow>();
    for (const row of rows) if (!byDocument.has(row.documentId)) byDocument.set(row.documentId, row);
    // Drop passages that only share an incidental word with the question.
    const queryTerms = searchTerms(query);
    const ranked = [...byDocument.values()]
      .filter((row) => passageMatchesQuery(`${row.title} ${row.content}`, queryTerms))
      .sort((a, b) => b.rank - a.rank);
    if (ranked.length === 0) return { sources: [], context: '', totalFound: 0 };
    const selected: IndexedRow[] = [];
    const perType = new Map<string, number>();
    for (const row of ranked) {
      const count = perType.get(row.sourceType) ?? 0;
      if (count >= 3) continue;
      selected.push(row);
      perType.set(row.sourceType, count + 1);
      if (selected.length >= options.maxSources) break;
    }

    for (const question of [...selected]) {
      if (question.sourceType !== 'question' || selected.length >= options.maxSources) continue;
      const pairId = metadataValue(question.metadata, 'pairedSourceRecordId');
      if (typeof pairId !== 'string' || selected.some((row) => row.sourceRecordId === pairId)) continue;
      const pairScopes = options.curriculumScopes ?? [];
      if (options.strictCourseScope && pairScopes.length === 0) continue;
      const pair = await prisma.ragDocument.findFirst({
        where: {
          sourceType: 'markscheme',
          sourceRecordId: pairId,
          visibility: 'platform',
          ...(options.strictCourseScope ? {
            OR: pairScopes.map((scope) => ({
              board: { equals: scope.board, mode: 'insensitive' as const },
              qualification: { equals: scope.qualification, mode: 'insensitive' as const },
              level: { contains: scope.level, mode: 'insensitive' as const },
              subjectCode: { equals: scope.subjectCode, mode: 'insensitive' as const },
            })),
          } : {}),
        },
        include: { chunks: { orderBy: { ordinal: 'asc' }, take: 1 } },
      });
      if (pair?.chunks[0]) {
        selected.push({
          documentId: pair.id,
          documentKey: pair.documentKey,
          sourceType: pair.sourceType,
          sourceRecordId: pair.sourceRecordId,
          documentType: pair.documentType,
          title: pair.title,
          route: pair.route,
          content: pair.chunks[0].content,
          metadata: pair.metadata,
          rank: Math.max(0, question.rank - 0.01),
        });
      }
    }

    const maximum = Math.max(...selected.map((row) => row.rank), 1);
    const sources: RAGSource[] = selected.map((row, index) => ({
      type: sourceType(row.sourceType),
      title: row.title,
      content: truncate(row.content, MAX_CHARS_PER_SOURCE),
      url: indexedRoute(row) ?? undefined,
      relevance: Math.max(0.05, Math.min(1, row.rank / maximum)),
      authority: sourceAuthority(row.sourceType),
      sourceRecordId: row.sourceRecordId,
      pairSourceRecordId: typeof metadataValue(row.metadata, 'pairedSourceRecordId') === 'string' ? metadataValue(row.metadata, 'pairedSourceRecordId') as string : undefined,
      citation: `S${index + 1}`,
    }));
    return { sources, context: formatContext(sources), totalFound: rows.length };
  } catch (error) {
    console.warn('Normalized RAG index is unavailable; using legacy retrieval.', error instanceof Error ? error.message : error);
    return { sources: [], context: '', totalFound: 0 };
  }
}

// ---------------------------------------------------------------------------
// Individual source searchers
// ---------------------------------------------------------------------------

async function searchNotes(query: string, userId?: string, courseId?: string, strictCourseScope?: boolean): Promise<RAGSource[]> {
  if (!userId) return [];
  try {
    // Use Postgres ILIKE for simplicity (works without FTS indexes).
    // For larger scale, add a tsvector column + GIN index.
    const terms = searchTerms(query);
    // No subject matter in the query: retrieve nothing rather than let an
    // empty `OR` or a meta word decide what the student sees as evidence.
    if (terms.length === 0) return [];
    const notes = await prisma.note.findMany({
      where: {
        AND: [
          {
            OR: [
              { userId },
              { isPublic: true },
            ],
          },
          ...(strictCourseScope ? [{ OR: [{ courseId }, { courseId: null }] }] : []),
          {
            OR: terms.flatMap((term) => [
              { title: { contains: term, mode: 'insensitive' as const } },
              { content: { contains: term, mode: 'insensitive' as const } },
              { tags: { hasSome: [term] } },
            ]),
          },
        ],
      },
      select: { title: true, content: true, id: true },
      take: 5,
    });

    return notes.map((n) => ({
      type: 'note' as const,
      title: n.title,
      content: truncate(n.content, MAX_CHARS_PER_SOURCE),
      url: `/notes/${n.id}`,
      relevance: 0.7, // ILIKE match — no precise rank, so give a fixed score
    }));
  } catch {
    return [];
  }
}

async function searchCloudDocuments(query: string, userId?: string, strictCourseScope?: boolean): Promise<RAGSource[]> {
  if (!userId) return [];
  if (strictCourseScope) return [];
  try {
    const terms = searchTerms(query);
    // No subject matter in the query: retrieve nothing rather than let an
    // empty `OR` or a meta word decide what the student sees as evidence.
    if (terms.length === 0) return [];
    const documents = await prisma.cloudDocument.findMany({
      where: {
        ownerId: userId,
        deletedAt: null,
        NOT: { clientId: { startsWith: 'page:' } },
        OR: terms.flatMap((term) => [
          { title: { contains: term, mode: 'insensitive' as const } },
          { body: { contains: term, mode: 'insensitive' as const } },
        ]),
      },
      orderBy: { updatedAt: 'desc' },
      take: 4,
    });
    return documents.map((document) => ({
      type: 'note' as const,
      title: document.title,
      content: truncate(document.body, MAX_CHARS_PER_SOURCE),
      url: '/?tab=notes-textbook',
      relevance: 0.72,
    }));
  } catch {
    return [];
  }
}

async function searchQuestions(query: string, subjectCodes?: string[]): Promise<RAGSource[]> {
  try {
    const terms = searchTerms(query);
    // No subject matter in the query: retrieve nothing rather than let an
    // empty `OR` or a meta word decide what the student sees as evidence.
    if (terms.length === 0) return [];
    const where: Record<string, unknown> = {
      docType: 'qp',
      OR: terms.flatMap((term) => [
        { content: { contains: term, mode: 'insensitive' } },
        { topic: { contains: term, mode: 'insensitive' } },
      ]),
    };
    if (subjectCodes) {
      where.paper = { subject: { code: { in: subjectCodes } } };
    }

    const questions = await prisma.pastPaperQuestion.findMany({
      where,
      select: {
        id: true,
        content: true,
        topic: true,
        number: true,
        part: true,
        marks: true,
        paper: {
          select: {
            id: true,
            subject: { select: { name: true, code: true } },
            year: true,
            session: true,
          },
        },
      },
      take: 5,
    });

    /*
     * Cite the paper, not the old question browser.
     *
     * These rows are the legacy text corpus, and their deep link used to be
     * `/?tab=questions-db&qid=`, which opens a browser the platform no longer
     * practises on. The id cannot be repointed at the crop-first bank -- the
     * two are different rows of different tables -- but every paper behind
     * these questions has a file, so the paper itself is a real destination.
     */
    return questions.map((q) => ({
      type: 'question' as const,
      title: `${q.paper.subject.code} Q${q.number}${q.part} (${q.paper.year} ${q.paper.session}) — ${q.topic}`,
      content: truncate(q.content, MAX_CHARS_PER_SOURCE),
      url: `/papers/${q.paper.id}`,
      relevance: 0.6,
    }));
  } catch {
    return [];
  }
}

async function searchMarkschemes(query: string, subjectCodes?: string[]): Promise<RAGSource[]> {
  try {
    const terms = searchTerms(query);
    // No subject matter in the query: retrieve nothing rather than let an
    // empty `OR` or a meta word decide what the student sees as evidence.
    if (terms.length === 0) return [];
    const where: Record<string, unknown> = {
      docType: 'ms',
      OR: terms.map((term) => ({ content: { contains: term, mode: 'insensitive' } })),
    };
    if (subjectCodes) {
      where.paper = { subject: { code: { in: subjectCodes } } };
    }

    const schemes = await prisma.pastPaperQuestion.findMany({
      where,
      select: {
        content: true,
        topic: true,
        number: true,
        paper: {
          select: {
            subject: { select: { name: true, code: true } },
            year: true,
          },
        },
      },
      take: 3,
    });

    return schemes.map((ms) => ({
      type: 'markscheme' as const,
      title: `${ms.paper.subject.code} Mark Scheme Q${ms.number} (${ms.paper.year}) — ${ms.topic}`,
      content: truncate(ms.content, MAX_CHARS_PER_SOURCE),
      relevance: 0.5,
    }));
  } catch {
    return [];
  }
}

async function searchResources(query: string): Promise<RAGSource[]> {
  try {
    const terms = searchTerms(query);
    // No subject matter in the query: retrieve nothing rather than let an
    // empty `OR` or a meta word decide what the student sees as evidence.
    if (terms.length === 0) return [];
    const resources = await prisma.schoolResource.findMany({
      where: {
        OR: terms.flatMap((term) => [
          { title: { contains: term, mode: 'insensitive' as const } },
          { description: { contains: term, mode: 'insensitive' as const } },
          { subject: { contains: term, mode: 'insensitive' as const } },
        ]),
      },
      take: 4,
      orderBy: { createdAt: 'desc' },
    });
    return resources.map((resource) => ({
      type: 'resource' as const,
      title: resource.title,
      content: truncate(resource.description || resource.fileName, MAX_CHARS_PER_SOURCE),
      url: resource.fileUrl,
      relevance: 0.45,
    }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function sanitizeQuery(q: string): string {
  // Remove special chars that could break ILIKE or be SQL-injection vectors.
  // Prisma's parameterized queries handle injection, but wildcards need escaping.
  return q
    .replace(/[%_\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}


function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  // Truncate at a word boundary.
  const cut = s.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return cut.slice(0, lastSpace > 0 ? lastSpace : max) + '…';
}

function formatContext(sources: RAGSource[]): string {
  if (sources.length === 0) return '';
  let total = 0;
  const parts: string[] = [];
  for (const [index, src] of sources.entries()) {
    if (total + src.content.length > MAX_CONTEXT_CHARS) break;
    const label =
      src.type === 'textbook' ? '📖 Textbook' :
      src.type === 'note' ? '📝 Note' :
      src.type === 'question' ? '❓ Past Paper Question' :
      src.type === 'markscheme' ? '✅ Mark Scheme' :
      src.type === 'resource' ? 'Resource' : 'Source';
    parts.push(`--- [S${index + 1}] ${label}: ${src.title} ---\n${src.content}`);
    total += src.content.length;
  }
  return parts.join('\n\n');
}
