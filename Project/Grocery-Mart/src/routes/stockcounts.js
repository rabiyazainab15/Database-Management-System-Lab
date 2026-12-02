// /api/stock-counts: physical stock counts (FR-INV-05, FR-ALR-04)
// 1. Start a count: the system quantity of each chosen batch is copied (snapshot).
// 2. Staff type what is really on the shelf (DRAFT, can be saved many times).
// 3. A manager posts it: differences become ADJUSTMENT movements (sp_post_stock_count).
const express = require('express');
const pool = require('../db');
const { can } = require('../auth');
const { HttpError, check } = require('../http');
const { logActivity } = require('../activity');

const router = express.Router();
router.use(can('stockcount.manage'));

router.get('/', async (req, res) => {
  const [rows] = await pool.query(
    `SELECT sc.stock_count_id AS id, sc.counted_at AS countedAt, sc.status, cu.full_name AS countedBy,
            au.full_name AS approvedBy, sc.approved_at AS approvedAt,
            COUNT(l.batch_id) AS lineCount,
            SUM(l.counted_qty <> l.system_qty) AS differences,
            ROUND(COALESCE(SUM((l.counted_qty - l.system_qty) * b.cost_per_base_unit), 0), 2) AS diffValue
     FROM stock_counts sc
     JOIN users cu ON cu.user_id = sc.counted_by
     LEFT JOIN users au ON au.user_id = sc.approved_by
     LEFT JOIN stock_count_lines l ON l.stock_count_id = sc.stock_count_id
     LEFT JOIN batches b ON b.batch_id = l.batch_id
     GROUP BY sc.stock_count_id
     ORDER BY sc.status = 'DRAFT' DESC, sc.counted_at DESC
     LIMIT 200`);
  res.json(rows.map((r) => ({ ...r, differences: Number(r.differences || 0) })));
});

router.get('/:id', async (req, res) => {
  const id = check.int(req.params.id, 'Count');
  const [[sc]] = await pool.query(
    `SELECT sc.stock_count_id AS id, sc.counted_at AS countedAt, sc.status, cu.full_name AS countedBy,
            au.full_name AS approvedBy, sc.approved_at AS approvedAt
     FROM stock_counts sc JOIN users cu ON cu.user_id = sc.counted_by LEFT JOIN users au ON au.user_id = sc.approved_by
     WHERE sc.stock_count_id = ?`, [id]);
  if (!sc) throw new HttpError(404, 'Stock count not found.');
  const [lines] = await pool.query(
    `SELECT l.batch_id AS batchId, p.product_id AS productId, p.code, p.name, p.base_unit AS unit, p.shelf_location AS location,
            b.expiry_date AS expiry, l.system_qty AS systemQty, l.counted_qty AS countedQty,
            b.qty_remaining AS currentQty, b.cost_per_base_unit AS cost
     FROM stock_count_lines l
     JOIN batches b  ON b.batch_id = l.batch_id
     JOIN products p ON p.product_id = b.product_id
     WHERE l.stock_count_id = ?
     ORDER BY p.name, b.expiry_date`, [id]);
  const [[setting]] = await pool.query("SELECT setting_value AS v FROM settings WHERE setting_key = 'count_diff_alert_value'");
  res.json({ ...sc, lines, alertValue: Number(setting.v) });
});

// Start a count for some products, a category (with sub-categories) or everything
router.post('/', async (req, res) => {
  const categoryId = check.int(req.body.categoryId, 'Category', { optional: true });
  const productIds = Array.isArray(req.body.productIds) ? req.body.productIds.map((x) => check.int(x, 'Product')) : [];
  const where = ['b.qty_remaining > 0', 'p.is_active'];
  const params = [];
  if (productIds.length) { where.push('p.product_id IN (?)'); params.push(productIds); }
  if (categoryId) {
    where.push(`p.category_id IN (WITH RECURSIVE sub AS (
                  SELECT category_id FROM categories WHERE category_id = ?
                  UNION ALL SELECT c.category_id FROM categories c JOIN sub ON c.parent_id = sub.category_id)
                SELECT category_id FROM sub)`);
    params.push(categoryId);
  }
  const id = await pool.inTransaction(req.user.id, async (conn) => {
    const [r] = await conn.query("INSERT INTO stock_counts (counted_by, counted_at, status) VALUES (?, NOW(), 'DRAFT')", [req.user.id]);
    const [ins] = await conn.query(
      `INSERT INTO stock_count_lines (stock_count_id, batch_id, system_qty, counted_qty)
       SELECT ?, b.batch_id, b.qty_remaining, b.qty_remaining
       FROM batches b JOIN products p ON p.product_id = b.product_id
       WHERE ${where.join(' AND ')}`, [r.insertId, ...params]);
    if (!ins.affectedRows) throw new HttpError(400, 'No batches with stock match this choice.');
    await logActivity(req, { action: 'STOCK_COUNT_STARTED', entity: 'stock_counts', entityId: r.insertId, details: { lines: ins.affectedRows } }, conn);
    return r.insertId;
  });
  res.status(201).json({ id });
});

// Save counted quantities (draft only)
router.put('/:id/lines', async (req, res) => {
  const id = check.int(req.params.id, 'Count');
  if (!Array.isArray(req.body.lines)) throw new HttpError(400, 'lines is required.');
  await pool.inTransaction(req.user.id, async (conn) => {
    const [[sc]] = await conn.query('SELECT status FROM stock_counts WHERE stock_count_id = ? FOR UPDATE', [id]);
    if (!sc) throw new HttpError(404, 'Stock count not found.');
    if (sc.status !== 'DRAFT') throw new HttpError(400, 'This count is already closed.');
    for (const l of req.body.lines) {
      const batchId = check.int(l.batchId, 'Batch');
      const counted = Number(l.countedQty);
      if (!Number.isFinite(counted) || counted < 0) throw new HttpError(400, 'Counted quantities must be 0 or more.');
      await conn.query('UPDATE stock_count_lines SET counted_qty = ? WHERE stock_count_id = ? AND batch_id = ?',
        [Math.round(counted * 1000) / 1000, id, batchId]);
    }
  });
  res.json({ ok: true });
});

// Post: the database turns differences into adjustments and raises alerts for big ones
router.post('/:id/post', async (req, res) => {
  const id = check.int(req.params.id, 'Count');
  if (!['Admin', 'Manager'].includes(req.user.role)) throw new HttpError(403, 'Only a manager can post a stock count.');
  await pool.withUser(req.user.id, (conn) => conn.query('CALL sp_post_stock_count(?, ?, NULL)', [id, req.user.id]));
  res.json({ ok: true });
});

router.post('/:id/reject', async (req, res) => {
  const id = check.int(req.params.id, 'Count');
  if (!['Admin', 'Manager'].includes(req.user.role)) throw new HttpError(403, 'Only a manager can reject a stock count.');
  const [r] = await pool.query(
    "UPDATE stock_counts SET status = 'REJECTED', approved_by = ?, approved_at = NOW() WHERE stock_count_id = ? AND status = 'DRAFT'",
    [req.user.id, id]);
  if (!r.affectedRows) throw new HttpError(400, 'Only a draft count can be rejected.');
  await logActivity(req, { action: 'STOCK_COUNT_REJECTED', entity: 'stock_counts', entityId: id });
  res.json({ ok: true });
});

module.exports = router;
