-- Months after end_month have no budget period (archive, or a one-time month).
-- Overall alert thresholds are versioned with the rest of the configuration.
BEGIN;
ALTER TABLE "budget_plans" ADD COLUMN "end_month" DATE
  CHECK ("end_month" IS NULL OR extract(day FROM "end_month") = 1);
ALTER TABLE "budget_plans" ADD CONSTRAINT "budget_plans_end_after_start"
  CHECK ("end_month" IS NULL OR "end_month" >= "start_month");
ALTER TABLE "budget_revisions" ADD COLUMN "overall_thresholds" INTEGER[] NOT NULL DEFAULT ARRAY[50, 80, 100];
ALTER TABLE "budget_revisions" ADD CONSTRAINT "budget_revisions_thresholds_check"
  CHECK (cardinality("overall_thresholds") <= 5 AND 1 <= ALL("overall_thresholds") AND 200 >= ALL("overall_thresholds"));
COMMIT;
