ALTER TABLE "companion_turns"
  ADD COLUMN "canonical_query" JSONB,
  ADD COLUMN "parent_turn_id" UUID;
