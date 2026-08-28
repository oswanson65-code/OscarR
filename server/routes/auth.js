const express = require('express');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const { logActivity } = require('../helpers');
const {
  getUserByEmail, getUserById, verifyPassword, hashPassword, passwordPolicyError,
  isLocked, registerFailedLogin, registerSuccessfulLogin, publicUser, requireAuth,
} = require('../auth');

const router = express.Router();

// Brute-force guard on top of the per-account lockout in auth.js: caps login
// attempts per source IP regardless of which account they're aimed at.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Try again later.' },
});

router.post('/login', loginLimiter, (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });

  const user = getUserByEmail(email);
  // Same response whether the account doesn't exist or the password is wrong,
  // so a login attempt can't be used to enumerate which emails have accounts.
  const genericError = { error: 'Invalid email or password.' };
  if (!user || !user.active) return res.status(401).json(genericError);

  if (isLocked(user)) {
    return res.status(423).json({ error: 'This account is temporarily locked after too many failed attempts. Try again later.' });
  }

  if (!verifyPassword(password, user.password_hash)) {
    registerFailedLogin(user);
    return res.status(401).json(genericError);
  }

  registerSuccessfulLogin(user);
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Login failed, please try again.' });
    req.session.userId = user.id;
    logActivity('users', user.id, 'login', null);
    res.json({ user: publicUser({ ...user, failed_login_count: 0, locked_until: null }) });
  });
});

router.post('/logout', (req, res) => {
  const userId = req.session && req.session.userId;
  req.session.destroy(() => {
    res.clearCookie('crm.sid');
    if (userId) logActivity('users', userId, 'logout', null);
    res.status(204).end();
  });
});

router.get('/me', (req, res) => {
  if (!req.session || !req.session.userId) return res.status(401).json({ error: 'Not signed in' });
  const user = getUserById(req.session.userId);
  if (!user || !user.active) return res.status(401).json({ error: 'Not signed in' });
  res.json({ user: publicUser(user) });
});

router.post('/change-password', requireAuth, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) return res.status(400).json({ error: 'Current and new password are required.' });
  if (!verifyPassword(currentPassword, req.user.password_hash)) {
    return res.status(401).json({ error: 'Current password is incorrect.' });
  }
  const policyError = passwordPolicyError(newPassword);
  if (policyError) return res.status(400).json({ error: policyError });

  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?')
    .run(hashPassword(newPassword), req.user.id);
  logActivity('users', req.user.id, 'password_changed', null);
  res.status(204).end();
});

module.exports = router;
