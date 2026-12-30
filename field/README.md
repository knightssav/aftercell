# Optional volunteer enrollment

[Public invitation](https://aftercell-field.vercel.app/) · [Local two-file exercise](https://aftercell-xlsx.vercel.app/field-test/) · [First-ten protocol](../docs/Field-test.md)

The volunteer page runs on a separate origin. The workbook app and the original test page have no submission code. People can still run both locally without enrolling. Anyone who has seen the walkthrough can pass on only the invitation URL, which contains no answers.

## What leaves the browser

1. Opening the invitation retrieves availability and aggregate participation totals. No code, account or workbook is needed for this read.
2. The participant picks their own file and confirms they have not rehearsed. Only a deliberate click reserves a place. A random 24-byte code is created in the browser and kept in the tab’s session storage. The server keeps its SHA-256 digest and the time, in one private Vercel Blob. Ten reservations close enrollment, including incomplete attempts.
3. The participant runs the two tasks in a separate tab and can paste the resulting 18 integers. The invitation shows all 18 labels and numbers before asking permission. The program sends only a normalized integer array, the code, an action and consent. Blocked imports and zero proposals are valid outcomes.
4. The optional one-week check records four integers using the same place. A private resume link carries the code in a URL fragment. The page clears the fragment and uses the code only on explicit action. Keep the link secret. Whoever has it can submit in your place. A public share always uses the bare invitation URL.

There are no names, email fields, file inputs or third-party analytics on the enrollment page. Counts can still reveal the scale of a report. Hosting providers can process IP addresses and other ordinary request metadata. The server stores times, a hashed random code and only the numeric rows a person elected to send. The private data file expires 30 days after its last write. Keep any downloaded copies private and limited to the study. No public endpoint serves stored rows.

## Interpretation and limits

Participation is voluntary and self-reported. A reservation is not evidence of an independent person, a completed trial, an accurate explanation or permission to share a file. The page cannot enforce one slot per person, detect a coached answer or prove that a file was preselected. A lost link can leave a missing response. Check for anomalies and contamination before interpreting results. Do not combine slots with a separate cohort or count development tests. An incomplete cohort at the deadline means hold.

## Verification

Node.js 22 or newer is required to run the service. From this directory, install the pinned SDK with `npm ci --ignore-scripts`. `npm test` uses in-memory storage. It exercises conflicting submissions, retries, consent, the date window, malformed data and record handling without reserving real places.

With Python, Playwright and Chromium available, `python3 test/ui.py` intercepts all requests and uses the in-memory transport. To save renders and run axe-core as well, supply an output directory followed by the path to axe.min.js. To regenerate the invitation cards use `python3 art/build.py` with the same browser and qrcode, Pillow and zxing-cpp. Each QR link is checked at full and half resolution.

Production uses the `field/` directory as a separate Vercel project with a private Blob store bound only to that project. Server credentials belong to the host. The response API accepts POST only from the configured invitation origin. A conditional update checks the current ETag before each write. Duplicate, unchanged requests are idempotent. Conflicting replacements are refused. The host and time window are intentionally fixed for this round. For an independent deployment change them consistently in client, server, tests and artwork and use a different private store.

Original code and examples use the [MIT license](../LICENSE). Font notices are bundled in [LICENSES.txt](public/LICENSES.txt).
