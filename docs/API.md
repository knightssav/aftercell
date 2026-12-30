# Aftercell 0.1 · CLI and library

The package is ESM for Node.js 22.14 or newer. It includes the spreadsheet engine, workbook I/O, TypeScript declarations and CLI. The image reader is in the separate offline HTML build. No remote inference, API credentials or server process are required.

Run `npm ci && npm run build` in the source directory. Use `node dist/cli.js` there. To use an unpacked project as a dependency, run `npm install /path/to/aftercell-0.1.0.tgz` in your own package. The installed executable is `aftercell`. You can also import the dependency-free numeric layer from `aftercell/core`.

## A complete run

Run from the checkout root. For an installed copy, replace `./dist/index.js` with `aftercell` and point the reader at your local files.

```js
import { readFileSync, writeFileSync } from 'node:fs'
import {
  address, answer, checkSnapshot, compare, infer, parseDelimited, probe,
  scoreWorkbook, simulate, writeComparison, writeWorkbook
} from './dist/index.js'

const grid = file => parseDelimited(readFileSync(file, 'utf8'))
const plan = infer(grid('examples/box-office.csv'))
const state = simulate(plan)
const [fee] = state.pending
const question = probe(plan, fee)
if (!question) throw Error('No separating edit found')

const a1 = id => address(id, plan.table.width)
console.log(a1(question.input), question.after, a1(question.target), question.outputs)
// C2 60 E2 [960, 800]

const outcome = compare(plan, fee, question, {}, 75)
console.log(outcome.highlight.values, outcome.highlight.spread) // [38600, 39000] 400
writeFileSync('both.xlsx', writeComparison(plan, fee), { flag: 'wx' })

const next = grid('examples/box-office-next.csv')
const report = checkSnapshot(plan, next)
console.log(report.groups.find(g => g.id === fee.id).status) // supported

// Suppose the operator asserts a $960 venue fee at the proposed $60 price.
const pick = answer(question, 960)
if (pick === undefined) throw Error('No unique candidate')
const decisions = { choices: { [fee.id]: pick }, edits: { C2: 60 } }
const bytes = writeWorkbook(plan, decisions, { against: next })
writeFileSync('chosen.xlsx', bytes, { flag: 'wx' })

// Contract B uses a flat fee. The asserted percentage fails on five edits.
const original = readFileSync('examples/two-contracts.xlsx')
console.log(scoreWorkbook(original, 1, decisions).counts.edit_miss) // 5
```

Only use these IDs for this example. They describe the detected groups in a particular table and can change if the table or algorithm changes.

## Calling the CLI

```sh
node dist/cli.js inspect examples/box-office.csv --json
node dist/cli.js compare examples/box-office.csv --group col-E-2 --value 75 --out both-at-75.xlsx
node dist/cli.js verify examples/box-office.csv --against examples/box-office-next.csv --choose col-E-2=1
node dist/cli.js build examples/box-office.csv --answer col-E-2=960 --set C2=60 --out ticket.xlsx
node dist/cli.js build examples/missing-value.csv --repair D5 --out invoice.xlsx
node dist/cli.js score examples/two-contracts.xlsx --sheet 2 --choose col-E-2=1
node dist/cli.js score examples/two-contracts.xlsx --sheet 2 --counts-only
```

| Command | Behavior |
|---|---|
| `inspect` | Lists rules, group IDs, proposed questions, choices and exceptions. Accepts decisions for a dry run. |
| `compare` | Varies one input across a group’s alternatives. The default value is the suggested edit. `--value` sets its starting value. Use `--out` to save a side-by-side workbook. It starts from the initial table. Use the app or JS API to supply other decisions. |
| `verify` | Tests the fitted model against `--against SECOND`. Compares each rule using observed dependencies, then replays the active model on changed inputs. No changes are adopted silently. |
| `build` | Writes a new XLSX. Resolve pending questions individually or use `--keep-others` to freeze the remaining groups. |
| `score` | Infers from one saved XLSX sheet, then grades the active cells against stored formulas. `--counts-only` produces an aggregate report. `--json` includes sensitive details. Treat both output and error logs as local. |

Input can be UTF-8 CSV, TSV, TXT, an XLSX workbook, or `-` for delimited stdin. `--sheet N` is one-based for XLSX. `verify` uses the same sheet index on both XLSX files. Output paths must be distinct from the input. Existing files require `--force`. Errors exit nonzero. A completed assessment with misses is still a successful operation.

- `--choose ID=1` selects the first listed rule. `--choose ID=values` keeps that family fixed.
- `--answer ID=960` chooses the **unique** matching output at the proposed input. It does not edit the input. `--set C2=60` performs the edit. Values for `--answer` are tied to the question shown by `inspect`, independently of a preview with `compare --value`.
- `--repair D5` activates a suggested exception repair and a corroborating sum if available. Use after reviewing the source. `--set` only applies to `inspect` and `build`.
- `--json` enables machine-readable output for each command. Use only the counts mode for a private field report.

## Types and invariants

`Grid` is a rectangular or ragged array of rows containing strings, finite numbers or null. A1 addresses are strings. Inside the plan, cell IDs are row-major integers. `address(id,width)` and `indexOfCell('C2',width,height)` convert between them. The JS API uses **zero-based** sheet and rule indices. CLI --sheet and --choose start at one.

| Call | Returns |
|---|---|
| `parseDelimited(text, delimiter?)` | Grid of strings. The parser handles quoting and common separators. |
| `readWorkbook(bytes, sheetIndex=0)` | `grid`, `sheetNames`, `sheetIndex` and counts of cached, missing and error results. It reads stored values only. |
| `infer(grid, options?)` | A plan with a numeric table, rule families and withheld count. The default axis is both. Permissive policy is for experiments. |
| `simulate(plan, decisions?)` | Current values, active formulas, pending families and sets for changed, blocked, erroneous and repaired cells. Check these before relying on a result. |
| `probe(plan, family, decisions?)` | A separating edit and candidate outputs or `null`. `answer(question, number)` returns an index or `undefined`. Zero is a valid choice. |
| `compare(plan, family, question, decisions?, value?)` | Outputs by cell and branch, plus errors, unresolved count and an optional highlighted difference. Unchanged rows can be omitted. |
| `checkSnapshot(plan, grid, decisions?)` | Group verdicts, example disagreements and a replay summary. Misaligned tables throw. |
| `scoreWorkbook(bytes, sheetIndex=0, decisions?)` | Counts plus local details and counterexamples. The score excludes hypothetical input edits. |
| `writeWorkbook(plan, decisions?, notes?)` | New XLSX bytes. Pending choices or undefined results prevent the export. |
| `writeComparison(plan, family, decisions?, value?, notes?)` | XLSX bytes with shared inputs and separate branches. Requires a separating question and resolution of other groups. |

Pass a family from the current plan. Recompute questions after changes. Decisions accept `choices` (ID to index or `'values'`), `edits` (A1 to finite number), `repair` and `keep` (lists of A1 exception addresses). Notes may include `against`, the second grid, and `readings`, the initial image readings. The second grid is used for a check summary. It is not copied into the workbook.

## Counts

A `score` receipt carries `schema: "aftercell/score/1"`, `mode` and `counts`. `original` counts cached numeric formulas. `attempts` counts active placements. `passed`, `on_constant`, `edit_miss`, `cache_mismatch`, `unverified` and `uninformative` partition attempts. `checks` counts edits evaluated. Missing results, nonnumeric results and pending cells are separate. A reached calculation budget sets `budgetExceeded`. Never treat the absence of numeric originals as a measured success rate.

The browser's **Source → First-pass counts** discards model decisions and edits. For inputs without a formula key, `aftercell/observations/1` only records proposals, pending cells, questions, exceptions and withheld formulas. See [the protocol](Field-test.md).
