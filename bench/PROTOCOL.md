# Erase the formulas, then change the inputs

The question is whether a *static* table can be turned into a useful model. Replaying the same numbers is necessary and insufficient. Every constant can do that.

## Sources fixed before tuning

- [Funcalc-compatible EUSES variant](https://github.com/popular-parallel-programming/funcalc-euses/tree/307f9a00a419049aa2502d9832d717c04ffa0c1d), 22 XML workbooks. This small selection is not the full EUSES corpus. Credit Marc Fisher II and Gregg Rothermel, *The EUSES Spreadsheet Corpus*, 2005. [Original data](https://zenodo.org/record/581673). The variant is CC BY 4.0.
- [SpreadsheetBench Verified 400](https://github.com/RUCKBReasoning/SpreadsheetBench/tree/49b73a94775fb489063f60ca1865e3a650079a79/data). Use the 400 initial workbooks, one per task, including sheets without formulas. This repurposes the data for a different task. These scores are not SpreadsheetBench scores.

Assign all sheets of a workbook to the same split. For EUSES, take SHA-256 of the filename with extension, UTF-8. For SpreadsheetBench use the task directory ID. First byte under 128 goes to development. The other workbooks are held out for the frozen engine. Inspected repository structure, sizes, presence of cached answers, and split membership before development. No workbook is used to train weights. This is a self-run test on public data, not a blind external evaluation.

## Input contract

Extract a rectangle of displayed cell contents per sheet. Use cached numeric values at full precision whenever present, dropping formula text, styles, metadata, colors and sheet names. Keep string labels. Do not provide any original formula locations to the engine. Do not recalculate source workbooks or execute their code. Report unusable, empty or oversized sheets. Retain zero-result formulas and count unsupported cached numeric formulas in the recall denominator.

## Scoring

1. Count each cell that gets an automatically activated formula, before any human selection or repair. Ambiguous groups and mismatched examples left as values do not count as attempts.
2. Count how many proposed cells really contained formulas. Also report the number of proposals placed on constants. These are errors even if the relationship looks natural.
3. Independently interpret the original formula using a limited arithmetic and range grammar. Check the original cached result and the proposed result. Perturb direct numeric references independently with the rest fixed, then together. Require agreement on the edits. Count unverifiable proposals against this score, including unsupported original functions or missing source data. Show the supported subset separately.
4. Report both the fraction of all proposals passing the edit test and the fraction of all original numeric formulas recovered. Preserve per-workbook counts. Do not infer accuracy on a general population of spreadsheets from this convenience sample.

The tests evaluate local direct dependencies. Algebraically interchangeable totals built along a different axis can fail this criterion. A finite set of interventions cannot prove that two programs are identical.

## Other checks

Keep generated examples and OCR tests separate from external workbook scores. Compare against a simple formula finder without conservative activation. Check exported files with an independent spreadsheet application. Publish unsuccessful outcomes along with the successful ones.

## Image study

Use nine Chromium table screenshots from the included examples and eight Calc print renders as development cases. Evaluate the frozen image reader on twelve new Calc renders, generated with seed 20261230 and the FRESH parameter list. The additional cases use the same underlying table generator with new amounts and render settings. Count numeric misses at the expected cell position against the original numeric values. Compare the first reading with the retry vote. Missing rows or failures count as misses. Report grid dimensions, mismatches in all text including punctuation, warnings and manually reviewable suggestions separately. Never give the reader credit for a hypothetical human correction. These generated images do not measure performance on photographs or arbitrary screen crops.

## Paired synthetic challenge

Development seed 40807. After freezing the engine and generator use seed 120512 for a fresh run with the same construction. For each of 500 generated observations, generate two latent fee programs with different responses to a price edit. Assert identical input data. Check six outputs, including the ultimate total, after changing three inputs. Evaluate the first displayed rule, the rule selected with one correct synthetic answer, and the selections supported by a second generated snapshot. The scripted answer is an oracle, so this experiment says nothing about how often a person can supply it. Fall back to the first rule on unresolved choices in these three experimental strategies. Report cases in which the question was unavailable. Include a separate test with 400 order tables in two orientations, damaged invoices and three negative controls. The historical control stipulates that a perfect product is a stored value. After changing only an input in a second version it should stay fixed.

The same engine and two policies are used for the external workbooks. The permissive variant relaxes thresholds and ambiguity handling together. It is a comparison with a looser version of this algorithm. All thresholds and the two benchmarks were developed in-house. Checksums of the evaluated source and scoring scripts accompany the results.
