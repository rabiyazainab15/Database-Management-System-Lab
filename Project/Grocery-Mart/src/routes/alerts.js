// /api/alerts (FR-ALR-01..04, FR-DSS-08)
// Two kinds:
//  - live:   always computed from the database views right now (low/out of stock, near expiry,
//            expired, supplier payments due/overdue). They disappear when the cause is fixed.
//  - stored: events written by triggers and procedures (cash shortage, count difference,
//            suspicious activity). A manager reviews or dismisses each one.
const express = require('express');
const pool = require('../db');
const { can } = require('../auth');
const { HttpError, check } = require('../http');
const { logActivity } = require('../activity');

const router = express.Router();
router.use(can('alerts.view'));

const STORED = ['COUNT_DIFF', 'CASH_SHORT', 'SUSPICIOUS'];

async function liveCounts() {
  const [[c]] = await pool.query(
    `SELECT (SELECT COUNT(*) FROM v_low_stock WHERE stock_status = 'OUT') AS outOfStock,
            (SELECT COUNT(*) FROM v_low_stock WHERE stock_status = 'LOW') AS lowStock,
            (SELECT COUNT(*) FROM v_near_expiry) AS nearExpiry,
            (SELECT COUNT(*) FROM v_expired_batches) AS expired,
            (SELECT COUNT(*) FROM v_supplier_grn_dues WHERE unpaid_amount > 0 AND due_date < CURDATE()) AS overdue,
            (SELECT COUNT(*) FROM v_supplier_grn_dues WHERE unpaid_amount > 0 AND due_date BETWEEN CURDATE() AND CURDATE() + INTERVAL 3 DAY) AS dueSoon,
            (SELECT COUNT(*) FROM alerts WHERE status = 'OPEN') AS toReview`);
  return c;
}

// small number for the menu badge
router.get('/count', async (req, res) => {
  const c = await liveCounts();
  res.json({ ...c, total: Number(c.outOfStock) + Number(c.expired) + Number(c.overdue) + Number(c.toReview) });
});

router.get('/live', async (req, res) => {
  const [stock] = await pool.query(
    `SELECT product_id AS productId, code, name, base_unit AS unit, sellable_qty AS qty, reorder_level AS reorder, stock_status AS status,
            (SELECT COALESCE(on_order_qty, 0) FROM v_on_order o WHERE o.product_id = v.product_id) AS onOrder
     FROM v_low_stock v ORDER BY stock_status = 'OUT' DESC, sellable_qty / NULLIF(reorder_level, 0)`);
  const [near] = await pool.query(
    `SELECT n.batch_id AS batchId, n.product_id AS productId, n.name, n.expiry_date AS expiry, n.days_left AS daysLeft,
            n.qty_remaining AS qty, n.base_unit AS unit, n.value_at_cost AS value, m.status AS markdown
     FROM v_near_expiry n LEFT JOIN batch_markdowns m ON m.batch_id = n.batch_id AND m.status IN ('PENDING', 'APPROVED')
     ORDER BY n.days_left, n.value_at_cost DESC`);
  const [expired] = await pool.query(
    `SELECT batch_id AS batchId, product_id AS productId, name, expiry_date AS expiry, days_expired AS daysExpired,
            qty_remaining AS qty, base_unit AS unit, value_at_cost AS value
     FROM v_expired_batches ORDER BY value_at_cost DESC`);
  const [dues] = await pool.query(
    `SELECT d.supplier_id AS supplierId, s.name AS supplier, MIN(d.due_date) AS dueDate, DATEDIFF(MIN(d.due_date), CURDATE()) AS daysLeft,
            SUM(d.unpaid_amount) AS amount, COUNT(*) AS grns
     FROM v_supplier_grn_dues d JOIN suppliers s ON s.supplier_id = d.supplier_id
     WHERE d.unpaid_amount > 0 AND d.due_date <= CURDATE() + INTERVAL 3 DAY
     GROUP BY d.supplier_id ORDER BY dueDate`);
  res.json({ counts: await liveCounts(), stock, near, expired, dues });
});

router.get('/', async (req, res) => {
  const status = ['OPEN', 'REVIEWED', 'DISMISSED'].includes(req.query.status) ? req.query.status : 'OPEN';
  const type = STORED.includes(req.query.type) ? req.query.type : null;
  const params = [status];
  if (type) params.push(type);
  const [rows] = await pool.query(
    `SELECT a.alert_id AS id, a.alert_type AS type, a.severity, a.message, a.status, a.created_at AS time,
            u.full_name AS user, r.name AS role, c.name AS counter, p.name AS product, a.batch_id AS batchId,
            rv.full_name AS reviewedBy
     FROM alerts a
     LEFT JOIN users u   ON u.user_id = a.user_id
     LEFT JOIN roles r   ON r.role_id = u.role_id
     LEFT JOIN shifts sh ON sh.shift_id = a.shift_id
     LEFT JOIN counters c ON c.counter_id = sh.counter_id
     LEFT JOIN products p ON p.product_id = a.product_id
     LEFT JOIN users rv  ON rv.user_id = a.reviewed_by
     WHERE a.status = ? ${type ? 'AND a.alert_type = ?' : ''}
     ORDER BY a.created_at DESC LIMIT 300`, params);
  const [byType] = await pool.query("SELECT alert_type AS type, COUNT(*) AS n FROM alerts WHERE status = 'OPEN' GROUP BY alert_type");
  // repeat offenders: many flags on one person in the last 30 days
  const [people] = await pool.query(
    `SELECT u.full_name AS user, COUNT(*) AS flags, SUM(a.alert_type = 'CASH_SHORT') AS cash, SUM(a.alert_type = 'SUSPICIOUS') AS suspicious
     FROM alerts a JOIN users u ON u.user_id = a.user_id
     WHERE a.created_at >= CURDATE() - INTERVAL 30 DAY GROUP BY a.user_id HAVING flags >= 2 ORDER BY flags DESC LIMIT 5`);
  res.json({ rows, byType, people });
});

// Review or dismiss one alert, or many at once
router.post('/review', async (req, res) => {
  const status = req.body.status === 'DISMISSED' ? 'DISMISSED' : 'REVIEWED';
  if (!Array.isArray(req.body.ids) || !req.body.ids.length || req.body.ids.length > 500) throw new HttpError(400, 'Choose at least one alert.');
  const ids = req.body.ids.map((x) => check.int(x, 'Alert'));
  const [r] = await pool.query("UPDATE alerts SET status = ?, reviewed_by = ? WHERE alert_id IN (?) AND status = 'OPEN'", [status, req.user.id, ids]);
  await logActivity(req, { action: status === 'DISMISSED' ? 'ALERTS_DISMISSED' : 'ALERTS_REVIEWED', entity: 'alerts', details: { count: r.affectedRows } });
  res.json({ updated: r.affectedRows });
});

module.exports = router;
