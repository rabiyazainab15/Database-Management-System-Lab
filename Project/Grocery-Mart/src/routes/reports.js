// /api/reports (FR-REP-01..12, FR-REP-14). Every report takes a date range and is compared with
// the previous period of the same length and the same dates last year (FR-REP-06).
// Profit always uses the exact cost of the batches that were sold (BR-10).
const express = require('express');
const pool = require('../db');
const { can } = require('../auth');
const { HttpError, check } = require('../http');

const router = express.Router();
router.use(can('reports.view'));

// ---------- dates ----------
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parse = (s) => new Date(`${s}T00:00:00`);
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
const days = (a, b) => Math.round((parse(b) - parse(a)) / 86400000) + 1;
function range(q) {
  const today = ymd(new Date());
  const from = check.date(q.from, 'From') || `${today.slice(0, 7)}-01`;
  const to = check.date(q.to, 'To') || today;
  if (to < from) throw new HttpError(400, 'The end date is before the start date.');
  if (days(from, to) > 800) throw new HttpError(400, 'Choose a range of at most two years.');
  const n = days(from, to);
  const lastYear = (s) => { const d = parse(s); d.setFullYear(d.getFullYear() - 1); return ymd(d); };
  return { from, to, n, prev: { from: addDays(from, -n), to: addDays(from, -1) }, ly: { from: lastYear(from), to: lastYear(to) } };
}

// net sales, COGS and counts for a range (one pass, no view, for speed: NFR-04)
async function totals(from, to) {
  const [[t]] = await pool.query(
    `SELECT COUNT(DISTINCT s.sale_id) AS bills,
            COALESCE(SUM(sl.line_total + sl.discount_amount + sl.manual_discount), 0) AS gross,
            COALESCE(SUM(sl.discount_amount + sl.manual_discount), 0) AS discounts,
            COALESCE(SUM(sl.tax_amount), 0) AS tax,
            COALESCE(SUM(sl.line_total), 0) AS total,
            COALESCE(SUM(sl.line_total - sl.tax_amount), 0) AS netSales,
            COALESCE(SUM(c.cogs), 0) AS cogs,
            COUNT(sl.sale_line_id) AS lineCount
     FROM sales s
     JOIN sale_lines sl ON sl.sale_id = s.sale_id
     JOIN (SELECT b.sale_line_id, SUM(b.base_quantity * b.unit_cost) AS cogs
           FROM sale_line_batches b JOIN sale_lines l2 ON l2.sale_line_id = b.sale_line_id
           JOIN sales s2 ON s2.sale_id = l2.sale_id
           WHERE s2.status = 'COMPLETED' AND s2.completed_at >= ? AND s2.completed_at < ? + INTERVAL 1 DAY
           GROUP BY b.sale_line_id) c ON c.sale_line_id = sl.sale_line_id
     WHERE s.status = 'COMPLETED' AND s.completed_at >= ? AND s.completed_at < ? + INTERVAL 1 DAY`, [from, to, from, to]);
  // customer returns reduce sales and give back the cost of resellable items
  const [[r]] = await pool.query(
    `SELECT COALESCE(SUM(rl.refund_amount), 0) AS refunds,
            COALESCE(SUM(rl.refund_amount * 100 / (100 + sl.tax_rate)), 0) AS refundsNet,
            COALESCE(SUM(CASE WHEN rl.item_condition = 'RESELLABLE' THEN rl.base_quantity * b.unit_cost END), 0) AS cogsBack
     FROM sale_returns r JOIN sale_return_lines rl ON rl.sale_return_id = r.sale_return_id
     JOIN sale_lines sl ON sl.sale_line_id = rl.sale_line_id
     JOIN sale_line_batches b ON b.sale_line_id = rl.sale_line_id AND b.batch_id = rl.batch_id
     WHERE r.created_at >= ? AND r.created_at < ? + INTERVAL 1 DAY`, [from, to]);
  const [[w]] = await pool.query(
    `SELECT COALESCE(SUM(-m.quantity * b.cost_per_base_unit), 0) AS writeOffs
     FROM stock_movements m JOIN batches b ON b.batch_id = m.batch_id
     WHERE m.movement_type IN ('DAMAGE', 'EXPIRY') AND m.created_at >= ? AND m.created_at < ? + INTERVAL 1 DAY`, [from, to]);
  const [[adj]] = await pool.query(
    `SELECT COALESCE(SUM(-m.quantity * b.cost_per_base_unit), 0) AS countLoss
     FROM stock_movements m JOIN batches b ON b.batch_id = m.batch_id
     WHERE m.movement_type = 'ADJUSTMENT' AND m.created_at >= ? AND m.created_at < ? + INTERVAL 1 DAY`, [from, to]);
  const [[e]] = await pool.query('SELECT COALESCE(SUM(amount), 0) AS expenses FROM expenses WHERE expense_date BETWEEN ? AND ?', [from, to]);
  const netSales = t.netSales - r.refundsNet;
  const cogs = t.cogs - r.cogsBack;
  const grossProfit = netSales - cogs;
  const losses = w.writeOffs + adj.countLoss;
  return {
    bills: t.bills, lines: t.lineCount, gross: t.gross, discounts: t.discounts, tax: t.tax, total: t.total,
    avgBill: t.bills ? t.total / t.bills : 0, refunds: r.refunds,
    netSales, cogs, grossProfit, grossMargin: netSales ? (grossProfit / netSales) * 100 : 0,
    writeOffs: w.writeOffs, countLoss: adj.countLoss, expenses: e.expenses,
    netProfit: grossProfit - losses - e.expenses,
  };
}

// FR-REP-01/03/04/06/11/14: headline report for the chosen period
router.get('/summary', async (req, res) => {
  const r = range(req.query);
  const [cur, prev, ly] = await Promise.all([totals(r.from, r.to), totals(r.prev.from, r.prev.to), totals(r.ly.from, r.ly.to)]);
  const byMonth = r.n > 62;
  const [trend] = await pool.query(
    `SELECT DATE_FORMAT(s.completed_at, ?) AS k, COUNT(*) AS bills, SUM(s.grand_total) AS sales
     FROM sales s WHERE s.status = 'COMPLETED' AND s.completed_at >= ? AND s.completed_at < ? + INTERVAL 1 DAY
     GROUP BY k ORDER BY k`, [byMonth ? '%Y-%m' : '%Y-%m-%d', r.from, r.to]);
  const [payments] = await pool.query(
    `SELECT p.method_code AS method, m.name, m.is_online AS online, COUNT(*) AS n, SUM(p.amount) AS amount
     FROM sale_payments p JOIN sales s ON s.sale_id = p.sale_id JOIN payment_methods m ON m.method_code = p.method_code
     WHERE s.status = 'COMPLETED' AND s.completed_at >= ? AND s.completed_at < ? + INTERVAL 1 DAY
     GROUP BY p.method_code ORDER BY amount DESC`, [r.from, r.to]);
  const [taxes] = await pool.query(
    `SELECT sl.tax_rate AS rate, COALESCE(t.name, CONCAT(sl.tax_rate, '%')) AS name, SUM(sl.line_total - sl.tax_amount) AS taxable, SUM(sl.tax_amount) AS tax
     FROM sale_lines sl JOIN sales s ON s.sale_id = sl.sale_id
     LEFT JOIN tax_classes t ON t.rate = sl.tax_rate
     WHERE s.status = 'COMPLETED' AND s.completed_at >= ? AND s.completed_at < ? + INTERVAL 1 DAY
     GROUP BY sl.tax_rate, t.name ORDER BY sl.tax_rate`, [r.from, r.to]);
  const [top] = await pool.query(
    `SELECT p.product_id AS id, p.name, SUM(sl.line_total) AS revenue, SUM(sl.base_quantity) AS qty, p.base_unit AS unit
     FROM sale_lines sl JOIN sales s ON s.sale_id = sl.sale_id JOIN product_units u ON u.product_unit_id = sl.product_unit_id
     JOIN products p ON p.product_id = u.product_id
     WHERE s.status = 'COMPLETED' AND s.completed_at >= ? AND s.completed_at < ? + INTERVAL 1 DAY
     GROUP BY p.product_id ORDER BY revenue DESC LIMIT 8`, [r.from, r.to]);
  res.json({ range: r, current: cur, previous: prev, lastYear: ly, trend: { byMonth, rows: trend }, payments, taxes, top });
});

// FR-REP-04/09/14: profit & loss and money in/out, month by month (last 12 months)
router.get('/pnl-monthly', async (req, res) => {
  const months = Math.min(24, Math.max(3, Number(req.query.months) || 12));
  const out = [];
  const now = new Date();
  for (let i = months - 1; i >= 0; i--) {
    const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const end = i === 0 ? now : new Date(now.getFullYear(), now.getMonth() - i + 1, 0);
    out.push({ month: ymd(start).slice(0, 7), from: ymd(start), to: ymd(end) });
  }
  const rows = await Promise.all(out.map(async (m) => ({ ...m, ...(await totals(m.from, m.to)) })));
  const [money] = await pool.query(
    `SELECT DATE_FORMAT(entry_date, '%Y-%m') AS month,
            SUM(CASE WHEN direction = 'IN' THEN amount END) AS moneyIn, SUM(CASE WHEN direction = 'OUT' THEN amount END) AS moneyOut
     FROM v_cash_book WHERE entry_date >= ? GROUP BY month`, [out[0].from]);
  const mm = new Map(money.map((m) => [m.month, m]));
  res.json(rows.map((r) => ({ ...r, moneyIn: (mm.get(r.month) || {}).moneyIn || 0, moneyOut: (mm.get(r.month) || {}).moneyOut || 0 })));
});

// FR-REP-02/05: sales and margin by department, category, product, cashier, counter, hour or weekday
router.get('/breakdown', async (req, res) => {
  const r = range(req.query);
  const BY = {
    department: ['d.category_id', 'd.name', 'JOIN v_category_paths cp ON cp.category_id = p.category_id JOIN categories d ON d.category_id = cp.department_id'],
    category: ['p.category_id', 'cp.path', 'JOIN v_category_paths cp ON cp.category_id = p.category_id'],
    product: ['p.product_id', 'p.name', ''],
    cashier: ['sh.cashier_id', 'us.full_name', 'JOIN users us ON us.user_id = sh.cashier_id'],
    counter: ['sh.counter_id', 'co.name', 'JOIN counters co ON co.counter_id = sh.counter_id'],
    hour: ['HOUR(s.completed_at)', "CONCAT(LPAD(HOUR(s.completed_at), 2, '0'), ':00')", ''],
    weekday: ['WEEKDAY(s.completed_at)', 'DAYNAME(s.completed_at)', ''],
  };
  const by = BY[req.query.by] ? req.query.by : 'department';
  const [key, label, joins] = BY[by];
  const [rows] = await pool.query(
    `SELECT ${key} AS k, ANY_VALUE(${label}) AS label, COUNT(DISTINCT s.sale_id) AS bills, COUNT(*) AS lineCount,
            SUM(sl.base_quantity) AS qty, ANY_VALUE(p.base_unit) AS unit,
            SUM(sl.line_total) AS total, SUM(sl.line_total - sl.tax_amount) AS netSales,
            SUM(sl.discount_amount + sl.manual_discount) AS discounts, SUM(c.cogs) AS cogs,
            SUM(sl.line_total - sl.tax_amount) - SUM(c.cogs) AS profit
     FROM sales s
     JOIN shifts sh       ON sh.shift_id = s.shift_id
     JOIN sale_lines sl   ON sl.sale_id = s.sale_id
     JOIN product_units u ON u.product_unit_id = sl.product_unit_id
     JOIN products p      ON p.product_id = u.product_id
     JOIN (SELECT b.sale_line_id, SUM(b.base_quantity * b.unit_cost) AS cogs FROM sale_line_batches b
           JOIN sale_lines l2 ON l2.sale_line_id = b.sale_line_id JOIN sales s2 ON s2.sale_id = l2.sale_id
           WHERE s2.status = 'COMPLETED' AND s2.completed_at >= ? AND s2.completed_at < ? + INTERVAL 1 DAY
           GROUP BY b.sale_line_id) c ON c.sale_line_id = sl.sale_line_id
     ${joins}
     WHERE s.status = 'COMPLETED' AND s.completed_at >= ? AND s.completed_at < ? + INTERVAL 1 DAY
     GROUP BY ${key}
     ORDER BY ${by === 'hour' || by === 'weekday' ? 'k' : 'netSales DESC'}`, [r.from, r.to, r.from, r.to]);
  const sum = rows.reduce((a, x) => a + Number(x.netSales), 0);
  res.json({ by, range: r, rows: rows.map((x) => ({ ...x, qty: by === 'product' ? x.qty : null, unit: by === 'product' ? x.unit : null,
    margin: x.netSales ? (x.profit / x.netSales) * 100 : 0, share: sum ? (x.netSales / sum) * 100 : 0 })) });
});

// FR-REP-07: best and worst sellers by quantity and by profit, and dead stock
router.get('/products', async (req, res) => {
  const r = range(req.query);
  const [rows] = await pool.query(
    `SELECT p.product_id AS id, p.code, p.name, p.base_unit AS unit, SUM(sl.base_quantity) AS qty, SUM(sl.line_total) AS revenue,
            SUM(sl.line_total - sl.tax_amount) - SUM(c.cogs) AS profit,
            (SUM(sl.line_total - sl.tax_amount) - SUM(c.cogs)) / NULLIF(SUM(sl.line_total - sl.tax_amount), 0) * 100 AS margin
     FROM sales s JOIN sale_lines sl ON sl.sale_id = s.sale_id
     JOIN product_units u ON u.product_unit_id = sl.product_unit_id JOIN products p ON p.product_id = u.product_id
     JOIN (SELECT b.sale_line_id, SUM(b.base_quantity * b.unit_cost) AS cogs FROM sale_line_batches b
           JOIN sale_lines l2 ON l2.sale_line_id = b.sale_line_id JOIN sales s2 ON s2.sale_id = l2.sale_id
           WHERE s2.status = 'COMPLETED' AND s2.completed_at >= ? AND s2.completed_at < ? + INTERVAL 1 DAY
           GROUP BY b.sale_line_id) c ON c.sale_line_id = sl.sale_line_id
     WHERE s.status = 'COMPLETED' AND s.completed_at >= ? AND s.completed_at < ? + INTERVAL 1 DAY
     GROUP BY p.product_id`, [r.from, r.to, r.from, r.to]);
  const [[ds]] = await pool.query("SELECT CAST(setting_value AS UNSIGNED) AS d FROM settings WHERE setting_key = 'dead_stock_days'");
  const [dead] = await pool.query(
    `SELECT p.product_id AS id, p.code, p.name, st.sellable_qty AS qty, p.base_unit AS unit, st.stock_value AS value,
            (SELECT MAX(s.completed_at) FROM sales s JOIN sale_lines sl ON sl.sale_id = s.sale_id JOIN product_units u ON u.product_unit_id = sl.product_unit_id
             WHERE u.product_id = p.product_id AND s.status = 'COMPLETED') AS lastSale
     FROM products p JOIN v_product_stock st ON st.product_id = p.product_id
     WHERE p.is_active AND st.total_qty > 0
     HAVING lastSale IS NULL OR lastSale < CURDATE() - INTERVAL ? DAY
     ORDER BY value DESC`, [ds.d]);
  const by = (k, dir) => [...rows].sort((a, b) => (dir * (b[k] - a[k]))).slice(0, 8);
  res.json({ range: r, bestQty: by('qty', 1), worstQty: by('qty', -1), bestProfit: by('profit', 1), worstProfit: by('profit', -1),
    lowMargin: [...rows].sort((a, b) => a.margin - b.margin).slice(0, 8), dead, deadDays: ds.d });
});

// FR-REP-08: seasonal demand by weekday, month and event, with a seasonal factor per product
router.get('/seasonal', async (req, res) => {
  const [weekday] = await pool.query(
    `SELECT WEEKDAY(completed_at) AS k, DAYNAME(completed_at) AS label, COUNT(*) / COUNT(DISTINCT DATE(completed_at)) AS billsPerDay,
            SUM(grand_total) / COUNT(DISTINCT DATE(completed_at)) AS salesPerDay
     FROM sales WHERE status = 'COMPLETED' AND completed_at >= CURDATE() - INTERVAL 1 YEAR GROUP BY k, label ORDER BY k`);
  const [month] = await pool.query(
    `SELECT DATE_FORMAT(completed_at, '%Y-%m') AS k, SUM(grand_total) / COUNT(DISTINCT DATE(completed_at)) AS salesPerDay, SUM(grand_total) AS sales
     FROM sales WHERE status = 'COMPLETED' AND completed_at >= CURDATE() - INTERVAL 1 YEAR GROUP BY k ORDER BY k`);
  // daily demand of every product in each event vs its normal daily demand over the year
  const [events] = await pool.query(
    `SELECT e.name, MIN(e.start_date) AS start, MAX(e.end_date) AS end,
            SUM(DATEDIFF(LEAST(e.end_date, CURDATE() - INTERVAL 1 DAY), GREATEST(e.start_date, CURDATE() - INTERVAL 1 YEAR)) + 1) AS days
     FROM seasonal_events e
     WHERE e.end_date >= CURDATE() - INTERVAL 1 YEAR AND e.start_date < CURDATE()
     GROUP BY e.name`);
  const [[yearDays]] = await pool.query(
    "SELECT COUNT(DISTINCT DATE(completed_at)) AS d FROM sales WHERE status = 'COMPLETED' AND completed_at >= CURDATE() - INTERVAL 1 YEAR");
  const [factors] = await pool.query(
    `SELECT p.product_id AS id, p.name, e.name AS event, SUM(sl.base_quantity) AS qty, p.base_unit AS unit
     FROM sale_lines sl JOIN sales s ON s.sale_id = sl.sale_id AND s.status = 'COMPLETED'
     JOIN product_units u ON u.product_unit_id = sl.product_unit_id JOIN products p ON p.product_id = u.product_id
     JOIN seasonal_events e ON DATE(s.completed_at) BETWEEN e.start_date AND e.end_date
     WHERE s.completed_at >= CURDATE() - INTERVAL 1 YEAR
     GROUP BY p.product_id, e.name`);
  const [base] = await pool.query(
    `SELECT u.product_id AS id, SUM(sl.base_quantity) AS qty FROM sale_lines sl JOIN sales s ON s.sale_id = sl.sale_id AND s.status = 'COMPLETED'
     JOIN product_units u ON u.product_unit_id = sl.product_unit_id WHERE s.completed_at >= CURDATE() - INTERVAL 1 YEAR GROUP BY u.product_id`);
  const baseDaily = new Map(base.map((b) => [b.id, b.qty / Math.max(1, yearDays.d)]));
  const eventDays = new Map(events.map((e) => [e.name, Number(e.days)]));
  const byProduct = {};
  for (const f of factors) {
    const d = eventDays.get(f.event);
    const bd = baseDaily.get(f.id);
    if (!d || !bd) continue;
    (byProduct[f.id] = byProduct[f.id] || { id: f.id, name: f.name, unit: f.unit, factors: {} }).factors[f.event] = (f.qty / d) / bd;
  }
  const products = Object.values(byProduct)
    .map((p) => ({ ...p, peak: Math.max(...Object.values(p.factors)) }))
    .sort((a, b) => b.peak - a.peak);
  res.json({ weekday, month, events, products });
});

// FR-REP-10: stock value by department, write-offs by reason
router.get('/stock', async (req, res) => {
  const r = range(req.query);
  const [byDept] = await pool.query(
    `SELECT d.name, COUNT(DISTINCT st.product_id) AS products, SUM(st.stock_value) AS value,
            SUM(st.stock_status = 'LOW') AS low, SUM(st.stock_status = 'OUT') AS outOfStock
     FROM v_product_stock st JOIN v_category_paths cp ON cp.category_id = st.category_id
     JOIN categories d ON d.category_id = cp.department_id WHERE st.is_active
     GROUP BY d.category_id ORDER BY value DESC`);
  const [writeOffs] = await pool.query(
    `SELECT COALESCE(rc.code, m.movement_type) AS reason, COUNT(*) AS n, SUM(-m.quantity * b.cost_per_base_unit) AS value
     FROM stock_movements m JOIN batches b ON b.batch_id = m.batch_id LEFT JOIN reason_codes rc ON rc.reason_code_id = m.reason_code_id
     WHERE m.movement_type IN ('DAMAGE', 'EXPIRY', 'ADJUSTMENT') AND m.created_at >= ? AND m.created_at < ? + INTERVAL 1 DAY
     GROUP BY reason ORDER BY value DESC`, [r.from, r.to]);
  const [worst] = await pool.query(
    `SELECT p.name, SUM(-m.quantity * b.cost_per_base_unit) AS value
     FROM stock_movements m JOIN batches b ON b.batch_id = m.batch_id JOIN products p ON p.product_id = b.product_id
     WHERE m.movement_type IN ('DAMAGE', 'EXPIRY') AND m.created_at >= ? AND m.created_at < ? + INTERVAL 1 DAY
     GROUP BY p.product_id ORDER BY value DESC LIMIT 8`, [r.from, r.to]);
  res.json({ range: r, byDept, writeOffs, worst });
});

// FR-REP-12: cashier shifts with cash shortage or excess
router.get('/shifts', async (req, res) => {
  const r = range(req.query);
  const [rows] = await pool.query(
    `SELECT shift_id AS id, cashier, counter, opened_at AS openedAt, closed_at AS closedAt, bills, sales_total AS sales,
            expected_cash AS expected, counted_cash AS counted, difference
     FROM v_shift_summary WHERE opened_at >= ? AND opened_at < ? + INTERVAL 1 DAY ORDER BY opened_at DESC`, [r.from, r.to]);
  const people = {};
  for (const s of rows) {
    const p = (people[s.cashier] = people[s.cashier] || { cashier: s.cashier, shifts: 0, bills: 0, sales: 0, short: 0, over: 0, shortCount: 0 });
    p.shifts++; p.bills += s.bills; p.sales += Number(s.sales);
    if (s.difference < 0) { p.short += -s.difference; p.shortCount++; } else if (s.difference > 0) p.over += Number(s.difference);
  }
  res.json({ range: r, rows, cashiers: Object.values(people) });
});

module.exports = router;
