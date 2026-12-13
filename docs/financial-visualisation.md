# Financial visualisation

Portfolio, income, expenses, cash flow and activity are drawn from the existing finance report and transaction APIs. The selected report end sets the as-of date for asset, liability and net worth totals. Monthly income and net expenses use grouped bars, and daily net worth uses a linear area. Category spending uses signed horizontal bars because refunds can produce negative net amounts.

The chart legend and series controls identify each series. Tooltips and the expandable chart data table show exact INR strings. A chart may round a plotting coordinate when a value exceeds JavaScript's exact numeric range. Authoritative figures, tabular amounts and ledger operations retain their existing decimal precision. Missing periods display an empty state or the values supplied by the finance API. Comparisons use the previous full calendar month identified in the interface and show unavailable when the API cannot calculate a percentage.

The demo uses clearly labelled synthetic fixtures. Credit and investment balances shown in the authenticated workspace come from manually recorded values.
