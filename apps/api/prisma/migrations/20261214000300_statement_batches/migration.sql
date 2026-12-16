ALTER TABLE "statement_imports" DROP CONSTRAINT "statement_state_check";
ALTER TABLE "statement_imports" ADD CONSTRAINT "statement_state_check"
  CHECK ("state" IN ('uploaded','processing','failed','needs_mapping','review','posting','posted','reversed','cancelled'));
