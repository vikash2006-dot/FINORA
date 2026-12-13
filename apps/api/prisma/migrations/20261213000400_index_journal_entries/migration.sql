-- The balance trigger addresses entries by journal UUID without an owner prefix.
CREATE INDEX "ledger_entries_journal_id_idx" ON "ledger_entries"("journal_id");
