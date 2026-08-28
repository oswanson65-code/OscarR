const { randomUUID } = require('crypto');
const db = require('./db');

function nowISO() {
  return new Date().toISOString();
}

function newId() {
  return randomUUID();
}

function logActivity(entityType, entityId, action, details) {
  db.prepare(
    `INSERT INTO activity_log (id, entity_type, entity_id, action, details, created_at) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(newId(), entityType, entityId || null, action, details ? JSON.stringify(details) : null, nowISO());
}

/**
 * Builds a generic set of Express route handlers for straightforward CRUD
 * tables. `selectSql` may include JOINs so list/get responses can carry
 * human-friendly names (e.g. a batch row including its product name).
 */
function buildCrud({ table, fields, selectSql, orderBy, hasUpdatedAt = true }) {
  const listStmt = db.prepare(`${selectSql} ${orderBy ? `ORDER BY ${orderBy}` : ''}`);
  const getStmt = db.prepare(`${selectSql} WHERE ${table}.id = ?`);

  function list(req, res) {
    res.json(listStmt.all());
  }

  function get(req, res) {
    const row = getStmt.get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Not found' });
    res.json(row);
  }

  function create(req, res) {
    const id = newId();
    const ts = nowISO();
    // Only bind fields the caller actually sent, so columns with a SQL
    // DEFAULT (e.g. status) fall back to it instead of being forced to NULL.
    const providedFields = fields.filter((f) => req.body[f] !== undefined);
    const cols = ['id', ...providedFields, 'created_at', ...(hasUpdatedAt ? ['updated_at'] : [])];
    const vals = [id, ...providedFields.map((f) => req.body[f]), ts, ...(hasUpdatedAt ? [ts] : [])];
    const placeholders = cols.map(() => '?').join(', ');
    db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`).run(...vals);
    logActivity(table, id, 'created', req.body);
    res.status(201).json(getStmt.get(id));
  }

  function update(req, res) {
    const id = req.params.id;
    const existing = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
    if (!existing) return res.status(404).json({ error: 'Not found' });
    const sets = fields.map((f) => `${f} = ?`);
    const vals = fields.map((f) => (req.body[f] === undefined ? existing[f] : req.body[f]));
    const setSql = hasUpdatedAt ? `${sets.join(', ')}, updated_at = ?` : sets.join(', ');
    const setVals = hasUpdatedAt ? [...vals, nowISO()] : vals;
    db.prepare(`UPDATE ${table} SET ${setSql} WHERE id = ?`).run(...setVals, id);
    logActivity(table, id, 'updated', req.body);
    res.json(getStmt.get(id));
  }

  function remove(req, res) {
    const id = req.params.id;
    const existing = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
    if (!existing) return res.status(404).json({ error: 'Not found' });
    db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
    logActivity(table, id, 'deleted', null);
    res.status(204).end();
  }

  return { list, get, create, update, remove };
}

module.exports = { nowISO, newId, logActivity, buildCrud };
