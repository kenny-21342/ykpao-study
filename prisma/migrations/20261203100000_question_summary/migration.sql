-- One-line, AI-written summary of a question, shown in the Practice list
-- before the question is opened. Null until scripts/summarize-questions.ts
-- has reached the row.
ALTER TABLE "bank_questions" ADD COLUMN "summary" TEXT;
