// /api/smart: decision support (FR-DSS-01..07). Every result is a recommendation;
// a person approves before anything is ordered or discounted.
const express = require('express');
const pool = require('../db');
const { can } = require('../auth');
const { HttpError, check } = require('../http');
const { logActivity } = require('../activity');
const dss = require('../dss');

const router = express.Router();
const DEMAND_DAYS = 90; // window for "average daily demand"

async function setting(key) {
  const [[r]] = await pool.query('SELECT setting_value AS v FROM settings WHERE setting_key = ?', [key]);
  return r ? r.v : null;
}

// Seasonal factor per product for the events running today (Ramadan, Eid, summer, winter):
// daily demand in the same event's past dates / normal daily demand over the year. 1 = no event.
async function seasonalFactors() {
  const [active] = await pool.query('SELECT DISTINCT name FROM seasonal_events WHERE CURDATE() BETWEEN start_date AND end_date');
  if (!active.length) return { events: [], factors: new Map() };
  const names = active.map((a) => a.name);
  const [rows] = await pool.query(
    `SELECT u.product_id AS id,
            SUM(CASE WHEN ev.d IS NOT NULL THEN sl.base_quantity END) AS eventQty,
            SUM(sl.base_quantity) AS yearQty
     FROM sale_lines sl JOIN sales s ON s.sale_id = sl.sale_id AND s.status = 'COMPLETED'
     JOIN product_units u ON u.product_unit_id = sl.product_unit_id
     LEFT JOIN (SELECT DISTINCT DATE(s2.completed_at) AS d FROM sales s2 JOIN seasonal_events e
                  ON DATE(s2.completed_at) BETWEEN e.start_date AND e.end_date AND e.name IN (?)
                WHERE e.start_date > CURDATE() - INTERVAL 400 DAY AND e.end_date < CURDATE()) ev ON ev.d = DATE(s.completed_at)
     WHERE s.completed_at >= CURDATE() - INTERVAL 1 YEAR
     GROUP BY u.product_id`, [names]);
  const [[days]] = await pool.query(
    `SELECT COUNT(DISTINCT DATE(s.completed_at)) AS year,
            COUNT(DISTINCT CASE WHEN EXISTS (SELECT 1 FROM seasonal_events e WHERE e.name IN (?) AND e.end_date < CURDATE()
                                AND DATE(s.completed_at) BETWEEN e.start_date AND e.end_date) THEN DATE(s.completed_at) END) AS event
     FROM sales s WHERE s.status = 'COMPLETED' AND s.completed_at >= CURDATE() - INTERVAL 1 YEAR`, [names]);
  const factors = new Map();
  for (const r of rows) {
    if (!days.event || !r.eventQty || !r.yearQty) continue;
    const f = (r.eventQty / days.event) / (r.yearQty / days.year);
    factors.set(r.id, Math.min(3, Math.max(0.5, f)));
  }
  return { events: names, factors };
}

// FR-DSS-01/02: ROP = average daily demand x seasonal factor x supplier lead time + safety stock;
// suggested order = target stock - usable stock - stock already on open orders
router.get('/reorder', can('purchasing.manage', 'reports.view'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT p.product_id AS id, p.code, p.name, p.base_unit AS unit, p.safety_stock AS safety, p.target_stock AS target,
            st.sellable_qty AS stock, COALESCE(o.on_order_qty, 0) AS onOrder,
            COALESCE(d.qty, 0) / ? AS avgDaily,
            sup.supplier_id AS supplierId, sup.name AS supplier, sup.lead_time_days AS leadDays,
            sup.purchase_unit_id AS unitId, sup.unit_name AS unitName, sup.conversion_factor AS factor
     FROM products p
     JOIN v_product_stock st ON st.product_id = p.product_id
     LEFT JOIN v_on_order o  ON o.product_id = p.product_id
     LEFT JOIN (SELECT u.product_id, SUM(sl.base_quantity) AS qty FROM sale_lines sl
                JOIN sales s ON s.sale_id = sl.sale_id AND s.status = 'COMPLETED'
                JOIN product_units u ON u.product_unit_id = sl.product_unit_id
                WHERE s.completed_at >= CURDATE() - INTERVAL ? DAY AND s.completed_at < CURDATE()
                GROUP BY u.product_id) d ON d.product_id = p.product_id
     LEFT JOIN (SELECT sp.product_id, s.supplier_id, s.name, s.lead_time_days, sp.purchase_unit_id, u.unit_name, u.conversion_factor,
                       ROW_NUMBER() OVER (PARTITION BY sp.product_id ORDER BY sp.unit_cost / u.conversion_factor) AS rn
                FROM supplier_products sp JOIN suppliers s ON s.supplier_id = sp.supplier_id AND s.is_active
                JOIN product_units u ON u.product_unit_id = sp.purchase_unit_id) sup ON sup.product_id = p.product_id AND sup.rn = 1
     WHERE p.is_active
     ORDER BY p.name`, [DEMAND_DAYS, DEMAND_DAYS]);
  const { events, factors } = await seasonalFactors();
  const out = rows.map((r) => {
    const factor = factors.get(r.id) || 1;
    const lead = r.leadDays || 0;
    const rop = dss.reorderPoint({ avgDaily: r.avgDaily, factor, leadDays: lead, safety: r.safety });
    const usable = Number(r.stock);
    // DSS-01 flags on usable stock alone ("ROP 55, stock 45 -> flagged");
    // DSS-02 then subtracts what is already on order, so nothing is ordered twice
    const flagged = dss.needsReorder(usable, rop, r.avgDaily);
    const order = dss.suggestedOrder({ target: r.target, stock: usable, onOrder: r.onOrder, factor: r.factor });
    return { ...r, lead, factor, rop, flagged, daysLeft: r.avgDaily > 0 ? usable / (r.avgDaily * factor) : null,
      suggestedBase: flagged ? order.base : 0, suggestedUnits: flagged ? order.units : 0 };
  }).sort((a, b) => (b.flagged - a.flagged) || ((a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9)));
  res.json({ events, demandDays: DEMAND_DAYS, rows: out });
});

// FR-DSS-03/04: simple moving average forecast and its accuracy on held-out days
router.get('/forecast/:productId', can('purchasing.manage', 'reports.view'), async (req, res) => {
  const id = check.int(req.params.productId, 'Product');
  const n = Math.min(60, Math.max(2, Number(req.query.period) || Number(await setting('forecast_period_days')) || 7));
  const history = 60;
  const holdout = 14;
  const [[p]] = await pool.query('SELECT product_id AS id, code, name, base_unit AS unit FROM products WHERE product_id = ?', [id]);
  if (!p) throw new HttpError(404, 'Product not found.');
  const [rows] = await pool.query(
    `SELECT DATE_FORMAT(s.completed_at, '%Y-%m-%d') AS day, SUM(sl.base_quantity) AS qty
     FROM sale_lines sl JOIN sales s ON s.sale_id = sl.sale_id AND s.status = 'COMPLETED'
     JOIN product_units u ON u.product_unit_id = sl.product_unit_id
     WHERE u.product_id = ? AND s.completed_at >= CURDATE() - INTERVAL ? DAY AND s.completed_at < CURDATE()
     GROUP BY day`, [id, history + n]);
  const byDay = new Map(rows.map((r) => [r.day, Number(r.qty)]));
  const series = [];
  const today = new Date();
  for (let i = history + n; i >= 1; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    series.push({ day: key, actual: byDay.get(key) || 0 });
  }
  // SMA forecast for each day = average of the n days before it
  const forecasts = dss.smaSeries(series.map((x) => x.actual), n);
  series.forEach((x, i) => { x.forecast = forecasts[i]; });
  const shown = series.slice(n);
  const next = dss.sma(series.map((x) => x.actual), n);
  // accuracy on the last 14 days (days with no sale are skipped, % error is undefined there)
  const acc = dss.accuracy(shown.slice(-holdout));
  res.json({ product: p, method: `Simple moving average of the last ${n} days`, period: n, series: shown, nextDay: next,
    next7: next * 7, accuracy: { days: holdout, ...acc } });
});

// FR-DSS-05: supplier ranking for one product
// final = price score x w1 + delivery score x w2 + reliability x w3 (weights from settings)
router.get('/suppliers/:productId', can('purchasing.manage', 'reports.view'), async (req, res) => {
  const id = check.int(req.params.productId, 'Product');
  const [[p]] = await pool.query(
    'SELECT p.product_id AS id, p.name, p.base_unit AS unit, p.target_stock AS target, st.sellable_qty AS stock FROM products p JOIN v_product_stock st ON st.product_id = p.product_id WHERE p.product_id = ?', [id]);
  if (!p) throw new HttpError(404, 'Product not found.');
  const needBase = req.query.qty ? Number(req.query.qty) : Math.max(0, p.target - p.stock);
  const [rows] = await pool.query(
    `SELECT s.supplier_id AS id, s.name, s.lead_time_days AS leadDays, sp.unit_cost AS unitCost, u.unit_name AS unitName,
            u.conversion_factor AS factor, sp.min_order_qty AS minOrder, sp.max_order_qty AS maxOrder,
            sp.unit_cost / u.conversion_factor AS costPerBase, perf.deliveries, perf.on_time_pct AS onTimePct,
            perf.avg_actual_lead_days AS actualLead, perf.rejected_pct AS rejectedPct
     FROM supplier_products sp JOIN suppliers s ON s.supplier_id = sp.supplier_id AND s.is_active
     JOIN product_units u ON u.product_unit_id = sp.purchase_unit_id
     JOIN v_supplier_performance perf ON perf.supplier_id = s.supplier_id
     WHERE sp.product_id = ?`, [id]);
  const w = {
    price: Number(await setting('rank_weight_price')),
    delivery: Number(await setting('rank_weight_delivery')),
    reliability: Number(await setting('rank_weight_reliability')),
  };
  const withQty = rows.map((r) => {
    const units = Math.max(1, Math.ceil(needBase / r.factor));
    let reason = null;
    if (r.maxOrder !== null && units > r.maxOrder) reason = `can supply at most ${r.maxOrder} ${r.unitName}`;
    return { ...r, unitsNeeded: Math.max(units, Number(r.minOrder)), eligible: !reason, reason };
  });
  const ranked = dss.rankSuppliers(withQty, w);
  res.json({ product: p, needBase, weights: w, rows: ranked });
});

// ---------- FR-DSS-07 / FR-PRC-05: near-expiry markdowns ----------
// Suggested % comes from markdown_rules by days left; never below cost (minimum acceptable price).
async function markdownCandidates() {
  const [rows] = await pool.query(
    `SELECT b.batch_id AS batchId, p.product_id AS productId, p.name, p.base_unit AS unit, b.expiry_date AS expiry,
            DATEDIFF(b.expiry_date, CURDATE()) AS daysLeft, b.qty_remaining AS qty, b.cost_per_base_unit AS cost,
            (SELECT MIN(cp.price / cp.conversion_factor) FROM v_current_prices cp WHERE cp.product_id = p.product_id) AS pricePerBase,
            (SELECT r.discount_pct FROM markdown_rules r WHERE DATEDIFF(b.expiry_date, CURDATE()) BETWEEN r.days_left_from AND r.days_left_to
               ORDER BY r.discount_pct DESC LIMIT 1) AS rulePct,
            m.markdown_id AS markdownId, m.status, m.recommended_pct AS recommendedPct, m.approved_pct AS approvedPct,
            ap.full_name AS approvedBy, m.approved_at AS approvedAt
     FROM batches b JOIN products p ON p.product_id = b.product_id
     LEFT JOIN batch_markdowns m ON m.batch_id = b.batch_id AND m.status IN ('PENDING', 'APPROVED')
     LEFT JOIN users ap ON ap.user_id = m.approved_by
     WHERE b.qty_remaining > 0 AND b.expiry_date >= CURDATE()
       AND DATEDIFF(b.expiry_date, CURDATE()) <= (SELECT MAX(days_left_to) FROM markdown_rules)
     ORDER BY daysLeft, p.name`);
  return rows.map((r) => {
    const price = Number(r.pricePerBase) || 0;
    // the deepest discount that still covers cost
    const maxPct = dss.maxMarkdownPct(r.cost, price);
    const suggested = dss.suggestedMarkdown(r.rulePct, r.cost, price);
    return { ...r, maxPct, suggestedPct: suggested, valueAtCost: r.qty * r.cost,
      newPricePerBase: price * (1 - (r.approvedPct || r.recommendedPct || suggested) / 100), pricePerBase: price };
  });
}

router.get('/markdowns', can('markdowns.approve', 'reports.view'), async (req, res) => {
  const rows = await markdownCandidates();
  const [rules] = await pool.query('SELECT days_left_from AS fromDays, days_left_to AS toDays, discount_pct AS pct FROM markdown_rules ORDER BY days_left_from');
  const [history] = await pool.query(
    `SELECT m.markdown_id AS id, p.name, m.recommended_pct AS recommendedPct, m.approved_pct AS approvedPct, m.status,
            m.recommended_at AS recommendedAt, u.full_name AS decidedBy,
            (SELECT COALESCE(SUM(sl.discount_amount), 0) FROM sale_line_batches slb JOIN sale_lines sl ON sl.sale_line_id = slb.sale_line_id
              WHERE slb.batch_id = m.batch_id) AS discountGiven
     FROM batch_markdowns m JOIN batches b ON b.batch_id = m.batch_id JOIN products p ON p.product_id = b.product_id
     LEFT JOIN users u ON u.user_id = m.approved_by
     WHERE m.status IN ('APPROVED', 'REJECTED', 'EXPIRED') ORDER BY m.recommended_at DESC LIMIT 30`);
  res.json({ rows, rules, history });
});

// Create PENDING recommendations for batches that have none yet; old ones on expired batches expire
router.post('/markdowns/generate', can('markdowns.approve'), async (req, res) => {
  await pool.query(
    "UPDATE batch_markdowns m JOIN batches b ON b.batch_id = m.batch_id SET m.status = 'EXPIRED' WHERE m.status IN ('PENDING', 'APPROVED') AND (b.expiry_date < CURDATE() OR b.qty_remaining = 0)");
  const rows = (await markdownCandidates()).filter((r) => !r.markdownId && r.suggestedPct > 0);
  for (const r of rows) {
    await pool.query("INSERT INTO batch_markdowns (batch_id, recommended_pct, status) VALUES (?, ?, 'PENDING')", [r.batchId, r.suggestedPct]);
  }
  await logActivity(req, { action: 'MARKDOWNS_SUGGESTED', details: { count: rows.length } });
  res.json({ created: rows.length });
});

router.post('/markdowns/:id/approve', can('markdowns.approve'), async (req, res) => {
  const id = check.int(req.params.id, 'Markdown');
  const pct = Number(req.body.pct);
  const [[m]] = await pool.query(
    `SELECT m.batch_id, m.status, b.cost_per_base_unit AS cost,
            (SELECT MIN(cp.price / cp.conversion_factor) FROM v_current_prices cp WHERE cp.product_id = b.product_id) AS price
     FROM batch_markdowns m JOIN batches b ON b.batch_id = m.batch_id WHERE m.markdown_id = ?`, [id]);
  if (!m) throw new HttpError(404, 'Recommendation not found.');
  if (m.status !== 'PENDING') throw new HttpError(400, 'Only a pending recommendation can be approved.');
  const maxPct = dss.maxMarkdownPct(m.cost, m.price);
  if (!(pct > 0 && pct <= 90)) throw new HttpError(400, 'Discount must be between 0 and 90%.');
  if (pct > maxPct) throw new HttpError(400, `At ${pct}% the price falls below cost. The most allowed is ${maxPct}%.`);
  await pool.withUser(req.user.id, (conn) => conn.query(
    "UPDATE batch_markdowns SET status = 'APPROVED', approved_pct = ?, approved_by = ?, approved_at = NOW() WHERE markdown_id = ?", [pct, req.user.id, id]));
  await logActivity(req, { action: 'MARKDOWN_APPROVED', entity: 'batch_markdowns', entityId: id, details: { batch: m.batch_id, pct } });
  res.json({ ok: true });
});

router.post('/markdowns/:id/reject', can('markdowns.approve'), async (req, res) => {
  const id = check.int(req.params.id, 'Markdown');
  const [r] = await pool.query(
    "UPDATE batch_markdowns SET status = 'REJECTED', approved_by = ?, approved_at = NOW() WHERE markdown_id = ? AND status IN ('PENDING', 'APPROVED')", [req.user.id, id]);
  if (!r.affectedRows) throw new HttpError(400, 'Nothing to reject.');
  await logActivity(req, { action: 'MARKDOWN_REJECTED', entity: 'batch_markdowns', entityId: id });
  res.json({ ok: true });
});

module.exports = router;
