// Writes one row to activity_log (FR-USR-04/07).
const pool = require('./db');

function clientIp(req) {
  return (req.ip || '').replace(/^::ffff:/, '').slice(0, 45) || null;
}

async function logActivity(req, { userId, action, entity = null, entityId = null, details = null }, conn = pool) {
  await conn.query(
    'INSERT INTO activity_log (user_id, action, entity, entity_id, details, ip_address) VALUES (?, ?, ?, ?, ?, ?)',
    [userId === undefined ? (req.user && req.user.id) : userId, action, entity, entityId,
      details ? JSON.stringify(details) : null, clientIp(req)]);
}

module.exports = { logActivity };
