# Privacy and data lifecycle

FINORA stores the account email, display name, adult age range, occupation, selected currency and timezone, financial familiarity, optional financial estimates, objectives and preferences. Supabase manages authentication credentials and verification. Phase 1 collects no bank credentials, card credentials or exact birth dates.

AI processing, product analytics, email notifications and personalised insights start disabled. Each grant or revocation creates a versioned history entry if the value changes. The current service records choices for future integrations. Required transactional authentication emails are separate from the optional email notification preference.

The export includes the signed-in account's email, application profile, estimates, objectives, preferences, onboarding state and consent history. It is served without caching. Synthetic sample values are generated in application code and excluded from personal data exports.

Deletion requires password reauthentication and the phrase `DELETE`. FINORA marks the account pending and blocks its normal data requests while the provider identity is removed. FINORA then transactionally deletes account-owned records and unlinks the minimal deletion receipt. The API retries interrupted requests. Operators must monitor persistent failures and reconcile any requests that remain pending before claiming complete removal. Local volumes persist when stopped. Backup expiry and anonymised receipt retention require a production policy.

Phase 2 adds manually recorded account and liability metadata, financial events, ledger entries, categories and merchant rules to the signed-in user's export. Deletion cascades through those financial records, retry receipts and linked audits. The main deletion flow retains only the unlinkable receipt after successful provider and application cleanup.
