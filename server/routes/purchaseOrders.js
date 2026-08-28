const express = require('express');
const db = require('../db');
const { newId, nowISO, logActivity } = require('../helpers');

const router = express.Router();

const listStmt = db.prepare(`
  SELECT purchase_orders.*, suppliers.name AS supplier_name
  FROM purchase_orders LEFT JOIN suppliers ON suppliers.id = purchase_orders.supplier_id
  ORDER BY purchase_orders.order_date DESC
`);
const getStmt = db.prepare(`
  SELECT purchase_orders.*, suppliers.name AS supplier_name
  FROM purchase_orders LEFT JOIN suppliers ON suppliers.id = purchase_orders.supplier_id
  WHERE purchase_orders.id = ?
`);
const itemsStmt = db.prepare(`
  SELECT purchase_order_items.*, products.name AS product_name
  FROM purchase_order_items LEFT JOIN products ON products.id = purchase_order_items.product_id
  WHERE po_id = ?
`);

function withItems(po) {
  if (!po) return po;
  return { ...po, items: itemsStmt.all(po.id) };
}

function computeTotal(items, shippingCost) {
  const itemsTotal = items.reduce((sum, it) => sum + Number(it.quantity || 0) * Number(it.unit_cost || 0), 0);
  return itemsTotal + Number(shippingCost || 0);
}

router.get('/', (req, res) => {
  res.json(listStmt.all().map(withItems));
});

router.get('/:id', (req, res) => {
  const po = getStmt.get(req.params.id);
  if (!po) return res.status(404).json({ error: 'Not found' });
  res.json(withItems(po));
});

router.post('/', (req, res) => {
  const { supplier_id, po_number, order_date, expected_date, status, shipping_cost, notes, items = [] } = req.body;
  const id = newId();
  const ts = nowISO();
  const total = computeTotal(items, shipping_cost);

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO purchase_orders (id, po_number, supplier_id, order_date, expected_date, status, shipping_cost, total, notes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, po_number || null, supplier_id || null, order_date || null, expected_date || null, status || 'draft', shipping_cost || 0, total, notes || null, ts, ts);

    for (const item of items) {
      db.prepare(`INSERT INTO purchase_order_items (id, po_id, product_id, quantity, unit_cost) VALUES (?, ?, ?, ?, ?)`)
        .run(newId(), id, item.product_id, item.quantity || 0, item.unit_cost || 0);
    }
  });
  tx();
  logActivity('purchase_orders', id, 'created', req.body);
  res.status(201).json(withItems(getStmt.get(id)));
});

router.put('/:id', (req, res) => {
  const id = req.params.id;
  const existing = getStmt.get(id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const { supplier_id, po_number, order_date, expected_date, status, shipping_cost, notes, items } = req.body;
  const finalItems = items !== undefined ? items : itemsStmt.all(id);
  const total = computeTotal(finalItems, shipping_cost !== undefined ? shipping_cost : existing.shipping_cost);

  const tx = db.transaction(() => {
    db.prepare(`
      UPDATE purchase_orders SET po_number = ?, supplier_id = ?, order_date = ?, expected_date = ?, status = ?, shipping_cost = ?, total = ?, notes = ?, updated_at = ?
      WHERE id = ?
    `).run(
      po_number !== undefined ? po_number : existing.po_number,
      supplier_id !== undefined ? supplier_id : existing.supplier_id,
      order_date !== undefined ? order_date : existing.order_date,
      expected_date !== undefined ? expected_date : existing.expected_date,
      status !== undefined ? status : existing.status,
      shipping_cost !== undefined ? shipping_cost : existing.shipping_cost,
      total,
      notes !== undefined ? notes : existing.notes,
      nowISO(),
      id
    );

    if (items !== undefined) {
      db.prepare(`DELETE FROM purchase_order_items WHERE po_id = ?`).run(id);
      for (const item of items) {
        db.prepare(`INSERT INTO purchase_order_items (id, po_id, product_id, quantity, unit_cost) VALUES (?, ?, ?, ?, ?)`)
          .run(newId(), id, item.product_id, item.quantity || 0, item.unit_cost || 0);
      }
    }
  });
  tx();
  logActivity('purchase_orders', id, 'updated', req.body);
  res.json(withItems(getStmt.get(id)));
});

router.delete('/:id', (req, res) => {
  const id = req.params.id;
  const existing = getStmt.get(id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  db.prepare(`DELETE FROM purchase_orders WHERE id = ?`).run(id);
  logActivity('purchase_orders', id, 'deleted', null);
  res.status(204).end();
});

module.exports = router;
