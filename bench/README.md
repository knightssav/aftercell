# Reproduce the claims

These are self-run tests on public and generated inputs. Start by checking the arithmetic of the report with `python3 bench/check.py` from the checkout root. It verifies the source hashes, adds up the individual workbooks, compares two independent scoring paths and checks the published image and answer counts. It needs only Python's standard library. To run the underlying experiments, see below.

## Hidden formulas on public workbooks

[Protocol and sources](PROTOCOL.md) · [Default results](results/test.conservative.json) · [Looser policy](results/test.permissive.json) · [Production reader](results/native.json)

Separate values and answer keys before inference. The engine never sees the keys. A placement passes only if the original is a cached numeric formula, both calculations agree with the saved value, a bounded independent interpreter can check the formulas, at least one edit changes the original, and all tested edits agree. Each direct numeric input is perturbed independently, followed by two joint edits. Other cells stay fixed. The test stops at the first mismatch. A pass cannot establish full equivalence. In particular, formulas summing along different axes can fail despite being equivalent on a fully recalculated workbook.

| Held-out subset | Proposed | Passed | Passed / proposed | Numeric originals | Coverage |
|---|---:|---:|---:|---:|---:|
| Funcalc EUSES | 2,375 | 2,084 | 87.7% | 22,122 | 9.4% |
| SpreadsheetBench Verified | 2,615 | 329 | 12.6% | 3,337 | 9.9% |
| Combined default | 4,990 | 2,413 | 48.4% | 25,459 | 9.5% |
| Combined permissive | 18,792 | 4,145 | 22.1% | 25,459 | 16.3% |

- The split contains 211 held-out workbooks and 351 sheets. Ten sheets were empty and three over limits. One numeric formula was on an excluded sheet. On eligible sheets, 65 workbooks had cached numeric formulas, 24 had proposals and 13 had at least one pass. Missing caches or errors (7,933) and nonnumeric results (2,130) are outside the numeric denominator. See the JSON for exact counters.
- The default policy ran 11,708 edit checks. It left 2,505 cells pending, put 2,364 formulas on stored values, missed 116 edit tests and could not verify 97 other proposals. Unchecked proposals count against the pass share. The permissive comparison relaxes several safeguards at once and placed 9,220 formulas on stored values.
- One 700-row report (`verified/341-40`) accounts for 2,100 stored-value errors. One public orders workbook accounts for 1,500 passes. Cells within a workbook are correlated. These pooled numbers cannot predict performance on the next file.
- The [development split](results/dev.conservative.json) gave 16,407 passes out of 17,039 proposals and 45,054 original numeric formulas. We tuned there. Its results are dominated by a single workbook. The default engine was frozen before the held-out runs. Checksums document the tested code. No third party supervised the split or run.
- The native reader check came later. On the 201 held-out XLSX workbooks, production `scoreWorkbook` and the Python scorer agree per workbook on eight key metrics, including the 329 passes. The native path rejected two oversized files and skipped seven sheets. It supports a bounded subset of shared formulas during grading. It reports import failures differently from the independent extractor.
- The source sets were repurposed for a different task. These are Aftercell protocol results. See the [original citations](PROTOCOL.md) and the pinned download URLs in `prepare.py`.

## A deliberately favorable case and a harder follow-up

[LibreOffice replay](results/calc-replay.json) · [Comparison workbook](results/calc-comparison.json) · [Paired supplement](PAIRS.md) · [Supplement results](results/supplement.json)

We selected the 500-order EUSES case **after scoring**. We materialized the relevant numeric table and reference arithmetic, changed 1,500 quantities, prices and discounts, cleared caches and recalculated in LibreOffice. All 1,500 checked outputs changed and agreed. The comparison exercise separately changes Austin’s price and quantity. It also checks the assertion, rejected formula and difference in an exported workbook.

A second observation may rule out alternatives. On 511 additional initial workbooks, 241 of 818 proposals passed among 52,909 numeric formulas. Only 17 aligned, changed sheets had candidates. A later version uniquely supported four groups containing 30 cells. They all passed, and the groups also agreed on a third version. **No open group was newly resolved.** The source versions were generated for other spreadsheet tasks. These four groups give little evidence about real recurring reports.

## Paired policies and the cost of an incorrect answer

**Scripted correct answers only. Human performance is unknown.** The score of **998 of 1,000 synthetic cases** requires a script with access to the true fee policy, plus fallback. [Generated results](results/synthetic.fresh.json) · [Reversal diagnostic](results/answer-sensitivity.json)

Each of 500 visible tables was paired with two different hidden contracts. The observed numbers agree exactly. A case passes if six outcomes, including the final payout, match after three subsequent input changes.

| Strategy | Passes | Interpretation |
|---|---:|---|
| Pick the first rule | 500 / 1,000 | One policy per identical pair |
| Answer using the hidden policy | 996 / 996 answered | A scripted oracle answered every available question correctly |
| Answer as the opposite policy | 0 / 996 answered | Post-hoc diagnostic. Every reversed answer failed the edit |
| Fallback when no question was found | 2 / 4 | First rule in two unresolved pairs |
| Use a second generated observation | 998 / 1,000 with fallback | Generated by the same hidden program |

The test does not estimate human memory, contract interpretation or error rates. A wrong selection changes five fees in the [two-contract test](../examples/two-contracts.xlsx). The operator assertion and the alternative survive export.

The same generator also tested 400 order tables (2,400 of 2,400 targets), 300 damaged invoices (300 correct suggestions, no silent changes), and negative controls. Automatic activation occurred on 0 of 300 independent random tables, 1 of 300 proportional controls and **300 of 300 historical controls**. Changing inputs while keeping historical results unchanged exposed all 300 in the second-version test.

## Image reading is experimental

| Input | Tables | Numeric cells | First-pass misses | Misses after retries | Missed and unflagged |
|---|---:|---:|---:|---:|---:|
| Development Chromium renders | 9 | 258 | 0 | 0 | 0 |
| Development Calc print renders | 8 | 355 | 22 | 2 | 0 |
| Fresh Calc print renders | 12 | 534 | 48 | 12 | 1 |

These are generated, straight table crops. Fresh renders used new parameters from the same generator. The reader flagged 165 of the 720 total fresh cells, including labels. A flag is a request for review. Suggested or hypothetical corrections receive no credit. There were no phone photos, human correction trials or noisy scans. Font substitution, rasterization and software versions can change the results. The per-image records include labels and synthetic disagreements.

## Run the experiments

All commands run from the project root. Node.js 22.14+ is required. The reference run used Node.js 24.22.1, npm 11.9.0, Python 3.12, Chromium 156, LibreOfficeDev 26.8 alpha, Poppler and FFmpeg 7.1.5 on Linux. For the optional Python checks use a virtual environment. Install a system Chromium named `chromium` or the Chromium build for your Playwright version. Calc must be available as `soffice`.

```sh
npm ci
npm run build
npm test
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install -r bench/requirements.txt
python3 bench/test_score.py
python3 bench/check.py
python3 tests/browser.py
python3 tests/calc.py
```

Download the public research archives only if their terms are appropriate for your use. The scripts verify pinned digests, prepare separate keys and values, and put local outputs in ignored directories. Never commit raw workbooks, extracted inputs or your private test files.

```sh
python3 bench/prepare.py
for split in dev test
do
  for policy in conservative permissive
  do
    node bench/run.mjs "$split" "$policy"
    python3 bench/score.py "$split" "$policy"
    cmp "bench/runs/$split.$policy.json" "bench/results/$split.$policy.json"
  done
done
python3 bench/native.py
python3 bench/calc_replay.py
python3 bench/pairs.py prepare
node bench/pairs.mjs
python3 bench/pairs.py score
```

The following runs do not require public workbook archives. The two seeds are for development and the fresh scripted trial. Read the separate protocol before interpreting results.

```sh
mkdir -p bench/runs
node bench/synthetic.mjs 40807 bench/runs/synthetic.dev.json
node bench/synthetic.mjs 120512 bench/runs/synthetic.fresh.json
node bench/answer-sensitivity.mjs bench/runs/answer-sensitivity.json
python3 bench/screenshots.py
python3 bench/calc_screens.py
python3 bench/calc_screens.py --fresh
for kind in images calc fresh
do
  node bench/ocr.mjs "bench/data/$kind" "bench/runs/$kind.first.json" --first
  node bench/ocr.mjs "bench/data/$kind" "bench/runs/$kind.vote.json"
done
```

To regenerate the silent demo, run `python3 tests/calc.py --frames bench/runs/frames` followed by `python3 tools/demo.py --frames bench/runs/frames --stills bench/runs/stills --out bench/runs/Aftercell-demo.mp4`. Captions and camera movements compress the walkthrough. The opening numbers are from Calc recalculation and the app views are captured from the built offline file.

### Reproduce the launch examples

The site builder uses the same CSV and comparison engine as the app. It checks all 76 prices against closed-form payout equations. The preview renderer reads that price table, verifies each rendered value again and produces a still, a single-play GIF and an optional 15-second vertical clip.

```sh
npm run site
python3 tests/landing.py
python3 tools/showcase.py --out bench/runs/showcase --video bench/runs/Aftercell-Short.mp4
```

The local site shell goes into `.release/`. The full 36-second recording, source archives, Git mirror, package tarball and distribution checksums are separate release assets. The hosted build serves those downloads alongside the shell. The price link copies only an integer for Austin in the demonstration. It has no connection to an imported file.
