-- Phase 7: FINORA Pulse, recurring payments, insights and financial reports.
-- Derived intelligence records only: nothing here creates journals, entries
-- or balances. Every table is owner-scoped through composite (user_id, id)
-- keys and cascades from users for account deletion.
BEGIN;

-- Per-owner intelligence settings (privacy, thresholds, schedules).
CREATE TABLE "intelligence_preferences" (
  "user_id" UUID PRIMARY KEY,
  "pulse_history" BOOLEAN NOT NULL DEFAULT true,
  "pulse_in_companion" BOOLEAN NOT NULL DEFAULT true,
  "no_debt_confirmed_at" TIMESTAMPTZ(3),
  "insight_kinds" TEXT[] NOT NULL DEFAULT ARRAY['spending','savings','budget','goal','recurring','wellness','data_quality'],
  "insight_min_amount" DECIMAL(16, 2) NOT NULL DEFAULT 500 CHECK ("insight_min_amount" >= 0),
  "insight_min_percent" INTEGER NOT NULL DEFAULT 25 CHECK ("insight_min_percent" BETWEEN 1 AND 1000),
  "insight_retention_days" INTEGER NOT NULL DEFAULT 180 CHECK ("insight_retention_days" BETWEEN 7 AND 730),
  "report_history" BOOLEAN NOT NULL DEFAULT true,
  "report_retention_days" INTEGER NOT NULL DEFAULT 365 CHECK ("report_retention_days" BETWEEN 7 AND 1825),
  "ai_explanations" BOOLEAN NOT NULL DEFAULT false,
  "weekly_reports" BOOLEAN NOT NULL DEFAULT false,
  "monthly_reports" BOOLEAN NOT NULL DEFAULT false,
  "next_weekly_at" TIMESTAMPTZ(3),
  "next_monthly_at" TIMESTAMPTZ(3),
  "revision" INTEGER NOT NULL DEFAULT 1 CHECK ("revision" > 0),
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "intelligence_preferences_kinds_check" CHECK (
    "insight_kinds" <@ ARRAY['spending','savings','budget','goal','recurring','wellness','data_quality']
  ),
  CONSTRAINT "intelligence_preferences_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "intelligence_preferences_next_weekly_at_idx" ON "intelligence_preferences"("next_weekly_at") WHERE "weekly_reports";
CREATE INDEX "intelligence_preferences_next_monthly_at_idx" ON "intelligence_preferences"("next_monthly_at") WHERE "monthly_reports";

-- FINORA Pulse snapshots. One per owner, assessment end date, methodology and
-- financial revision, so refreshing an unchanged state is idempotent.
CREATE TABLE "wellness_assessments" (
  "id" UUID PRIMARY KEY,
  "user_id" UUID NOT NULL,
  "period_from" DATE NOT NULL,
  "period_to" DATE NOT NULL CHECK ("period_to" >= "period_from"),
  "methodology" TEXT NOT NULL,
  "status" TEXT NOT NULL CHECK ("status" IN ('complete', 'provisional', 'insufficient')),
  "score" DECIMAL(12, 8) CHECK ("score" BETWEEN 0 AND 100),
  "coverage" INTEGER NOT NULL CHECK ("coverage" BETWEEN 0 AND 100),
  "financial_revision" TEXT NOT NULL,
  "outdated_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "wellness_assessments_score_status_check" CHECK (("status" = 'insufficient') = ("score" IS NULL)),
  CONSTRAINT "wellness_assessments_user_id_id_key" UNIQUE ("user_id", "id"),
  CONSTRAINT "wellness_assessments_snapshot_key" UNIQUE ("user_id", "period_to", "methodology", "financial_revision"),
  CONSTRAINT "wellness_assessments_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "wellness_assessments_user_id_created_at_idx" ON "wellness_assessments"("user_id", "created_at");

CREATE TABLE "wellness_components" (
  "user_id" UUID NOT NULL,
  "assessment_id" UUID NOT NULL,
  "component" TEXT NOT NULL CHECK ("component" IN ('savings', 'debt', 'emergency', 'spending', 'goals')),
  "score" DECIMAL(12, 8) CHECK ("score" BETWEEN 0 AND 100),
  "weight" INTEGER NOT NULL CHECK ("weight" BETWEEN 0 AND 100),
  "status" TEXT NOT NULL CHECK ("status" IN ('available', 'provisional', 'unavailable')),
  "metrics" JSONB NOT NULL DEFAULT '[]',
  "method" TEXT NOT NULL,
  "limitations" TEXT NOT NULL DEFAULT '',
  CONSTRAINT "wellness_components_pkey" PRIMARY KEY ("assessment_id", "component"),
  CONSTRAINT "wellness_components_score_status_check" CHECK (("status" = 'unavailable') = ("score" IS NULL)),
  CONSTRAINT "wellness_components_assessment_fkey"
    FOREIGN KEY ("user_id", "assessment_id") REFERENCES "wellness_assessments"("user_id", "id")
      ON DELETE CASCADE ON UPDATE CASCADE
);

-- Recurring payments: detected candidates, user-confirmed and manual records.
CREATE TABLE "recurring_payments" (
  "id" UUID PRIMARY KEY,
  "user_id" UUID NOT NULL,
  "merchant_key" TEXT NOT NULL CHECK (char_length("merchant_key") BETWEEN 1 AND 120),
  "display_name" TEXT NOT NULL CHECK (char_length("display_name") BETWEEN 1 AND 80),
  "classification" TEXT NOT NULL CHECK ("classification" IN (
    'digital_subscription', 'entertainment_subscription', 'software_subscription', 'membership', 'utility',
    'rent', 'insurance', 'loan_repayment', 'recurring_transfer', 'other_expense', 'unknown')),
  "flow" TEXT NOT NULL DEFAULT 'expense' CHECK ("flow" IN ('expense', 'transfer', 'repayment')),
  "source" TEXT NOT NULL CHECK ("source" IN ('detected', 'manual')),
  "status" TEXT NOT NULL CHECK ("status" IN ('detected', 'needs_review', 'confirmed', 'dismissed', 'paused', 'cancelled', 'archived')),
  "interval" TEXT NOT NULL CHECK ("interval" IN ('weekly', 'biweekly', 'monthly', 'quarterly', 'semiannual', 'annual', 'custom')),
  "interval_days" INTEGER CHECK ("interval_days" BETWEEN 1 AND 400),
  "amount" DECIMAL(16, 2) NOT NULL CHECK ("amount" > 0),
  "amount_kind" TEXT NOT NULL DEFAULT 'fixed' CHECK ("amount_kind" IN ('fixed', 'variable')),
  "currency" TEXT NOT NULL DEFAULT 'INR' CHECK ("currency" = 'INR'),
  "category_id" UUID,
  "month_end" BOOLEAN NOT NULL DEFAULT false,
  "last_observed" DATE,
  "next_estimate" DATE,
  "schedule_source" TEXT NOT NULL DEFAULT 'detected' CHECK ("schedule_source" IN ('detected', 'user')),
  "occurrence_count" INTEGER NOT NULL DEFAULT 0 CHECK ("occurrence_count" >= 0),
  "confidence" INTEGER CHECK ("confidence" BETWEEN 0 AND 100),
  "confidence_detail" JSONB NOT NULL DEFAULT '{}',
  "methodology" TEXT NOT NULL,
  "evidence_signature" TEXT,
  "confirmed_at" TIMESTAMPTZ(3),
  "revision" INTEGER NOT NULL DEFAULT 1 CHECK ("revision" > 0),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "recurring_payments_custom_check" CHECK (("interval" = 'custom') = ("interval_days" IS NOT NULL)),
  CONSTRAINT "recurring_payments_user_id_id_key" UNIQUE ("user_id", "id"),
  CONSTRAINT "recurring_payments_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "recurring_payments_category_fkey"
    FOREIGN KEY ("user_id", "category_id") REFERENCES "transaction_categories"("user_id", "id")
      ON DELETE SET NULL ("category_id") ON UPDATE CASCADE
);
-- One detected record per merchant and flow; decisions on it persist across scans.
CREATE UNIQUE INDEX "recurring_payments_detected_key" ON "recurring_payments"("user_id", "merchant_key", "flow") WHERE "source" = 'detected';
CREATE INDEX "recurring_payments_user_id_status_idx" ON "recurring_payments"("user_id", "status");

CREATE TABLE "recurring_payment_occurrences" (
  "user_id" UUID NOT NULL,
  "recurring_id" UUID NOT NULL,
  "journal_id" UUID NOT NULL,
  "amount" DECIMAL(16, 2) NOT NULL,
  "observed_on" DATE NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'detected' CHECK ("source" IN ('detected', 'user')),
  CONSTRAINT "recurring_payment_occurrences_pkey" PRIMARY KEY ("recurring_id", "journal_id"),
  -- A posted payment belongs to at most one recurring record.
  CONSTRAINT "recurring_payment_occurrences_journal_key" UNIQUE ("user_id", "journal_id"),
  CONSTRAINT "recurring_payment_occurrences_recurring_fkey"
    FOREIGN KEY ("user_id", "recurring_id") REFERENCES "recurring_payments"("user_id", "id")
      ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "recurring_payment_occurrences_journal_fkey"
    FOREIGN KEY ("user_id", "journal_id") REFERENCES "journal_transactions"("user_id", "id")
      ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "recurring_payment_events" (
  "id" UUID PRIMARY KEY,
  "user_id" UUID NOT NULL,
  "recurring_id" UUID NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('detected', 'reconsidered', 'confirmed', 'edited', 'dismissed', 'paused', 'resumed', 'cancelled', 'archived', 'created')),
  "previous" JSONB,
  "next" JSONB,
  "revision" INTEGER NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "recurring_payment_events_recurring_fkey"
    FOREIGN KEY ("user_id", "recurring_id") REFERENCES "recurring_payments"("user_id", "id")
      ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "recurring_payment_events_user_id_recurring_id_idx" ON "recurring_payment_events"("user_id", "recurring_id", "created_at");

-- Deterministic insights, deduplicated per owner by a stable key.
CREATE TABLE "financial_insights" (
  "id" UUID PRIMARY KEY,
  "user_id" UUID NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('spending', 'savings', 'budget', 'goal', 'recurring', 'wellness', 'data_quality')),
  "rule" TEXT NOT NULL,
  "rule_version" INTEGER NOT NULL CHECK ("rule_version" > 0),
  "period_from" DATE NOT NULL,
  "period_to" DATE NOT NULL,
  "priority" TEXT NOT NULL CHECK ("priority" IN ('informational', 'positive', 'attention', 'important')),
  "title" TEXT NOT NULL CHECK (char_length("title") BETWEEN 1 AND 160),
  "body" TEXT NOT NULL CHECK (char_length("body") BETWEEN 1 AND 600),
  "evidence" JSONB NOT NULL,
  "action" JSONB,
  "financial_revision" TEXT NOT NULL,
  "dedupe_key" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'unread' CHECK ("state" IN ('unread', 'read', 'dismissed', 'resolved', 'superseded', 'expired')),
  "read_at" TIMESTAMPTZ(3),
  "dismissed_at" TIMESTAMPTZ(3),
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "financial_insights_user_id_id_key" UNIQUE ("user_id", "id"),
  CONSTRAINT "financial_insights_dedupe_key" UNIQUE ("user_id", "dedupe_key"),
  CONSTRAINT "financial_insights_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "financial_insights_user_id_state_idx" ON "financial_insights"("user_id", "state", "created_at");
CREATE INDEX "financial_insights_expires_at_idx" ON "financial_insights"("expires_at");

-- Financial report snapshots. A refresh after a financial change creates a
-- new snapshot; the earlier one is kept and marked outdated.
CREATE TABLE "financial_reports" (
  "id" UUID PRIMARY KEY,
  "user_id" UUID NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('weekly', 'monthly', 'month_to_date', 'custom')),
  "period_from" DATE NOT NULL,
  "period_to" DATE NOT NULL CHECK ("period_to" >= "period_from"),
  "partial" BOOLEAN NOT NULL DEFAULT false,
  "financial_revision" TEXT NOT NULL,
  "schema_version" INTEGER NOT NULL DEFAULT 1,
  "status" TEXT NOT NULL DEFAULT 'ready' CHECK ("status" IN ('ready', 'outdated')),
  "source" TEXT NOT NULL CHECK ("source" IN ('manual', 'scheduled')),
  "sections" JSONB NOT NULL,
  "methodology" JSONB NOT NULL,
  "coverage" JSONB NOT NULL,
  "explanation" JSONB,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "financial_reports_user_id_id_key" UNIQUE ("user_id", "id"),
  CONSTRAINT "financial_reports_snapshot_key" UNIQUE ("user_id", "kind", "period_from", "period_to", "financial_revision"),
  CONSTRAINT "financial_reports_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- At most one scheduled report per owner, kind and period.
CREATE UNIQUE INDEX "financial_reports_scheduled_key" ON "financial_reports"("user_id", "kind", "period_from") WHERE "source" = 'scheduled';
CREATE INDEX "financial_reports_user_id_created_at_idx" ON "financial_reports"("user_id", "created_at");
CREATE INDEX "financial_reports_expires_at_idx" ON "financial_reports"("expires_at");

-- Deletion hardening: the deleted identity's subject hash blocks a request
-- authenticated just before deletion from re-provisioning the account.
ALTER TABLE "account_deletion_requests" ADD COLUMN "subject_hash" TEXT;
CREATE UNIQUE INDEX "account_deletion_requests_subject_hash_key" ON "account_deletion_requests"("subject_hash");

COMMIT;
