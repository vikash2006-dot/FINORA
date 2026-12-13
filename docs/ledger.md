# Ledger

Assets and expenses have debit-normal balances. Liabilities, income and equity have credit-normal balances. Every financial amount is a positive INR decimal at rest, with the entry direction indicating its sign.

| Event             | Debit                                     | Credit                    |
| ----------------- | ----------------------------------------- | ------------------------- |
| Opening asset     | Recorded asset                            | Opening equity            |
| Opening liability | Opening equity                            | Recorded liability        |
| Income            | Asset                                     | Income category           |
| Expense           | Expense category                          | Asset or credit card      |
| Transfer          | Destination asset                         | Source asset              |
| Card repayment    | Card liability                            | Paying asset              |
| Loan disbursement | Receiving asset                           | Loan liability            |
| Loan repayment    | Loan liability and recorded interest/fees | Paying asset              |
| Linked refund     | Receiving asset or original credit card   | Original expense category |

Account balance adjustments post the difference to equity. Posted journals and entries are immutable. A correction posts an equal and opposite journal effective on the original date and a new replacement in one transaction. A void posts only the reversal. Active linked refunds prevent correction or void of their source. Voiding a refund frees its allocation. Backdated loan principal changes cannot leave a negative end-of-day principal.

The API serializes finance work with the existing PostgreSQL user row lock. Idempotency receipts use a non-null composite key of account owner, operation and request key. Monetary values are canonicalized before hashing. An identical retry returns the initial result and a changed payload receives a conflict. A failed transaction leaves neither financial records nor an idempotency receipt.

Composite foreign keys constrain entry owner and currency across journal and account. Deferred database verification requires sealed, balanced journals involving at least two accounts. Database triggers prevent additions or changes after sealing and validate reversal offsets. Journal removal depends on the owning user having been removed by the account deletion cascade. Balances have no mutable cache. Reconciliation recomputes balances from posted entries. Posting classifications, refund ceilings and loan chronology are enforced by the application inside the owner lock.
