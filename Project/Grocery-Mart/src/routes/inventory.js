// /api/inventory: stock per product, batches, the stock-movement log and write-offs
// (FR-INV-01..06, FR-ALR-01/02). Quantities are always in base units (g, ml, pc).
const express = require('express');
const pool = require('../db');
const { can } = require('../auth');
const { HttpError, check } = require('../http');
const { logActivity } = require('../activity');

const router = express.Router();

// Stock per product with its category; one row per product
router.get('/stock', can('inventory.view'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT s.product_id AS id, s.code, s.name, s.base_unit AS unit, s.is_active AS isActive,
            cp.path AS categoryPath, s.reorder_level AS reorderLevel, s.target_stock AS targetStock,
            s.total_qty AS totalQty, s.sellable_qty AS sellableQty, s.expired_qty AS expiredQty,
            s.stock_value AS stockValue, s.stock_status AS status,
            COALESCE(o.on_order_qty, 0) AS onOrderQty,
            (SELECT COUNT(*) FROM batches b WHERE b.product_id = s.product_id AND b.qty_remaining > 0) AS batchCount,
            (SELECT MIN(b.expiry_date) FROM batches b WHERE b.product_id = s.product_id AND b.qty_remaining > 0
               AND b.expiry_date >= CURDATE()) AS nextExpiry
     FROM v_product_stock s
     JOIN v_category_paths cp ON cp.category_id = s.category_id
     LEFT JOIN v_on_order o   ON o.product_id = s.product_id
     WHERE s.is_active
     ORDER BY FIELD(s.stock_status, 'OUT', 'LOW', 'OK'), s.name`);
  res.json(rows.map((r) => ({ ...r, isActive: !!r.isActive })));
});

// Batches with stock: near expiry, expired, or all
router.get('/batches', can('inventory.view'), async (req, res) => {
  const state = ['near', 'expired', 'all'].includes(req.query.state) ? req.query.state : 'all';
  const productId = check.int(req.query.productId, 'Product', { optional: true });
  const where = ['b.qty_remaining > 0'];
  const params = [];
  if (state === 'near') {
    where.push(`b.expiry_date >= CURDATE() AND DATEDIFF(b.expiry_date, CURDATE()) <=
                (SELECT CAST(setting_value AS UNSIGNED) FROM settings WHERE setting_key = 'near_expiry_days')`);
  }
  if (state === 'expired') where.push('b.expiry_date < CURDATE()');
  if (productId) { where.push('b.product_id = ?'); params.push(productId); }
  const [rows] = await pool.query(
    `SELECT b.batch_id AS id, b.product_id AS productId, p.code, p.name, p.base_unit AS unit,
            b.expiry_date AS expiry, DATEDIFF(b.expiry_date, CURDATE()) AS daysLeft,
            b.qty_received AS qtyReceived, b.qty_remaining AS qty, b.cost_per_base_unit AS cost,
            ROUND(b.qty_remaining * b.cost_per_base_unit, 2) AS value, b.received_at AS receivedAt,
            s.name AS supplier, m.status AS markdownStatus, m.recommended_pct AS markdownPct
     FROM batches b
     JOIN products p ON p.product_id = b.product_id
     LEFT JOIN grn_lines gl       ON gl.grn_line_id = b.grn_line_id
     LEFT JOIN grns g             ON g.grn_id = gl.grn_id
     LEFT JOIN purchase_orders po ON po.po_id = g.po_id
     LEFT JOIN suppliers s        ON s.supplier_id = po.supplier_id
     LEFT JOIN batch_markdowns m  ON m.batch_id = b.batch_id AND m.status IN ('PENDING', 'APPROVED')
     WHERE ${where.join(' AND ')}
     ORDER BY b.expiry_date IS NULL, b.expiry_date, b.batch_id
     LIMIT 1000`, params);
  res.json(rows);
});

// The stock-movement log (FR-INV-02), filtered and paged
router.get('/movements', can('inventory.view'), async (req, res) => {
  const TYPES = ['PURCHASE', 'SALE', 'CUSTOMER_RETURN', 'SUPPLIER_RETURN', 'DAMAGE', 'EXPIRY', 'ADJUSTMENT'];
  const productId = check.int(req.query.productId, 'Product', { optional: true });
  const batchId = check.int(req.query.batchId, 'Batch', { optional: true });
  const type = TYPES.includes(req.query.type) ? req.query.type : null;
  const from = check.date(req.query.from, 'From');
  const to = check.date(req.query.to, 'To');
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = 30;

  const where = [];
  const params = [];
  if (productId) { where.push('b.product_id = ?'); params.push(productId); }
  if (batchId) { where.push('m.batch_id = ?'); params.push(batchId); }
  if (type) { where.push('m.movement_type = ?'); params.push(type); }
  if (from) { where.push('m.created_at >= ?'); params.push(from); }
  if (to) { where.push('m.created_at < ? + INTERVAL 1 DAY'); params.push(to); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const [[{ total }]] = await pool.query(
    `SELECT COUNT(*) AS total FROM stock_movements m JOIN batches b ON b.batch_id = m.batch_id ${whereSql}`, params);
  const [rows] = await pool.query(
    `SELECT m.movement_id AS id, m.created_at AS time, m.movement_type AS type, m.quantity, m.batch_id AS batchId,
            p.product_id AS productId, p.name, p.code, p.base_unit AS unit,
            ROUND(m.quantity * b.cost_per_base_unit, 2) AS value,
            r.code AS reason, m.note, u.full_name AS user,
            COALESCE(s.bill_no, CONCAT('GRN ', gl.grn_id), CONCAT('Return #', rl.sale_return_id),
                     CONCAT('Supplier return #', srl.supplier_return_id), CONCAT('Count #', m.stock_count_id)) AS reference
     FROM stock_movements m
     JOIN batches b  ON b.batch_id = m.batch_id
     JOIN products p ON p.product_id = b.product_id
     JOIN users u    ON u.user_id = m.user_id
     LEFT JOIN reason_codes r           ON r.reason_code_id = m.reason_code_id
     LEFT JOIN sale_lines sl            ON sl.sale_line_id = m.sale_line_id
     LEFT JOIN sales s                  ON s.sale_id = sl.sale_id
     LEFT JOIN grn_lines gl             ON gl.grn_line_id = m.grn_line_id
     LEFT JOIN sale_return_lines rl     ON rl.sale_return_line_id = m.sale_return_line_id
     LEFT JOIN supplier_return_lines srl ON srl.supplier_return_line_id = m.supplier_return_line_id
     ${whereSql}
     ORDER BY m.created_at DESC, m.movement_id DESC
     LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  res.json({ rows, total, page, limit });
});

// Write off damaged, expired or missing stock (FR-INV-06); the procedure locks the batch
router.post('/write-offs', can('inventory.writeoff'), async (req, res) => {
  const batchId = check.int(req.body.batchId, 'Batch');
  const qty = Number(req.body.qty);
  if (!Number.isFinite(qty) || qty <= 0) throw new HttpError(400, 'Quantity must be above 0.');
  const reason = ['DAMAGED', 'EXPIRED', 'MISSING'].includes(req.body.reason) ? req.body.reason : null;
  if (!reason) throw new HttpError(400, 'Choose a reason: damaged, expired or missing.');
  const note = req.body.note ? check.text(req.body.note, 'Note', { max: 200 }) : null;
  await pool.withUser(req.user.id, (conn) =>
    conn.query('CALL sp_write_off(?, ?, ?, ?, ?, NULL)', [batchId, Math.round(qty * 1000) / 1000, reason, req.user.id, note]));
  await logActivity(req, { action: 'WRITE_OFF', entity: 'batches', entityId: batchId, details: { qty, reason } });
  res.status(201).json({ ok: true });
});

// Summary numbers for the stock page header
router.get('/summary', can('inventory.view'), async (req, res) => {
  const [[s]] = await pool.query(
    `SELECT (SELECT ROUND(SUM(stock_value)) FROM v_product_stock WHERE is_active) AS stockValue,
            (SELECT COUNT(*) FROM v_low_stock) AS lowOrOut,
            (SELECT COUNT(*) FROM v_near_expiry) AS nearExpiry,
            (SELECT ROUND(COALESCE(SUM(value_at_cost), 0)) FROM v_near_expiry) AS nearExpiryValue,
            (SELECT COUNT(*) FROM v_expired_batches) AS expired,
            (SELECT ROUND(COALESCE(SUM(value_at_cost), 0)) FROM v_expired_batches) AS expiredValue,
            (SELECT ROUND(COALESCE(SUM(-m.quantity * b.cost_per_base_unit), 0))
               FROM stock_movements m JOIN batches b ON b.batch_id = m.batch_id
              WHERE m.movement_type IN ('DAMAGE', 'EXPIRY') AND m.created_at >= CURDATE() - INTERVAL 30 DAY) AS writeOffs30d`);
  res.json(s);
});

module.exports = router;
