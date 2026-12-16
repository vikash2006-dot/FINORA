-- Phase 6: budgets and financial goals. Planning records only: nothing here
-- creates journals, entries or balances. Every table is owner-scoped through a
-- composite (user_id, id) key and cascades from users for account deletion.
BEGIN;

CREATE TABLE "budget_plans" (
  "id" UUID PRIMARY KEY,
  "user_id" UUID NOT NULL,
  "name" TEXT NOT NULL CHECK (char_length("name") BETWEEN 1 AND 80),
  "currency" TEXT NOT NULL DEFAULT 'INR' CHECK ("currency" = 'INR'),
  "recurrence" TEXT NOT NULL CHECK ("recurrence" IN ('monthly', 'once')),
  "start_month" DATE NOT NULL CHECK (extract(day FROM "start_month") = 1),
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'paused', 'archived')),
  "revision" INTEGER NOT NULL DEFAULT 1 CHECK ("revision" > 0),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "budget_plans_user_id_id_key" UNIQUE ("user_id", "id"),
  CONSTRAINT "budget_plans_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "budget_plans_user_id_status_idx" ON "budget_plans"("user_id", "status");

-- One configuration version per edit. A month uses the latest revision whose
-- effective month is on or before it, so earlier months keep their limits.
CREATE TABLE "budget_revisions" (
  "id" UUID PRIMARY KEY,
  "user_id" UUID NOT NULL,
  "plan_id" UUID NOT NULL,
  "revision" INTEGER NOT NULL CHECK ("revision" > 0),
  "effective_month" DATE NOT NULL CHECK (extract(day FROM "effective_month") = 1),
  "overall_limit" DECIMAL(16, 2) NOT NULL CHECK ("overall_limit" >= 0),
  "allow_overallocation" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "budget_revisions_user_id_id_key" UNIQUE ("user_id", "id"),
  CONSTRAINT "budget_revisions_plan_id_revision_key" UNIQUE ("plan_id", "revision"),
  CONSTRAINT "budget_revisions_plan_fkey"
    FOREIGN KEY ("user_id", "plan_id") REFERENCES "budget_plans"("user_id", "id")
      ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "budget_revisions_user_id_plan_id_effective_month_idx"
  ON "budget_revisions"("user_id", "plan_id", "effective_month");

CREATE TABLE "budget_revision_limits" (
  "user_id" UUID NOT NULL,
  "revision_id" UUID NOT NULL,
  "category_id" UUID NOT NULL,
  "limit_amount" DECIMAL(16, 2) NOT NULL CHECK ("limit_amount" >= 0),
  "rollover" TEXT NOT NULL DEFAULT 'none' CHECK ("rollover" IN ('none', 'positive', 'signed')),
  "thresholds" INTEGER[] NOT NULL DEFAULT ARRAY[50, 80, 100],
  CONSTRAINT "budget_revision_limits_pkey" PRIMARY KEY ("revision_id", "category_id"),
  CONSTRAINT "budget_revision_limits_thresholds_check"
    CHECK (cardinality("thresholds") <= 5 AND 1 <= ALL("thresholds") AND 200 >= ALL("thresholds")),
  CONSTRAINT "budget_revision_limits_revision_fkey"
    FOREIGN KEY ("user_id", "revision_id") REFERENCES "budget_revisions"("user_id", "id")
      ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "budget_revision_limits_category_fkey"
    FOREIGN KEY ("user_id", "category_id") REFERENCES "transaction_categories"("user_id", "id")
      ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "budget_revision_limits_user_id_category_id_idx"
  ON "budget_revision_limits"("user_id", "category_id");

-- One alert per plan, month, scope, kind and threshold (dedupe_key).
CREATE TABLE "budget_alerts" (
  "id" UUID PRIMARY KEY,
  "user_id" UUID NOT NULL,
  "plan_id" UUID NOT NULL,
  "month" DATE NOT NULL CHECK (extract(day FROM "month") = 1),
  "category_id" UUID,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('threshold', 'over', 'projected')),
  "threshold" INTEGER,
  "dedupe_key" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "read_at" TIMESTAMPTZ(3),
  "dismissed_at" TIMESTAMPTZ(3),
  CONSTRAINT "budget_alerts_user_id_id_key" UNIQUE ("user_id", "id"),
  CONSTRAINT "budget_alerts_user_id_dedupe_key_key" UNIQUE ("user_id", "dedupe_key"),
  CONSTRAINT "budget_alerts_plan_fkey"
    FOREIGN KEY ("user_id", "plan_id") REFERENCES "budget_plans"("user_id", "id")
      ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "budget_alerts_category_fkey"
    FOREIGN KEY ("user_id", "category_id") REFERENCES "transaction_categories"("user_id", "id")
      ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "budget_alerts_user_id_created_at_idx" ON "budget_alerts"("user_id", "created_at");

CREATE TABLE "goals" (
  "id" UUID PRIMARY KEY,
  "user_id" UUID NOT NULL,
  "name" TEXT NOT NULL CHECK (char_length("name") BETWEEN 1 AND 80),
  "category" TEXT NOT NULL CHECK ("category" IN ('emergency', 'electronics', 'education', 'travel',
    'vehicle', 'home', 'family', 'savings', 'custom')),
  "target_amount" DECIMAL(16, 2) NOT NULL CHECK ("target_amount" > 0),
  "currency" TEXT NOT NULL DEFAULT 'INR' CHECK ("currency" = 'INR'),
  "target_date" DATE,
  "priority" TEXT NOT NULL DEFAULT 'medium' CHECK ("priority" IN ('high', 'medium', 'low')),
  "status" TEXT NOT NULL DEFAULT 'active'
    CHECK ("status" IN ('active', 'paused', 'completed', 'archived', 'cancelled')),
  "monthly_contribution" DECIMAL(16, 2) CHECK ("monthly_contribution" >= 0),
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "plan" JSONB NOT NULL DEFAULT '{}',
  "revision" INTEGER NOT NULL DEFAULT 1 CHECK ("revision" > 0),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "goals_user_id_id_key" UNIQUE ("user_id", "id"),
  CONSTRAINT "goals_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "goals_user_id_status_idx" ON "goals"("user_id", "status");
-- One open emergency fund per owner, so emergency savings are never counted twice.
CREATE UNIQUE INDEX "goals_one_open_emergency_fund"
  ON "goals"("user_id") WHERE "category" = 'emergency' AND "status" NOT IN ('archived', 'cancelled');

CREATE TABLE "goal_allocation_events" (
  "id" UUID PRIMARY KEY,
  "user_id" UUID NOT NULL,
  "goal_id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('allocate', 'release')),
  "amount" DECIMAL(16, 2) NOT NULL CHECK ("amount" > 0),
  "linked_journal_id" UUID,
  "note" TEXT CHECK (char_length("note") <= 200),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "goal_allocation_events_user_id_id_key" UNIQUE ("user_id", "id"),
  CONSTRAINT "goal_allocation_events_goal_fkey"
    FOREIGN KEY ("user_id", "goal_id") REFERENCES "goals"("user_id", "id")
      ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "goal_allocation_events_account_fkey"
    FOREIGN KEY ("user_id", "account_id") REFERENCES "ledger_accounts"("user_id", "id")
      ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "goal_allocation_events_journal_fkey"
    FOREIGN KEY ("user_id", "linked_journal_id") REFERENCES "journal_transactions"("user_id", "id")
      ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "goal_allocation_events_user_id_account_id_idx" ON "goal_allocation_events"("user_id", "account_id");
CREATE INDEX "goal_allocation_events_user_id_goal_id_created_at_idx"
  ON "goal_allocation_events"("user_id", "goal_id", "created_at");

CREATE TABLE "goal_milestones" (
  "user_id" UUID NOT NULL,
  "goal_id" UUID NOT NULL,
  "threshold" INTEGER NOT NULL CHECK ("threshold" IN (25, 50, 75, 100)),
  "achieved_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "goal_milestones_pkey" PRIMARY KEY ("goal_id", "threshold"),
  CONSTRAINT "goal_milestones_goal_fkey"
    FOREIGN KEY ("user_id", "goal_id") REFERENCES "goals"("user_id", "id")
      ON DELETE CASCADE ON UPDATE CASCADE
);

COMMIT;
