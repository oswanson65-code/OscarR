// A minimal express-session Store backed by the same SQLite database as
// everything else, so sessions survive a server restart without pulling in
// an extra native module (connect-sqlite3 drags in a vulnerable old sqlite3
// build toolchain — see npm audit before reintroducing it).
const session = require('express-session');
const db = require('./db');

const DAY_MS = 24 * 60 * 60 * 1000;

class SqliteSessionStore extends session.Store {
  constructor({ ttlMs = DAY_MS } = {}) {
    super();
    this.ttlMs = ttlMs;
    this._get = db.prepare('SELECT data, expires_at FROM sessions WHERE sid = ?');
    this._upsert = db.prepare(`
      INSERT INTO sessions (sid, data, expires_at) VALUES (@sid, @data, @expires_at)
      ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at
    `);
    this._destroy = db.prepare('DELETE FROM sessions WHERE sid = ?');
    this._clearExpired = db.prepare('DELETE FROM sessions WHERE expires_at < ?');
    this._touch = db.prepare('UPDATE sessions SET expires_at = ? WHERE sid = ?');
    // sweep expired rows on an interval so the table doesn't grow forever
    this._sweepTimer = setInterval(() => this._clearExpired.run(Date.now()), 60 * 60 * 1000);
    this._sweepTimer.unref?.();
  }

  get(sid, cb) {
    try {
      const row = this._get.get(sid);
      if (!row || row.expires_at < Date.now()) return cb(null, null);
      cb(null, JSON.parse(row.data));
    } catch (err) {
      cb(err);
    }
  }

  set(sid, sessionData, cb) {
    try {
      const maxAge = sessionData.cookie && sessionData.cookie.maxAge ? sessionData.cookie.maxAge : this.ttlMs;
      this._upsert.run({ sid, data: JSON.stringify(sessionData), expires_at: Date.now() + maxAge });
      cb && cb(null);
    } catch (err) {
      cb && cb(err);
    }
  }

  destroy(sid, cb) {
    try {
      this._destroy.run(sid);
      cb && cb(null);
    } catch (err) {
      cb && cb(err);
    }
  }

  touch(sid, sessionData, cb) {
    try {
      const maxAge = sessionData.cookie && sessionData.cookie.maxAge ? sessionData.cookie.maxAge : this.ttlMs;
      this._touch.run(Date.now() + maxAge, sid);
      cb && cb(null);
    } catch (err) {
      cb && cb(err);
    }
  }
}

module.exports = SqliteSessionStore;
