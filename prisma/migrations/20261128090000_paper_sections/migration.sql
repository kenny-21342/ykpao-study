-- Which printed section of its paper a question sits in ("A", "B", ...), read from
-- the section headings in the PDF by scripts/read_paper_rules.py. NULL when the
-- paper has no sections or the question could not be placed.
ALTER TABLE "bank_questions" ADD COLUMN "section" TEXT;

-- A generated paper's sections and their answer rules, copied from the real
-- paper's cover: [{"title": "Section B", "instruction": "Answer two questions.",
-- "answer": 2 | "all", "marks": 30}]. NULL for papers built before this existed,
-- which are one compulsory section.
ALTER TABLE "mock_exams" ADD COLUMN "sections" JSONB;
