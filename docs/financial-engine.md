# Financial engine

Phase 2 extends the authenticated NestJS account flow. The finance controller validates requests, the posting service converts them into ledger entries, and the reporting service uses PostgreSQL aggregates and exact integer minor units. The protected web workspace uses those same APIs for accounts, transactions, liabilities, and analytics. The synthetic demo loads independent application fixtures.

FINORA tracks manually recorded INR values. Cash, savings, current and digital wallets count toward consolidated cash flow. Deposits, investments and other assets contribute to net worth using recorded values. Credit cards and loans are liability accounts. An existing liability's opening balance posts against equity. A new disbursement credits the loan and debits the receiving asset.

Available record types include income, purchases, transfers, card repayments, disbursements, itemised loan repayments, refunds, opening balances, balance adjustments and reversals. System and custom categories map to internal ledger accounts. Explicit categories take precedence over suggestions. User rules match normalized merchant substrings in descending priority and fall back to deterministic suggestions or an Other category.

FastAPI contains a read-only future adapter protocol. It cannot retrieve ledger data. The adapter would need to validate identity and consent independently and delegate calculations to NestJS.
