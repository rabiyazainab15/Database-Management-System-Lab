// Login sessions and role checks (FR-USR-01/02, NFR-05).
// The session is a signed token in an httpOnly cookie. On every request the user is
// re-read from the database, so a deactivated user or a permission change takes effect at once.
const jwt = require('jsonwebtoken');
const pool = require('./db');
const { HttpError } = require('./http');

const COOKIE = 'gm_session';
const MAX_AGE_MS = 10 * 60 * 60 * 1000; // 10 hours = one long shift

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32 || s.startsWith('change_me')) {
    throw new Error('Set SESSION_SECRET in .env to a long random string (32+ characters).');
  }
  return s;
}

function startSession(res, userId) {
  const token = jwt.sign({ uid: userId }, secret(), { expiresIn: MAX_AGE_MS / 1000 });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    maxAge: MAX_AGE_MS,
  });
}

function endSession(res) {
  res.clearCookie(COOKIE, { httpOnly: true, sameSite: 'strict' });
}

async function loadUser(userId) {
  const [rows] = await pool.query(
    `SELECT u.user_id, u.username, u.full_name, u.is_active, u.last_login_at,
            r.role_id, r.name AS role, GROUP_CONCAT(p.code) AS perms
     FROM users u
     JOIN roles r ON r.role_id = u.role_id
     LEFT JOIN role_permissions rp ON rp.role_id = r.role_id
     LEFT JOIN permissions p ON p.permission_id = rp.permission_id
     WHERE u.user_id = ?
     GROUP BY u.user_id`, [userId]);
  const u = rows[0];
  if (!u || !u.is_active) return null;
  return {
    id: u.user_id,
    username: u.username,
    fullName: u.full_name,
    roleId: u.role_id,
    role: u.role,
    lastLoginAt: u.last_login_at,
    permissions: new Set(u.perms ? u.perms.split(',') : []),
  };
}

// Returns the logged-in user, or null.
async function sessionUser(req) {
  const token = req.cookies && req.cookies[COOKIE];
  if (!token) return null;
  try {
    const { uid } = jwt.verify(token, secret());
    return await loadUser(uid);
  } catch {
    return null;
  }
}

// API guard: 401 when not logged in.
async function requireAuth(req, res, next) {
  const user = await sessionUser(req);
  if (!user) {
    endSession(res);
    return next(new HttpError(401, 'Please log in.'));
  }
  req.user = user;
  next();
}

// API guard: 403 unless the user's role has at least one of these permissions.
function can(...codes) {
  return (req, res, next) => {
    if (codes.some((c) => req.user.permissions.has(c))) return next();
    next(new HttpError(403, 'Your role is not allowed to do this.'));
  };
}

module.exports = { startSession, endSession, sessionUser, requireAuth, can };
