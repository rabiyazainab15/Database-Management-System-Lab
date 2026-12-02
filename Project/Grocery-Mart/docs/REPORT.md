# Final Report — Grocery Mart Management System

CS2134 Database Systems · Group project · MySQL 8.0, Node.js + Express, HTML/CSS/JavaScript

## 1. What we built

A web system for one supermarket with three counters. It covers the full flow: products and prices, stock in batches, suppliers and purchase orders, the billing counter, returns, customers and loyalty points, money in and out, alerts, reports, and "smart" suggestions for reordering and discounts.

| Part | Size |
|---|---|
| Database | 47 tables, 28 triggers, 18 views, 11 stored procedures, 33 indexes, all in `database/schema.sql` |
| Sample data | 12 months of simulated trading produced by the real procedures: 20,613 bills, 423,000 rows |
| API | 19 route files under `src/routes/`; every route checks the user's role |
| Web pages | 25 pages with one shared design system (light and dark), built for keyboard and barcode scanner |
| Tests | 10 formula unit tests, 33 database tests, 10 speed checks, and a backup/restore check, all passing |

Documents: [srs.docx](srs.docx) (requirements), [database-design.md](database-design.md) and [er-diagram.html](er-diagram.html) (design), [TESTING.md](TESTING.md) (test results), [DEMO.md](DEMO.md) (demo script), [PHASES.md](PHASES.md) (plan).

## 2. Database design

- **Normalized to BCNF.** Each fact is stored once. A product has several selling units (piece, dozen, tray), each with its own barcode and conversion factor to the base unit. Stock is always held in the base unit (pieces, grams, ml).
- **Stock lives in batches**, each with its own cost and expiry date. Every change to a batch is also written to `stock_movements`, and the test `FR-INV-03` proves that every batch equals the sum of its movements.
- **Prices are date periods** (`unit_prices`). A trigger stops overlaps (BR-06) and prices above the printed retail price (BR-15). Each bill line copies the price and tax rate it was sold at (BR-05), so old bills never change.
- **Money is never edited.** Triggers refuse UPDATE or DELETE on payments, refunds, supplier payments and expenses. A mistake is fixed with a reversing entry (BR-12).
- **Rules are in the database, not only in JavaScript:** CHECK, UNIQUE, NOT NULL and foreign keys on every table. A generated column plus a UNIQUE key allows only one open shift per counter. DECIMAL is used for all money and quantities (NFR-01).

## 3. The hard parts and how we solved them

| Problem | Solution |
|---|---|
| **FEFO across batches** (EC-01) | `sp_checkout` uses a window function, a running total over batches ordered by expiry, to split a line across batches in one set-based step. Each part's cost is saved, so profit uses the exact cost. |
| **Two counters, last unit** (EC-02, NFR-02) | Checkout locks the batch rows with `SELECT … FOR UPDATE`, always in batch-ID order, so two checkouts can never deadlock. The second one waits, sees no stock, and rolls back completely. |
| **Screen total = saved bill** | One procedure, `sp_price_cart`, works out prices, promotions, near-expiry markdowns and tax. Both the live quote (`sp_quote_cart`) and the checkout call it, so they can never disagree. |
| **Tax included in price** (FR-PRC-02) | Tax = total × rate / (100 + rate), stored per line. |
| **All-or-nothing transactions** (EC-10, NFR-07) | Every procedure has `DECLARE EXIT HANDLER FOR SQLEXCEPTION … ROLLBACK`. A short payment, missing stock or any error leaves nothing behind. |
| **Partial deliveries and supplier balance** (EC-08, EC-13, BR-13) | A GRN records received, accepted and rejected quantities, and only accepted stock is owed. `v_supplier_grn_dues` uses a running total to spread payments over the oldest deliveries first. |
| **Audit trail** (NFR-06) | Triggers write old value, new value, user and time to `audit_log` for every stock and price change. The app passes the user in `@app_user_id`. |
| **Price change during an open bill** (EC-06) | Because prices are per day, a new price starts tomorrow at the earliest. Bills today keep the price already fetched. |

## 4. Smart features (decision support)

The formulas are in `src/dss.js`, kept apart from the database code, and are unit tested with the SRS examples.

- **Reorder point** = average daily demand (last 90 days) × seasonal factor × supplier lead time + safety stock. The SRS example (10 × 4 + 15 = 55, stock 45 → flagged) is a test. The seasonal factor compares sales during past Ramadan, Eid, summer and winter dates with normal days.
- **Suggested order** = target stock − current stock − already on order, rounded up to whole cartons.
- **Forecast**: simple moving average (default 7 days, 30/35/40 → 35), with its accuracy measured on the last 14 days.
- **Supplier ranking**: price × 0.5 + delivery × 0.3 + reliability × 0.2, with weights set in Settings.
- **Near-expiry markdowns**: 15% at 4–7 days left, 30% at 0–3 days, never below cost. A manager approves each one.
- **Suspicious activity**: discounts above 10%, stock adjustments without a count, and cash shortages are raised as alerts for the admin to review.

Every suggestion is only a recommendation. A person approves before anything is ordered or discounted.

## 5. Results from the 12-month simulation

| Figure | Value |
|---|---|
| Bills | 20,613 |
| Net sales | about Rs 40.4 million |
| Gross margin | 15.8% |
| Write-offs (expired / damaged) | about Rs 0.56 million |
| Expenses (rent, salaries, bills) | about Rs 3.97 million |
| Net profit | about Rs 1.86 million (4.6%) |
| Batches that do not match their movements | 0 |

Speed on this data: barcode lookup well under 1 second, and the slowest report (a full year with comparisons) 3.5 seconds, under the 5-second limit.

## 6. Decisions agreed by the group

Return period 7 days; frozen food and meat non-returnable; near-expiry window 7 days; markdowns 15% / 30%; 1 loyalty point per Rs 100, 1 point = Rs 1, points expire after 180 days; refunds above Rs 2,000 need a manager; MySQL 8.0 instead of Oracle, as approved by the instructor; new prices start tomorrow at the earliest (EC-06).

## 7. Testing

All SRS edge cases (EC-01 to EC-13), the business rules and the non-functional requirements are mapped to tests in [TESTING.md](TESTING.md). Last run: **10/10 unit tests, 33/33 database tests, 10/10 speed checks, and backup and restore matched on all 47 tables**. Testing found and fixed a rounding bug: the markdown limit for cost 80 / price 100 came out as 19.9% instead of 20% because of floating-point error.

## 8. Known limits and future work

- Forecast accuracy is about 40% on the simulated data, which is deliberately noisy. A weighted or seasonal model would do better.
- Cash taken to the bank is not recorded, so the cash book shows cash and online money separately only roughly. The total is correct.
- Out of scope (SRS 6.2): online ordering and delivery, a live payment gateway (online payments are recorded, not processed), machine-learning forecasting, credit (udhaar) customers, multiple branches, FBR POS invoice integration and a mobile app.
