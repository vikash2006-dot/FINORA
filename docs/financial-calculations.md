# Financial calculations

API amounts are two-place decimal strings in INR. Authoritative arithmetic uses integer minor units and PostgreSQL numeric aggregates. The chart renderer uses floating point for plotting coordinates. Percentages are rounded to two places with ties away from zero. Average daily spending uses whole paise, truncated toward zero.

- Assets and liabilities are separately summed using their normal balance signs. Signed card credits decrease total liabilities.
- Net worth equals assets minus liabilities and includes archived accounts. Investment balances reflect manual records.
- Recognized income and net expenses come from their classified entries. Refund credits reduce expenses in the refund period. A reversal offsets the corresponding journal on its original effective date.
- Savings equals recognized income minus net expenses. The savings rate is unavailable when income is zero or negative.
- Cash inflows and outflows are grouped by journal across cash-like accounts before their signs are separated. Transfers inside that account set cancel, and transfers into or out of the set change recorded cash. Opening balances and adjustments are excluded from cash activity.
- Credit utilization is the signed card balance divided by the user-entered credit limit. A zero or absent limit yields unavailable utilization.

Dates are inclusive calendar dates. Current periods use the profile timezone. The report end determines balance totals, while the selected interval determines income and expenses. Month, week and day buckets include zeros. Reports have a maximum inclusive range of 366 days. The portfolio balance and recognized surplus can diverge because a purchase on credit or loan disbursement is handled according to its ledger classification.
