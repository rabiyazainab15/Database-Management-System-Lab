// /api/roles: roles and what each may do (FR-USR-02, FR-USR-08)
const express = require('express');
const pool = require('../db');
const { can } = require('../auth');
const { HttpError, check } = require('../http');
const { logActivity } = require('../activity');

const router = express.Router();

// The Admin role always keeps these, so nobody can lock the admins out
const ADMIN_LOCKED = ['users.manage', 'permissions.manage', 'settings.manage', 'dashboard.view'];

router.get('/', can('users.manage', 'permissions.manage'), async (req, res) => {
  const [roles] = await pool.query(
    `SELECT r.role_id AS id, r.name,
            (SELECT COUNT(*) FROM users u WHERE u.role_id = r.role_id AND u.is_active) AS activeUsers,
            (SELECT GROUP_CONCAT(p.code ORDER BY p.code) FROM role_permissions rp
             JOIN permissions p ON p.permission_id = rp.permission_id WHERE rp.role_id = r.role_id) AS perms
     FROM roles r ORDER BY r.role_id`);
  const [permissions] = await pool.query('SELECT code, description FROM permissions ORDER BY permission_id');
  res.json({
    roles: roles.map((r) => ({ id: r.id, name: r.name, activeUsers: r.activeUsers, permissions: r.perms ? r.perms.split(',') : [] })),
    permissions,
    adminLocked: ADMIN_LOCKED,
  });
});

router.put('/:id/permissions', can('permissions.manage'), async (req, res) => {
  const roleId = check.int(req.params.id, 'Role');
  if (!Array.isArray(req.body.codes) || req.body.codes.some((c) => typeof c !== 'string')) {
    throw new HttpError(400, 'codes must be a list of permission codes.');
  }
  const codes = [...new Set(req.body.codes)];
  const [[role]] = await pool.query('SELECT name FROM roles WHERE role_id = ?', [roleId]);
  if (!role) throw new HttpError(404, 'Role not found.');
  if (role.name === 'Admin' && ADMIN_LOCKED.some((c) => !codes.includes(c))) {
    throw new HttpError(400, 'The Admin role must keep: ' + ADMIN_LOCKED.join(', '));
  }
  const [known] = await pool.query('SELECT permission_id, code FROM permissions');
  const idByCode = new Map(known.map((p) => [p.code, p.permission_id]));
  const unknown = codes.filter((c) => !idByCode.has(c));
  if (unknown.length) throw new HttpError(400, 'Unknown permission: ' + unknown.join(', '));

  const [current] = await pool.query(
    'SELECT p.code FROM role_permissions rp JOIN permissions p ON p.permission_id = rp.permission_id WHERE rp.role_id = ?', [roleId]);
  const before = current.map((r) => r.code);

  await require('../db').inTransaction(req.user.id, async (conn) => {
    await conn.query('DELETE FROM role_permissions WHERE role_id = ?', [roleId]);
    if (codes.length) {
      await conn.query('INSERT INTO role_permissions (role_id, permission_id) VALUES ?',
        [codes.map((c) => [roleId, idByCode.get(c)])]);
    }
    await logActivity(req, {
      action: 'PERMISSIONS_CHANGED', entity: 'roles', entityId: roleId,
      details: { role: role.name, added: codes.filter((c) => !before.includes(c)), removed: before.filter((c) => !codes.includes(c)) },
    }, conn);
  });
  res.json({ ok: true });
});

module.exports = router;
