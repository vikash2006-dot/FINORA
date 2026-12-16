-- CreateTable
CREATE TABLE "statement_imports" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'uploaded',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "document" BYTEA,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "failure" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "statement_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "statement_rows" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "import_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "reference" TEXT,
    "payload" JSONB NOT NULL,
    "decision" TEXT NOT NULL DEFAULT 'pending',
    "journal_id" UUID,
    "duplicate_override" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "statement_rows_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "statement_imports_user_id_created_at_idx" ON "statement_imports"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "statement_imports_expires_at_idx" ON "statement_imports"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "statement_imports_user_id_id_key" ON "statement_imports"("user_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "statement_imports_user_id_account_id_fingerprint_key" ON "statement_imports"("user_id", "account_id", "fingerprint");

-- CreateIndex
CREATE UNIQUE INDEX "statement_rows_journal_id_key" ON "statement_rows"("journal_id");

-- CreateIndex
CREATE INDEX "statement_rows_user_id_fingerprint_idx" ON "statement_rows"("user_id", "fingerprint");

-- CreateIndex
CREATE INDEX "statement_rows_user_id_reference_idx" ON "statement_rows"("user_id", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "statement_rows_import_id_position_key" ON "statement_rows"("import_id", "position");

-- AddForeignKey
ALTER TABLE "statement_imports" ADD CONSTRAINT "statement_imports_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "statement_rows" ADD CONSTRAINT "statement_rows_user_id_import_id_fkey" FOREIGN KEY ("user_id", "import_id") REFERENCES "statement_imports"("user_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "statement_rows" ADD CONSTRAINT "statement_rows_owned_journal"
  FOREIGN KEY ("user_id", "journal_id") REFERENCES "journal_transactions"("user_id", "id")
  DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE "statement_imports" ADD CONSTRAINT "statement_format_check" CHECK ("format" IN ('csv','pdf'));
ALTER TABLE "statement_imports" ADD CONSTRAINT "statement_state_check" CHECK ("state" IN ('uploaded','processing','failed','needs_mapping','review','posted','reversed','cancelled'));
ALTER TABLE "statement_rows" ADD CONSTRAINT "statement_decision_check" CHECK ("decision" IN ('pending','approved','rejected'));
