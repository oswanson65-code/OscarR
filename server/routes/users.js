const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { newId, nowISO, logActivity } = require('../helpers');
const { hashPassword, requireRole } = require('../auth');

const router = express.Router();

const SAFE_COLUMNS = 'id, name, email, role, active, must_change_password, last_login_at, created_at';

function generateTempPassword() {
  // 16 random bytes, base64url-ish, trimmed to something easy to read aloud/type once
  return crypto.randomBytes(12).toString('base64').replace(/[+/=]/g, '').slice(0, 14);
}

router.get('/', (req, res) => {
  res.json(db.prepare(`SELECT ${SAFE_COLUMNS} FROM users ORDER BY name ASC`).all());
});

router.get('/:id', (req, res) => {
  const row = db.prepare(`SELECT ${SAFE_COLUMNS} FROM users WHERE id = ?`).get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  res.json(row);
});

// Creating, editing, deactivating and resetting passwords for team accounts is
// admin-only — anyone with a login shouldn't be able to grant themselves or a
// teammate elevated access or knock another account out.
router.post('/', requireRole('admin'), (req, res) => {
  const { name, email, role } = req.body || {};
  if (!name || !email) return res.status(400).json({ error: 'Name and email are required.' });
  if (db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(email)) {
    return res.status(409).json({ error: 'A user with that email already exists.' });
  }
  const id = newId();
  const tempPassword = generateTempPassword();
  db.prepare(`
    INSERT INTO users (id, name, email, role, password_hash, must_change_password, active, created_at)
    VALUES (?, ?, ?, ?, ?, 1, 1, ?)
  `).run(id, name, email, role || 'sales', hashPassword(tempPassword), nowISO());
  logActivity('users', id, 'created', { name, email, role });
  const user = db.prepare(`SELECT ${SAFE_COLUMNS} FROM users WHERE id = ?`).get(id);
  // The temp password is only ever returned here, once, at creation time — there is
  // no way to retrieve it later, only to issue a new one via reset-password.
  res.status(201).json({ user, tempPassword });
});

router.put('/:id', requireRole('admin'), (req, res) => {
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const { name, email, role, active } = req.body || {};
  db.prepare('UPDATE users SET name = ?, email = ?, role = ?, active = ? WHERE id = ?').run(
    name !== undefined ? name : existing.name,
    email !== undefined ? email : existing.email,
    role !== undefined ? role : existing.role,
    active !== undefined ? (active ? 1 : 0) : existing.active,
    req.params.id
  );
  logActivity('users', req.params.id, 'updated', req.body);
  res.json(db.prepare(`SELECT ${SAFE_COLUMNS} FROM users WHERE id = ?`).get(req.params.id));
});

router.post('/:id/reset-password', requireRole('admin'), (req, res) => {
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const tempPassword = generateTempPassword();
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1, failed_login_count = 0, locked_until = NULL WHERE id = ?')
    .run(hashPassword(tempPassword), req.params.id);
  logActivity('users', req.params.id, 'password_reset', null);
  res.json({ tempPassword });
});

router.delete('/:id', requireRole('admin'), (req, res) => {
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  if (req.user.id === req.params.id) return res.status(400).json({ error: "You can't delete your own account." });
  db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
  logActivity('users', req.params.id, 'deleted', null);
  res.status(204).end();
});

module.exports = router;
