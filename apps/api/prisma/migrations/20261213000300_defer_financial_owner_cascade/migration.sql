-- Owner deletion cascades through several dependent tables in one statement.
-- Check the cross-references after all branches of the cascade complete.
ALTER TABLE "ledger_entries"
  ALTER CONSTRAINT "ledger_entries_user_id_ledger_account_id_currency_fkey" DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE "journal_transactions"
  ALTER CONSTRAINT "journal_transactions_user_id_category_id_fkey" DEFERRABLE INITIALLY DEFERRED,
  ALTER CONSTRAINT "journal_transactions_user_id_original_id_fkey" DEFERRABLE INITIALLY DEFERRED,
  ALTER CONSTRAINT "journal_transactions_user_id_reversal_of_id_fkey" DEFERRABLE INITIALLY DEFERRED,
  ALTER CONSTRAINT "journal_transactions_user_id_replacement_of_id_fkey" DEFERRABLE INITIALLY DEFERRED,
  ALTER CONSTRAINT "journal_transactions_user_id_counterpart_id_currency_fkey" DEFERRABLE INITIALLY DEFERRED;
