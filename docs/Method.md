# How a price becomes a question

A report can agree with more than one program. On the tour example, write ticket count as `q`, ticket price as `p` and gross as `q × p`. The venue takes either `0.1 × q × p` or `5 × q`. At `p = 50` both reduce to `5 × q` for every possible ticket count. More rows at the same price cannot settle the dispute. At 160 tickets the fee difference is `16 × (p − 50)`.

If the two hidden policies are equally likely and all observed values coincide, a decision based only on those values has at most a 50% chance of picking the right policy. This statement applies to the paired experiment. Real contracts need not be equally likely or even among the suggested candidates.

## Search

1. **Keep observations separate.** [table.ts](../src/core/table.ts) stores text, numeric values and presentation hints independently. Text like `$50.00` carries precision evidence. Cached numbers have their stored precision. Inference receives the values and labels, with no original formulas or answer locations.
2. **Generate small programs.** [infer.ts](../src/core/infer.ts) searches along rows and columns. It looks back up to 12 fields in the ordinary candidate generator. It uses labels as hints about totals, rates, identifiers and balances. [expressions.ts](../src/core/expressions.ts) defines a closed grammar of products, sums, min/max, averages, rates, differences, changes, simple running balances and some three-argument formulas. [blocks.ts](../src/core/blocks.ts) handles recurring sparse layouts. Generated references point to earlier cells.
3. **Test repeated behavior.** Sampled checks reject weak fits cheaply. Remaining candidates are evaluated at all eligible positions. Ordinary formulas usually need three matches and scale factors need four. Labeled totals have separate rules. Varied observations, amount of evidence, rounding consistency and exceptions affect selection. Small groups have no exception allowance. From five eligible positions the ordinary search permits up to the greater of one or 8% rounded down, subject to other checks.
4. **Resolve overlap conservatively.** Candidate groups are ranked. A cell can have only one owner. Multiple formulas may survive within a group. At most eight choices are shown. A truncated list cannot earn unique support from a later report. Overlapping exception repairs are withheld.
5. **Replay before activating.** [replay.ts](../src/core/replay.ts) propagates bounds over observed alternatives and fixed values. For range operations it evaluates both endpoints. For small expressions it checks corners and guards division. Where floating-point drift could change the starting observations, the engine withholds placements. This is a numeric check on the starting table. It cannot establish general equivalence or correctness.

A single surviving candidate can still need review. An unresolved cell has a displayed observation, and calculations that depend on the open question are marked blocked. There is no trained model and there is no call to a remote language model.

## Find an informative edit

[solve.ts](../src/core/solve.ts) tries the first five matching output cells of an ambiguous group. For each, it traces at most 2,048 ancestors of the competing expressions. It rejects a target if its dependencies cannot be resolved or traversed within the budget. It tests up to 32 editable numeric inputs in the union of those ancestors. A few nearby values are tried for each, with a separate schedule for percentages.

For candidate predictions `y₁ … yₖ`, count the unordered pairs `(i,j)` whose outputs differ beyond the numeric tolerance. Prefer the edit separating the most pairs. Simple trial values and whole numbers break ties. Recalculate the upstream portion in dependency order between trials, then restore the original values. If no separating edit is found the search returns no question. It cannot prove that no such edit exists.

An answer selects a rule only if its value matches one candidate uniquely. In [compare.ts](../src/core/compare.ts) the same input change is applied to each branch. All active downstream results are recomputed, keeping earlier decisions and approved repairs. A divergent total is preferred as the headline. At $75, the fee rises $400 under one interpretation relative to the other. The payout moves in the opposite direction.

## Evidence that can change a decision

- **A contract or an operator.** An operator can explicitly select a rule or leave cells fixed. Excel records the selection as an operator assertion. A choice remains an assertion even after a second report supports it. Each rejected candidate is stored on the Assertions sheet with a local comparison against Live inputs. Comparison workbooks project each alternative through an entire model with shared inputs. These are editable documents. The text log describes the export moment and does not provide tamper protection or an audit of subsequent Excel edits.
- **A later report.** [snapshot.ts](../src/core/snapshot.ts) requires the same rectangle, labels, blank positions and numeric cell types. It evaluates each existing rule on changed examples using observed dependencies, excluding exceptions. Support requires a changed target, exactly one surviving candidate and a complete candidate list. Separately, it replays the current model from changed inputs only. If the input table shifts or a different contract applies, this test can mislead.
- **A discrepancy.** A matching total can corroborate one bad or missing line item. The amount implied by repeated arithmetic and by the sum of other lines must agree. The original stays untouched until a person approves a specific repair. A real exception may be valid.
- **An intact XLSX.** [score.ts](../src/io/score.ts) infers first. A separate parser then checks stored formulas using numeric direct references, all other values held fixed. The result includes a counterexample when possible. This checks local behavior under a finite set of interventions. It can fail equivalent formulas that use different dependencies. Details are in the [evaluation guide](../bench/README.md).

## Optional image input

The browser segments a single straight crop, sends cells to a local Tesseract WebAssembly worker and compares multiple readings. [cross-check.ts](../src/core/cross-check.ts) tests some alternative readings against repeated arithmetic. Review every cell. A flag does not establish an error, and the absence of a flag does not establish correctness. Original readings can appear in Review, while Source contains the values approved by the reviewer. The pixel image itself is not exported.

## Practical limits

One sheet at a time. Files up to 12 MiB. At most 5,000 rows, 256 columns and 150,000 cells. The XLSX reader limits expanded content. An all-branches comparison has an additional size bound. Images require a modern browser with SIMD WebAssembly and are limited to 12 megapixels, 100 rows, 30 columns and 800 cells. Tables with lookups, multiple regions, date semantics, macros, external references or unusual number formats can give poor results. Never feed a financial decision from an unchecked reconstruction.
