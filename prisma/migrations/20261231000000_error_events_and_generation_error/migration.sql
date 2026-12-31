-- Both are in schema.prisma but no earlier migration creates them.
-- IF NOT EXISTS: a database that already has them must apply this cleanly.
ALTER TABLE "mock_exams" ADD COLUMN IF NOT EXISTS "generationError" TEXT;

CREATE TABLE IF NOT EXISTS "error_events" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fingerprint" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "stack" TEXT,
    "digest" TEXT,
    "path" TEXT,
    "method" TEXT,
    "routePath" TEXT,
    "routeType" TEXT,
    "source" TEXT NOT NULL DEFAULT 'request',

    CONSTRAINT "error_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "error_events_createdAt_idx" ON "error_events"("createdAt");
CREATE INDEX IF NOT EXISTS "error_events_fingerprint_idx" ON "error_events"("fingerprint");

-- Lets a submission claim a mock exam before grading it.
ALTER TABLE "mock_exams" ADD COLUMN IF NOT EXISTS "gradingStartedAt" TIMESTAMP(3);
