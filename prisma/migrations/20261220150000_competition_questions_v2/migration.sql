-- Extend competition_questions to support structured Markdown/LaTeX problems,
-- MCQ choices (AMC 8/10/12), answer keys (AMC letters / AIME 000-999),
-- worked solutions, progressive hints, section/difficulty metadata, numeric year,
-- and student attempt tracking.

ALTER TABLE "competition_questions"
  ADD COLUMN IF NOT EXISTS "bodyMd"           TEXT,
  ADD COLUMN IF NOT EXISTS "choices"          JSONB,
  ADD COLUMN IF NOT EXISTS "answerKey"        TEXT,
  ADD COLUMN IF NOT EXISTS "solutionMd"       TEXT,
  ADD COLUMN IF NOT EXISTS "solutionImageUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "hintMd"           TEXT,
  ADD COLUMN IF NOT EXISTS "section"          TEXT,
  ADD COLUMN IF NOT EXISTS "difficulty"       INTEGER,
  ADD COLUMN IF NOT EXISTS "year"             INTEGER;

CREATE INDEX IF NOT EXISTS "competition_questions_competition_year_idx"
  ON "competition_questions" ("competition", "year");

CREATE INDEX IF NOT EXISTS "competition_questions_competition_paper_idx"
  ON "competition_questions" ("competition", "paper");

-- Backfill numeric 4-digit year on existing STEP rows ("87".."99" -> 1987..1999, "00".."29" -> 2000..2029).
UPDATE "competition_questions"
SET "year" = CASE
  WHEN "yearLabel" ~ '^[0-9]{4}$' THEN "yearLabel"::int
  WHEN "yearLabel" ~ '^[0-9]{2}$' AND "yearLabel"::int >= 80 THEN 1900 + "yearLabel"::int
  WHEN "yearLabel" ~ '^[0-9]{2}$' THEN 2000 + "yearLabel"::int
  ELSE NULL
END
WHERE "year" IS NULL;

CREATE TABLE IF NOT EXISTS "competition_attempts" (
  "id"           SERIAL PRIMARY KEY,
  "userId"       TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "questionId"   INTEGER NOT NULL REFERENCES "competition_questions"("id") ON DELETE CASCADE,
  "userAnswer"   TEXT,
  "isCorrect"    BOOLEAN,
  "timeSpentSec" INTEGER,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "competition_attempts_userId_questionId_idx"
  ON "competition_attempts" ("userId", "questionId");

CREATE INDEX IF NOT EXISTS "competition_attempts_userId_createdAt_idx"
  ON "competition_attempts" ("userId", "createdAt");
