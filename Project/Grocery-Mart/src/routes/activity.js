// /api/activity: the activity log, filtered by user, action and date (FR-USR-07)
const express = require('express');
const pool = require('../db');
const { can } = require('../auth');
const { check } = require('../http');

const router = express.Router();
router.use(can('activity.view'));

router.get('/', async (req, res) => {
  const userId = check.int(req.query.userId, 'User', { optional: true });
  const from = check.date(req.query.from, 'From');
  const to = check.date(req.query.to, 'To');
  const action = typeof req.query.action === 'string' && req.query.action ? req.query.action.slice(0, 40) : null;
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(10, Number.parseInt(req.query.limit, 10) || 25));

  const where = [];
  const params = [];
  if (userId) { where.push('a.user_id = ?'); params.push(userId); }
  if (action) { where.push('a.action = ?'); params.push(action); }
  if (from) { where.push('a.created_at >= ?'); params.push(from); }
  if (to) { where.push('a.created_at < ? + INTERVAL 1 DAY'); params.push(to); }
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';

  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM activity_log a ${whereSql}`, params);
  const [rows] = await pool.query(
    `SELECT a.log_id AS id, a.created_at AS time, a.action, a.entity, a.entity_id AS entityId,
            a.details, a.ip_address AS ip, u.full_name AS user, u.username, r.name AS role
     FROM activity_log a
     LEFT JOIN users u ON u.user_id = a.user_id
     LEFT JOIN roles r ON r.role_id = u.role_id
     ${whereSql}
     ORDER BY a.created_at DESC, a.log_id DESC
     LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  res.json({ rows, total, page, limit });
});

router.get('/filters', async (req, res) => {
  const [actions] = await pool.query('SELECT action, COUNT(*) AS n FROM activity_log GROUP BY action ORDER BY action');
  const [users] = await pool.query('SELECT user_id AS id, full_name AS name FROM users ORDER BY full_name');
  res.json({ actions, users });
});

module.exports = router;
