const bcrypt = require('bcryptjs');
const db = require('./db');
const { nowISO, logActivity } = require('./helpers');

const BCRYPT_ROUNDS = 12;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes

function hashPassword(plain) {
  return bcrypt.hashSync(plain, BCRYPT_ROUNDS);
}

function verifyPassword(plain, hash) {
  if (!hash) return false;
  return bcrypt.compareSync(plain, hash);
}

/** Minimum bar for a login password. Intentionally simple (length-based) rather than
 * arbitrary composition rules, which push people toward predictable patterns. */
function passwordPolicyError(pw) {
  if (typeof pw !== 'string' || pw.length < 10) return 'Password must be at least 10 characters.';
  if (pw.length > 200) return 'Password is too long.';
  return null;
}

function getUserByEmail(email) {
  return db.prepare('SELECT * FROM users WHERE lower(email) = lower(?)').get(email || '');
}

function getUserById(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

function isLocked(user) {
  return !!(user.locked_until && new Date(user.locked_until).getTime() > Date.now());
}

function registerFailedLogin(user) {
  const count = (user.failed_login_count || 0) + 1;
  const lockedUntil = count >= MAX_FAILED_ATTEMPTS ? new Date(Date.now() + LOCKOUT_MS).toISOString() : null;
  db.prepare('UPDATE users SET failed_login_count = ?, locked_until = ? WHERE id = ?').run(count, lockedUntil, user.id);
  if (lockedUntil) logActivity('users', user.id, 'locked', { reason: 'too many failed logins' });
}

function registerSuccessfulLogin(user) {
  db.prepare('UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = ? WHERE id = ?').run(nowISO(), user.id);
}

/** Strips password_hash and other internal fields before a user record ever leaves the server. */
function publicUser(user) {
  if (!user) return null;
  const { password_hash, failed_login_count, locked_until, ...safe } = user;
  return safe;
}

function requireAuth(req, res, next) {
  if (req.session && req.session.userId) {
    const user = getUserById(req.session.userId);
    if (user && user.active) {
      req.user = user;
      return next();
    }
  }
  return res.status(401).json({ error: 'Authentication required' });
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Not permitted' });
    next();
  };
}

/** Enforced server-side, not just nagged about in the UI: a temp or reset password
 * (must_change_password) can't be used to touch business data until it's replaced. */
function blockIfPasswordChangeRequired(req, res, next) {
  if (req.user && req.user.must_change_password) {
    return res.status(403).json({ error: 'password_change_required', message: 'You must set a new password before continuing.' });
  }
  next();
}

module.exports = {
  hashPassword,
  verifyPassword,
  passwordPolicyError,
  getUserByEmail,
  getUserById,
  isLocked,
  registerFailedLogin,
  registerSuccessfulLogin,
  publicUser,
  requireAuth,
  requireRole,
  blockIfPasswordChangeRequired,
  MAX_FAILED_ATTEMPTS,
};
