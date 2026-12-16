# Statement reconciliation

FINORA uses integer paise to add the statement's credits and subtract its debits from the supplied opening balance. It compares the result with the supplied closing balance and compares intermediate values with any running balances. Invalid rows and inconsistent balances produce a warning. Missing openings or closings prevent a complete statement check.

These calculations use extracted source rows, including rows subsequently rejected. The reviewed ledger effects can differ with exclusions and classifications. The ledger and next-batch projection below provide separate comparisons for the target account. Opening and closing lines serve as statement checkpoints. Ledger openings are created through Accounts.

## Ledger and projected balances

The review compares source openings and closings with the selected account's signed ledger balance immediately before and through the statement period. A projected balance and seven financial deltas cover the next atomic posting batch. The backend simulates the real posting service under a PostgreSQL savepoint and rolls all preview writes back. Linked, excluded and skipped rows contribute no new entries. The web confirmation sends a token derived from the review revision and projected results. The server reruns the preview under the owner lock and rejects a stale projection.

The statement checkpoints are kept even if the reviewer corrects a calendar date, amount or direction. A difference may indicate opening balance history, existing activity, unposted batches, or differences between reviewed and source amounts.
