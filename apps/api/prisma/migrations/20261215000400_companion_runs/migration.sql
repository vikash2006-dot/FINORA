CREATE TABLE "companion_runs" (
  "id" UUID PRIMARY KEY,
  "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "query" JSONB NOT NULL,
  "consent_version" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "state" TEXT NOT NULL,
  "evidence" JSONB,
  CONSTRAINT "companion_runs_state_check" CHECK ("state" IN ('accepted', 'tool_complete', 'cancelled', 'completed', 'failed'))
);
CREATE INDEX "companion_runs_expires_at_idx" ON "companion_runs"("expires_at");
