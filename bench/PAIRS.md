# Does another version help?

This is an exploratory supplement designed **after** the two-corpus evaluation. The inference and snapshot code remains frozen at the checksums in [engine.sha256](results/engine.sha256).

Use the other tasks in [SpreadsheetBench v0.1](https://github.com/RUCKBReasoning/SpreadsheetBench/tree/49b73a94775fb489063f60ca1865e3a650079a79/data) with all IDs from the 400 verified tasks excluded, irrespective of split. Source variations are problem instances from a spreadsheet manipulation benchmark. They are an imperfect proxy for successive observations of related numbers. They were created to test procedural solutions. Relations need not be stable and text may differ.

1. Use only the initial worksheet files. Exclude task IDs shared with Verified. Also exclude an entire remaining task if its first input has a non-empty sheet with an identical full grid to a prepared Verified sheet. Do not access the reference tasks or expected outputs.
2. Use the same value extraction, numeric limits and sheet order as the two-corpus study. Fit only on version 1. Test every automatic formula using the independent edit scorer and the hidden formulas of version 1, exactly as in the main evaluation. Preserve original errors and abstentions.
3. Where present, use version 2 to check that same fitted model without changing its candidates. Require identical sheet dimensions, labels, blanks and positions as in the app. Count how many sheets are compatible and how many actually change numeric cells.
4. Retain only rules uniquely supported by changed results in version 2. Report the edit-test results for these formula placements on version 1. Report the same placements without the support requirement on all compatible pairs. Separate any selected alternatives that were originally pending.
5. If present and compatible, use version 3 as an additional observation. Check those supported rules against its changed examples. Report counts, including when no eligible cases remain. Never treat an absence of changes as a successful test.

If comparability is rare, the appropriate conclusion is that more usable pairs are needed. A restrictive filter can improve apparent precision while reducing useful coverage. Do not combine this study with the held-out workbook scores.
