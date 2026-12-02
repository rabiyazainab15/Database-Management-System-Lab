// /api/categories and /api/tax-classes (FR-PRD-01, FR-PRC-02)
// Departments and nested categories live in one table (parent_id). A category that
// has products or sub-categories is never deleted (EC-09, enforced by a trigger).
const express = require('express');
const pool = require('../db');
const { can } = require('../auth');
const { HttpError, check } = require('../http');
const { logActivity } = require('../activity');

const router = express.Router();

router.get('/categories', can('products.view', 'categories.edit', 'promotions.edit'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT c.category_id AS id, c.parent_id AS parentId, c.name, cp.path, cp.depth, cp.returnable,
            c.is_returnable AS isReturnable, c.is_active AS isActive,
            (SELECT COUNT(*) FROM products p WHERE p.category_id = c.category_id) AS directProducts
     FROM categories c JOIN v_category_paths cp ON cp.category_id = c.category_id
     ORDER BY cp.path`);
  // total products including all sub-categories
  const byId = new Map(rows.map((r) => [r.id, { ...r, isActive: !!r.isActive, isReturnable: !!r.isReturnable, returnable: !!r.returnable, totalProducts: 0 }]));
  for (const r of byId.values()) {
    let cur = r;
    while (cur) { cur.totalProducts += r.directProducts; cur = byId.get(cur.parentId); }
  }
  res.json([...byId.values()]);
});

async function validParent(parentId, selfId = null) {
  if (parentId === null) return;
  const [rows] = await pool.query(
    `WITH RECURSIVE up AS (
       SELECT category_id, parent_id FROM categories WHERE category_id = ?
       UNION ALL
       SELECT c.category_id, c.parent_id FROM categories c JOIN up ON c.category_id = up.parent_id)
     SELECT category_id FROM up`, [parentId]);
  if (!rows.length) throw new HttpError(400, 'Parent category not found.');
  if (selfId !== null && rows.some((r) => r.category_id === selfId)) {
    throw new HttpError(400, 'A category cannot be moved inside itself.');
  }
  if (rows.length >= 3) throw new HttpError(400, 'Categories go at most 3 levels deep (Department > Category > Sub-category).');
}

router.post('/categories', can('categories.edit'), async (req, res) => {
  const name = check.text(req.body.name, 'Name', { max: 80 });
  const parentId = check.int(req.body.parentId, 'Parent', { optional: true });
  const isReturnable = req.body.isReturnable === undefined ? true : check.bool(req.body.isReturnable, 'Returnable');
  await validParent(parentId);
  const [r] = await pool.query('INSERT INTO categories (parent_id, name, is_returnable) VALUES (?, ?, ?)', [parentId, name, isReturnable]);
  await logActivity(req, { action: 'CATEGORY_CREATED', entity: 'categories', entityId: r.insertId, details: { name, parentId } });
  res.status(201).json({ id: r.insertId });
});

router.put('/categories/:id', can('categories.edit'), async (req, res) => {
  const id = check.int(req.params.id, 'Category');
  const name = check.text(req.body.name, 'Name', { max: 80 });
  const parentId = check.int(req.body.parentId, 'Parent', { optional: true });
  const isReturnable = check.bool(req.body.isReturnable, 'Returnable');
  const isActive = check.bool(req.body.isActive, 'Active');
  await validParent(parentId, id);
  const [r] = await pool.query(
    'UPDATE categories SET name = ?, parent_id = ?, is_returnable = ?, is_active = ? WHERE category_id = ?',
    [name, parentId, isReturnable, isActive, id]);
  if (!r.affectedRows) throw new HttpError(404, 'Category not found.');
  await logActivity(req, { action: 'CATEGORY_UPDATED', entity: 'categories', entityId: id, details: { name, parentId, isReturnable, isActive } });
  res.json({ ok: true });
});

router.delete('/categories/:id', can('categories.edit'), async (req, res) => {
  const id = check.int(req.params.id, 'Category');
  const [[used]] = await pool.query('SELECT COUNT(*) AS n FROM promotions WHERE category_id = ?', [id]);
  if (used.n) throw new HttpError(400, 'Promotions use this category. Deactivate it instead.');
  const [r] = await pool.query('DELETE FROM categories WHERE category_id = ?', [id]); // trigger refuses if in use
  if (!r.affectedRows) throw new HttpError(404, 'Category not found.');
  await logActivity(req, { action: 'CATEGORY_DELETED', entity: 'categories', entityId: id });
  res.json({ ok: true });
});

// ---------- tax classes ----------
router.get('/tax-classes', can('products.view', 'prices.edit'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT t.tax_class_id AS id, t.name, t.rate,
            (SELECT COUNT(*) FROM products p WHERE p.tax_class_id = t.tax_class_id) AS products
     FROM tax_classes t ORDER BY t.rate, t.name`);
  res.json(rows);
});

function taxBody(body) {
  const name = check.text(body.name, 'Name', { max: 40 });
  const rate = Number(body.rate);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new HttpError(400, 'Rate must be between 0 and 100.');
  return { name, rate: Math.round(rate * 100) / 100 };
}

router.post('/tax-classes', can('prices.edit'), async (req, res) => {
  const { name, rate } = taxBody(req.body);
  const [r] = await pool.query('INSERT INTO tax_classes (name, rate) VALUES (?, ?)', [name, rate]);
  await logActivity(req, { action: 'TAX_CLASS_CREATED', entity: 'tax_classes', entityId: r.insertId, details: { name, rate } });
  res.status(201).json({ id: r.insertId });
});

router.put('/tax-classes/:id', can('prices.edit'), async (req, res) => {
  const id = check.int(req.params.id, 'Tax class');
  const { name, rate } = taxBody(req.body);
  const [[before]] = await pool.query('SELECT rate FROM tax_classes WHERE tax_class_id = ?', [id]);
  if (!before) throw new HttpError(404, 'Tax class not found.');
  await pool.query('UPDATE tax_classes SET name = ?, rate = ? WHERE tax_class_id = ?', [name, rate, id]);
  // Old bills keep the rate copied into each line (BR-05), so this only affects new sales.
  await logActivity(req, { action: 'TAX_RATE_CHANGED', entity: 'tax_classes', entityId: id, details: { name, rate: [before.rate, rate] } });
  res.json({ ok: true });
});

module.exports = router;
