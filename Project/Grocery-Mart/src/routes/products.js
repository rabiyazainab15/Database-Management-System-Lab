// /api/products, /api/units: products, selling units, barcodes and price history
// (FR-PRD-02..10, FR-PRC-01). Rules such as "price never above MRP" and "price periods
// never overlap" are enforced by database triggers; this file only checks the input shape.
const express = require('express');
const pool = require('../db');
const { can } = require('../auth');
const { HttpError, check } = require('../http');
const { logActivity } = require('../activity');

const router = express.Router();
const BASE_UNITS = ['g', 'ml', 'pc'];

// ---------- input checks ----------
function num(v, name, { min = 0, optional = false, integer = false } = {}) {
  if (optional && (v === undefined || v === null || v === '')) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || (integer && !Number.isInteger(n))) {
    throw new HttpError(400, `${name} must be ${integer ? 'a whole number' : 'a number'}${min > 0 ? ` above ${min - (integer ? 1 : 0)}` : ' of 0 or more'}.`);
  }
  return n;
}
function barcode(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const s = String(v).trim();
  if (!/^[0-9A-Za-z-]{4,32}$/.test(s)) throw new HttpError(400, 'Barcode must be 4–32 letters or digits.');
  return s;
}
function internalCode(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const s = String(v).trim().toUpperCase();
  if (!/^[A-Z0-9]{2,10}$/.test(s)) throw new HttpError(400, 'Short code must be 2–10 letters or digits (e.g. TOM).');
  return s;
}
function unitBody(u, { forNew = true } = {}) {
  const out = {
    unitName: check.text(u.unitName, 'Unit name', { max: 30 }),
    barcode: barcode(u.barcode),
    internalCode: internalCode(u.internalCode),
    printedPrice: num(u.printedPrice, 'Printed price', { min: 0.01, optional: true }),
    isSellable: u.isSellable === undefined ? true : check.bool(u.isSellable, 'Sellable'),
  };
  if (forNew) {
    out.factor = num(u.factor, 'Conversion factor', { min: 0.001 });
    out.price = out.isSellable ? num(u.price, `Price for ${out.unitName}`, { min: 0.01 }) : null;
  }
  if (!out.barcode && !out.internalCode) throw new HttpError(400, `${out.unitName}: give a barcode or a short code (FR-PRD-07).`);
  if (out.price && out.printedPrice && out.price > out.printedPrice) {
    throw new HttpError(400, `${out.unitName}: price cannot be above the printed price (BR-15).`);
  }
  return out;
}
function productBody(b) {
  const p = {
    name: check.text(b.name, 'Name', { min: 2, max: 120 }),
    brand: b.brand ? check.text(b.brand, 'Brand', { max: 60 }) : null,
    categoryId: check.int(b.categoryId, 'Category'),
    taxClassId: check.int(b.taxClassId, 'Tax class'),
    reorderLevel: num(b.reorderLevel ?? 0, 'Reorder level'),
    safetyStock: num(b.safetyStock ?? 0, 'Safety stock'),
    targetStock: num(b.targetStock ?? 0, 'Target stock'),
    shelfLifeDays: num(b.shelfLifeDays, 'Shelf life', { min: 1, optional: true, integer: true }),
    shelfLocation: b.shelfLocation ? check.text(b.shelfLocation, 'Shelf location', { max: 30 }) : null,
  };
  if (p.targetStock < p.reorderLevel) throw new HttpError(400, 'Target stock must be at least the reorder level.');
  return p;
}

// ---------- list ----------
router.get('/products', can('products.view', 'promotions.edit', 'inventory.view'), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  const categoryId = check.int(req.query.categoryId, 'Category', { optional: true });
  const status = ['active', 'inactive', 'all'].includes(req.query.status) ? req.query.status : 'active';
  const stock = ['low', 'out'].includes(req.query.stock) ? req.query.stock : null;

  const where = [];
  const params = [];
  if (q) {
    where.push(`(p.name LIKE ? OR p.code LIKE ? OR p.brand LIKE ?
                 OR EXISTS (SELECT 1 FROM product_units u WHERE u.product_id = p.product_id AND (u.barcode = ? OR u.internal_code = ?)))`);
    params.push(`%${q}%`, `${q}%`, `%${q}%`, q, q.toUpperCase());
  }
  if (categoryId) {
    where.push(`p.category_id IN (WITH RECURSIVE sub AS (
                  SELECT category_id FROM categories WHERE category_id = ?
                  UNION ALL SELECT c.category_id FROM categories c JOIN sub ON c.parent_id = sub.category_id)
                SELECT category_id FROM sub)`);
    params.push(categoryId);
  }
  if (status !== 'all') where.push(status === 'active' ? 'p.is_active' : 'NOT p.is_active');
  if (stock) where.push(stock === 'out' ? "s.stock_status = 'OUT'" : "s.stock_status IN ('LOW', 'OUT')");

  const [rows] = await pool.query(
    `SELECT p.product_id AS id, p.code, p.name, p.brand, p.base_unit AS baseUnit, p.is_loose AS isLoose,
            p.is_active AS isActive, p.category_id AS categoryId, cp.path AS categoryPath,
            t.name AS taxName, t.rate AS taxRate, p.reorder_level AS reorderLevel,
            s.sellable_qty AS stockQty, s.stock_status AS stockStatus, s.stock_value AS stockValue,
            (SELECT COUNT(*) FROM product_units u WHERE u.product_id = p.product_id AND u.is_active AND u.is_sellable) AS unitCount,
            pr.unit_name AS mainUnit, pr.price AS mainPrice
     FROM products p
     JOIN v_category_paths cp ON cp.category_id = p.category_id
     JOIN tax_classes t       ON t.tax_class_id = p.tax_class_id
     JOIN v_product_stock s   ON s.product_id = p.product_id
     LEFT JOIN (SELECT product_id, unit_name, price,
                       ROW_NUMBER() OVER (PARTITION BY product_id ORDER BY conversion_factor) AS rn
                FROM v_current_prices) pr ON pr.product_id = p.product_id AND pr.rn = 1
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY p.is_active DESC, p.name
     LIMIT 500`, params);
  res.json(rows.map((r) => ({ ...r, isActive: !!r.isActive, isLoose: !!r.isLoose })));
});

// Barcode / short-code lookup for the billing screen (FR-POS-01, NFR-03 index on barcode)
router.get('/products/lookup', can('pos.sell', 'products.view'), async (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
  if (!code) throw new HttpError(400, 'code is required.');
  const [rows] = await pool.query(
    `SELECT cp.product_unit_id AS unitId, cp.product_id AS productId, cp.code, cp.product_name AS name,
            cp.unit_name AS unitName, cp.conversion_factor AS factor, cp.price, cp.printed_price AS printedPrice,
            cp.tax_rate AS taxRate, cp.is_loose AS isLoose
     FROM v_current_prices cp WHERE cp.barcode = ? OR cp.internal_code = ? LIMIT 1`, [code, code.toUpperCase()]);
  if (!rows.length) throw new HttpError(404, `No product has the code "${code}" (EC-11). Search by name instead.`);
  res.json({ ...rows[0], isLoose: !!rows[0].isLoose });
});

router.get('/products/next-code', can('products.edit'), async (req, res) => {
  const [[r]] = await pool.query(
    "SELECT COALESCE(MAX(CAST(SUBSTRING(code, 2) AS UNSIGNED)), 0) + 1 AS n FROM products WHERE code REGEXP '^P[0-9]+$'");
  res.json({ code: `P${String(r.n).padStart(3, '0')}` });
});

// ---------- detail ----------
router.get('/products/:id', can('products.view'), async (req, res) => {
  const id = check.int(req.params.id, 'Product');
  const [[p]] = await pool.query(
    `SELECT p.product_id AS id, p.code, p.name, p.brand, p.category_id AS categoryId, cp.path AS categoryPath,
            p.tax_class_id AS taxClassId, t.name AS taxName, t.rate AS taxRate, p.base_unit AS baseUnit,
            p.is_loose AS isLoose, p.reorder_level AS reorderLevel, p.safety_stock AS safetyStock,
            p.target_stock AS targetStock, p.shelf_life_days AS shelfLifeDays, p.shelf_location AS shelfLocation,
            p.is_active AS isActive, p.created_at AS createdAt, cp.returnable
     FROM products p
     JOIN v_category_paths cp ON cp.category_id = p.category_id
     JOIN tax_classes t       ON t.tax_class_id = p.tax_class_id
     WHERE p.product_id = ?`, [id]);
  if (!p) throw new HttpError(404, 'Product not found.');

  const [units] = await pool.query(
    `SELECT u.product_unit_id AS id, u.unit_name AS unitName, u.conversion_factor AS factor, u.barcode,
            u.internal_code AS internalCode, u.printed_price AS printedPrice, u.is_sellable AS isSellable,
            u.is_active AS isActive,
            (SELECT price FROM unit_prices x WHERE x.product_unit_id = u.product_unit_id
               AND x.start_date <= CURDATE() AND (x.end_date IS NULL OR x.end_date >= CURDATE())) AS price,
            (SELECT COUNT(*) FROM sale_lines l WHERE l.product_unit_id = u.product_unit_id)
              + (SELECT COUNT(*) FROM po_lines l WHERE l.product_unit_id = u.product_unit_id) AS usedCount
     FROM product_units u WHERE u.product_id = ? ORDER BY u.conversion_factor`, [id]);
  const [prices] = await pool.query(
    `SELECT pr.price_id AS id, pr.product_unit_id AS unitId, u.unit_name AS unitName, pr.price,
            pr.start_date AS startDate, pr.end_date AS endDate, us.full_name AS setBy, pr.created_at AS createdAt
     FROM unit_prices pr
     JOIN product_units u ON u.product_unit_id = pr.product_unit_id
     JOIN users us        ON us.user_id = pr.set_by
     WHERE u.product_id = ? ORDER BY pr.start_date DESC, u.conversion_factor`, [id]);
  const [[stock]] = await pool.query(
    `SELECT total_qty AS totalQty, sellable_qty AS sellableQty, expired_qty AS expiredQty, stock_value AS stockValue,
            stock_status AS status FROM v_product_stock WHERE product_id = ?`, [id]);
  const [batches] = await pool.query(
    `SELECT batch_id AS id, expiry_date AS expiry, DATEDIFF(expiry_date, CURDATE()) AS daysLeft,
            qty_remaining AS qty, cost_per_base_unit AS cost, received_at AS receivedAt
     FROM batches WHERE product_id = ? AND qty_remaining > 0
     ORDER BY expiry_date IS NULL, expiry_date, batch_id`, [id]);
  const [suppliers] = await pool.query(
    `SELECT s.supplier_id AS id, s.name, s.lead_time_days AS leadTime, sp.unit_cost AS unitCost,
            u.unit_name AS purchaseUnit, u.conversion_factor AS factor, sp.min_order_qty AS minOrder
     FROM supplier_products sp
     JOIN suppliers s     ON s.supplier_id = sp.supplier_id
     JOIN product_units u ON u.product_unit_id = sp.purchase_unit_id
     WHERE sp.product_id = ? ORDER BY sp.unit_cost / u.conversion_factor`, [id]);
  const [sales30] = await pool.query(
    `SELECT DATE_FORMAT(s.completed_at, '%Y-%m-%d') AS day, SUM(sl.base_quantity) AS qty, SUM(sl.line_total) AS revenue
     FROM sale_lines sl
     JOIN sales s         ON s.sale_id = sl.sale_id AND s.status = 'COMPLETED'
     JOIN product_units u ON u.product_unit_id = sl.product_unit_id
     WHERE u.product_id = ? AND s.completed_at >= CURDATE() - INTERVAL 29 DAY
     GROUP BY day ORDER BY day`, [id]);
  const [[hist]] = await pool.query(
    `SELECT (SELECT COUNT(*) FROM batches WHERE product_id = ?)
          + (SELECT COUNT(*) FROM sale_lines l JOIN product_units u ON u.product_unit_id = l.product_unit_id WHERE u.product_id = ?)
          + (SELECT COUNT(*) FROM po_lines l JOIN product_units u ON u.product_unit_id = l.product_unit_id WHERE u.product_id = ?) AS n`,
    [id, id, id]);

  res.json({
    ...p, isLoose: !!p.isLoose, isActive: !!p.isActive, returnable: !!p.returnable,
    units: units.map((u) => ({ ...u, isSellable: !!u.isSellable, isActive: !!u.isActive })),
    prices, stock, batches, suppliers, sales30, hasHistory: hist.n > 0,
  });
});

// ---------- create ----------
router.post('/products', can('products.edit'), async (req, res) => {
  const p = productBody(req.body);
  const code = check.text(req.body.code, 'Code', { max: 20 }).toUpperCase();
  if (!/^[A-Z0-9-]{2,20}$/.test(code)) throw new HttpError(400, 'Code may use letters, digits and dashes.');
  const baseUnit = req.body.baseUnit;
  if (!BASE_UNITS.includes(baseUnit)) throw new HttpError(400, 'Base unit must be g, ml or pc.');
  const isLoose = !!req.body.isLoose;
  if (!Array.isArray(req.body.units) || !req.body.units.length) throw new HttpError(400, 'Add at least one selling unit.');
  const units = req.body.units.map((u) => unitBody(u));
  if (!units.some((u) => u.isSellable)) throw new HttpError(400, 'At least one unit must be sellable.');
  const names = units.map((u) => u.unitName.toLowerCase());
  if (new Set(names).size !== names.length) throw new HttpError(400, 'Two units have the same name.');

  const id = await pool.inTransaction(req.user.id, async (conn) => {
    const [r] = await conn.query(
      `INSERT INTO products (code, name, brand, category_id, tax_class_id, base_unit, is_loose, reorder_level,
                             safety_stock, target_stock, shelf_life_days, shelf_location)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [code, p.name, p.brand, p.categoryId, p.taxClassId, baseUnit, isLoose, p.reorderLevel, p.safetyStock,
        p.targetStock, p.shelfLifeDays, p.shelfLocation]);
    for (const u of units) {
      const [ur] = await conn.query(
        `INSERT INTO product_units (product_id, unit_name, conversion_factor, barcode, internal_code, printed_price, is_sellable)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [r.insertId, u.unitName, u.factor, u.barcode, u.internalCode, u.printedPrice, u.isSellable]);
      if (u.isSellable) {
        await conn.query('INSERT INTO unit_prices (product_unit_id, price, start_date, set_by) VALUES (?, ?, CURDATE(), ?)',
          [ur.insertId, u.price, req.user.id]);
      }
    }
    await logActivity(req, { action: 'PRODUCT_CREATED', entity: 'products', entityId: r.insertId, details: { code, name: p.name } }, conn);
    return r.insertId;
  });
  res.status(201).json({ id });
});

// ---------- update ----------
router.put('/products/:id', can('products.edit'), async (req, res) => {
  const id = check.int(req.params.id, 'Product');
  const p = productBody(req.body);
  const isActive = check.bool(req.body.isActive, 'Active');
  const [r] = await pool.query(
    `UPDATE products SET name = ?, brand = ?, category_id = ?, tax_class_id = ?, reorder_level = ?, safety_stock = ?,
            target_stock = ?, shelf_life_days = ?, shelf_location = ?, is_active = ? WHERE product_id = ?`,
    [p.name, p.brand, p.categoryId, p.taxClassId, p.reorderLevel, p.safetyStock, p.targetStock,
      p.shelfLifeDays, p.shelfLocation, isActive, id]);
  if (!r.affectedRows) throw new HttpError(404, 'Product not found.');
  await logActivity(req, { action: isActive ? 'PRODUCT_UPDATED' : 'PRODUCT_DEACTIVATED', entity: 'products', entityId: id, details: { name: p.name } });
  res.json({ ok: true });
});

// A product with any stock, purchase or sale history is only deactivated (FR-PRD-10, BR-11)
router.delete('/products/:id', can('products.edit'), async (req, res) => {
  const id = check.int(req.params.id, 'Product');
  await pool.inTransaction(req.user.id, async (conn) => {
    const [[h]] = await conn.query(
      `SELECT (SELECT COUNT(*) FROM batches WHERE product_id = ?)
            + (SELECT COUNT(*) FROM sale_lines l JOIN product_units u ON u.product_unit_id = l.product_unit_id WHERE u.product_id = ?)
            + (SELECT COUNT(*) FROM po_lines l JOIN product_units u ON u.product_unit_id = l.product_unit_id WHERE u.product_id = ?)
            + (SELECT COUNT(*) FROM promotions WHERE product_id = ?) AS n`, [id, id, id, id]);
    if (h.n > 0) throw new HttpError(409, 'This product has stock, purchase or sale history. Deactivate it instead (FR-PRD-10).');
    await conn.query('DELETE pr FROM unit_prices pr JOIN product_units u ON u.product_unit_id = pr.product_unit_id WHERE u.product_id = ?', [id]);
    await conn.query('DELETE FROM supplier_products WHERE product_id = ?', [id]);
    await conn.query('DELETE FROM product_units WHERE product_id = ?', [id]);
    const [r] = await conn.query('DELETE FROM products WHERE product_id = ?', [id]);
    if (!r.affectedRows) throw new HttpError(404, 'Product not found.');
    await logActivity(req, { action: 'PRODUCT_DELETED', entity: 'products', entityId: id }, conn);
  });
  res.json({ ok: true });
});

// ---------- selling units ----------
router.post('/products/:id/units', can('products.edit'), async (req, res) => {
  const productId = check.int(req.params.id, 'Product');
  const u = unitBody(req.body);
  const unitId = await pool.inTransaction(req.user.id, async (conn) => {
    const [r] = await conn.query(
      `INSERT INTO product_units (product_id, unit_name, conversion_factor, barcode, internal_code, printed_price, is_sellable)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [productId, u.unitName, u.factor, u.barcode, u.internalCode, u.printedPrice, u.isSellable]);
    if (u.isSellable) {
      await conn.query('INSERT INTO unit_prices (product_unit_id, price, start_date, set_by) VALUES (?, ?, CURDATE(), ?)',
        [r.insertId, u.price, req.user.id]);
    }
    await logActivity(req, { action: 'UNIT_ADDED', entity: 'product_units', entityId: r.insertId, details: { productId, unit: u.unitName, factor: u.factor } }, conn);
    return r.insertId;
  });
  res.status(201).json({ id: unitId });
});

router.put('/units/:id', can('products.edit'), async (req, res) => {
  const id = check.int(req.params.id, 'Unit');
  const u = unitBody(req.body, { forNew: false });
  const isActive = check.bool(req.body.isActive, 'Active');
  const [[cur]] = await pool.query(
    `SELECT conversion_factor AS factor,
            (SELECT COUNT(*) FROM unit_prices WHERE product_unit_id = ?) AS prices
     FROM product_units WHERE product_unit_id = ?`, [id, id]);
  if (!cur) throw new HttpError(404, 'Unit not found.');
  if (u.isSellable && !cur.prices) throw new HttpError(400, 'Set a price for this unit before making it sellable.');
  await pool.withUser(req.user.id, async (conn) => {
    await conn.query(
      `UPDATE product_units SET unit_name = ?, barcode = ?, internal_code = ?, printed_price = ?, is_sellable = ?, is_active = ?
       WHERE product_unit_id = ?`,
      [u.unitName, u.barcode, u.internalCode, u.printedPrice, u.isSellable, isActive, id]);
    await logActivity(req, { action: 'UNIT_UPDATED', entity: 'product_units', entityId: id, details: { unit: u.unitName, printedPrice: u.printedPrice, isActive } }, conn);
  });
  res.json({ ok: true });
});

// New price from a date; the open price period is closed the day before (FR-PRC-01, BR-06)
router.post('/units/:id/prices', can('prices.edit'), async (req, res) => {
  const id = check.int(req.params.id, 'Unit');
  const price = num(req.body.price, 'Price', { min: 0.01 });
  const startDate = check.date(req.body.startDate, 'Start date', { optional: false });
  const [[today]] = await pool.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS d");
  // EC-06: prices are per date, so a new price starts tomorrow at the earliest. A bill that is open
  // now (and every other bill today) keeps today's price; bills from tomorrow use the new one.
  if (startDate <= today.d) throw new HttpError(400, 'A new price starts tomorrow at the earliest, so bills already open today keep their price (EC-06).');
  await pool.withUser(req.user.id, (conn) => conn.query('CALL sp_set_price(?, ?, ?, ?)', [id, price, startDate, req.user.id]));
  res.status(201).json({ ok: true });
});

module.exports = router;
