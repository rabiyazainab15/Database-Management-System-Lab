// /api/customers: customer records, purchase history, loyalty points and tiers (FR-CUS-01..04, BR-14)
const express = require('express');
const pool = require('../db');
const { can } = require('../auth');
const { HttpError, check } = require('../http');
const { logActivity } = require('../activity');

const router = express.Router();
router.use(can('customers.manage'));

router.get('/', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 40) : '';
  const tier = typeof req.query.tier === 'string' && req.query.tier ? req.query.tier.slice(0, 20) : null;
  const sort = { spend: 'spend_3m DESC', points: 'points_balance DESC', recent: 'last_visit DESC', name: 'name' }[req.query.sort] || 'spend_3m DESC';
  const where = [];
  const params = [];
  if (q) { where.push('(t.phone LIKE ? OR t.name LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  if (tier) { where.push('t.tier = ?'); params.push(tier); }
  const [rows] = await pool.query(
    `SELECT * FROM (
       SELECT t.customer_id AS id, t.phone, t.name, t.tier, t.points_balance, t.spend_3m,
              v.visits, v.lifetime, v.last_visit
       FROM v_customer_tier t
       LEFT JOIN (SELECT customer_id, COUNT(*) AS visits, SUM(grand_total) AS lifetime, MAX(completed_at) AS last_visit
                  FROM sales WHERE status = 'COMPLETED' AND customer_id IS NOT NULL GROUP BY customer_id) v
              ON v.customer_id = t.customer_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}) x
     ORDER BY ${sort} LIMIT 300`, params);
  const [tiers] = await pool.query(
    `SELECT tier, COUNT(*) AS n FROM v_customer_tier GROUP BY tier`);
  const [[pts]] = await pool.query(
    `SELECT COALESCE(SUM(points_remaining), 0) AS outstanding,
            COALESCE(SUM(CASE WHEN expires_on BETWEEN CURDATE() AND CURDATE() + INTERVAL 30 DAY THEN points_remaining END), 0) AS expiring30
     FROM loyalty_point_lots WHERE expires_on >= CURDATE()`);
  const [[defs]] = await pool.query('SELECT GROUP_CONCAT(CONCAT(name, ":", min_spend_3m) ORDER BY min_spend_3m) AS t FROM loyalty_tiers');
  res.json({
    rows: rows.map((r) => ({ ...r, points: r.points_balance, spend3m: r.spend_3m, lastVisit: r.last_visit, visits: r.visits || 0, lifetime: r.lifetime || 0 })),
    tiers, points: pts,
    tierRules: (defs.t || '').split(',').filter(Boolean).map((x) => { const [name, min] = x.split(':'); return { name, min: Number(min) }; }),
  });
});

router.get('/:id', async (req, res) => {
  const id = check.int(req.params.id, 'Customer');
  const [[c]] = await pool.query(
    `SELECT t.customer_id AS id, t.phone, t.name, t.tier, t.points_balance AS points, t.spend_3m AS spend3m, c.created_at AS createdAt
     FROM v_customer_tier t JOIN customers c ON c.customer_id = t.customer_id WHERE t.customer_id = ?`, [id]);
  if (!c) throw new HttpError(404, 'Customer not found.');
  const [bills] = await pool.query(
    `SELECT s.bill_no AS billNo, s.completed_at AS time, s.grand_total AS total, s.discount_total AS discount, s.status,
            (SELECT COUNT(*) FROM sale_lines l WHERE l.sale_id = s.sale_id) AS items,
            (SELECT points_earned FROM loyalty_point_lots p WHERE p.sale_id = s.sale_id) AS pointsEarned,
            (SELECT SUM(points) FROM loyalty_redemptions r WHERE r.sale_id = s.sale_id) AS pointsUsed
     FROM sales s WHERE s.customer_id = ? AND s.status IN ('COMPLETED', 'VOIDED')
     ORDER BY s.completed_at DESC LIMIT 100`, [id]);
  const [lots] = await pool.query(
    `SELECT l.lot_id AS id, l.earned_on AS earnedOn, l.expires_on AS expiresOn, l.points_earned AS earned,
            l.points_remaining AS remaining, s.bill_no AS billNo,
            CASE WHEN l.expires_on < CURDATE() THEN 'EXPIRED' WHEN l.points_remaining = 0 THEN 'USED' ELSE 'ACTIVE' END AS state
     FROM loyalty_point_lots l JOIN sales s ON s.sale_id = l.sale_id
     WHERE l.customer_id = ? ORDER BY l.expires_on DESC LIMIT 100`, [id]);
  const [monthly] = await pool.query(
    `SELECT DATE_FORMAT(completed_at, '%Y-%m') AS month, COUNT(*) AS bills, SUM(grand_total) AS spend
     FROM sales WHERE customer_id = ? AND status = 'COMPLETED' AND completed_at >= DATE_FORMAT(CURDATE() - INTERVAL 11 MONTH, '%Y-%m-01')
     GROUP BY month ORDER BY month`, [id]);
  const [favourites] = await pool.query(
    `SELECT p.name, COUNT(*) AS times, SUM(sl.line_total) AS spend
     FROM sale_lines sl JOIN sales s ON s.sale_id = sl.sale_id AND s.status = 'COMPLETED'
     JOIN product_units u ON u.product_unit_id = sl.product_unit_id JOIN products p ON p.product_id = u.product_id
     WHERE s.customer_id = ? GROUP BY p.product_id ORDER BY times DESC, spend DESC LIMIT 6`, [id]);
  const [tiers] = await pool.query('SELECT name, min_spend_3m AS min FROM loyalty_tiers ORDER BY min_spend_3m');
  const [[totals]] = await pool.query(
    `SELECT COUNT(*) AS visits, COALESCE(SUM(grand_total), 0) AS lifetime, COALESCE(AVG(grand_total), 0) AS avgBill
     FROM sales WHERE customer_id = ? AND status = 'COMPLETED'`, [id]);
  const [[pts]] = await pool.query(
    `SELECT COALESCE(SUM(points_earned), 0) AS earned,
            (SELECT COALESCE(SUM(r.points), 0) FROM loyalty_redemptions r JOIN sales s ON s.sale_id = r.sale_id WHERE s.customer_id = ?) AS used,
            COALESCE(SUM(CASE WHEN expires_on BETWEEN CURDATE() AND CURDATE() + INTERVAL 30 DAY THEN points_remaining END), 0) AS expiringSoon
     FROM loyalty_point_lots WHERE customer_id = ?`, [id, id]);
  res.json({ ...c, bills, lots, monthly, favourites, tiers, totals, pointsSummary: pts });
});

router.put('/:id', async (req, res) => {
  const id = check.int(req.params.id, 'Customer');
  const phone = String(req.body.phone || '').replace(/[\s-]/g, '');
  if (!/^\+?[0-9]{7,14}$/.test(phone)) throw new HttpError(400, 'Enter a valid phone number.');
  const name = req.body.name ? check.text(req.body.name, 'Name', { max: 100 }) : null;
  const [r] = await pool.query('UPDATE customers SET phone = ?, name = ? WHERE customer_id = ?', [phone, name, id]);
  if (!r.affectedRows) throw new HttpError(404, 'Customer not found.');
  await logActivity(req, { action: 'CUSTOMER_UPDATED', entity: 'customers', entityId: id });
  res.json({ ok: true });
});

module.exports = router;
