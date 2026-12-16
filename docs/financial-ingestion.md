# Financial statement imports

Open **Statement imports** from the dashboard or from Transactions. Choose an active account, upload a CSV or PDF of up to 2 MiB, and supply a column mapping or PDF password if prompted. Compare the statement totals, open the relevant rows, and set each decision to approved or rejected. Ordinary rows can be approved together on a review page. Transfers, card repayments, loans, refunds and ambiguous matches need individual review. Give a transfer its other account, a refund its original transaction, and a loan repayment its principal, interest and optional fees.

The confirmation form requires explicit permission. A mismatch or unavailable source reconciliation requires a second acknowledgement. A document can stage up to 1,000 rows. Approvals above the batch size are posted in separately confirmed atomic batches with visible progress and recovery. History records the batch, its row decisions and links to ledger transactions. An explicit reversal creates compensating ledger entries through the financial engine.

- [Formats and parsing](statement-formats.md)
- [Parser architecture](parser-architecture.md)
- [Duplicate detection](duplicate-detection.md)
- [Statement reconciliation](statement-reconciliation.md)
- [Security](import-security.md)
- [Retention](document-retention.md)
- [Recovery](import-recovery.md)
- [Benchmarks](import-benchmarks.md)
- [Phase 4 report](phase-4-report.md)
