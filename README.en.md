# Turn two differently shaped shop CSVs into a monthly report with one button (sample app)

[![日本語](https://img.shields.io/badge/%E6%97%A5%E6%9C%AC%E8%AA%9E-57606a?style=for-the-badge)](./README.md) [![English](https://img.shields.io/badge/English-0969da?style=for-the-badge)](./README.en.md)

## What it is

Two online shops export **order CSVs in different shapes** (encoding, date format, tax-included vs. tax-excluded prices, column names). Drop them into a Google Drive folder, press a button, and Google Apps Script builds a **unified table, monthly sales, a product ranking, a low-stock alert and a chart**.
It is a sample for small online shops that merge these CSVs by hand every week. The "Shop A style" and "Shop B style" CSVs and the product master are made up.

**Measured result**: 474 rows from two CSVs imported in **5.4 seconds**, producing 460 unified records (12 duplicates removed) and 2 rows for review (December 2026, from the Apps Script run log).

**1. Before**: two CSVs with different shapes and encodings (Shop B style is Shift_JIS, garbled when opened as UTF-8)

<img src="docs/screenshots/1-before-csv.png" width="860" alt="Shop A style UTF-8 CSV next to the garbled Shop B style Shift_JIS CSV">

**2. Unified sheet**: shop, date, product code with leading zeros, master name and tax-included amount in one table

<img src="docs/screenshots/2-unified.png" width="860" alt="Unified sheet with orders from both shops">

**3. Summary**: monthly sales per shop, product ranking, low-stock alert and chart

<img src="docs/screenshots/3-summary.png" width="860" alt="Monthly sales, top 10 products, low-stock items and a stacked column chart">

## Who it is for

- Shops that copy CSVs from several marketplaces or carts into Excel every week or month
- Shops whose totals stop matching because of lost leading zeros, garbled text or duplicated orders

## What it does

1. **Tells the two shapes apart** by header names. Column order does not matter. Missing columns stop the run with their names.
2. **Handles encodings**: reads as UTF-8 first and re-reads as Shift_JIS if characters break. Strips a BOM.
3. **Normalizes values**: dates (`2026/12/01`, `2026/1/5`, `20261201`) become `2026-12-01`; tax-excluded prices become tax-included (10%, rounded down per line).
4. **Spelling variants and leading zeros**: `123` becomes `00123`; product names are replaced with the master name. If the code is empty, the product is found by a normalized name (decorations like `【人気】`, full-width letters and spaces removed).
5. **Removes duplicates** by shop + order ID + product. Uploading the same CSV twice still counts sales once.
6. **Summaries**: monthly sales per shop, top 10 products, products at or below the stock threshold, and a monthly chart. Low stock is also highlighted in the product master.
7. **Needs review**: unreadable dates, unknown products and so on go to the "要確認" sheet with a reason instead of being dropped.
8. **Run log**: rows read, records produced, duplicates, errors and seconds taken, every run.

Tax rate, stock threshold and ranking size are set in the "設定" (settings) sheet.

## What it does not do

- **No customer name or address columns exist.** Personal data not needed for totals is not kept.
- Stock levels come from the product master, not from the CSVs.
- It does not fetch CSVs from marketplace APIs; you drop downloaded files into the folder.
- **All data is fictional.** Shops, products and order IDs do not exist.

## How it works

```mermaid
flowchart LR
    A[Shop A style CSV<br>UTF-8, tax incl.<br>2026/12/01] --> F[Google Drive<br>import folder]
    B[Shop B style CSV<br>Shift_JIS, tax excl.<br>20261201] --> F
    F -->|Import and summarize| G[Apps Script]
    M[Product master] --> G
    S[Settings] --> G
    G --> U[Unified sheet]
    G --> R[Summary sheet<br>monthly, ranking, stock, chart]
    G --> E[Needs review sheet]
    G --> L[Run log]
```

Every run re-reads all CSVs in the folder and rebuilds the sheets, so pressing the button twice gives the same result.

## Cost

Runs within the free limits of Apps Script, Drive and Sheets. No external APIs.

## Safety (built for messy data)

| Measure | Why |
|---|---|
| Find columns by name; stop with the missing names | Never produce silently shifted totals |
| Re-read as Shift_JIS when UTF-8 breaks | Accept either encoding |
| Pad product codes to 5 digits before matching the master | Works even after a spreadsheet app dropped leading zeros |
| Use the master product name | Spelling variants do not split the ranking |
| Deduplicate by shop + order ID + product | Double downloads do not inflate sales |
| Keep unreadable rows in "要確認" with a reason | No silently dropped rows |
| Integer yen, tax rounded down per line | No floating-point drift |
| Write codes and months as text | `00123` stays `00123`; `2026-12` does not become a date |
| Document lock while running | Two people pressing at once do not mix sheets |

## Tests

[![test](https://github.com/hrn-dev-work/portfolio-ec-csv-summary-gas/actions/workflows/test.yml/badge.svg)](https://github.com/hrn-dev-work/portfolio-ec-csv-summary-gas/actions/workflows/test.yml) [![secret-audit](https://github.com/hrn-dev-work/portfolio-ec-csv-summary-gas/actions/workflows/secret-audit.yml/badge.svg)](https://github.com/hrn-dev-work/portfolio-ec-csv-summary-gas/actions/workflows/secret-audit.yml)

```bash
npm test
```

44 Node.js tests cover the parts that do not touch Drive or Sheets (`src/Logic.gs`): encoding detection, header detection, date parsing (including Nov 31 and non-leap Feb 29), leading zeros, tax, spelling variants, unknown products, deduplication (same file twice counts once), monthly totals, ranking ties and limits, the stock threshold boundary, and an end-to-end run on the two sample CSVs (460 records, 12 duplicates, 2 for review).

## How to run

1. Create a Google Sheet and open "Extensions" → "Apps Script"
2. In "Project Settings", turn on "Show appsscript.json manifest file in editor"
3. Paste `src/Logic.gs`, `src/Main.gs`, `src/SampleData.gs` as files with the same names, replace `appsscript.json`, and save
4. Reload the sheet and choose "CSV集計" → "① 準備" (approve the permissions)
5. Upload the two CSVs in `sample/` to the new Drive folder "EC集計_取り込み（架空）" (turn off "Convert uploads to Google Docs editor format" in Drive settings if it is on)
6. Choose "CSV集計" → "② 取り込んで集計する"

```bash
npm ci
npm test
npm run lint
npm run format:check
npm run sample   # regenerate the sample CSVs (seeded, so the output is identical)
```

## Sample CSVs

| File | Encoding / newline | Date | Price | Intentional mess |
|---|---|---|---|---|
| `sample/A店風_注文_2026Q4.csv` | UTF-8 / LF | `2026/12/01` | tax incl. | none (260 rows) |
| `sample/B店風_受注_2026Q4.csv` | Shift_JIS / CRLF | `20261201` | tax excl. | lost leading zeros, empty codes, name variants, 12 duplicates, 1 impossible date, 1 unknown product (214 rows) |

The Shop B file is kept in Shift_JIS as delivered, so GitHub shows it garbled.

## Limits

- An Apps Script run is limited to 6 minutes. The 474 sample rows take a few seconds.
- Sheets are written in bulk with `setValues`, not row by row.

## Tech

Google Apps Script (V8: DriveApp, `Blob.getDataAsString('Shift_JIS')`, `Utilities.parseCsv`, SpreadsheetApp `setValues`, charts, conditional formatting, LockService) / clasp / Node.js 22 (tests and sample generation) / Prettier 3, ESLint 10 / GitHub Actions

## Main files

| File | Role |
|---|---|
| `src/Logic.gs` | Shape detection, conversion, deduplication, summaries (tested) |
| `src/Main.gs` | Drive reading, sheet writing, chart, menu |
| `src/SampleData.gs` | Fictional product master (30 items) |
| `tools/generate-sample.js` | Generates the two sample CSVs |
| `test/run.js` | Tests |

---

All data is fictional. Made by HRN (portfolio sample).
