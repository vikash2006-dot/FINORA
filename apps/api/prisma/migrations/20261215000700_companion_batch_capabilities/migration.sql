ALTER TABLE "companion_runs" ADD COLUMN "parent_id" UUID;
CREATE INDEX "companion_runs_parent_id_idx" ON "companion_runs"("parent_id");
