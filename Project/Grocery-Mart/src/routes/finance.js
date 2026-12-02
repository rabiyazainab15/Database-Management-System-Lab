// /api/finance: every rupee in or out (FR-FIN-01..06, FR-ALR-03, BR-12, BR-13)
// Money rows are never edited or deleted (database triggers refuse it). A mistake is
// corrected with a reversing entry: a new row with the exact negative amount.
const express = require('express');
const pool = require('../db');
const { can } = require('../auth');
const { HttpError, check } = require('../http');
const { logActivity } = require('../activity');

const router = express.Router();
const METHODS = ['CASH', 'CARD', 'JAZZCASH', 'EASYPAISA', 'BANK_TRANSFER'];

function money(v, name) {
  const n = Math.round(Number(v) * 100) / 100;
  if (!Number.isFinite(n) || n <= 0) throw new HttpError(400, `${name} must be above 0.`);
  if (n > 100000000) throw new HttpError(400, `${name} is too large.`);
  return n;
}
// local date as YYYY-MM-DD (toISOString would shift it to UTC, i.e. the previous day in Pakistan)
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const r2 = (n) => Math.round(n * 100) / 100;

// ---------- headline numbers ----------
router.get('/summary', can('finance.view'), async (req, res) => {
  const [[m]] = await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN direction = 'IN' THEN amount END), 0) AS moneyIn,
            COALESCE(SUM(CASE WHEN direction = 'OUT' THEN amount END), 0) AS moneyOut,
            COALESCE(SUM(CASE WHEN direction = 'IN' AND method_code = 'CASH' THEN amount WHEN direction = 'OUT' AND method_code = 'CASH' THEN -amount END), 0) AS cashNet
     FROM v_cash_book WHERE entry_date >= DATE_FORMAT(CURDATE(), '%Y-%m-01')`);
  const [[p]] = await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN direction = 'IN' THEN amount END), 0) AS moneyIn,
            COALESCE(SUM(CASE WHEN direction = 'OUT' THEN amount END), 0) AS moneyOut
     FROM v_cash_book WHERE entry_date >= DATE_FORMAT(CURDATE() - INTERVAL 1 MONTH, '%Y-%m-01')
       AND entry_date < CURDATE() - INTERVAL 1 MONTH + INTERVAL 1 DAY`);
  const [[s]] = await pool.query(
    'SELECT COALESCE(SUM(balance), 0) AS owed, COALESCE(SUM(overdue_amount), 0) AS overdue FROM v_supplier_balance');
  const [[e]] = await pool.query(
    "SELECT COALESCE(SUM(amount), 0) AS expenses FROM expenses WHERE expense_date >= DATE_FORMAT(CURDATE(), '%Y-%m-01')");
  res.json({ month: m, sameDaysLastMonth: p, suppliers: s, expensesThisMonth: e.expenses });
});

// ---------- cash book (FR-FIN-05): opening, in, out, closing per day; cash and online apart ----------
router.get('/cashbook', can('finance.view'), async (req, res) => {
  const today = new Date();
  const from = check.date(req.query.from, 'From') || ymd(new Date(today.getFullYear(), today.getMonth(), 1));
  const to = check.date(req.query.to, 'To') || ymd(today);
  if (to < from) throw new HttpError(400, 'The end date is before the start date.');
  const [[open]] = await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN method_code = 'CASH' THEN IF(direction = 'IN', amount, -amount) END), 0) AS cash,
            COALESCE(SUM(CASE WHEN method_code <> 'CASH' THEN IF(direction = 'IN', amount, -amount) END), 0) AS online
     FROM v_cash_book WHERE entry_date < ?`, [from]);
  const [days] = await pool.query(
    `SELECT DATE_FORMAT(entry_date, '%Y-%m-%d') AS day,
            COALESCE(SUM(CASE WHEN direction = 'IN'  AND method_code = 'CASH'  THEN amount END), 0) AS cashIn,
            COALESCE(SUM(CASE WHEN direction = 'OUT' AND method_code = 'CASH'  THEN amount END), 0) AS cashOut,
            COALESCE(SUM(CASE WHEN direction = 'IN'  AND method_code <> 'CASH' THEN amount END), 0) AS onlineIn,
            COALESCE(SUM(CASE WHEN direction = 'OUT' AND method_code <> 'CASH' THEN amount END), 0) AS onlineOut
     FROM v_cash_book WHERE entry_date BETWEEN ? AND ? GROUP BY entry_date ORDER BY entry_date`, [from, to]);
  let cash = r2(Number(open.cash));
  let online = r2(Number(open.online));
  const rows = days.map((d) => {
    const row = { ...d, openingCash: cash, openingOnline: online };
    cash = r2(cash + d.cashIn - d.cashOut);
    online = r2(online + d.onlineIn - d.onlineOut);
    return { ...row, closingCash: cash, closingOnline: online };
  });
  const [bySource] = await pool.query(
    `SELECT direction, source, method_code AS method, COUNT(*) AS n, SUM(amount) AS amount
     FROM v_cash_book WHERE entry_date BETWEEN ? AND ? GROUP BY direction, source, method_code ORDER BY direction, amount DESC`, [from, to]);
  res.json({ from, to, opening: { cash: Number(open.cash), online: Number(open.online) }, closing: { cash, online }, rows, bySource });
});

// Every entry of one day (drill-down from the cash book)
router.get('/entries', can('finance.view'), async (req, res) => {
  const day = check.date(req.query.day, 'Day', { optional: false });
  const [rows] = await pool.query(
    `SELECT entry_time AS time, direction, method_code AS method, amount, source, source_id AS sourceId, description
     FROM v_cash_book WHERE entry_date = ? AND source <> 'SALE'
     UNION ALL
     SELECT MAX(entry_time), 'IN', method_code, SUM(amount), 'SALES', COUNT(*), CONCAT(COUNT(*), ' bill payments')
     FROM v_cash_book WHERE entry_date = ? AND source = 'SALE' GROUP BY method_code
     ORDER BY time`, [day, day]);
  res.json(rows);
});

// ---------- supplier payments (FR-FIN-03, EC-13 partial payments) ----------
router.get('/supplier-payments', can('finance.view', 'supplier_payments.manage'), async (req, res) => {
  const supplierId = check.int(req.query.supplierId, 'Supplier', { optional: true });
  const [rows] = await pool.query(
    `SELECT p.supplier_payment_id AS id, p.supplier_id AS supplierId, s.name AS supplier, p.amount, p.method_code AS method,
            p.reference_no AS reference, p.paid_at AS paidAt, u.full_name AS paidBy, p.reverses_payment_id AS reverses,
            (SELECT r.supplier_payment_id FROM supplier_payments r WHERE r.reverses_payment_id = p.supplier_payment_id) AS reversedBy
     FROM supplier_payments p JOIN suppliers s ON s.supplier_id = p.supplier_id JOIN users u ON u.user_id = p.paid_by
     ${supplierId ? 'WHERE p.supplier_id = ?' : ''}
     ORDER BY p.paid_at DESC, p.supplier_payment_id DESC LIMIT 200`, supplierId ? [supplierId] : []);
  res.json(rows);
});

router.post('/supplier-payments', can('supplier_payments.manage'), async (req, res) => {
  const supplierId = check.int(req.body.supplierId, 'Supplier');
  const amount = money(req.body.amount, 'Amount');
  const method = METHODS.includes(req.body.method) ? req.body.method : null;
  if (!method) throw new HttpError(400, 'Choose how it was paid.');
  const ref = req.body.referenceNo ? check.text(req.body.referenceNo, 'Reference', { max: 60 }) : null;
  if (method !== 'CASH' && !ref) throw new HttpError(400, 'Enter the transfer or cheque reference.');
  const id = await pool.inTransaction(req.user.id, async (conn) => {
    // lock the supplier row so two people cannot overpay at the same time
    const [[s]] = await conn.query('SELECT name FROM suppliers WHERE supplier_id = ? FOR UPDATE', [supplierId]);
    if (!s) throw new HttpError(404, 'Supplier not found.');
    const [[b]] = await conn.query('SELECT balance FROM v_supplier_balance WHERE supplier_id = ?', [supplierId]);
    if (amount > Number(b.balance) + 0.001) throw new HttpError(400, `That is more than the Rs ${Number(b.balance).toLocaleString()} we owe ${s.name}.`);
    const [r] = await conn.query(
      'INSERT INTO supplier_payments (supplier_id, amount, method_code, reference_no, paid_by, paid_at) VALUES (?, ?, ?, ?, ?, NOW())',
      [supplierId, amount, method, ref, req.user.id]);
    await logActivity(req, { action: 'SUPPLIER_PAYMENT', entity: 'supplier_payments', entityId: r.insertId, details: { supplier: s.name, amount, method } }, conn);
    return r.insertId;
  });
  res.status(201).json({ id });
});

router.post('/supplier-payments/:id/reverse', can('supplier_payments.manage'), async (req, res) => {
  const id = check.int(req.params.id, 'Payment');
  const reason = check.text(req.body.reason, 'Reason', { min: 3, max: 50 });
  const newId = await pool.inTransaction(req.user.id, async (conn) => {
    const [[p]] = await conn.query('SELECT * FROM supplier_payments WHERE supplier_payment_id = ? FOR UPDATE', [id]);
    if (!p) throw new HttpError(404, 'Payment not found.');
    if (p.amount < 0) throw new HttpError(400, 'A reversing entry cannot be reversed.');
    const [[done]] = await conn.query('SELECT 1 AS x FROM supplier_payments WHERE reverses_payment_id = ?', [id]);
    if (done) throw new HttpError(400, 'This payment is already reversed.');
    const [r] = await conn.query(
      `INSERT INTO supplier_payments (supplier_id, amount, method_code, reference_no, reverses_payment_id, paid_by, paid_at)
       VALUES (?, ?, ?, ?, ?, ?, NOW())`, [p.supplier_id, -p.amount, p.method_code, `REV: ${reason}`.slice(0, 60), id, req.user.id]);
    await logActivity(req, { action: 'SUPPLIER_PAYMENT_REVERSED', entity: 'supplier_payments', entityId: r.insertId, details: { reverses: id, amount: p.amount, reason } }, conn);
    return r.insertId;
  });
  res.status(201).json({ id: newId });
});

// What falls due: GRNs not fully paid, oldest first (FR-ALR-03)
router.get('/dues', can('finance.view', 'supplier_payments.manage'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT d.grn_id AS grnId, d.supplier_id AS supplierId, s.name AS supplier, d.received_at AS receivedAt,
            d.due_date AS dueDate, DATEDIFF(d.due_date, CURDATE()) AS daysLeft, d.amount, d.unpaid_amount AS unpaid
     FROM v_supplier_grn_dues d JOIN suppliers s ON s.supplier_id = d.supplier_id
     WHERE d.unpaid_amount > 0 ORDER BY d.due_date, d.grn_id LIMIT 200`);
  res.json(rows);
});

// ---------- operating expenses (FR-FIN-04) ----------
router.get('/expense-categories', can('finance.view', 'expenses.manage'), async (req, res) => {
  const [rows] = await pool.query('SELECT expense_category_id AS id, name FROM expense_categories ORDER BY name');
  res.json(rows);
});

router.get('/expenses', can('finance.view', 'expenses.manage'), async (req, res) => {
  const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : null;
  const categoryId = check.int(req.query.categoryId, 'Category', { optional: true });
  const where = [];
  const params = [];
  if (month) { where.push("DATE_FORMAT(e.expense_date, '%Y-%m') = ?"); params.push(month); }
  if (categoryId) { where.push('e.expense_category_id = ?'); params.push(categoryId); }
  const [rows] = await pool.query(
    `SELECT e.expense_id AS id, e.expense_date AS date, c.name AS category, e.expense_category_id AS categoryId, e.amount,
            e.method_code AS method, e.description, u.full_name AS recordedBy, e.reverses_expense_id AS reverses,
            (SELECT r.expense_id FROM expenses r WHERE r.reverses_expense_id = e.expense_id) AS reversedBy
     FROM expenses e JOIN expense_categories c ON c.expense_category_id = e.expense_category_id JOIN users u ON u.user_id = e.recorded_by
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY e.expense_date DESC, e.expense_id DESC LIMIT 300`, params);
  const [byMonth] = await pool.query(
    `SELECT DATE_FORMAT(expense_date, '%Y-%m') AS month, c.name AS category, SUM(e.amount) AS amount
     FROM expenses e JOIN expense_categories c ON c.expense_category_id = e.expense_category_id
     WHERE e.expense_date >= DATE_FORMAT(CURDATE() - INTERVAL 11 MONTH, '%Y-%m-01')
     GROUP BY month, c.name ORDER BY month`);
  res.json({ rows, byMonth });
});

router.post('/expenses', can('expenses.manage'), async (req, res) => {
  const categoryId = check.int(req.body.categoryId, 'Category');
  const amount = money(req.body.amount, 'Amount');
  const method = METHODS.includes(req.body.method) ? req.body.method : null;
  if (!method) throw new HttpError(400, 'Choose how it was paid.');
  const date = check.date(req.body.date, 'Date', { optional: false });
  const [[today]] = await pool.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS d");
  if (date > today.d) throw new HttpError(400, 'An expense cannot be in the future.');
  const description = req.body.description ? check.text(req.body.description, 'Description', { max: 200 }) : null;
  const [r] = await pool.withUser(req.user.id, (conn) => conn.query(
    'INSERT INTO expenses (expense_category_id, amount, method_code, expense_date, description, recorded_by) VALUES (?, ?, ?, ?, ?, ?)',
    [categoryId, amount, method, date, description, req.user.id]));
  await logActivity(req, { action: 'EXPENSE_RECORDED', entity: 'expenses', entityId: r.insertId, details: { amount, method } });
  res.status(201).json({ id: r.insertId });
});

router.post('/expenses/:id/reverse', can('expenses.manage'), async (req, res) => {
  const id = check.int(req.params.id, 'Expense');
  const reason = check.text(req.body.reason, 'Reason', { min: 3, max: 150 });
  const newId = await pool.inTransaction(req.user.id, async (conn) => {
    const [[e]] = await conn.query('SELECT * FROM expenses WHERE expense_id = ? FOR UPDATE', [id]);
    if (!e) throw new HttpError(404, 'Expense not found.');
    if (e.amount < 0) throw new HttpError(400, 'A reversing entry cannot be reversed.');
    const [[done]] = await conn.query('SELECT 1 AS x FROM expenses WHERE reverses_expense_id = ?', [id]);
    if (done) throw new HttpError(400, 'This expense is already reversed.');
    const [r] = await conn.query(
      `INSERT INTO expenses (expense_category_id, amount, method_code, expense_date, description, recorded_by, reverses_expense_id)
       VALUES (?, ?, ?, CURDATE(), ?, ?, ?)`, [e.expense_category_id, -e.amount, e.method_code, `Reversal: ${reason}`, req.user.id, id]);
    await logActivity(req, { action: 'EXPENSE_REVERSED', entity: 'expenses', entityId: r.insertId, details: { reverses: id, amount: e.amount, reason } }, conn);
    return r.insertId;
  });
  res.status(201).json({ id: newId });
});

module.exports = router;
