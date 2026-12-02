# Testing — Grocery Mart Management System

Phase 10. This file lists every check, what it proves, and the result of the last run (21 Nov 2026).

## How to run the tests

| Command | What it checks | Needs |
|---|---|---|
| `npm test` | Unit tests for the smart formulas, then all database tests | MySQL running |
| `npm run test:unit` | Only the formula tests (about 1 second) | nothing |
| `npm run perf` | Speed of barcode lookup and reports on the full 12-month database | the app running (`npm start`) |
| `npm run db:backup` | Backs up the live database into `backups/` | MySQL running |
| `npm run db:restore` | Restores the newest backup into `grocery_mart_test` and compares every table | a backup |

The database tests build their own database, `grocery_mart_test` (schema, 5 days of history and the demo data), so the real `grocery_mart` data is never touched.

## Summary of the last run

| Suite | Result |
|---|---|
| Formula unit tests (`scripts/test-dss.js`) | **10 of 10 passed** |
| Database tests (`scripts/test-db.js`) | **33 of 33 passed** |
| Speed check (`scripts/perf-check.js`) | **10 of 10 within the limit** |
| Backup and test restore | **Passed**: 47 tables, 423,255 rows, 18 views, 28 triggers, 11 procedures restored and matched |

## Edge cases (SRS 6.1)

| ID | Situation | How it is tested | Result |
|---|---|---|---|
| EC-01 | Sale needs more than the earliest batch has | DB test: 25 yogurts → 20 from batch A, 5 from batch B; both batches and costs saved on the line | Pass |
| EC-02 | Last unit sold at two counters at the same moment | DB test: two connections check out the last cracker pack at once; one bill, one "out of stock" error, stock 0 | Pass |
| EC-03 | 1 dozen eggs from stock held in pieces | DB test: 12 pieces deducted, dozen price charged | Pass |
| EC-04 | 0.75 kg tomatoes from a crate held in grams | DB test: 750 g deducted from the batch | Pass |
| EC-05 | Only expired stock left | DB test: checkout refused; item listed on the expired alert | Pass |
| EC-06 | Price changes while a bill is open | DB test: item quoted, manager sets a new price, bill completed → bill and quote use the old price, new price starts tomorrow. API refuses a new price starting today (checked by hand, HTTP 400). See *Design decision* below | Pass |
| EC-07 | Return after a promotion and a price change | DB test: price lowered after the sale; refund = the amount actually paid on the bill | Pass |
| EC-08 | 80 of 100 delivered, 5 damaged | DB test: 80 received, 75 accepted, 5 rejected, owed for 75, PO stays PARTIAL | Pass |
| EC-09 | Delete a category that still has products | DB test: trigger refuses the delete | Pass |
| EC-10 | Failure half-way through checkout | DB test BR-04/07: a failing checkout (payment short) leaves no bill, no payment and no stock change. Every procedure has `EXIT HANDLER … ROLLBACK` | Pass |
| EC-11 | Unknown barcode | DB test + speed check: clear "search by name" message | Pass |
| EC-12 | Counted cash does not match at shift close | DB test: Rs 150 shortage saved and alerted | Pass |
| EC-13 | Partial payment to a supplier | DB test: balance drops by exactly the amount paid; the open deliveries add up to the rest | Pass |

### Design decision for EC-06

Prices are stored as date periods (`unit_prices.start_date / end_date`, BR-06), so a price belongs to a day, not to a moment. A new price can therefore start **tomorrow at the earliest**. Every bill on the current day, including one open on the screen, keeps the price fetched when the item was added (the screen quote and the saved bill use the same procedure, `sp_price_cart`). Bills from the next day use the new price. The product page sets tomorrow as the earliest date, and the API refuses today.

## Business rules (SRS 5)

| ID | Rule | Test | Result |
|---|---|---|---|
| BR-03 | Stock never below zero | CHECK constraint refuses −1 | Pass |
| BR-04/07 | Bill saved only if fully paid | Short payment → nothing saved | Pass |
| BR-06 | Price periods never overlap | Overlapping insert refused by trigger | Pass |
| BR-08/09 | Refund at the price paid; cannot return more than bought | Half refund correct; second return refused | Pass |
| BR-11 | Staff and products with history are never deleted | Foreign keys refuse the delete; the app only deactivates | Pass |
| BR-12 | Money records cannot be edited or deleted | UPDATE on sale payments and DELETE on supplier payments refused | Pass |
| BR-13 | Supplier balance = deliveries − returns − payments | Recomputed from raw rows for every supplier and compared with `v_supplier_balance` | Pass |
| BR-14 | Loyalty points used oldest first; no overspending | Overspend refused, exact balance accepted | Pass |
| BR-15 | Selling price never above printed price | Trigger refuses | Pass |

## Functional requirements with automated tests

| ID | Test | Result |
|---|---|---|
| FR-PRD-05 | 1.5 packs of a packaged item refused | Pass |
| FR-PRC-02 | Tax inside price: 18% GST = total × 18/118 | Pass |
| FR-PRC-04 | Stackable promotions combine (5% + 3%) | Pass |
| FR-PRC-05 | Markdown never below cost (unit test; caught a rounding bug, now fixed: cost 80 / price 100 gave 19.9% instead of 20%) | Pass |
| FR-POS-02 | Screen quote = saved bill | Pass |
| FR-PAY-01 | Online payment reference unique | Pass |
| FR-PAY-02 | Split payment with change | Pass |
| FR-PAY-04 | One open shift per counter | Pass |
| FR-RET-04 | Frozen items not returnable | Pass |
| FR-USR-05 | Extra discount needs manager approval | Pass |
| FR-INV-03 | Every batch = sum of its stock movements | Pass |
| FR-DSS-01 | ROP = 10 × 4 + 15 = 55; stock 45 flagged; seasonal factor raises ROP; non-selling items not flagged | Pass |
| FR-DSS-02 | Suggested order = target − stock − on order, rounded up to whole cartons | Pass |
| FR-DSS-03 | Moving average of 30, 35, 40 = 35 | Pass |
| FR-DSS-04 | Forecast series and accuracy (MAPE, zero-sales days skipped) | Pass |
| FR-DSS-05 | Supplier score = price × 0.5 + delivery × 0.3 + reliability × 0.2; suppliers that cannot supply are not ranked | Pass |
| FR-DSS-08 | Big approved discount raises a suspicious-activity alert | Pass |

The formulas live in `src/dss.js` (no database code), so the unit tests check exactly the code the Smart insights page uses.

## Non-functional requirements

| ID | Requirement | How it is checked | Result |
|---|---|---|---|
| NFR-01 | Keys, CHECK, UNIQUE, NOT NULL; DECIMAL for money | `schema.sql` review; BR-03, FR-PAY-01, FR-PAY-04 tests hit the constraints | Pass |
| NFR-02 | Batch rows locked in batch-ID order | EC-02 test (two connections at once) | Pass |
| NFR-03 | Barcode lookup under 1 s | `npm run perf`: 8 scans in 44 ms in total; unknown code 6 ms | Pass |
| NFR-04 | Monthly reports over 12 months under 5 s | `npm run perf`: slowest is the full-year summary with comparisons, 3.5 s; P&L by month 0.95 s | Pass |
| NFR-05 | Hashed passwords, role check on every route, parameterized SQL | bcrypt hashes; `can(...)` on every router; all queries use `?` placeholders; `multipleStatements` off | Pass (review) |
| NFR-06 | Stock and price changes in the audit log with old/new value, user, time | DB test: a price change writes an UPDATE (old period closed) and an INSERT row, both with the user | Pass |
| NFR-07 | Failed checkout/GRN rolls back; daily backup with tested restore | EC-10 above; backup + restore check (below) | Pass |
| NFR-08 | Billing works with keyboard and scanner only | Shortcuts on the billing screen: F2 scan, F4 customer, F8 hold, F9 pay, +/− quantity, Del remove, `3*code` adds 3. Time a 10-item bill by hand in the demo (step 2 of DEMO.md) | Manual check |
| NFR-09 | Schema changes only through `schema.sql` | Team rule in README; `npm run db:procs` reloads procedures from the same file | — |
| NFR-10 | Runs on any PC with Node LTS, MySQL 8 and a browser | Runs on Windows 10 with Node LTS and MySQL 8.0; each teammate sets up from the README | Manual check |

### Speed check output (12 months, 20,613 bills)

```
PASS  NFR-03    Barcode lookup, whole batch of scans (billing screen)     44 ms  (limit 1 s)  8 scans per run
PASS  NFR-03    Unknown barcode (not found)                                6 ms  (limit 1 s)
PASS  NFR-04    Report: this month                                       244 ms  (limit 5 s)
PASS  NFR-04    Report: full 12 months (vs last period and last year)   3540 ms  (limit 5 s)
PASS  NFR-04    Profit & loss month by month (12 months)                 951 ms  (limit 5 s)
PASS  NFR-04    Sales by category (12 months)                           2530 ms  (limit 5 s)
PASS  NFR-04    Product performance (12 months)                         2848 ms  (limit 5 s)
PASS  NFR-04    Seasonal comparison                                     2306 ms  (limit 5 s)
PASS  NFR-04    Stock value report                                        15 ms  (limit 5 s)
PASS  FR-DSS-01 Reorder suggestions (90-day demand, all products)        173 ms  (limit 5 s)
```

## Backup and restore (NFR-07)

`npm run db:backup` runs `mysqldump --single-transaction --routines --triggers --no-tablespaces`, so the tills keep working while it runs. It writes `backups/grocery_mart_YYYY-MM-DD_HHMM.sql`, plus a `.json` file with the row count of every table. Backups older than 14 days are deleted. The `backups/` folder is in `.gitignore`, so real data never goes to GitHub.

`npm run db:restore` loads the newest backup into `grocery_mart_test` (never the live database unless you add `--db=grocery_mart --yes`). It then checks that every table has at least the saved row count and that the views, triggers and procedures all came back.

Last run: backup 38.3 MB in 3.6 s; restore in 48 s; **47 tables, 423,255 rows, 18 views, 28 triggers and 11 procedures, all matched**. The restored copy still refused a delete on supplier payments (its triggers work) and had 0 stock mismatches.

### Daily backup with Windows Task Scheduler (set up once on the shop PC)

1. Open **Task Scheduler** → **Create Basic Task** → name it `Grocery Mart backup`.
2. Trigger: **Daily**, at 11:30 PM (after closing).
3. Action: **Start a program**
   - Program: `C:\Program Files\nodejs\node.exe`
   - Arguments: `scripts\backup.js`
   - Start in: the project folder, e.g. `D:\projects\grocery-mart`
4. Finish, then right-click the task → **Run** once and check that a new file appears in `backups/`.
5. Once a week, run `npm run db:restore` to prove the backup can really be restored. Copy `backups/` to a USB drive or cloud folder, because a backup on the same disk does not survive a disk failure.

## Known limits (shown honestly in the app)

- **Forecast accuracy is about 40%.** The simulated daily sales are deliberately noisy, so a 7-day moving average cannot follow them closely. The page shows the method, the period and the measured accuracy (FR-DSS-04).
- **The online balance in the cash book can go below zero.** Supplier payments by bank transfer are recorded, but cash taken to the bank is not, so the cash and online columns are split artificially. The Total column is correct, and a note on the page explains this.
