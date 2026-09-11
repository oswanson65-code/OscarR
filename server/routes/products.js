const express = require('express');
const db = require('../db');
const { newId, nowISO, logActivity } = require('../helpers');

const router = express.Router();
const FIELDS = ['sku', 'name', 'category', 'form', 'dosage_mg', 'unit', 'unit_price', 'cost_price', 'ruo_only', 'reorder_threshold', 'description', 'coa_url', 'active', 'storefront_visible', 'slug'];

const listStmt = db.prepare('SELECT * FROM products ORDER BY name ASC');
const getStmt = db.prepare('SELECT * FROM products WHERE id = ?');

function slugify(str) {
  return String(str || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Ensures a unique, storefront-URL-safe slug — auto-derives one from the name
 * when none is given, and disambiguates a collision with -2, -3, etc. rather
 * than letting the UNIQUE constraint throw a raw SQLite error at the client. */
function resolveSlug(requested, name, excludingId) {
  const base = slugify(requested || name) || 'product';
  let candidate = base;
  let n = 2;
  while (true) {
    const clash = excludingId
      ? db.prepare('SELECT id FROM products WHERE slug = ? AND id != ?').get(candidate, excludingId)
      : db.prepare('SELECT id FROM products WHERE slug = ?').get(candidate);
    if (!clash) return candidate;
    candidate = `${base}-${n++}`;
  }
}

router.get('/', (req, res) => {
  res.json(listStmt.all());
});

router.get('/:id', (req, res) => {
  const row = getStmt.get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  res.json(row);
});

router.post('/', (req, res) => {
  if (!req.body.name) return res.status(400).json({ error: 'Name is required.' });
  const id = newId();
  const ts = nowISO();
  const slug = resolveSlug(req.body.slug, req.body.name, null);
  // Only bind fields the caller actually sent (plus id/slug/timestamps) so columns
  // with a SQL DEFAULT (active, ruo_only, storefront_visible, reorder_threshold)
  // fall back to it instead of being forced to NULL — which several of them,
  // being NOT NULL, would reject outright.
  const providedFields = FIELDS.filter((f) => f !== 'slug' && req.body[f] !== undefined);
  const cols = ['id', 'slug', ...providedFields, 'created_at', 'updated_at'];
  const vals = [id, slug, ...providedFields.map((f) => req.body[f]), ts, ts];
  db.prepare(`INSERT INTO products (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...vals);
  logActivity('products', id, 'created', req.body);
  res.status(201).json(getStmt.get(id));
});

router.put('/:id', (req, res) => {
  const existing = getStmt.get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const slug = req.body.slug !== undefined || req.body.name !== undefined
    ? resolveSlug(req.body.slug !== undefined ? req.body.slug : existing.slug, req.body.name || existing.name, existing.id)
    : existing.slug;
  const sets = FIELDS.map((f) => `${f} = ?`);
  const vals = FIELDS.map((f) => (f === 'slug' ? slug : req.body[f] !== undefined ? req.body[f] : existing[f]));
  db.prepare(`UPDATE products SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...vals, nowISO(), req.params.id);
  logActivity('products', req.params.id, 'updated', req.body);
  res.json(getStmt.get(req.params.id));
});

router.delete('/:id', (req, res) => {
  const existing = getStmt.get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  db.prepare('DELETE FROM products WHERE id = ?').run(req.params.id);
  logActivity('products', req.params.id, 'deleted', null);
  res.status(204).end();
});

module.exports = router;
