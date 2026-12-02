// /api/suppliers: supplier records, what each supplies and at what cost, account balance,
// delivery performance, supply history and returns to the supplier
// (FR-PUR-01, FR-PUR-05, FR-PUR-07, FR-FIN-03, FR-DSS-06, BR-13).
const express = require('express');
const pool = require('../db');
const { can } = require('../auth');
const { HttpError, check } = require('../http');
const { logActivity } = require('../activity');

const router = express.Router();
router.use(can('suppliers.manage', 'purchasing.manage', 'grn.receive'));

function supplierBody(b) {
  const phone = b.phone ? check.text(b.phone, 'Phone', { max: 20 }) : null;
  const email = b.email ? check.text(b.email, 'Email', { max: 100 }) : null;
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Email does not look right.');
  return {
    name: check.text(b.name, 'Name', { min: 2, max: 100 }),
    contactPerson: b.contactPerson ? check.text(b.contactPerson, 'Contact person', { max: 100 }) : null,
    phone, email,
    address: b.address ? check.text(b.address, 'Address', { max: 200 }) : null,
    paymentTermsDays: check.int(b.paymentTermsDays, 'Payment terms', { min: 0 }),
    leadTimeDays: check.int(b.leadTimeDays, 'Lead time', { min: 1 }),
  };
}

router.get('/', async (req, res) => {
  const [rows] = await pool.query(
    `SELECT s.supplier_id AS id, s.name, s.contact_person AS contactPerson, s.phone, s.payment_terms_days AS paymentTerms,
            s.lead_time_days AS leadTime, s.is_active AS isActive,
            b.balance, b.overdue_amount AS overdue, b.next_due_date AS nextDue,
            p.deliveries, p.on_time_pct AS onTimePct, p.rejected_pct AS rejectedPct,
            (SELECT COUNT(*) FROM supplier_products sp WHERE sp.supplier_id = s.supplier_id) AS products,
            (SELECT COUNT(*) FROM purchase_orders po WHERE po.supplier_id = s.supplier_id AND po.status IN ('SENT', 'PARTIAL')) AS openOrders
     FROM suppliers s
     JOIN v_supplier_balance b     ON b.supplier_id = s.supplier_id
     JOIN v_supplier_performance p ON p.supplier_id = s.supplier_id
     ORDER BY s.is_active DESC, s.name`);
  res.json(rows.map((r) => ({ ...r, isActive: !!r.isActive })));
});

router.get('/:id', async (req, res) => {
  const id = check.int(req.params.id, 'Supplier');
  const [[s]] = await pool.query(
    `SELECT s.supplier_id AS id, s.name, s.contact_person AS contactPerson, s.phone, s.email, s.address,
            s.payment_terms_days AS paymentTermsDays, s.lead_time_days AS leadTimeDays, s.is_active AS isActive,
            b.grn_total AS grnTotal, b.return_credits AS returnCredits, b.paid, b.balance,
            b.next_due_date AS nextDue, b.overdue_amount AS overdue,
            p.deliveries, p.on_time_deliveries AS onTime, p.on_time_pct AS onTimePct,
            p.avg_actual_lead_days AS avgLead, p.qty_received AS qtyReceived, p.qty_rejected AS qtyRejected, p.rejected_pct AS rejectedPct
     FROM suppliers s
     JOIN v_supplier_balance b     ON b.supplier_id = s.supplier_id
     JOIN v_supplier_performance p ON p.supplier_id = s.supplier_id
     WHERE s.supplier_id = ?`, [id]);
  if (!s) throw new HttpError(404, 'Supplier not found.');

  const [products] = await pool.query(
    `SELECT sp.product_id AS productId, p.code, p.name, p.base_unit AS unit, sp.purchase_unit_id AS unitId,
            u.unit_name AS unitName, u.conversion_factor AS factor, sp.unit_cost AS unitCost,
            sp.min_order_qty AS minOrder, sp.max_order_qty AS maxOrder,
            ROUND(sp.unit_cost / u.conversion_factor, 4) AS costPerBase,
            (SELECT MIN(sp2.unit_cost / u2.conversion_factor) FROM supplier_products sp2
               JOIN product_units u2 ON u2.product_unit_id = sp2.purchase_unit_id WHERE sp2.product_id = sp.product_id) AS bestCostPerBase,
            (SELECT COUNT(*) FROM supplier_products sp3 WHERE sp3.product_id = sp.product_id) AS supplierCount,
            st.sellable_qty AS stockQty, st.stock_status AS stockStatus, p.reorder_level AS reorderLevel
     FROM supplier_products sp
     JOIN products p        ON p.product_id = sp.product_id
     JOIN product_units u   ON u.product_unit_id = sp.purchase_unit_id
     JOIN v_product_stock st ON st.product_id = p.product_id
     WHERE sp.supplier_id = ? ORDER BY p.name`, [id]);

  // Supply history: orders, deliveries, returns and payments in one timeline (FR-PUR-07)
  const [history] = await pool.query(
    `SELECT * FROM (
       SELECT 'ORDER' AS kind, po.po_id AS refId, CAST(po.order_date AS DATETIME) AS time, po.status AS status,
              (SELECT SUM(pl.qty_ordered * pl.unit_cost) FROM po_lines pl WHERE pl.po_id = po.po_id) AS amount,
              CONCAT('PO-', po.po_id) AS label
       FROM purchase_orders po WHERE po.supplier_id = ?
       UNION ALL
       SELECT 'DELIVERY', g.grn_id, g.received_at, IF(DATE(g.received_at) <= po.expected_date, 'ON_TIME', 'LATE'),
              (SELECT SUM(gl.qty_accepted * gl.unit_cost) FROM grn_lines gl WHERE gl.grn_id = g.grn_id),
              CONCAT('GRN-', g.grn_id, ' for PO-', po.po_id)
       FROM grns g JOIN purchase_orders po ON po.po_id = g.po_id WHERE po.supplier_id = ?
       UNION ALL
       SELECT 'RETURN', sr.supplier_return_id, sr.created_at, NULL,
              (SELECT SUM(l.credit_amount) FROM supplier_return_lines l WHERE l.supplier_return_id = sr.supplier_return_id),
              CONCAT('Return #', sr.supplier_return_id, ': ', sr.reason)
       FROM supplier_returns sr WHERE sr.supplier_id = ?
       UNION ALL
       SELECT 'PAYMENT', sp.supplier_payment_id, sp.paid_at, sp.method_code, sp.amount,
              CONCAT('Payment', COALESCE(CONCAT(' · ', sp.reference_no), ''))
       FROM supplier_payments sp WHERE sp.supplier_id = ?
     ) h ORDER BY time DESC LIMIT 60`, [id, id, id, id]);

  res.json({ ...s, isActive: !!s.isActive, products, history });
});

router.post('/', can('suppliers.manage'), async (req, res) => {
  const s = supplierBody(req.body);
  const [r] = await pool.query(
    `INSERT INTO suppliers (name, contact_person, phone, email, address, payment_terms_days, lead_time_days)
     VALUES (?, ?, ?, ?, ?, ?, ?)`, [s.name, s.contactPerson, s.phone, s.email, s.address, s.paymentTermsDays, s.leadTimeDays]);
  await logActivity(req, { action: 'SUPPLIER_CREATED', entity: 'suppliers', entityId: r.insertId, details: { name: s.name } });
  res.status(201).json({ id: r.insertId });
});

router.put('/:id', can('suppliers.manage'), async (req, res) => {
  const id = check.int(req.params.id, 'Supplier');
  const s = supplierBody(req.body);
  const isActive = check.bool(req.body.isActive, 'Active');
  const [r] = await pool.query(
    `UPDATE suppliers SET name = ?, contact_person = ?, phone = ?, email = ?, address = ?, payment_terms_days = ?,
            lead_time_days = ?, is_active = ? WHERE supplier_id = ?`,
    [s.name, s.contactPerson, s.phone, s.email, s.address, s.paymentTermsDays, s.leadTimeDays, isActive, id]);
  if (!r.affectedRows) throw new HttpError(404, 'Supplier not found.');
  await logActivity(req, { action: isActive ? 'SUPPLIER_UPDATED' : 'SUPPLIER_DEACTIVATED', entity: 'suppliers', entityId: id, details: { name: s.name } });
  res.json({ ok: true });
});

// ---------- what this supplier supplies ----------
async function linkBody(b, productId) {
  const unitId = check.int(b.unitId, 'Purchase unit');
  const [[u]] = await pool.query('SELECT product_id FROM product_units WHERE product_unit_id = ?', [unitId]);
  if (!u || u.product_id !== productId) throw new HttpError(400, 'That unit does not belong to this product.');
  const unitCost = Number(b.unitCost);
  if (!Number.isFinite(unitCost) || unitCost <= 0) throw new HttpError(400, 'Cost must be above 0.');
  const minOrder = b.minOrder === undefined || b.minOrder === '' ? 1 : Number(b.minOrder);
  const maxOrder = b.maxOrder === undefined || b.maxOrder === '' || b.maxOrder === null ? null : Number(b.maxOrder);
  if (!(minOrder > 0) || (maxOrder !== null && !(maxOrder >= minOrder))) throw new HttpError(400, 'Minimum must be above 0 and maximum at least the minimum.');
  return { unitId, unitCost, minOrder, maxOrder };
}

router.post('/:id/products', can('suppliers.manage'), async (req, res) => {
  const id = check.int(req.params.id, 'Supplier');
  const productId = check.int(req.body.productId, 'Product');
  const l = await linkBody(req.body, productId);
  await pool.query(
    `INSERT INTO supplier_products (supplier_id, product_id, purchase_unit_id, unit_cost, min_order_qty, max_order_qty)
     VALUES (?, ?, ?, ?, ?, ?)`, [id, productId, l.unitId, l.unitCost, l.minOrder, l.maxOrder]);
  await logActivity(req, { action: 'SUPPLIER_PRODUCT_ADDED', entity: 'suppliers', entityId: id, details: { productId, unitCost: l.unitCost } });
  res.status(201).json({ ok: true });
});

router.put('/:id/products/:productId', can('suppliers.manage'), async (req, res) => {
  const id = check.int(req.params.id, 'Supplier');
  const productId = check.int(req.params.productId, 'Product');
  const l = await linkBody(req.body, productId);
  const [r] = await pool.query(
    `UPDATE supplier_products SET purchase_unit_id = ?, unit_cost = ?, min_order_qty = ?, max_order_qty = ?
     WHERE supplier_id = ? AND product_id = ?`, [l.unitId, l.unitCost, l.minOrder, l.maxOrder, id, productId]);
  if (!r.affectedRows) throw new HttpError(404, 'This supplier does not supply that product.');
  await logActivity(req, { action: 'SUPPLIER_COST_CHANGED', entity: 'suppliers', entityId: id, details: { productId, unitCost: l.unitCost } });
  res.json({ ok: true });
});

router.delete('/:id/products/:productId', can('suppliers.manage'), async (req, res) => {
  const id = check.int(req.params.id, 'Supplier');
  const productId = check.int(req.params.productId, 'Product');
  await pool.query('DELETE FROM supplier_products WHERE supplier_id = ? AND product_id = ?', [id, productId]);
  await logActivity(req, { action: 'SUPPLIER_PRODUCT_REMOVED', entity: 'suppliers', entityId: id, details: { productId } });
  res.json({ ok: true });
});

// Batches that came from this supplier and still have stock (for returns)
router.get('/:id/batches', async (req, res) => {
  const id = check.int(req.params.id, 'Supplier');
  const [rows] = await pool.query(
    `SELECT b.batch_id AS id, p.name, p.code, p.base_unit AS unit, b.qty_remaining AS qty, b.expiry_date AS expiry,
            DATEDIFF(b.expiry_date, CURDATE()) AS daysLeft, b.cost_per_base_unit AS cost, g.grn_id AS grnId
     FROM batches b
     JOIN products p              ON p.product_id = b.product_id
     JOIN grn_lines gl            ON gl.grn_line_id = b.grn_line_id
     JOIN grns g                  ON g.grn_id = gl.grn_id
     JOIN purchase_orders po      ON po.po_id = g.po_id
     WHERE po.supplier_id = ? AND b.qty_remaining > 0
     ORDER BY b.expiry_date IS NULL, b.expiry_date, p.name`, [id]);
  res.json(rows);
});

// Return expired or damaged stock to the supplier (FR-PUR-05): stock goes down, amount owed goes down
router.post('/:id/returns', can('suppliers.manage', 'grn.receive'), async (req, res) => {
  const id = check.int(req.params.id, 'Supplier');
  const reason = check.text(req.body.reason, 'Reason', { max: 200 });
  if (!Array.isArray(req.body.lines) || !req.body.lines.length) throw new HttpError(400, 'Choose at least one batch.');
  const lines = req.body.lines.map((l) => ({ batchId: check.int(l.batchId, 'Batch'), qty: Number(l.qty) }));
  if (lines.some((l) => !Number.isFinite(l.qty) || l.qty <= 0)) throw new HttpError(400, 'Each quantity must be above 0.');

  const returnId = await pool.inTransaction(req.user.id, async (conn) => {
    // lock the batches in batch_id order (NFR-02)
    const ids = [...new Set(lines.map((l) => l.batchId))].sort((a, b) => a - b);
    const [batches] = await conn.query(
      `SELECT b.batch_id, b.qty_remaining, b.cost_per_base_unit, po.supplier_id
       FROM batches b
       JOIN grn_lines gl       ON gl.grn_line_id = b.grn_line_id
       JOIN grns g             ON g.grn_id = gl.grn_id
       JOIN purchase_orders po ON po.po_id = g.po_id
       WHERE b.batch_id IN (?) ORDER BY b.batch_id FOR UPDATE`, [ids]);
    const byId = new Map(batches.map((b) => [b.batch_id, b]));
    for (const l of lines) {
      const b = byId.get(l.batchId);
      if (!b || b.supplier_id !== id) throw new HttpError(400, `Batch B-${l.batchId} did not come from this supplier.`);
      if (l.qty > b.qty_remaining) throw new HttpError(400, `Batch B-${l.batchId} only has ${b.qty_remaining} left.`);
    }
    const [r] = await conn.query('INSERT INTO supplier_returns (supplier_id, created_by, reason) VALUES (?, ?, ?)', [id, req.user.id, reason]);
    for (const l of lines) {
      const b = byId.get(l.batchId);
      const [rl] = await conn.query(
        'INSERT INTO supplier_return_lines (supplier_return_id, batch_id, base_quantity, credit_amount) VALUES (?, ?, ?, ?)',
        [r.insertId, l.batchId, l.qty, Math.round(l.qty * b.cost_per_base_unit * 100) / 100]);
      await conn.query('UPDATE batches SET qty_remaining = qty_remaining - ? WHERE batch_id = ?', [l.qty, l.batchId]);
      await conn.query(
        `INSERT INTO stock_movements (batch_id, movement_type, quantity, supplier_return_line_id, note, user_id)
         VALUES (?, 'SUPPLIER_RETURN', ?, ?, ?, ?)`, [l.batchId, -l.qty, rl.insertId, reason, req.user.id]);
    }
    await logActivity(req, { action: 'SUPPLIER_RETURN', entity: 'supplier_returns', entityId: r.insertId, details: { supplierId: id, lines: lines.length } }, conn);
    return r.insertId;
  });
  res.status(201).json({ id: returnId });
});

module.exports = router;
