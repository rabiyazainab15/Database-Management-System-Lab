// /api/auth: log in, log out, who am I, change my password (FR-USR-01)
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const pool = require('../db');
const { startSession, endSession, sessionUser, requireAuth } = require('../auth');
const { HttpError, check } = require('../http');
const { logActivity } = require('../activity');

const router = express.Router();

// Slows down password guessing: 10 tries per 15 minutes per computer
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: 'Too many login attempts. Wait 15 minutes and try again.' },
});

// Compared against when the username does not exist, so the answer takes the same time
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

const publicUser = (u) => ({
  id: u.id, username: u.username, fullName: u.fullName, role: u.role,
  lastLoginAt: u.lastLoginAt, permissions: [...u.permissions].sort(),
});

router.post('/login', loginLimiter, async (req, res) => {
  const username = check.text(req.body.username, 'Username', { max: 40 }).toLowerCase();
  const password = check.text(req.body.password, 'Password', { max: 72 });

  const [rows] = await pool.query(
    'SELECT user_id, password_hash, is_active, last_login_at FROM users WHERE username = ?', [username]);
  const user = rows[0];
  const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);

  if (!user || !ok || !user.is_active) {
    await logActivity(req, { userId: user ? user.user_id : null, action: 'LOGIN_FAILED',
      details: { username, reason: !user ? 'unknown user' : !ok ? 'wrong password' : 'account inactive' } });
    throw new HttpError(401, user && ok ? 'This account has been deactivated.' : 'Wrong username or password.');
  }

  await pool.query('UPDATE users SET last_login_at = NOW() WHERE user_id = ?', [user.user_id]);
  await logActivity(req, { userId: user.user_id, action: 'LOGIN' });
  startSession(res, user.user_id);
  res.json({ ok: true, previousLogin: user.last_login_at });
});

router.post('/logout', async (req, res) => {
  const user = await sessionUser(req);
  if (user) await logActivity(req, { userId: user.id, action: 'LOGOUT' });
  endSession(res);
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => {
  res.json(publicUser(req.user));
});

router.post('/change-password', requireAuth, async (req, res) => {
  const current = check.text(req.body.currentPassword, 'Current password', { max: 72 });
  const next = check.password(req.body.newPassword);
  const [rows] = await pool.query('SELECT password_hash FROM users WHERE user_id = ?', [req.user.id]);
  if (!(await bcrypt.compare(current, rows[0].password_hash))) throw new HttpError(400, 'Current password is wrong.');
  if (current === next) throw new HttpError(400, 'The new password must be different.');
  await pool.query('UPDATE users SET password_hash = ? WHERE user_id = ?', [await bcrypt.hash(next, 10), req.user.id]);
  await logActivity(req, { action: 'PASSWORD_CHANGED', entity: 'users', entityId: req.user.id });
  res.json({ ok: true });
});

module.exports = router;
