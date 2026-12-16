BEGIN;
ALTER TABLE "consent_history" DROP CONSTRAINT "known_consent_type";
ALTER TABLE "consent_history" ADD CONSTRAINT "known_consent_type" CHECK (
  "type" IN ('ai_processing', 'analytics', 'email_notifications', 'personalised_insights',
             'companion_enabled', 'companion_financial_context', 'companion_history')
);

CREATE TABLE "companion_conversations" (
  "id" UUID PRIMARY KEY, "user_id" UUID NOT NULL, "title" TEXT NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL, "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "companion_conversations_user_id_id_key" UNIQUE ("user_id", "id"),
  CONSTRAINT "companion_conversations_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "companion_conversations_user_id_updated_at_idx" ON "companion_conversations"("user_id","updated_at");
CREATE INDEX "companion_conversations_expires_at_idx" ON "companion_conversations"("expires_at");
CREATE TABLE "companion_turns" (
  "id" UUID PRIMARY KEY, "user_id" UUID NOT NULL, "conversation_id" UUID NOT NULL,
  "request_key" UUID NOT NULL, "intent" TEXT NOT NULL, "period" TEXT NOT NULL,
  "result" JSONB NOT NULL, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "companion_turns_user_id_request_key_key" UNIQUE ("user_id", "request_key"),
  CONSTRAINT "companion_turns_user_id_conversation_id_fkey"
    FOREIGN KEY ("user_id","conversation_id") REFERENCES "companion_conversations"("user_id","id")
      ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "companion_turns_user_id_conversation_id_created_at_idx" ON "companion_turns"("user_id","conversation_id","created_at");
COMMIT;
