// /api/purchase-orders: orders to suppliers and deliveries received against them
// (FR-PUR-02/03/04, FR-DSS-02, EC-08). Creating and receiving run as stored procedures,
// each in one transaction: the GRN, its batches and stock movements are saved together or not at all.
const express = require('express');
const pool = require('../db');
const { can } = require('../auth');
const { HttpError, check } = require('../http');
const { logActivity } = require('../activity');

const router = express.Router();
const STATUSES = ['DRAFT', 'SENT', 'PARTIAL', 'RECEIVED', 'CLOSED', 'CANCELLED'];

router.get('/', can('purchasing.manage', 'grn.receive'), async (req, res) => {
  const status = req.query.status === 'open' ? ['SENT', 'PARTIAL'] : STATUSES.includes(req.query.status) ? [req.query.status] : null;
  const supplierId = check.int(req.query.supplierId, 'Supplier', { optional: true });
  const where = [];
  const params = [];
  if (status) { where.push('po.status IN (?)'); params.push(status); }
  if (supplierId) { where.push('po.supplier_id = ?'); params.push(supplierId); }
  const [rows] = await pool.query(
    `SELECT po.po_id AS id, po.supplier_id AS supplierId, s.name AS supplier, po.order_date AS orderDate,
            po.expected_date AS expectedDate, po.status, u.full_name AS createdBy,
            (SELECT COUNT(*) FROM po_lines pl WHERE pl.po_id = po.po_id) AS lineCount,
            (SELECT SUM(pl.qty_ordered * pl.unit_cost) FROM po_lines pl WHERE pl.po_id = po.po_id) AS total,
            (SELECT COUNT(*) FROM grns g WHERE g.po_id = po.po_id) AS deliveries,
            (po.status IN ('SENT', 'PARTIAL') AND po.expected_date < CURDATE()) AS isLate
     FROM purchase_orders po
     JOIN suppliers s ON s.supplier_id = po.supplier_id
     JOIN users u     ON u.user_id = po.created_by
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY FIELD(po.status, 'SENT', 'PARTIAL', 'DRAFT', 'RECEIVED', 'CLOSED', 'CANCELLED'), po.po_id DESC
     LIMIT 300`, params);
  const [[counts]] = await pool.query(
    `SELECT SUM(status IN ('SENT', 'PARTIAL')) AS open, SUM(status IN ('SENT', 'PARTIAL') AND expected_date < CURDATE()) AS late,
            SUM(status = 'RECEIVED') AS received, COUNT(*) AS total FROM purchase_orders`);
  res.json({ rows: rows.map((r) => ({ ...r, isLate: !!r.isLate })), counts });
});

// What to order from a supplier: stock, open orders and a suggested quantity
// suggested = target stock - usable stock - stock already on open orders (FR-DSS-02)
router.get('/suggest/:supplierId', can('purchasing.manage'), async (req, res) => {
  const supplierId = check.int(req.params.supplierId, 'Supplier');
  const [rows] = await pool.query(
    `SELECT p.product_id AS productId, p.code, p.name, p.base_unit AS unit, sp.purchase_unit_id AS unitId,
            u.unit_name AS unitName, u.conversion_factor AS factor, sp.unit_cost AS unitCost, sp.min_order_qty AS minOrder,
            sp.max_order_qty AS maxOrder, st.sellable_qty AS stockQty, st.stock_status AS stockStatus,
            p.reorder_level AS reorderLevel, p.target_stock AS targetStock, COALESCE(o.on_order_qty, 0) AS onOrderQty,
            GREATEST(0, CEIL((p.target_stock - st.sellable_qty - COALESCE(o.on_order_qty, 0)) / u.conversion_factor)) AS suggestedQty,
            (st.sellable_qty + COALESCE(o.on_order_qty, 0) <= p.reorder_level) AS needsOrder
     FROM supplier_products sp
     JOIN products p         ON p.product_id = sp.product_id AND p.is_active
     JOIN product_units u    ON u.product_unit_id = sp.purchase_unit_id
     JOIN v_product_stock st ON st.product_id = p.product_id
     LEFT JOIN v_on_order o  ON o.product_id = p.product_id
     WHERE sp.supplier_id = ?
     ORDER BY needsOrder DESC, p.name`, [supplierId]);
  res.json(rows.map((r) => ({ ...r, needsOrder: !!r.needsOrder,
    suggestedQty: r.needsOrder ? Math.max(Number(r.suggestedQty), Number(r.minOrder)) : 0 })));
});

router.get('/:id', can('purchasing.manage', 'grn.receive'), async (req, res) => {
  const id = check.int(req.params.id, 'Order');
  const [[po]] = await pool.query(
    `SELECT po.po_id AS id, po.supplier_id AS supplierId, s.name AS supplier, s.phone, s.lead_time_days AS leadTime,
            po.order_date AS orderDate, po.expected_date AS expectedDate, po.status, u.full_name AS createdBy, po.created_at AS createdAt
     FROM purchase_orders po JOIN suppliers s ON s.supplier_id = po.supplier_id JOIN users u ON u.user_id = po.created_by
     WHERE po.po_id = ?`, [id]);
  if (!po) throw new HttpError(404, 'Purchase order not found.');
  const [lines] = await pool.query(
    `SELECT pl.po_line_id AS id, p.product_id AS productId, p.code, p.name, p.base_unit AS unit, p.shelf_life_days AS shelfLife,
            u.unit_name AS unitName, u.conversion_factor AS factor, pl.qty_ordered AS ordered, pl.unit_cost AS unitCost,
            COALESCE(SUM(gl.qty_received), 0) AS received, COALESCE(SUM(gl.qty_accepted), 0) AS accepted,
            COALESCE(SUM(gl.qty_rejected), 0) AS rejected
     FROM po_lines pl
     JOIN product_units u ON u.product_unit_id = pl.product_unit_id
     JOIN products p      ON p.product_id = u.product_id
     LEFT JOIN grn_lines gl ON gl.po_line_id = pl.po_line_id
     WHERE pl.po_id = ? GROUP BY pl.po_line_id ORDER BY p.name`, [id]);
  const [grns] = await pool.query(
    `SELECT g.grn_id AS id, g.received_at AS receivedAt, g.supplier_invoice_no AS invoiceNo, u.full_name AS receivedBy,
            SUM(gl.qty_accepted * gl.unit_cost) AS amount, SUM(gl.qty_rejected) AS rejected,
            GROUP_CONCAT(CONCAT(p.name, ': ', TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM gl.qty_accepted)), ' ', pu.unit_name,
                                IF(gl.qty_rejected > 0, CONCAT(' (', TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM gl.qty_rejected)), ' rejected)'), ''))
                         ORDER BY p.name SEPARATOR ' · ') AS summary
     FROM grns g
     JOIN users u          ON u.user_id = g.received_by
     JOIN grn_lines gl     ON gl.grn_id = g.grn_id
     JOIN po_lines pl      ON pl.po_line_id = gl.po_line_id
     JOIN product_units pu ON pu.product_unit_id = pl.product_unit_id
     JOIN products p       ON p.product_id = pu.product_id
     WHERE g.po_id = ? GROUP BY g.grn_id ORDER BY g.received_at`, [id]);
  res.json({ ...po, lines, grns });
});

router.post('/', can('purchasing.manage'), async (req, res) => {
  const supplierId = check.int(req.body.supplierId, 'Supplier');
  if (!Array.isArray(req.body.lines) || !req.body.lines.length) throw new HttpError(400, 'Add at least one item.');
  const lines = req.body.lines.map((l) => {
    const qty = Number(l.qty);
    if (!Number.isFinite(qty) || qty <= 0) throw new HttpError(400, 'Each quantity must be above 0.');
    const unitCost = l.unitCost === undefined || l.unitCost === null || l.unitCost === '' ? null : Number(l.unitCost);
    if (unitCost !== null && !(unitCost > 0)) throw new HttpError(400, 'Cost must be above 0.');
    return { product_unit_id: check.int(l.unitId, 'Unit'), qty, unit_cost: unitCost };
  });
  // only products this supplier supplies, within min/max order (FR-DSS-05 rule)
  const [allowed] = await pool.query(
    `SELECT sp.purchase_unit_id AS unitId, sp.min_order_qty AS minQ, sp.max_order_qty AS maxQ, p.name
     FROM supplier_products sp JOIN products p ON p.product_id = sp.product_id WHERE sp.supplier_id = ?`, [supplierId]);
  const byUnit = new Map(allowed.map((a) => [a.unitId, a]));
  for (const l of lines) {
    const a = byUnit.get(l.product_unit_id);
    if (!a) throw new HttpError(400, 'One item is not supplied by this supplier.');
    if (l.qty < a.minQ) throw new HttpError(400, `${a.name}: minimum order is ${a.minQ}.`);
    if (a.maxQ !== null && l.qty > a.maxQ) throw new HttpError(400, `${a.name}: this supplier can supply at most ${a.maxQ}.`);
  }
  const id = await pool.withUser(req.user.id, async (conn) => {
    await conn.query('CALL sp_create_po(?, ?, ?, NULL, @po)', [supplierId, req.user.id, JSON.stringify(lines)]);
    const [[r]] = await conn.query('SELECT @po AS id');
    return r.id;
  });
  res.status(201).json({ id });
});

// Receive a delivery (GRN). Received may be less than ordered; rejected items are not paid for (EC-08).
router.post('/:id/receive', can('grn.receive'), async (req, res) => {
  const id = check.int(req.params.id, 'Order');
  const invoiceNo = req.body.invoiceNo ? check.text(req.body.invoiceNo, 'Supplier invoice', { max: 40 }) : null;
  if (!Array.isArray(req.body.lines)) throw new HttpError(400, 'lines is required.');
  const lines = req.body.lines
    .map((l) => ({
      po_line_id: check.int(l.poLineId, 'Line'),
      qty_received: Number(l.received),
      qty_accepted: l.accepted === undefined || l.accepted === '' ? Number(l.received) : Number(l.accepted),
      rejection_reason: l.rejectionReason ? String(l.rejectionReason).slice(0, 120) : null,
      expiry_date: l.expiryDate ? check.date(l.expiryDate, 'Expiry date') : null,
    }))
    .filter((l) => l.qty_received > 0);
  if (!lines.length) throw new HttpError(400, 'Enter the quantity received for at least one item.');
  for (const l of lines) {
    if (!Number.isFinite(l.qty_received) || !Number.isFinite(l.qty_accepted) || l.qty_accepted < 0 || l.qty_accepted > l.qty_received) {
      throw new HttpError(400, 'Accepted quantity must be between 0 and the received quantity.');
    }
    if (l.qty_accepted < l.qty_received && !l.rejection_reason) throw new HttpError(400, 'Give a reason for rejected items.');
  }
  // products that expire need an expiry date on every accepted line
  const [needExpiry] = await pool.query(
    `SELECT pl.po_line_id AS id, p.name FROM po_lines pl JOIN product_units u ON u.product_unit_id = pl.product_unit_id
     JOIN products p ON p.product_id = u.product_id WHERE pl.po_id = ? AND p.shelf_life_days IS NOT NULL`, [id]);
  for (const n of needExpiry) {
    const l = lines.find((x) => x.po_line_id === n.id);
    if (l && l.qty_accepted > 0 && !l.expiry_date) throw new HttpError(400, `${n.name} needs an expiry date.`);
  }
  const grnId = await pool.withUser(req.user.id, async (conn) => {
    await conn.query('CALL sp_receive_grn(?, ?, ?, ?, NULL, @grn)', [id, req.user.id, invoiceNo, JSON.stringify(lines)]);
    const [[r]] = await conn.query('SELECT @grn AS id');
    return r.id;
  });
  res.status(201).json({ id: grnId });
});

// A part-delivered order whose rest will not come is closed (EC-08)
router.post('/:id/close', can('purchasing.manage'), async (req, res) => {
  const id = check.int(req.params.id, 'Order');
  const [r] = await pool.query("UPDATE purchase_orders SET status = 'CLOSED' WHERE po_id = ? AND status = 'PARTIAL'", [id]);
  if (!r.affectedRows) throw new HttpError(400, 'Only a partly delivered order can be closed.');
  await logActivity(req, { action: 'PO_CLOSED', entity: 'purchase_orders', entityId: id });
  res.json({ ok: true });
});

// An order with no delivery yet can be cancelled
router.post('/:id/cancel', can('purchasing.manage'), async (req, res) => {
  const id = check.int(req.params.id, 'Order');
  const [r] = await pool.query(
    `UPDATE purchase_orders SET status = 'CANCELLED'
     WHERE po_id = ? AND status IN ('DRAFT', 'SENT') AND NOT EXISTS (SELECT 1 FROM grns g WHERE g.po_id = ?)`, [id, id]);
  if (!r.affectedRows) throw new HttpError(400, 'Only an order with no delivery can be cancelled.');
  await logActivity(req, { action: 'PO_CANCELLED', entity: 'purchase_orders', entityId: id });
  res.json({ ok: true });
});

module.exports = router;
