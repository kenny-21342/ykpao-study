-- Study guides per syllabus topic (drafted, then reviewed before students see them).
CREATE TABLE "study_guides" (
    "id" SERIAL NOT NULL,
    "subjectCode" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "hlOnly" BOOLEAN NOT NULL DEFAULT false,
    "bodyMd" TEXT NOT NULL,
    "questionIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "status" TEXT NOT NULL DEFAULT 'draft',
    "model" TEXT,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "study_guides_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "study_guides_subjectCode_topic_key" ON "study_guides"("subjectCode", "topic");
CREATE INDEX "study_guides_status_idx" ON "study_guides"("status");
