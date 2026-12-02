// /api/dashboard: overview for the logged-in role (FR-USR-06)
// Managers/admins see the whole mart; cashiers see only their own bills and shift.
const express = require('express');
const pool = require('../db');
const { can } = require('../auth');

const router = express.Router();

const dayKey = (d) => d.toISOString().slice(0, 10);

router.get('/', can('dashboard.view'), async (req, res) => {
  const full = req.user.permissions.has('inventory.view') || req.user.permissions.has('reports.view');
  const ownOnly = full ? '' : 'AND sh.cashier_id = ?';
  const ownParam = full ? [] : [req.user.id];

  // Sales for the last 14 days (today included)
  const [days] = await pool.query(
    `SELECT DATE_FORMAT(s.completed_at, '%Y-%m-%d') AS day, COUNT(*) AS bills, SUM(s.grand_total) AS sales
     FROM sales s JOIN shifts sh ON sh.shift_id = s.shift_id
     WHERE s.status = 'COMPLETED' AND s.completed_at >= CURDATE() - INTERVAL 13 DAY ${ownOnly}
     GROUP BY day`, ownParam);
  const byDay = new Map(days.map((d) => [d.day, d]));
  const [[{ today }]] = await pool.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS today");
  const trend = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - i);
    const key = dayKey(d);
    const hit = byDay.get(key);
    trend.push({ day: key, bills: hit ? hit.bills : 0, sales: hit ? hit.sales : 0 });
  }
  const t = trend[13];
  const y = trend[12];
  const result = {
    scope: full ? 'mart' : 'mine',
    today: { day: t.day, bills: t.bills, sales: t.sales, avgBill: t.bills ? t.sales / t.bills : 0 },
    yesterday: { day: y.day, bills: y.bills, sales: y.sales },
    last7: trend.slice(7).reduce((a, d) => ({ bills: a.bills + d.bills, sales: a.sales + d.sales }), { bills: 0, sales: 0 }),
    prev7: trend.slice(0, 7).reduce((a, d) => ({ bills: a.bills + d.bills, sales: a.sales + d.sales }), { bills: 0, sales: 0 }),
    trend,
  };

  if (full) {
    const [[stock]] = await pool.query(
      "SELECT COALESCE(SUM(stock_status = 'LOW'), 0) AS low, COALESCE(SUM(stock_status = 'OUT'), 0) AS out_of_stock FROM v_low_stock");
    const [[expiry]] = await pool.query(
      'SELECT (SELECT COUNT(*) FROM v_near_expiry) AS nearExpiry, (SELECT COUNT(*) FROM v_expired_batches) AS expired');
    const [[counts]] = await pool.query(
      `SELECT (SELECT COUNT(*) FROM v_pending_approvals) AS pendingApprovals,
              (SELECT COUNT(*) FROM alerts WHERE status = 'OPEN') AS openAlerts`);
    const [[money]] = await pool.query(
      'SELECT COALESCE(SUM(balance), 0) AS owed, COALESCE(SUM(overdue_amount), 0) AS overdue FROM v_supplier_balance');

    // Month to date vs the same days last month: sales and gross profit (exact batch cost)
    const [[mtd]] = await pool.query(
      `SELECT
         SUM(CASE WHEN x.completed_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01') THEN x.net END) AS net,
         SUM(CASE WHEN x.completed_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01') THEN x.net - x.cogs END) AS profit,
         SUM(CASE WHEN x.completed_at < DATE_FORMAT(CURDATE(), '%Y-%m-01') THEN x.net END) AS prevNet,
         SUM(CASE WHEN x.completed_at < DATE_FORMAT(CURDATE(), '%Y-%m-01') THEN x.net - x.cogs END) AS prevProfit
       FROM (SELECT s.completed_at, sl.line_total - sl.tax_amount AS net,
                    (SELECT SUM(b.base_quantity * b.unit_cost) FROM sale_line_batches b WHERE b.sale_line_id = sl.sale_line_id) AS cogs
             FROM sales s JOIN sale_lines sl ON sl.sale_id = s.sale_id
             WHERE s.status = 'COMPLETED'
               AND ((s.completed_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01'))
                 OR (s.completed_at >= DATE_FORMAT(CURDATE() - INTERVAL 1 MONTH, '%Y-%m-01')
                     AND s.completed_at < CURDATE() - INTERVAL 1 MONTH + INTERVAL 1 DAY))) x`);

    const [lowStock] = await pool.query(
      `SELECT product_id AS id, code, name, base_unit AS unit, sellable_qty AS qty, reorder_level AS reorder, stock_status AS status
       FROM v_low_stock ORDER BY stock_status = 'OUT' DESC, sellable_qty / NULLIF(reorder_level, 0) LIMIT 6`);
    const [nearExpiry] = await pool.query(
      `SELECT batch_id AS batchId, code, name, expiry_date AS expiry, days_left AS daysLeft, qty_remaining AS qty, base_unit AS unit
       FROM v_near_expiry ORDER BY days_left, value_at_cost DESC LIMIT 6`);
    const [alerts] = await pool.query(
      `SELECT a.alert_id AS id, a.alert_type AS type, a.severity, a.message, a.created_at AS time, u.full_name AS user
       FROM alerts a LEFT JOIN users u ON u.user_id = a.user_id
       WHERE a.status = 'OPEN' ORDER BY a.created_at DESC LIMIT 6`);
    const [topProducts] = await pool.query(
      `SELECT p.code, p.name, SUM(sl.line_total) AS revenue, COUNT(*) AS lineCount
       FROM sales s
       JOIN sale_lines sl   ON sl.sale_id = s.sale_id
       JOIN product_units u ON u.product_unit_id = sl.product_unit_id
       JOIN products p      ON p.product_id = u.product_id
       WHERE s.status = 'COMPLETED' AND s.completed_at >= CURDATE() - INTERVAL 7 DAY
       GROUP BY p.product_id ORDER BY revenue DESC LIMIT 5`);

    Object.assign(result, {
      stock: { low: Number(stock.low), out: Number(stock.out_of_stock), nearExpiry: expiry.nearExpiry, expired: expiry.expired },
      approvals: counts.pendingApprovals,
      openAlerts: counts.openAlerts,
      suppliers: money,
      monthToDate: mtd,
      lowStock, nearExpiry, alerts, topProducts,
    });
  } else {
    const [[shift]] = await pool.query(
      `SELECT shift_id AS id, counter, opened_at AS openedAt, bills, sales_total AS sales, expected_cash AS expectedCash
       FROM v_shift_summary WHERE cashier_id = ? AND closed_at IS NULL`, [req.user.id]);
    const [recentBills] = await pool.query(
      `SELECT s.bill_no AS billNo, s.completed_at AS time, s.grand_total AS total,
              (SELECT COUNT(*) FROM sale_lines l WHERE l.sale_id = s.sale_id) AS items
       FROM sales s JOIN shifts sh ON sh.shift_id = s.shift_id
       WHERE sh.cashier_id = ? AND s.status = 'COMPLETED'
       ORDER BY s.completed_at DESC LIMIT 8`, [req.user.id]);
    Object.assign(result, { shift: shift || null, recentBills });
  }
  res.json(result);
});

module.exports = router;
