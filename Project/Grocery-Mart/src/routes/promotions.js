// /api/promotions: % off, fixed amount off, buy X get Y, on a product or a category (FR-PRC-03/04)
// Promotions are deactivated, never deleted, because old bill lines point to them.
const express = require('express');
const pool = require('../db');
const { can } = require('../auth');
const { HttpError, check } = require('../http');
const { logActivity } = require('../activity');

const router = express.Router();
router.use(can('promotions.edit'));

const TYPES = ['PERCENT', 'FIXED', 'BUY_X_GET_Y'];

router.get('/', async (req, res) => {
  const [rows] = await pool.query(
    `SELECT pm.promotion_id AS id, pm.name, pm.promo_type AS type, pm.value, pm.buy_qty AS buyQty, pm.get_qty AS getQty,
            pm.product_id AS productId, p.name AS productName, p.code AS productCode,
            pm.category_id AS categoryId, cp.path AS categoryPath,
            pm.start_date AS startDate, pm.end_date AS endDate, pm.is_stackable AS isStackable, pm.is_active AS isActive,
            CASE WHEN NOT pm.is_active THEN 'OFF'
                 WHEN CURDATE() < pm.start_date THEN 'UPCOMING'
                 WHEN CURDATE() > pm.end_date THEN 'ENDED'
                 ELSE 'LIVE' END AS state,
            (SELECT COUNT(*) FROM sale_lines sl WHERE sl.promotion_id = pm.promotion_id) AS timesUsed,
            (SELECT COALESCE(SUM(sl.discount_amount), 0) FROM sale_lines sl WHERE sl.promotion_id = pm.promotion_id) AS discountGiven
     FROM promotions pm
     LEFT JOIN products p          ON p.product_id = pm.product_id
     LEFT JOIN v_category_paths cp ON cp.category_id = pm.category_id
     ORDER BY FIELD(state, 'LIVE', 'UPCOMING', 'ENDED', 'OFF'), pm.start_date DESC`);
  res.json(rows.map((r) => ({ ...r, isStackable: !!r.isStackable, isActive: !!r.isActive })));
});

function body(b) {
  const name = check.text(b.name, 'Name', { max: 80 });
  const type = b.type;
  if (!TYPES.includes(type)) throw new HttpError(400, 'Choose a promotion type.');
  const startDate = check.date(b.startDate, 'Start date', { optional: false });
  const endDate = check.date(b.endDate, 'End date', { optional: false });
  if (endDate < startDate) throw new HttpError(400, 'End date must be on or after the start date.');
  const productId = check.int(b.productId, 'Product', { optional: true });
  const categoryId = check.int(b.categoryId, 'Category', { optional: true });
  if (!!productId === !!categoryId) throw new HttpError(400, 'Choose either one product or one category.');
  let value = null, buyQty = null, getQty = null;
  if (type === 'BUY_X_GET_Y') {
    buyQty = check.int(b.buyQty, 'Buy quantity');
    getQty = check.int(b.getQty, 'Free quantity');
  } else {
    value = Number(b.value);
    if (!Number.isFinite(value) || value <= 0) throw new HttpError(400, 'Discount must be above 0.');
    if (type === 'PERCENT' && value > 90) throw new HttpError(400, 'A percentage discount can be at most 90%.');
  }
  return { name, type, value, buyQty, getQty, productId, categoryId, startDate, endDate, isStackable: !!b.isStackable };
}

router.post('/', async (req, res) => {
  const p = body(req.body);
  const [r] = await pool.query(
    `INSERT INTO promotions (name, promo_type, value, buy_qty, get_qty, product_id, category_id, start_date, end_date, is_stackable)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [p.name, p.type, p.value, p.buyQty, p.getQty, p.productId, p.categoryId, p.startDate, p.endDate, p.isStackable]);
  await logActivity(req, { action: 'PROMOTION_CREATED', entity: 'promotions', entityId: r.insertId, details: { name: p.name, type: p.type } });
  res.status(201).json({ id: r.insertId });
});

router.put('/:id', async (req, res) => {
  const id = check.int(req.params.id, 'Promotion');
  const p = body(req.body);
  const isActive = check.bool(req.body.isActive, 'Active');
  const [[used]] = await pool.query('SELECT COUNT(*) AS n FROM sale_lines WHERE promotion_id = ?', [id]);
  const [[cur]] = await pool.query('SELECT promo_type, value, buy_qty, get_qty, product_id, category_id FROM promotions WHERE promotion_id = ?', [id]);
  if (!cur) throw new HttpError(404, 'Promotion not found.');
  // once used on a bill, the offer itself is fixed; only its name, dates and on/off can change
  if (used.n && (cur.promo_type !== p.type || Number(cur.value) !== Number(p.value ?? cur.value) || cur.buy_qty !== p.buyQty
      || cur.get_qty !== p.getQty || cur.product_id !== p.productId || cur.category_id !== p.categoryId)) {
    throw new HttpError(400, 'This promotion is already on bills. Change only its name, dates or status, or create a new one.');
  }
  await pool.query(
    `UPDATE promotions SET name = ?, promo_type = ?, value = ?, buy_qty = ?, get_qty = ?, product_id = ?, category_id = ?,
            start_date = ?, end_date = ?, is_stackable = ?, is_active = ? WHERE promotion_id = ?`,
    [p.name, p.type, p.value, p.buyQty, p.getQty, p.productId, p.categoryId, p.startDate, p.endDate, p.isStackable, isActive, id]);
  await logActivity(req, { action: 'PROMOTION_UPDATED', entity: 'promotions', entityId: id, details: { name: p.name, isActive } });
  res.json({ ok: true });
});

module.exports = router;
