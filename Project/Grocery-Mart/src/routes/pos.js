// /api/pos: the billing counter (FR-POS-01..10, FR-PAY-01..04, FR-RET-01..05, FR-USR-05)
// Shifts, live bill quote, checkout, customers, manager approvals, held bills, receipts,
// returns and voids. Money and stock rules run inside stored procedures / transactions.
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const pool = require('../db');
const { can } = require('../auth');
const { HttpError, check } = require('../http');
const { logActivity } = require('../activity');

const router = express.Router();
const METHODS = ['CASH', 'CARD', 'JAZZCASH', 'EASYPAISA', 'BANK_TRANSFER'];

// ---------- helpers ----------
async function myOpenShift(userId, conn = pool) {
  const [[s]] = await conn.query(
    `SELECT s.shift_id AS id, s.counter_id AS counterId, c.name AS counter, s.opened_at AS openedAt, s.opening_cash AS openingCash
     FROM shifts s JOIN counters c ON c.counter_id = s.counter_id WHERE s.cashier_id = ? AND s.closed_at IS NULL`, [userId]);
  return s || null;
}
async function requireShift(req) {
  const s = await myOpenShift(req.user.id);
  if (!s) throw new HttpError(400, 'Open your shift first.');
  return s;
}
// A manager approval is a short-lived signed token, created when a manager types their
// username and password at the counter (FR-USR-05).
function readApproval(token, purpose) {
  if (!token) return null;
  try {
    const a = jwt.verify(token, process.env.SESSION_SECRET);
    if (a.purpose !== purpose) throw new Error('wrong purpose');
    return a.approverId;
  } catch {
    throw new HttpError(403, 'The manager approval has expired. Ask the manager again.');
  }
}
function cartJson(lines, approverId) {
  if (!Array.isArray(lines) || !lines.length) throw new HttpError(400, 'The bill has no items.');
  if (lines.length > 200) throw new HttpError(400, 'Too many lines on one bill.');
  return JSON.stringify(lines.map((l) => {
    const q = Number(l.quantity);
    const md = Number(l.manualDiscount || 0);
    if (!Number.isFinite(q) || q <= 0) throw new HttpError(400, 'Every quantity must be above 0.');
    if (!Number.isFinite(md) || md < 0) throw new HttpError(400, 'Discount must be 0 or more.');
    return { product_unit_id: check.int(l.unitId, 'Item'), quantity: Math.round(q * 1000) / 1000,
      manual_discount: Math.round(md * 100) / 100, discount_approved_by: md > 0 ? approverId : null };
  }));
}

// ---------- counters & shifts (FR-PAY-04) ----------
router.get('/counters', can('pos.sell'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT c.counter_id AS id, c.name, u.full_name AS busyWith
     FROM counters c
     LEFT JOIN shifts s ON s.counter_id = c.counter_id AND s.closed_at IS NULL
     LEFT JOIN users u  ON u.user_id = s.cashier_id
     WHERE c.is_active ORDER BY c.counter_id`);
  res.json(rows);
});

router.get('/shift', can('pos.sell'), async (req, res) => {
  const s = await myOpenShift(req.user.id);
  if (!s) return res.json(null);
  const [[sum]] = await pool.query(
    `SELECT bills, sales_total AS sales, cash_sales AS cashSales, cash_refunds AS cashRefunds, expected_cash AS expectedCash
     FROM v_shift_summary WHERE shift_id = ?`, [s.id]);
  const [[held]] = await pool.query(
    "SELECT COUNT(*) AS n FROM sales WHERE shift_id = ? AND status = 'HELD'", [s.id]);
  res.json({ ...s, ...sum, held: held.n });
});

router.post('/shift/open', can('pos.sell'), async (req, res) => {
  const counterId = check.int(req.body.counterId, 'Counter');
  const openingCash = Number(req.body.openingCash);
  if (!Number.isFinite(openingCash) || openingCash < 0) throw new HttpError(400, 'Opening cash must be 0 or more.');
  if (await myOpenShift(req.user.id)) throw new HttpError(400, 'You already have an open shift.');
  try {
    const [r] = await pool.query('INSERT INTO shifts (cashier_id, counter_id, opened_at, opening_cash) VALUES (?, ?, NOW(), ?)',
      [req.user.id, counterId, openingCash]);
    await logActivity(req, { action: 'SHIFT_OPEN', entity: 'shifts', entityId: r.insertId, details: { counterId, openingCash } });
    res.status(201).json({ id: r.insertId });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'Someone is already working at this counter.');
    throw err;
  }
});

router.post('/shift/close', can('pos.sell'), async (req, res) => {
  const s = await requireShift(req);
  const counted = Number(req.body.countedCash);
  if (!Number.isFinite(counted) || counted < 0) throw new HttpError(400, 'Counted cash must be 0 or more.');
  const [[held]] = await pool.query("SELECT COUNT(*) AS n FROM sales WHERE shift_id = ? AND status = 'HELD'", [s.id]);
  if (held.n) throw new HttpError(400, `Finish or delete the ${held.n} held bill(s) first.`);
  await pool.withUser(req.user.id, (conn) => conn.query('CALL sp_close_shift(?, ?, NULL)', [s.id, Math.round(counted * 100) / 100]));
  res.json({ id: s.id });
});

router.get('/shift/:id/report', can('pos.sell'), async (req, res) => {
  const id = check.int(req.params.id, 'Shift');
  const [[s]] = await pool.query('SELECT * FROM v_shift_summary WHERE shift_id = ?', [id]);
  if (!s) throw new HttpError(404, 'Shift not found.');
  if (s.cashier_id !== req.user.id && !req.user.permissions.has('pos.approve')) throw new HttpError(403, 'Not your shift.');
  const [methods] = await pool.query(
    `SELECT p.method_code AS method, COUNT(DISTINCT p.sale_id) AS bills, SUM(p.amount) AS amount
     FROM sale_payments p JOIN sales s ON s.sale_id = p.sale_id
     WHERE s.shift_id = ? AND s.status IN ('COMPLETED', 'VOIDED') GROUP BY p.method_code ORDER BY amount DESC`, [id]);
  const [refunds] = await pool.query(
    `SELECT f.method_code AS method, COUNT(*) AS n, SUM(f.amount) AS amount
     FROM refunds f JOIN sale_returns r ON r.sale_return_id = f.sale_return_id WHERE r.shift_id = ? GROUP BY f.method_code`, [id]);
  const [[voids]] = await pool.query("SELECT COUNT(*) AS n FROM sales WHERE shift_id = ? AND status = 'VOIDED'", [id]);
  res.json({ ...s, methods, refunds, voids: voids.n });
});

// ---------- product search for the counter (FR-POS-01) ----------
router.get('/search', can('pos.sell'), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  if (!q) return res.json([]);
  // One letter: names starting with it, e.g. "e" -> Eggs. Two or more letters: anywhere in the name.
  const like = q.length === 1 ? `${q}%` : `%${q}%`;
  const [rows] = await pool.query(
    `SELECT cp.product_unit_id AS unitId, cp.product_id AS productId, cp.code, cp.product_name AS name, cp.unit_name AS unitName,
            cp.price, cp.is_loose AS isLoose, cp.barcode, cp.internal_code AS internalCode,
            s.sellable_qty AS stock, p.base_unit AS baseUnit, cp.conversion_factor AS factor
     FROM v_current_prices cp
     JOIN products p        ON p.product_id = cp.product_id
     JOIN v_product_stock s ON s.product_id = cp.product_id
     WHERE cp.product_name LIKE ? OR cp.code = ? OR cp.barcode = ? OR cp.internal_code = ?
     ORDER BY cp.product_name LIKE ? DESC, cp.product_name, cp.conversion_factor
     LIMIT 24`, [like, q.toUpperCase(), q, q.toUpperCase(), `${q}%`]);
  res.json(rows.map((r) => ({ ...r, isLoose: !!r.isLoose })));
});

// ---------- live quote (FR-POS-02): same pricing as checkout, nothing saved ----------
router.post('/quote', can('pos.sell'), async (req, res) => {
  const json = cartJson(req.body.lines, null);
  const [result] = await pool.query('CALL sp_quote_cart(?)', [json]);
  const lines = result[0].map((l) => {
    const total = Math.round((l.gross - l.discount - l.manualDiscount) * 100) / 100;
    return { ...l, isLoose: !!l.isLoose, total, tax: Math.round(total * l.taxRate / (100 + l.taxRate) * 100) / 100,
      shortBy: Math.max(0, l.baseQty - l.availableBase) };
  });
  const sum = (k) => Math.round(lines.reduce((a, l) => a + l[k], 0) * 100) / 100;
  res.json({
    lines,
    subtotal: sum('gross'),
    discount: Math.round((sum('discount') + sum('manualDiscount')) * 100) / 100,
    tax: sum('tax'),
    total: sum('total'),
    items: lines.length,
  });
});

// ---------- customers at the counter (FR-CUS-01) ----------
router.get('/customers', can('pos.sell'), async (req, res) => {
  const phone = String(req.query.phone || '').replace(/[^0-9+]/g, '');
  if (phone.length < 4) return res.json([]);
  const [rows] = await pool.query(
    `SELECT customer_id AS id, phone, name, tier, points_balance AS points, spend_3m AS spend3m
     FROM v_customer_tier WHERE phone LIKE ? ORDER BY phone LIMIT 8`, [`%${phone}%`]);
  res.json(rows);
});

router.post('/customers', can('pos.sell'), async (req, res) => {
  const phone = String(req.body.phone || '').replace(/[\s-]/g, '');
  if (!/^\+?[0-9]{7,14}$/.test(phone)) throw new HttpError(400, 'Enter a valid phone number.');
  const name = req.body.name ? check.text(req.body.name, 'Name', { max: 100 }) : null;
  const [r] = await pool.query('INSERT INTO customers (phone, name) VALUES (?, ?)', [phone, name]);
  await logActivity(req, { action: 'CUSTOMER_CREATED', entity: 'customers', entityId: r.insertId });
  res.status(201).json({ id: r.insertId, phone, name, tier: 'Regular', points: 0 });
});

// ---------- manager approval at the counter (FR-USR-05) ----------
const approveLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 15, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { error: 'Too many approval attempts. Wait 15 minutes.' } });
const PURPOSES = { DISCOUNT: 'an extra discount', REFUND: 'a large refund', VOID: 'cancelling a paid bill' };

router.post('/approve', can('pos.sell'), approveLimiter, async (req, res) => {
  const purpose = req.body.purpose;
  if (!PURPOSES[purpose]) throw new HttpError(400, 'Unknown approval type.');
  const username = check.text(req.body.username, 'Manager username', { max: 40 }).toLowerCase();
  const password = check.text(req.body.password, 'Password', { max: 72 });
  const [[u]] = await pool.query(
    `SELECT u.user_id, u.full_name, u.password_hash, r.name AS role FROM users u JOIN roles r ON r.role_id = u.role_id
     WHERE u.username = ? AND u.is_active`, [username]);
  const ok = u && (await bcrypt.compare(password, u.password_hash)) && ['Admin', 'Manager'].includes(u.role);
  if (!ok) {
    await logActivity(req, { action: 'APPROVAL_REFUSED', details: { purpose, username } });
    throw new HttpError(403, 'Only an active manager or admin can approve this.');
  }
  await logActivity(req, { action: 'APPROVAL_GIVEN', details: { purpose, approver: u.full_name } });
  const token = jwt.sign({ approverId: u.user_id, purpose }, process.env.SESSION_SECRET, { expiresIn: '10m' });
  res.json({ token, approver: u.full_name });
});

// ---------- checkout (FR-POS-04, one transaction inside sp_checkout) ----------
router.post('/checkout', can('pos.sell'), async (req, res) => {
  const shift = await requireShift(req);
  const lines = Array.isArray(req.body.lines) ? req.body.lines : [];
  const approverId = lines.some((l) => Number(l.manualDiscount) > 0) ? readApproval(req.body.approvalToken, 'DISCOUNT') : null;
  const json = cartJson(lines, approverId);
  const customerId = check.int(req.body.customerId, 'Customer', { optional: true });
  const redeem = Math.max(0, Math.floor(Number(req.body.redeemPoints) || 0));
  if (!Array.isArray(req.body.payments) || !req.body.payments.length) throw new HttpError(400, 'Add a payment.');
  const payments = req.body.payments.map((p) => {
    if (!METHODS.includes(p.method)) throw new HttpError(400, 'Unknown payment method.');
    const amount = p.amount === null || p.amount === undefined || p.amount === '' ? null : Number(p.amount);
    if (amount !== null && !(amount > 0)) throw new HttpError(400, 'Payment amounts must be above 0.');
    const received = p.amountReceived === undefined || p.amountReceived === null || p.amountReceived === '' ? null : Number(p.amountReceived);
    const ref = p.referenceNo ? String(p.referenceNo).trim().slice(0, 60) : null;
    if (p.method !== 'CASH' && !ref) throw new HttpError(400, `Enter the ${p.method.replace('_', ' ').toLowerCase()} transaction reference.`);
    return { method: p.method, amount, amount_received: received, reference_no: ref };
  });

  const out = await pool.withUser(req.user.id, async (conn) => {
    await conn.query('CALL sp_checkout(?, ?, ?, ?, ?, NULL, @sale, @bill)',
      [shift.id, customerId, json, JSON.stringify(payments), redeem]);
    const [[r]] = await conn.query('SELECT @sale AS saleId, @bill AS billNo');
    return r;
  });
  // a resumed held bill is finished now: remove the hold
  const heldId = check.int(req.body.heldSaleId, 'Held bill', { optional: true });
  if (heldId) await deleteHold(heldId, shift.id);
  res.status(201).json(out);
});

// ---------- held bills (FR-POS-08) ----------
async function deleteHold(id, shiftId) {
  await pool.query("DELETE sl FROM sale_lines sl JOIN sales s ON s.sale_id = sl.sale_id WHERE s.sale_id = ? AND s.status = 'HELD' AND s.shift_id = ?", [id, shiftId]);
  await pool.query("DELETE FROM sales WHERE sale_id = ? AND status = 'HELD' AND shift_id = ?", [id, shiftId]);
}

router.get('/holds', can('pos.sell'), async (req, res) => {
  const shift = await requireShift(req);
  const [rows] = await pool.query(
    `SELECT s.sale_id AS id, s.created_at AS heldAt, s.customer_id AS customerId, c.phone, c.name AS customerName,
            COUNT(sl.sale_line_id) AS items, SUM(sl.line_total) AS total
     FROM sales s LEFT JOIN customers c ON c.customer_id = s.customer_id
     LEFT JOIN sale_lines sl ON sl.sale_id = s.sale_id
     WHERE s.shift_id = ? AND s.status = 'HELD' GROUP BY s.sale_id ORDER BY s.created_at`, [shift.id]);
  res.json(rows);
});

router.post('/holds', can('pos.sell'), async (req, res) => {
  const shift = await requireShift(req);
  const json = cartJson(req.body.lines, null);
  const customerId = check.int(req.body.customerId, 'Customer', { optional: true });
  const [result] = await pool.query('CALL sp_quote_cart(?)', [json]);
  const lines = result[0];
  const id = await pool.inTransaction(req.user.id, async (conn) => {
    const [r] = await conn.query(
      "INSERT INTO sales (bill_no, shift_id, customer_id, status) VALUES (?, ?, ?, 'HELD')",
      [`H${shift.counterId}-${Date.now()}`, shift.id, customerId]);
    for (const l of lines) {
      await conn.query(
        `INSERT INTO sale_lines (sale_id, product_unit_id, quantity, base_quantity, unit_price, tax_rate, line_total)
         VALUES (?, ?, ?, ?, ?, ?, ?)`, [r.insertId, l.unitId, l.quantity, l.baseQty, l.unitPrice, l.taxRate, l.gross]);
    }
    return r.insertId;
  });
  res.status(201).json({ id });
});

router.get('/holds/:id', can('pos.sell'), async (req, res) => {
  const shift = await requireShift(req);
  const id = check.int(req.params.id, 'Held bill');
  const [[s]] = await pool.query(
    `SELECT s.sale_id AS id, s.customer_id AS customerId, c.phone, c.name, v.tier, v.points_balance AS points
     FROM sales s LEFT JOIN customers c ON c.customer_id = s.customer_id LEFT JOIN v_customer_tier v ON v.customer_id = s.customer_id
     WHERE s.sale_id = ? AND s.status = 'HELD' AND s.shift_id = ?`, [id, shift.id]);
  if (!s) throw new HttpError(404, 'Held bill not found.');
  const [lines] = await pool.query('SELECT product_unit_id AS unitId, quantity FROM sale_lines WHERE sale_id = ? ORDER BY sale_line_id', [id]);
  res.json({ ...s, lines });
});

router.delete('/holds/:id', can('pos.sell'), async (req, res) => {
  const shift = await requireShift(req);
  await deleteHold(check.int(req.params.id, 'Held bill'), shift.id);
  res.json({ ok: true });
});

// ---------- bills & receipts (FR-POS-07, FR-POS-10) ----------
router.get('/bills', can('pos.sell', 'pos.return'), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 30) : '';
  const all = req.user.permissions.has('pos.approve');
  const where = ["s.status IN ('COMPLETED', 'VOIDED')"];
  const params = [];
  if (q) { where.push('(s.bill_no LIKE ? OR c.phone LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  else { where.push('s.completed_at >= CURDATE() - INTERVAL 1 DAY'); }
  if (!all) { where.push('sh.cashier_id = ?'); params.push(req.user.id); }
  const [rows] = await pool.query(
    `SELECT s.bill_no AS billNo, s.completed_at AS time, s.grand_total AS total, s.status, co.name AS counter, u.full_name AS cashier,
            c.phone AS customerPhone, (SELECT COUNT(*) FROM sale_lines l WHERE l.sale_id = s.sale_id) AS items,
            (SELECT COALESCE(SUM(f.amount), 0) FROM sale_returns r JOIN refunds f ON f.sale_return_id = r.sale_return_id WHERE r.sale_id = s.sale_id) AS refunded
     FROM sales s JOIN shifts sh ON sh.shift_id = s.shift_id JOIN counters co ON co.counter_id = sh.counter_id
     JOIN users u ON u.user_id = sh.cashier_id LEFT JOIN customers c ON c.customer_id = s.customer_id
     WHERE ${where.join(' AND ')} ORDER BY s.completed_at DESC LIMIT 60`, params);
  res.json(rows);
});

router.get('/bills/:billNo', can('pos.sell', 'pos.return', 'reports.view'), async (req, res) => {
  const billNo = check.text(req.params.billNo, 'Bill number', { max: 24 });
  const [[s]] = await pool.query(
    `SELECT s.sale_id AS id, s.bill_no AS billNo, s.status, s.created_at AS createdAt, s.completed_at AS completedAt,
            s.subtotal, s.discount_total AS discount, s.tax_total AS tax, s.grand_total AS total, s.void_reason AS voidReason,
            va.full_name AS voidApprovedBy, co.name AS counter, u.full_name AS cashier, sh.cashier_id AS cashierId,
            c.customer_id AS customerId, c.phone AS customerPhone, c.name AS customerName,
            DATEDIFF(CURDATE(), DATE(s.completed_at)) AS ageDays
     FROM sales s JOIN shifts sh ON sh.shift_id = s.shift_id JOIN counters co ON co.counter_id = sh.counter_id
     JOIN users u ON u.user_id = sh.cashier_id LEFT JOIN customers c ON c.customer_id = s.customer_id
     LEFT JOIN users va ON va.user_id = s.void_approved_by
     WHERE s.bill_no = ? AND s.status IN ('COMPLETED', 'VOIDED')`, [billNo]);
  if (!s) throw new HttpError(404, `Bill ${billNo} not found.`);
  if (!req.user.permissions.has('pos.approve') && !req.user.permissions.has('pos.return') && s.cashierId !== req.user.id) {
    throw new HttpError(403, 'You can only open your own bills.');
  }
  const [lines] = await pool.query(
    `SELECT sl.sale_line_id AS id, p.name, p.code, u.unit_name AS unitName, p.is_loose AS isLoose, p.base_unit AS baseUnit,
            sl.quantity, sl.base_quantity AS baseQty, sl.unit_price AS unitPrice, sl.tax_rate AS taxRate,
            sl.discount_amount + sl.manual_discount AS discount, sl.tax_amount AS tax, sl.line_total AS total, pm.name AS promotion,
            cp.returnable,
            COALESCE((SELECT SUM(r.base_quantity) FROM sale_return_lines r WHERE r.sale_line_id = sl.sale_line_id), 0) AS returnedBase
     FROM sale_lines sl
     JOIN product_units u ON u.product_unit_id = sl.product_unit_id
     JOIN products p      ON p.product_id = u.product_id
     JOIN v_category_paths cp ON cp.category_id = p.category_id
     LEFT JOIN promotions pm ON pm.promotion_id = sl.promotion_id
     WHERE sl.sale_id = ? ORDER BY sl.sale_line_id`, [s.id]);
  const [payments] = await pool.query(
    `SELECT p.method_code AS method, m.name AS methodName, p.amount, p.amount_received AS received, p.change_given AS changeGiven, p.reference_no AS reference
     FROM sale_payments p JOIN payment_methods m ON m.method_code = p.method_code WHERE p.sale_id = ? ORDER BY p.sale_payment_id`, [s.id]);
  const [taxes] = await pool.query(
    `SELECT tax_rate AS rate, SUM(line_total) - SUM(tax_amount) AS taxable, SUM(tax_amount) AS tax
     FROM sale_lines WHERE sale_id = ? GROUP BY tax_rate ORDER BY tax_rate`, [s.id]);
  const [[pts]] = await pool.query(
    `SELECT (SELECT points_earned FROM loyalty_point_lots WHERE sale_id = ?) AS earned,
            (SELECT SUM(points) FROM loyalty_redemptions WHERE sale_id = ?) AS redeemed,
            (SELECT points_balance FROM v_customer_tier WHERE customer_id = ?) AS balance`, [s.id, s.id, s.customerId]);
  const [returns] = await pool.query(
    `SELECT r.sale_return_id AS id, r.created_at AS time, r.reason, u.full_name AS processedBy, SUM(f.amount) AS refunded
     FROM sale_returns r JOIN users u ON u.user_id = r.processed_by LEFT JOIN refunds f ON f.sale_return_id = r.sale_return_id
     WHERE r.sale_id = ? GROUP BY r.sale_return_id ORDER BY r.created_at`, [s.id]);
  const [settings] = await pool.query(
    "SELECT setting_key AS k, setting_value AS v FROM settings WHERE setting_key IN ('mart_name', 'mart_address', 'mart_phone', 'return_days', 'refund_approval_limit')");
  const shop = Object.fromEntries(settings.map((x) => [x.k, x.v]));
  res.json({ ...s, lines: lines.map((l) => ({ ...l, isLoose: !!l.isLoose, returnable: !!l.returnable,
    returnedQty: Math.round((l.returnedBase / l.baseQty) * l.quantity * 1000) / 1000 })), payments, taxes, points: pts, returns, shop });
});

// ---------- returns (FR-RET-01..05; sp_process_return checks every rule) ----------
router.post('/returns', can('pos.return'), async (req, res) => {
  const shift = await requireShift(req);
  const billNo = check.text(req.body.billNo, 'Bill number', { max: 24 });
  const [[s]] = await pool.query("SELECT sale_id FROM sales WHERE bill_no = ? AND status = 'COMPLETED'", [billNo]);
  if (!s) throw new HttpError(404, 'Completed bill not found.');
  if (!Array.isArray(req.body.lines) || !req.body.lines.length) throw new HttpError(400, 'Choose what is being returned.');
  const lines = req.body.lines.map((l) => ({
    sale_line_id: check.int(l.saleLineId, 'Line'), quantity: Number(l.quantity),
    condition: l.condition === 'DAMAGED' ? 'DAMAGED' : 'RESELLABLE' }));
  const method = METHODS.includes(req.body.refundMethod) ? req.body.refundMethod : 'CASH';
  const approverId = readApproval(req.body.approvalToken, 'REFUND');
  const reason = req.body.reason ? check.text(req.body.reason, 'Reason', { max: 200 }) : 'Customer return';
  const id = await pool.withUser(req.user.id, async (conn) => {
    await conn.query('CALL sp_process_return(?, ?, ?, ?, ?, ?, ?, ?, NULL, @ret)',
      [s.sale_id, shift.id, req.user.id, reason, JSON.stringify(lines), method,
        req.body.referenceNo ? String(req.body.referenceNo).slice(0, 60) : null, approverId]);
    const [[r]] = await conn.query('SELECT @ret AS id');
    return r.id;
  });
  const [[f]] = await pool.query('SELECT COALESCE(SUM(amount), 0) AS amount FROM refunds WHERE sale_return_id = ?', [id]);
  res.status(201).json({ id, refunded: f.amount });
});

// ---------- void a paid bill (FR-POS-09): manager approval, full refund, stock back ----------
router.post('/bills/:billNo/void', can('pos.sell'), async (req, res) => {
  const shift = await requireShift(req);
  const billNo = check.text(req.params.billNo, 'Bill number', { max: 24 });
  const reason = check.text(req.body.reason, 'Reason', { min: 3, max: 180 });
  const approverId = readApproval(req.body.approvalToken, 'VOID');
  if (!approverId) throw new HttpError(403, 'Cancelling a paid bill needs a manager approval.');

  const result = await pool.inTransaction(req.user.id, async (conn) => {
    const [[s]] = await conn.query(
      "SELECT sale_id, status, DATEDIFF(CURDATE(), DATE(completed_at)) AS age FROM sales WHERE bill_no = ? FOR UPDATE", [billNo]);
    if (!s) throw new HttpError(404, 'Bill not found.');
    if (s.status !== 'COMPLETED') throw new HttpError(400, 'Only a completed bill can be cancelled.');
    const [[rd]] = await conn.query("SELECT CAST(setting_value AS UNSIGNED) AS d FROM settings WHERE setting_key = 'return_days'");
    if (s.age > rd.d) throw new HttpError(400, `Bills older than ${rd.d} days cannot be cancelled.`);

    // what is still with the customer, per sale line and batch
    const [left] = await conn.query(
      `SELECT slb.sale_line_id, slb.batch_id, slb.base_quantity - COALESCE(r.done, 0) AS remaining, sl.line_total, sl.base_quantity AS line_base
       FROM sale_line_batches slb
       JOIN sale_lines sl ON sl.sale_line_id = slb.sale_line_id
       LEFT JOIN (SELECT sale_line_id, batch_id, SUM(base_quantity) AS done FROM sale_return_lines GROUP BY sale_line_id, batch_id) r
              ON r.sale_line_id = slb.sale_line_id AND r.batch_id = slb.batch_id
       WHERE sl.sale_id = ? HAVING remaining > 0 ORDER BY slb.batch_id`, [s.sale_id]);
    if (left.length) {
      await conn.query('SELECT batch_id FROM batches WHERE batch_id IN (?) ORDER BY batch_id FOR UPDATE', [[...new Set(left.map((l) => l.batch_id))]]);
    }
    const [ret] = await conn.query(
      'INSERT INTO sale_returns (sale_id, shift_id, processed_by, approved_by, reason) VALUES (?, ?, ?, ?, ?)',
      [s.sale_id, shift.id, req.user.id, approverId, `VOID: ${reason}`]);
    let refundTotal = 0;
    for (const l of left) {
      const refund = Math.round((l.remaining * l.line_total / l.line_base) * 100) / 100;
      refundTotal += refund;
      const [rl] = await conn.query(
        "INSERT INTO sale_return_lines (sale_return_id, sale_line_id, batch_id, base_quantity, refund_amount, item_condition) VALUES (?, ?, ?, ?, ?, 'RESELLABLE')",
        [ret.insertId, l.sale_line_id, l.batch_id, l.remaining, refund]);
      await conn.query('UPDATE batches SET qty_remaining = qty_remaining + ? WHERE batch_id = ?', [l.remaining, l.batch_id]);
      await conn.query(
        "INSERT INTO stock_movements (batch_id, movement_type, quantity, sale_return_line_id, note, user_id) VALUES (?, 'CUSTOMER_RETURN', ?, ?, 'Bill cancelled', ?)",
        [l.batch_id, l.remaining, rl.insertId, req.user.id]);
    }
    // money back the way it was paid; points come back as points
    const [paid] = await conn.query(
      "SELECT method_code AS m, SUM(amount) AS a FROM sale_payments WHERE sale_id = ? AND method_code <> 'POINTS' GROUP BY method_code", [s.sale_id]);
    const [[pts]] = await conn.query("SELECT COALESCE(SUM(amount), 0) AS a FROM sale_payments WHERE sale_id = ? AND method_code = 'POINTS'", [s.sale_id]);
    const [[before]] = await conn.query(
      `SELECT COALESCE(SUM(f.amount), 0) AS a FROM refunds f JOIN sale_returns r ON r.sale_return_id = f.sale_return_id
       WHERE r.sale_id = ? AND r.sale_return_id <> ?`, [s.sale_id, ret.insertId]);
    const moneyPaid = paid.reduce((a, p) => a + Number(p.a), 0);
    let money = Math.max(0, Math.min(Math.round((refundTotal - Number(pts.a)) * 100) / 100, moneyPaid - Number(before.a)));
    const refunds = [];
    paid.forEach((p, i) => {
      const share = i === paid.length - 1 ? money : Math.round((money * Number(p.a) / moneyPaid) * 100) / 100;
      if (share > 0) refunds.push([p.m, share]);
      if (i < paid.length - 1) money = Math.round((money - share) * 100) / 100;
    });
    for (const [m, a] of refunds) {
      await conn.query('INSERT INTO refunds (sale_return_id, method_code, amount) VALUES (?, ?, ?)', [ret.insertId, m, a]);
    }
    await conn.query(
      `UPDATE loyalty_point_lots l JOIN loyalty_redemptions r ON r.lot_id = l.lot_id
       SET l.points_remaining = LEAST(l.points_earned, l.points_remaining + r.points) WHERE r.sale_id = ?`, [s.sale_id]);
    await conn.query('UPDATE loyalty_point_lots SET points_remaining = 0 WHERE sale_id = ?', [s.sale_id]);
    await conn.query("UPDATE sales SET status = 'VOIDED', void_reason = ?, void_approved_by = ? WHERE sale_id = ?", [reason, approverId, s.sale_id]);
    await logActivity(req, { action: 'VOID', entity: 'sales', entityId: s.sale_id, details: { billNo, reason, refunds } }, conn);
    return { refunds: refunds.map(([method, amount]) => ({ method, amount })) };
  });
  res.json(result);
});

module.exports = router;
