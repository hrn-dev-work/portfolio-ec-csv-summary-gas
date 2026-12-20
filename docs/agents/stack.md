# Stack

| Layer | Choice |
|-------|--------|
| Runtime | Google Apps Script (V8), container-bound to a spreadsheet, run from a custom menu |
| Services | DriveApp (import folder, Blob `getDataAsString`), `Utilities.parseCsv`, SpreadsheetApp (bulk `setValues`, column chart, conditional formatting), LockService |
| Deploy | clasp, `rootDir: src` (`.clasp.json` local only) |
| Tests | Node.js, `test/run.js` loads `src/SampleData.gs` and `src/Logic.gs` with `vm`; reads `sample/*.csv` with `TextDecoder` (UTF-8 / Shift_JIS). No network |
| Sample data | `tools/generate-sample.js` (seeded PRNG; Shift_JIS written via a reverse table built from `TextDecoder`, no extra dependency) |
| CI | GitHub Actions: `test.yml` (npm ci, lint, format:check, test), `secret-audit.yml` |

## Commands

```bash
npm test
npm run lint
npm run format:check
npm run sample
```
