-- CreateEnum
CREATE TYPE "LedgerClass" AS ENUM ('asset', 'liability', 'income', 'expense', 'equity');

-- CreateEnum
CREATE TYPE "LedgerDirection" AS ENUM ('debit', 'credit');

-- CreateTable
CREATE TABLE "ledger_accounts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "classification" "LedgerClass" NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "institution" TEXT,
    "description" TEXT,
    "colour" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "available_from" DATE,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ledger_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transaction_categories" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "ledger_account_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "normalized_name" TEXT NOT NULL,
    "classification" "LedgerClass" NOT NULL,
    "system" BOOLEAN NOT NULL DEFAULT false,
    "colour" TEXT,
    "icon" TEXT,
    "archived_at" TIMESTAMPTZ(3),

    CONSTRAINT "transaction_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categorisation_rules" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "merchant_pattern" TEXT NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "categorisation_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_transactions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "effective_date" DATE NOT NULL,
    "category_id" UUID,
    "merchant" TEXT,
    "description" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "source" TEXT NOT NULL DEFAULT 'manual',
    "original_id" UUID,
    "reversal_of_id" UUID,
    "replacement_of_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sealed" BOOLEAN NOT NULL DEFAULT false,
    "counterpart_id" UUID,

    CONSTRAINT "journal_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "journal_id" UUID NOT NULL,
    "ledger_account_id" UUID NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "direction" "LedgerDirection" NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_operations" (
    "user_id" UUID NOT NULL,
    "operation" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "financial_operations_pkey" PRIMARY KEY ("user_id","operation","key")
);

-- CreateIndex
CREATE INDEX "ledger_accounts_user_id_classification_archived_at_idx" ON "ledger_accounts"("user_id", "classification", "archived_at");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_user_id_id_key" ON "ledger_accounts"("user_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_user_id_id_currency_key" ON "ledger_accounts"("user_id", "id", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "transaction_categories_user_id_id_key" ON "transaction_categories"("user_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "transaction_categories_user_id_classification_normalized_na_key" ON "transaction_categories"("user_id", "classification", "normalized_name");

-- CreateIndex
CREATE INDEX "categorisation_rules_user_id_enabled_priority_idx" ON "categorisation_rules"("user_id", "enabled", "priority");

-- CreateIndex
CREATE INDEX "journal_transactions_user_id_effective_date_id_idx" ON "journal_transactions"("user_id", "effective_date", "id");

-- CreateIndex
CREATE INDEX "journal_transactions_user_id_original_id_idx" ON "journal_transactions"("user_id", "original_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_transactions_user_id_id_key" ON "journal_transactions"("user_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_transactions_user_id_id_currency_key" ON "journal_transactions"("user_id", "id", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "journal_transactions_user_id_reversal_of_id_key" ON "journal_transactions"("user_id", "reversal_of_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_transactions_user_id_replacement_of_id_key" ON "journal_transactions"("user_id", "replacement_of_id");

-- CreateIndex
CREATE INDEX "ledger_entries_user_id_journal_id_idx" ON "ledger_entries"("user_id", "journal_id");

-- CreateIndex
CREATE INDEX "ledger_entries_user_id_ledger_account_id_idx" ON "ledger_entries"("user_id", "ledger_account_id");

-- AddForeignKey
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_categories" ADD CONSTRAINT "transaction_categories_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_categories" ADD CONSTRAINT "transaction_categories_user_id_ledger_account_id_fkey" FOREIGN KEY ("user_id", "ledger_account_id") REFERENCES "ledger_accounts"("user_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categorisation_rules" ADD CONSTRAINT "categorisation_rules_user_id_category_id_fkey" FOREIGN KEY ("user_id", "category_id") REFERENCES "transaction_categories"("user_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_transactions" ADD CONSTRAINT "journal_transactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_transactions" ADD CONSTRAINT "journal_transactions_user_id_category_id_fkey" FOREIGN KEY ("user_id", "category_id") REFERENCES "transaction_categories"("user_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_transactions" ADD CONSTRAINT "journal_transactions_user_id_original_id_fkey" FOREIGN KEY ("user_id", "original_id") REFERENCES "journal_transactions"("user_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_transactions" ADD CONSTRAINT "journal_transactions_user_id_reversal_of_id_fkey" FOREIGN KEY ("user_id", "reversal_of_id") REFERENCES "journal_transactions"("user_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_transactions" ADD CONSTRAINT "journal_transactions_user_id_replacement_of_id_fkey" FOREIGN KEY ("user_id", "replacement_of_id") REFERENCES "journal_transactions"("user_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_transactions" ADD CONSTRAINT "journal_transactions_user_id_counterpart_id_currency_fkey" FOREIGN KEY ("user_id", "counterpart_id", "currency") REFERENCES "ledger_accounts"("user_id", "id", "currency") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_user_id_journal_id_currency_fkey" FOREIGN KEY ("user_id", "journal_id", "currency") REFERENCES "journal_transactions"("user_id", "id", "currency") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_user_id_ledger_account_id_currency_fkey" FOREIGN KEY ("user_id", "ledger_account_id", "currency") REFERENCES "ledger_accounts"("user_id", "id", "currency") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_operations" ADD CONSTRAINT "financial_operations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_amount_positive" CHECK (amount > 0 AND currency = 'INR');
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_account_inr" CHECK (currency = 'INR');
ALTER TABLE "journal_transactions" ADD CONSTRAINT "journal_inr" CHECK (currency = 'INR');
ALTER TABLE "journal_transactions" ADD CONSTRAINT "journal_reversal_kind" CHECK ((kind = 'reversal') = (reversal_of_id IS NOT NULL) AND reversal_of_id IS DISTINCT FROM id AND replacement_of_id IS DISTINCT FROM id AND original_id IS DISTINCT FROM id);
ALTER TABLE "transaction_categories" ADD CONSTRAINT "category_class" CHECK (classification IN ('income','expense'));

CREATE FUNCTION protect_finance_journal() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM users WHERE id = OLD.user_id) THEN
      RAISE EXCEPTION 'Posted journals can only be removed through account deletion';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.sealed OR NOT NEW.sealed OR (to_jsonb(OLD) - 'sealed') <> (to_jsonb(NEW) - 'sealed') THEN
    RAISE EXCEPTION 'Financial journals are immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER finance_journal_immutable BEFORE UPDATE OR DELETE ON journal_transactions FOR EACH ROW EXECUTE FUNCTION protect_finance_journal();

CREATE FUNCTION protect_finance_entry() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Posted ledger entries are immutable';
  ELSIF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM journal_transactions WHERE id = OLD.journal_id) THEN
      RAISE EXCEPTION 'Posted ledger entries are immutable';
    END IF;
    RETURN OLD;
  END IF;
  IF (SELECT sealed FROM journal_transactions WHERE id = NEW.journal_id FOR UPDATE) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Entries require an unsealed journal';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER finance_entry_immutable BEFORE INSERT OR UPDATE OR DELETE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION protect_finance_entry();

CREATE FUNCTION verify_finance_journal() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  current_journal journal_transactions%ROWTYPE;
  account_count integer;
  net numeric;
BEGIN
  SELECT * INTO current_journal FROM journal_transactions WHERE id = NEW.id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT count(DISTINCT ledger_account_id), coalesce(sum(CASE direction WHEN 'debit' THEN amount ELSE -amount END),0)
    INTO account_count, net FROM ledger_entries WHERE journal_id = NEW.id;
  IF NOT current_journal.sealed OR account_count < 2 OR net <> 0 THEN
    RAISE EXCEPTION 'Unbalanced or incomplete financial journal';
  END IF;
  IF current_journal.reversal_of_id IS NOT NULL AND (
    EXISTS (SELECT 1 FROM journal_transactions WHERE id = current_journal.reversal_of_id AND (kind = 'reversal' OR effective_date <> current_journal.effective_date))
    OR EXISTS (
      SELECT ledger_account_id FROM ledger_entries
      WHERE journal_id IN (current_journal.id, current_journal.reversal_of_id)
      GROUP BY ledger_account_id
      HAVING sum(CASE direction WHEN 'debit' THEN amount ELSE -amount END) <> 0
    )
  ) THEN RAISE EXCEPTION 'Invalid financial reversal'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER finance_journal_balanced AFTER INSERT ON journal_transactions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION verify_finance_journal();
