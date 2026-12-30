# Contributing

The most useful contribution is a small synthetic table that exposes a wrong result on a future edit.

[Open a counterexample](https://github.com/knightssav/aftercell/issues/new?template=counterexample.yml) with the smallest invented numbers that reproduce it. Steps 1–3 are enough for a report. For a code change, also follow step 4.

1. Create an original example with fictional labels and numbers. Avoid real reports, excerpts, screenshots, metadata, company names and client information.
2. State what should remain fixed, one input change, the expected output, and which competing explanations fit the original. If proposing a repair, include a case where the discrepancy is legitimate.
3. Include the version, platform and a minimal command or action. If sharing field results use only the [counts protocol](docs/Field-test.md). Please keep the entire detailed JSON report private.
4. Add a regression test under `tests/` and import a new test file in `tests/suite.mjs`. Run `npm ci`, `npm test` and `npm run build`. For browser or Excel changes run the relevant [integration tests](bench/README.md). Keep original code MIT-compatible and document provenance for new assets.

The default engine, reader, study scripts and protocol in this release have recorded hashes. Keep this release's [results](bench/results) as historical evidence. New methods need a new version, a fresh split or study and separate counts. Once a test set has guided an improvement, treat it as development data for that improvement.

Please discuss scope before large refactors. Repeated arithmetic, legible abstentions, provenance in exported files, and easy-to-check counterexamples take priority over additional guesses. Calculate locally and preserve the ability to inspect and export without an account.
