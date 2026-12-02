# Demo script — Grocery Mart Management System

A step-by-step script for the final demo. It covers the SRS 6.4 scenarios plus a few extras. It takes about 20 minutes.

## Before the demo

1. **Rebuild the data on the demo morning** (or the evening before): `npm run db:reset`, which takes about 15 minutes. The demo items are created relative to the day the seed is loaded. For example, yogurt batch A expires the day after loading, so an old database will not show the scenarios correctly.
2. Run `npm test`. All tests should pass.
3. Start the app with `npm start` and open http://localhost:5050.
4. Open **two browser windows**: a normal one and a private/incognito one. Each holds its own login, so two cashiers can work at once.
5. Keep this page open on a phone or a second screen.

| User | Password | Use it for |
|---|---|---|
| admin | Admin@123 | Settings, staff, alerts review, reports |
| manager | Manager@123 | Prices, purchasing, approvals, smart insights |
| cashier1 | Cashier@123 | Counter 1 (window 1) |
| cashier2 | Cashier@123 | Counter 2 (window 2, incognito) |

Demo barcodes (type them in the scan box and press Enter; a scanner does the same):

| Item | Barcode |
|---|---|
| Mango Yogurt 400 g, cup | `2000000010847` |
| Salted Crackers Family Pack | `2000000010861` |
| Eggs, dozen | `2000000010076` |
| Tomatoes (loose) | type `tomato`, pick **Tomatoes · Kilogram**, then type the weight |
| Fresh Cream 200 ml (only expired stock) | `2000000010885` |
| UHT Milk 1 L | `2000000010007` |

---

## 1. Login and roles (1 min)

1. Log in as **cashier1**. The menu shows only the cashier's pages.
2. Point out that a cashier cannot open Reports or Settings. Typing `/reports.html` in the address bar sends them back to the dashboard (role check on every page and API, NFR-05).

**Expected:** a short menu. Each role sees only what it is allowed to.

## 2. FEFO across batches — EC-01 (2 min)

Yogurt stock: batch **A = 20** (expires tomorrow), **B = 30** (+5 days), **C = 50** (+10 days).

1. Window 1, cashier1 → **Billing**. Open the shift on Counter 1 if asked (opening cash, e.g. 5000).
2. Scan `2000000010847` and set the quantity to **25** (or type `25*2000000010847`).
3. Press **F9**, take cash, and complete the bill.
4. Open the receipt or the bill (Bills page). Then, as manager, open **Stock → Mango Yogurt → batches**.

**Expected:** batch A is now 0 and batch B is 25, so 20 came from A and 5 from B. The bill line records both batches and both costs. Batch A also had a 30% near-expiry discount waiting for approval (see step 8).

*Tip (NFR-08):* do this bill with the keyboard only (F2 scan, + / − quantity, F9 pay), and ring up a 10-item bill to show it takes under a minute.

## 3. Two counters, last unit — EC-02 (2 min)

There is exactly **1** pack of crackers in stock.

1. Window 1 (cashier1, Counter 1) and window 2 (cashier2, Counter 2) both scan `2000000010861`.
2. Both press **F9**, enter cash, and click **Complete** at the same moment (count "3, 2, 1").

**Expected:** one bill succeeds. The other gets **"out of stock"**, and nothing is saved for it. Stock is 0, never −1. The database locks the batch row (`SELECT … FOR UPDATE`, NFR-02), so the second checkout waits, then fails and rolls back.

## 4. Flexible units — EC-03, EC-04 (2 min)

1. Scan `2000000010076` (**Eggs, dozen**) with quantity 1.
2. Type `tomato`, pick **Tomatoes · Kilogram**, and enter **0.75** kg in the weight box.
3. Complete the bill. Then, as manager, look at **Stock** for eggs and tomatoes.

**Expected:** egg stock drops by **12 pieces**, and the line is charged the **dozen price** (not 12 × piece price). Tomatoes drop by **750 g** from the crate batch. Trying 1.5 packs of a packaged item is refused (FR-PRD-05).

## 5. Expired stock and unknown barcode — EC-05, EC-11 (1 min)

1. Scan `2000000010885` (Fresh Cream). **Expected:** refused, because only expired stock is left.
2. Scan `1234567890123`. **Expected:** a clear "not found, search by name" message.
3. As manager, open **Alerts → Expired**. Fresh Cream is listed.

## 6. Restocking — FR-DSS-01/02, SRS "ROP 55 vs stock 45" (2 min)

1. Log in as **manager** → **Smart insights → What to reorder**.
2. Pick a flagged row and read out the formula on the screen: *average daily demand × seasonal factor × lead time + safety stock*.
3. Show the suggested order (target − stock − already on order, in whole cartons). Click it to start a purchase order.

**Expected:** items whose stock is at or below their reorder point are flagged with a suggested quantity. The exact SRS example (10/day × 4 days + 15 = **55**, stock **45** → flagged) is an automated test: run `npm run test:unit` and show the first line.

## 7. Forecast and supplier ranking — FR-DSS-03..05 (2 min)

1. **Demand forecast** tab: choose **UHT Milk 1 L**. The chart shows daily sales and the 7-day moving-average line, with the method, period and accuracy written under it.
2. **Best supplier** tab: choose **Basmati Rice** (three suppliers).

**Expected:** three suppliers ranked with **price score, delivery score, reliability** and the final score, using weights 0.50 / 0.30 / 0.20. The weights can be changed in Settings.

*Say honestly:* forecast accuracy is about 40% because the simulated sales are noisy. The page shows this number rather than hiding it.

## 8. Near-expiry markdown — FR-PRC-05, FR-DSS-07 (1 min)

1. **Expiry discounts** tab. Yogurt batch A (1 day left) has a **30%** suggestion waiting.
2. Approve it. Try a percentage that would sell below cost; it is refused with the maximum allowed shown.

## 9. Price change during an open bill — EC-06 (2 min)

1. Window 1: cashier1 scans **UHT Milk 1 L** and leaves the bill open.
2. Window 2: log in as manager → **Products → UHT Milk 1 L → New price**. The earliest start date is **tomorrow**. Save a lower price.
3. Window 1: complete the bill.

**Expected:** the bill uses the **old** price, the one fetched when the item was added. The new price shows in the price history from tomorrow. *Why:* prices are stored per day (BR-06), so a change always starts on a new day and never changes a bill halfway through.

## 10. Returns — EC-07, BR-08/09 (1 min)

1. **Bills & returns** → find the bill from step 9 by its number → **Return items** → 1 item.

**Expected:** the refund is the amount actually **paid** on that bill, not today's or tomorrow's price. Returning more than was bought is refused. Frozen or meat items cannot be returned (FR-RET-04). A refund above Rs 2,000 asks for a manager's password.

## 11. Suppliers: partial delivery and partial payment — EC-08, EC-13 (2 min)

1. Manager → **Purchase orders** → the open order for **100 packs of mineral water** → **Receive delivery**.
2. Enter **80 received, 75 accepted**, reason "Damaged".
   **Expected:** 5 rejected, the order stays **PARTIAL**, and the supplier is owed for 75 only.
3. **Suppliers** → that supplier → **Record payment** of part of the balance.
   **Expected:** the balance drops by exactly that amount, and the rest stays due on the oldest deliveries.

## 12. Suspicious activity — FR-DSS-08 (1 min)

1. Window 1, cashier1: add an item and give an extra discount above **10%**. A manager approval pops up; manager enters their password.
2. Log in as **admin** → **Alerts**.

**Expected:** the big discount is listed as **suspicious**, along with the stock adjustment that cashier2 made without a stock count (seeded). The admin marks it **Reviewed**.

## 13. Shift close — EC-12 (1 min)

1. cashier1 → **Close shift**, and enter counted cash Rs 150 less than expected.

**Expected:** a **shortage of Rs 150** is saved, an alert is raised, and it shows in **Reports → Cashier shifts**.

## 14. Reports — FR-REP (2 min)

1. Admin → **Reports → Overview**: choose this month, then the last 12 months. Point out the comparison with the previous period and the same period last year.
2. **Profit & loss**: month by month, with money in vs money out.
3. **Sales breakdown** by category, cashier and hour. Download a CSV.

**Expected:** a full year of figures loads in a few seconds (under 5 s, NFR-04): about 20,600 bills, Rs 40 M net sales, about 16% gross margin, and a small net profit after rent and salaries.

## 15. Backup and restore — NFR-07 (1 min, optional)

```
npm run db:backup
npm run db:restore
```

**Expected:** "Restore check passed: 47 tables, … rows, 18 views, 28 triggers, 11 procedures." The restore goes into the test database, so the live data is safe.

---

## If something goes wrong

| Problem | Fix |
|---|---|
| "Database status: not connected" | Start MySQL (Services → MySQL80), check `.env` |
| A scenario's data is already used up | Run `npm run db:reset` again (15 min) or `npm run db:reset -- --days=30` (faster, but reports have less history) |
| Login says "too many attempts" | Wait 15 minutes or restart the app |
| Second cashier is logged out | Use a private/incognito window for the second login |
