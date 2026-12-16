ALTER TABLE "statement_rows" ADD COLUMN "linked_journal_id" UUID;
ALTER TABLE "statement_rows" ADD CONSTRAINT "statement_rows_owned_link"
  FOREIGN KEY ("user_id", "linked_journal_id") REFERENCES "journal_transactions"("user_id", "id")
  DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "statement_rows" DROP CONSTRAINT "statement_decision_check";
ALTER TABLE "statement_rows" ADD CONSTRAINT "statement_decision_check"
  CHECK ("decision" IN ('pending','approved','rejected','linked','duplicate'));
CREATE INDEX "statement_rows_user_id_linked_journal_id_idx" ON "statement_rows"("user_id", "linked_journal_id");
