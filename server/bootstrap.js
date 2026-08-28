// Ensures there is always at least one account that can log in. Runs once at
// startup. If ADMIN_EMAIL/ADMIN_PASSWORD are set in the environment they're
// used as-is (useful for scripted/first deploys); otherwise a random
// temporary password is generated and printed to the console exactly once —
// it is never stored anywhere in plaintext and can't be recovered later,
// only reset via another admin or by re-running this bootstrap.
const crypto = require('crypto');
const db = require('./db');
const { newId, nowISO } = require('./helpers');
const { hashPassword, passwordPolicyError } = require('./auth');

function bootstrapAdmin() {
  const hasLoginableUser = db.prepare('SELECT 1 FROM users WHERE password_hash IS NOT NULL LIMIT 1').get();
  if (hasLoginableUser) return;

  const email = process.env.ADMIN_EMAIL || 'admin@localhost';
  let password = process.env.ADMIN_PASSWORD;
  let generated = false;
  if (!password || passwordPolicyError(password)) {
    password = crypto.randomBytes(12).toString('base64').replace(/[+/=]/g, '').slice(0, 16);
    generated = true;
  }

  const existing = db.prepare('SELECT * FROM users WHERE lower(email) = lower(?)').get(email);
  const passwordHash = hashPassword(password);
  if (existing) {
    db.prepare('UPDATE users SET password_hash = ?, role = ?, active = 1, must_change_password = ? WHERE id = ?')
      .run(passwordHash, 'admin', generated ? 1 : 0, existing.id);
  } else {
    db.prepare(`
      INSERT INTO users (id, name, email, role, password_hash, must_change_password, active, created_at)
      VALUES (?, 'Admin', ?, 'admin', ?, ?, 1, ?)
    `).run(newId(), email, passwordHash, generated ? 1 : 0, nowISO());
  }

  console.log('\n=================================================================');
  console.log(' No admin account with a password existed yet — one was created.');
  console.log(` Email:    ${email}`);
  if (generated) {
    console.log(` Password: ${password}  (temporary — you will be asked to change it on first login)`);
    console.log(' Set ADMIN_EMAIL / ADMIN_PASSWORD in your environment to control these instead.');
  } else {
    console.log(' Password: (the ADMIN_PASSWORD you set in the environment)');
  }
  console.log('=================================================================\n');
}

module.exports = { bootstrapAdmin };
