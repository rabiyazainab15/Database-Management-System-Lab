// /api/users: staff accounts (FR-USR-03). Staff are deactivated, never deleted (BR-11).
const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../db');
const { can } = require('../auth');
const { HttpError, check } = require('../http');
const { logActivity } = require('../activity');

const router = express.Router();
router.use(can('users.manage'));

router.get('/', async (req, res) => {
  const [rows] = await pool.query(
    `SELECT u.user_id AS id, u.username, u.full_name AS fullName, u.role_id AS roleId, r.name AS role,
            u.is_active AS isActive, u.last_login_at AS lastLoginAt, u.created_at AS createdAt,
            (SELECT COUNT(*) FROM activity_log a
             WHERE a.user_id = u.user_id AND a.created_at >= NOW() - INTERVAL 30 DAY) AS actions30d
     FROM users u JOIN roles r ON r.role_id = u.role_id
     ORDER BY u.is_active DESC, r.role_id, u.full_name`);
  res.json(rows.map((r) => ({ ...r, isActive: !!r.isActive })));
});

async function roleExists(roleId) {
  const [rows] = await pool.query('SELECT 1 FROM roles WHERE role_id = ?', [roleId]);
  if (!rows.length) throw new HttpError(400, 'Unknown role.');
}

router.post('/', async (req, res) => {
  const username = check.text(req.body.username, 'Username', { min: 3, max: 40 }).toLowerCase();
  if (!/^[a-z0-9._]+$/.test(username)) throw new HttpError(400, 'Username may use letters, numbers, dot and underscore only.');
  const fullName = check.text(req.body.fullName, 'Full name', { min: 2, max: 100 });
  const roleId = check.int(req.body.roleId, 'Role');
  const password = check.password(req.body.password);
  await roleExists(roleId);

  const [result] = await pool.query(
    'INSERT INTO users (username, password_hash, full_name, role_id) VALUES (?, ?, ?, ?)',
    [username, await bcrypt.hash(password, 10), fullName, roleId]);
  await logActivity(req, { action: 'USER_CREATED', entity: 'users', entityId: result.insertId, details: { username, roleId } });
  res.status(201).json({ id: result.insertId });
});

router.put('/:id', async (req, res) => {
  const id = check.int(req.params.id, 'User');
  const fullName = check.text(req.body.fullName, 'Full name', { min: 2, max: 100 });
  const roleId = check.int(req.body.roleId, 'Role');
  const isActive = check.bool(req.body.isActive, 'Active');
  await roleExists(roleId);

  const [rows] = await pool.query('SELECT full_name, role_id, is_active FROM users WHERE user_id = ?', [id]);
  if (!rows.length) throw new HttpError(404, 'User not found.');
  const before = rows[0];
  if (id === req.user.id && (!isActive || roleId !== before.role_id)) {
    throw new HttpError(400, 'You cannot deactivate yourself or change your own role.');
  }

  await pool.query('UPDATE users SET full_name = ?, role_id = ?, is_active = ? WHERE user_id = ?',
    [fullName, roleId, isActive, id]);
  const changes = {};
  if (before.full_name !== fullName) changes.fullName = [before.full_name, fullName];
  if (before.role_id !== roleId) changes.roleId = [before.role_id, roleId];
  if (!!before.is_active !== isActive) changes.isActive = [!!before.is_active, isActive];
  if (Object.keys(changes).length) {
    await logActivity(req, {
      action: changes.isActive ? (isActive ? 'USER_REACTIVATED' : 'USER_DEACTIVATED') : 'USER_UPDATED',
      entity: 'users', entityId: id, details: changes,
    });
  }
  res.json({ ok: true });
});

router.post('/:id/password', async (req, res) => {
  const id = check.int(req.params.id, 'User');
  const password = check.password(req.body.password);
  const [result] = await pool.query('UPDATE users SET password_hash = ? WHERE user_id = ?', [await bcrypt.hash(password, 10), id]);
  if (!result.affectedRows) throw new HttpError(404, 'User not found.');
  await logActivity(req, { action: 'PASSWORD_RESET', entity: 'users', entityId: id });
  res.json({ ok: true });
});

module.exports = router;
