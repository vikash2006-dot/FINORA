ALTER TABLE "consent_history" DROP CONSTRAINT "known_consent_type";
ALTER TABLE "consent_history" ADD CONSTRAINT "known_consent_type" CHECK (
  "type" IN ('ai_processing', 'analytics', 'email_notifications', 'personalised_insights',
             'companion_enabled', 'companion_financial_context', 'companion_history',
             'companion_external_education', 'companion_local_model', 'companion_local_reasoning')
);
