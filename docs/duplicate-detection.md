# Duplicate detection and linking

FINORA fingerprints document bytes per owner and account. Exact file re-uploads return the current record, with retries available for failed, cancelled or unmapped uploads. A reversed import remains visible in history.

Review looks for an earlier fingerprint in the same file, an overlapping posted statement fingerprint or reference, and live ledger entries on the selected account. Ledger retrieval is bounded by account, INR, direction, exact amount and a date window of two days by default. It compares normalised merchant and description tokens. Existing transfer and repayment journals can also match their other account's statement entry. The same amount and date alone are a possible candidate. Match scores are heuristics. Repeated legitimate transactions can be approved with an explicit override.

Linking requires review and confirmation. FINORA validates owner, account, amount, direction, currency, date range and live journal status. A linked statement row adds provenance with zero ledger impact. An import reversal reverses journals created by the import and preserves any manually recorded or previously imported linked journals. The transaction detail API returns supporting statement provenance. The review UI currently presents the highest-ranked candidate rather than a ranked candidate list.
