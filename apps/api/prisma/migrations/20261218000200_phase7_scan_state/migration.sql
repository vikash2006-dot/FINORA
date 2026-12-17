-- Phase 7: last financial revision processed by recurring detection and
-- insight generation, so unchanged ledgers are not rescanned.
ALTER TABLE "intelligence_preferences" ADD COLUMN "scan_state" JSONB NOT NULL DEFAULT '{}';
