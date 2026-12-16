ALTER TABLE "companion_runs" DROP CONSTRAINT "companion_runs_state_check";
ALTER TABLE "companion_runs" ADD CONSTRAINT "companion_runs_state_check"
  CHECK ("state" IN ('accepted', 'executing_tools', 'tool_complete', 'generating', 'validating', 'cancelled', 'completed', 'failed'));
