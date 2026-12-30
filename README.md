# Aftercell

**Two formulas fit every row of a $35,000 tour settlement. One ticket price change puts them $400 apart.**

[Download Compare.xlsx](https://aftercell-xlsx.vercel.app/Compare.xlsx) · [Move the price](https://aftercell-xlsx.vercel.app/#price=75) · [Open the app](https://aftercell-xlsx.vercel.app/app/) · [Run offline](https://aftercell-xlsx.vercel.app/Aftercell.html) · [Watch 36 seconds](https://aftercell-xlsx.vercel.app/Aftercell-demo.mp4)

Aftercell finds competing formulas in a table of numbers, picks an edit that makes them disagree and exports both models to Excel. It runs locally in your browser.

<a href="https://aftercell-xlsx.vercel.app/#price=75">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/Payouts.png">
    <img src="docs/Payouts.gif" width="960" alt="Raising Austin’s ticket price from $50 to $75 separates the tour payouts. A 10% fee leaves $38,600 and a flat fee of $5 per ticket leaves $39,000.">
  </picture>
</a>

In the [five-city example](examples/box-office.csv), every ticket sold for $50. Austin sold 160 tickets and paid **$800** in venue fees. Was the fee 10% of sales or $5 per ticket? Both explain every row.

Open [the comparison workbook](examples/compare.xlsx) and change **B3** from **50 to 75**. Before signing the next quote, ask the promoter whether Austin owes **$1,200 or $800** at the new price.

| Austin price | Tour payout at 10% of sales | Tour payout at $5 per ticket | Difference |
|---:|---:|---:|---:|
| $50 | $35,000 | $35,000 | $0 |
| $60 | $36,440 | $36,600 | $160 |
| $75 | $38,600 | $39,000 | $400 |

The workbook uses ordinary spreadsheet formulas. Open it in Excel or LibreOffice. No macros, account or API key.

Built by [Nick Savage](https://github.com/knightssav) at [Savage AI Studios](https://savageaistudios.com/). For help with a recurring quote or settlement, describe the fee rule and the decision. Keep client files private.

Teaching or sharing the example? Get the [one-page guide](docs/The-400-Question.pdf) or [videos and media kit](https://aftercell-xlsx.vercel.app/press/).

## Find the question in your own numbers

Start with a static quote or settlement. Open [Aftercell](https://aftercell-xlsx.vercel.app/app/), paste the cells or bring a CSV, TSV or XLSX. The built-in [tour example](examples/box-office.csv) starts from exact values. For a fully local copy, download **Aftercell.html** and open it in a modern browser. It contains the fonts, calculation engine and optional image reader.

1. **Compare outcomes.** The app finds an edit that separates the rules. At $60, Austin’s fee becomes $960 or stays at $800. Move the slider. **Export comparison** keeps the competing models in one file with shared inputs.
2. **Look for independent evidence.** Use **Verify** and try the [next report](examples/box-office-next.csv). Those observations support the percentage fee among the tested options. Check the contract. You can leave a group fixed or apply a rule.
3. **Carry the decision with the file.** In the [single-model export](examples/recovered.xlsx), **Live** calculates and **Source** preserves approved values. **Review** records every proposed formula. If you choose one, **Assertions** labels it **Operator assertion** and carries the other candidate formulas forward. Both values recalculate on the same local inputs. For full downstream comparisons use the comparison workbook.

![Comparing the same input under two fee policies, including downstream totals](docs/Comparison.png)

### Build from source

Clone the current source, or download the [0.1.0 source ZIP](https://aftercell-xlsx.vercel.app/Aftercell-source.zip) or [Git bundle](https://aftercell-xlsx.vercel.app/Aftercell.bundle). With the bundle on disk, replace the clone command below with `git clone Aftercell.bundle aftercell`.

Use Node.js 22.14 or newer and npm. Dependency installation needs access to the npm registry. The resulting HTML runs offline.

```sh
git clone https://github.com/knightssav/aftercell.git
cd aftercell
npm ci
npm run build
npm test
```

Open `.web/index.html` or copy it anywhere as `Aftercell.html`. If local HTML is restricted, use an approved web host. For development on your own machine you can serve just the build directory with `python3 -m http.server 8000 --bind 127.0.0.1 --directory .web`. Open [localhost](http://127.0.0.1:8000) in a browser.

## Try to prove the model wrong

Pick a trusted XLSX file **with** formulas, recalculate and save it, then import one worksheet. The inference engine receives the saved values alone. Choose **Test recovery** to read the original formulas as an answer key. An independent arithmetic interpreter tries edits to individual references and combinations of references. Open a failed proposal to see where the two disagree. **Save counts only** omits cell contents, formulas, sheet names and filenames.

Try [Two contracts.xlsx](examples/two-contracts.xlsx) from the example menu. All three sheets display exactly the same table.

| Sheet | Automatic results | After choosing 10% | After choosing $5 each |
|---|---:|---:|---:|
| Contract A | 15 pass, 5 pending | 20 pass | 15 pass, 5 fail |
| Contract B | 15 pass, 5 pending | 15 pass, 5 fail | 20 pass |
| History | 15 on fixed values | 20 on fixed values | 20 on fixed values |

The third sheet is a trap. A stored number can follow a perfect pattern. A snapshot alone cannot tell you that a posted amount should stay fixed. Review each group under **Rules**, consult the owner or use a second observation. The recovery test checks local behavior under specific edits. It cannot establish intent.

<details>
<summary>See a counterexample in the app</summary>

![Testing the percentage rule against Contract B exposes five disagreements](docs/Recovery-test.png)

The test changes direct dependencies while holding the rest of the sheet fixed. It can produce fractional test quantities or break correlations that a complete workbook would preserve. **Compare outcomes** instead changes an upstream input and recalculates the model.

</details>

## If all you have is an image

Use the table menu to try [Tour settlement.png](examples/box-office.png) after the exact values. Check **every** cell before choosing **Rebuild table**. On twelve fresh, generated Calc renders, the reader still missed 12 of 534 numbers after retries, including one unflagged error. Phone photos are untested.

The [small print image](examples/small-print.png) contains a count of 38. Our reader initially produced 338 and retained 38 as an alternative. Seven other rows show that quantity times unit cost equals gross. The arithmetic points to the reading worth checking. **Only the reviewer can accept a correction.** The [invoice example](examples/one-mismatch.csv) also shows how a printed total can corroborate a proposed repair. A legitimate exception can stay as written.

<details>
<summary>Inspect the proposed image correction</summary>

![Image review points to the source of a disputed digit and offers a possible correction](docs/Small-print.png)

</details>

## Command line

From the compiled source tree, replace `node dist/cli.js` with `aftercell` if using the installed package.

```sh
node dist/cli.js inspect examples/box-office.csv
node dist/cli.js compare examples/box-office.csv --value 75 --out comparison.xlsx
node dist/cli.js verify examples/box-office.csv --against examples/box-office-next.csv
node dist/cli.js build examples/box-office.csv --answer col-E-2=960 --set C2=60 --out live.xlsx
node dist/cli.js score examples/two-contracts.xlsx --sheet 2 --choose col-E-2=1
node dist/cli.js score examples/two-contracts.xlsx --counts-only
```

Use `--json` for a detailed local report. It may include original formulas and cell values. The CLI reads UTF-8 delimited text or saved XLSX values. Use the app for images. See [CLI and JavaScript examples](docs/API.md).

## How much works?

This is an experimental reconstruction tool. **Review its guesses before using an output.** It works best on rectangular tables with repeated arithmetic, varied quantities and prices, and outputs on the right or below.

- On **211 held-out public workbooks**, 2,413 of 4,990 automatic placements passed independent local edit tests. That is **48.4% of proposals and 9.5% of the 25,459 original numeric formulas**. Only 24 workbooks received proposals. One fixed report accounts for 2,100 errors.
- In one **selected positive case** with 500 orders, changing 1,500 inputs made all 1,500 checked outputs change and match the reference in LibreOffice. The [script](bench/calc_replay.py) removes the cached answers before recalculation.
- **Scripted correct answers only. Human performance unknown.** In 1,000 synthetic cases with paired hidden rules, picking the first rule passed 500. **The script knew the hidden rule and passed 998 of 1,000 with fallback.** It answered 996 cases correctly and got two more by fallback. [Reversing the scripted answers](bench/answer-sensitivity.mjs) passed **0 of 996** answered cases and the same two fallback cases. A person working from memory can choose the wrong rule.

See the [evaluation guide](bench/README.md) for the exact denominators, unsuccessful outcomes, additional public workbooks and reproduction commands. [How it works](docs/Method.md) describes the search, replay checks and limits.

## First 48 hours

[Volunteer invitation](https://aftercell-field.vercel.app/) · [Run locally without enrolling](https://aftercell-xlsx.vercel.app/field-test/) · [Read the protocol](docs/Field-test.md)

Seen the example? Help find someone who hasn’t. Send only **https://aftercell-field.vercel.app/**. The [volunteer call](https://github.com/knightssav/aftercell/issues/1) is open to people who settle shows, price quotes or reconcile reports. The [separate opt-in page](field/README.md) has no workbook upload. It lets volunteers inspect 18 numbers and decide whether to send them privately. The first round closes January 1, 2027 at 10:47 UTC.

The first ten testers run the example **and** one of their own messy files, uncoached. Choose the real file before opening the demo. Use **Source → First-pass counts** for the original automatic result. Keep blocked imports and zero proposals in the count. Return only the requested numbers using the private volunteer page or your original private invitation channel. Please keep real files, screenshots, names, values and formulas private.

## Boundaries and privacy

- Use a clear, straight crop of one English-language table. PNG, JPEG and WebP are supported. Screenshots are limited to 100 rows, 30 columns, 800 cells and 12 megapixels. Paste cells or use CSV, TSV and XLSX for larger tables.
- Files are limited to 12 MiB. Tables are limited to 5,000 rows, 256 columns and 150,000 cells. Use a period as the decimal separator. Dates may appear as serial numbers. Currency symbols and percentage styling can be absent from XLSX imports.
- The search covers a finite set of arithmetic relationships. Lookups, macros, arbitrary logic, linked sheets, styles and the author's intent are outside its scope. A second report needs the same labels, blanks, order and dimensions. New tables replace the session.
- The offline app makes no network requests and has no analytics or persistent history. The image stays in memory while the page is open. Exports contain the approved source and review details, including disputed image readings or second-version check counts when applicable. Inspect every sheet before sharing. Use trusted files.

## Prior work and contributions

[TaCLe](https://github.com/ML-KULeuven/tacle) learns constraints in tables. [Spreadsheet Auditor](https://github.com/VanshSaraf/spreadsheet-auditor) describes formula inference and exception detection. [FxBench](https://github.com/SANKET7738/fxbench) evaluates inline formula completion. Aftercell explores what happens when you make competing explanations executable, find a change that separates them, and give both back to the user as a spreadsheet.

Can you make a formula fit every row and still fail on the next edit? [Submit a small invented counterexample](https://github.com/knightssav/aftercell/issues/new?template=counterexample.yml). [How to contribute](CONTRIBUTING.md) explains how to keep your real workbook private.

[MIT](LICENSE) for original source. Bundled software, OCR model and fonts retain their [own licenses](NOTICE.md). Corpus archives are separate research inputs.
