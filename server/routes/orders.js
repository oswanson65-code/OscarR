const express = require('express');
const { CONTACT_NAME_SQL } = require('../sql');
const db = require('../db');
const { newId, nowISO, logActivity } = require('../helpers');

const router = express.Router();

const listStmt = db.prepare(`
  SELECT orders.*, ${CONTACT_NAME_SQL} AS contact_name
  FROM orders LEFT JOIN contacts ON contacts.id = orders.contact_id
  ORDER BY orders.order_date DESC, orders.created_at DESC
`);
const getStmt = db.prepare(`
  SELECT orders.*, ${CONTACT_NAME_SQL} AS contact_name
  FROM orders LEFT JOIN contacts ON contacts.id = orders.contact_id
  WHERE orders.id = ?
`);
const itemsStmt = db.prepare(`
  SELECT order_items.*, products.name AS product_name, inventory_batches.lot_number
  FROM order_items
  LEFT JOIN products ON products.id = order_items.product_id
  LEFT JOIN inventory_batches ON inventory_batches.id = order_items.batch_id
  WHERE order_id = ?
`);

function withItems(order) {
  if (!order) return order;
  return { ...order, items: itemsStmt.all(order.id) };
}

function computeSubtotal(items) {
  return items.reduce((sum, it) => sum + Number(it.quantity || 0) * Number(it.unit_price || 0), 0);
}

function adjustBatchQuantity(batchId, delta) {
  if (!batchId) return;
  const batch = db.prepare('SELECT * FROM inventory_batches WHERE id = ?').get(batchId);
  if (!batch) return;
  const newQty = Math.max(0, batch.quantity + delta);
  const status = newQty === 0 && delta < 0 ? 'depleted' : batch.status === 'depleted' && newQty > 0 ? 'in_stock' : batch.status;
  db.prepare('UPDATE inventory_batches SET quantity = ?, status = ?, updated_at = ? WHERE id = ?')
    .run(newQty, status, nowISO(), batchId);
}

router.get('/', (req, res) => {
  res.json(listStmt.all().map(withItems));
});

router.get('/:id', (req, res) => {
  const order = getStmt.get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Not found' });
  res.json(withItems(order));
});

router.post('/', (req, res) => {
  const {
    order_number, contact_id, order_date, status, payment_status, payment_method,
    shipping_address, tracking_number, carrier, cold_chain, discount, shipping_cost, notes, items = [],
  } = req.body;
  const id = newId();
  const ts = nowISO();
  const subtotal = computeSubtotal(items);
  const total = subtotal - Number(discount || 0) + Number(shipping_cost || 0);

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO orders (id, order_number, contact_id, order_date, status, payment_status, payment_method,
        shipping_address, tracking_number, carrier, cold_chain, subtotal, discount, shipping_cost, total, notes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, order_number || null, contact_id || null, order_date || null, status || 'pending', payment_status || 'unpaid',
      payment_method || null, shipping_address || null, tracking_number || null, carrier || null,
      cold_chain ? 1 : 0, subtotal, discount || 0, shipping_cost || 0, total, notes || null, ts, ts
    );

    for (const item of items) {
      db.prepare(`INSERT INTO order_items (id, order_id, product_id, batch_id, quantity, unit_price) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(newId(), id, item.product_id, item.batch_id || null, item.quantity || 0, item.unit_price || 0);
      adjustBatchQuantity(item.batch_id, -Number(item.quantity || 0));
    }
  });
  tx();
  logActivity('orders', id, 'created', req.body);
  res.status(201).json(withItems(getStmt.get(id)));
});

router.put('/:id', (req, res) => {
  const id = req.params.id;
  const existing = getStmt.get(id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const {
    order_number, contact_id, order_date, status, payment_status, payment_method,
    shipping_address, tracking_number, carrier, cold_chain, discount, shipping_cost, notes, items,
  } = req.body;

  const tx = db.transaction(() => {
    let finalItems = items;
    if (items !== undefined) {
      // restock whatever the previous items had reserved, then re-apply the new items
      const oldItems = itemsStmt.all(id);
      for (const it of oldItems) adjustBatchQuantity(it.batch_id, Number(it.quantity || 0));
      db.prepare('DELETE FROM order_items WHERE order_id = ?').run(id);
      for (const item of items) {
        db.prepare(`INSERT INTO order_items (id, order_id, product_id, batch_id, quantity, unit_price) VALUES (?, ?, ?, ?, ?, ?)`)
          .run(newId(), id, item.product_id, item.batch_id || null, item.quantity || 0, item.unit_price || 0);
        adjustBatchQuantity(item.batch_id, -Number(item.quantity || 0));
      }
    } else {
      finalItems = itemsStmt.all(id);
    }

    const subtotal = computeSubtotal(finalItems);
    const finalDiscount = discount !== undefined ? discount : existing.discount;
    const finalShipping = shipping_cost !== undefined ? shipping_cost : existing.shipping_cost;
    const total = subtotal - Number(finalDiscount || 0) + Number(finalShipping || 0);

    db.prepare(`
      UPDATE orders SET order_number = ?, contact_id = ?, order_date = ?, status = ?, payment_status = ?, payment_method = ?,
        shipping_address = ?, tracking_number = ?, carrier = ?, cold_chain = ?, subtotal = ?, discount = ?, shipping_cost = ?, total = ?, notes = ?, updated_at = ?
      WHERE id = ?
    `).run(
      order_number !== undefined ? order_number : existing.order_number,
      contact_id !== undefined ? contact_id : existing.contact_id,
      order_date !== undefined ? order_date : existing.order_date,
      status !== undefined ? status : existing.status,
      payment_status !== undefined ? payment_status : existing.payment_status,
      payment_method !== undefined ? payment_method : existing.payment_method,
      shipping_address !== undefined ? shipping_address : existing.shipping_address,
      tracking_number !== undefined ? tracking_number : existing.tracking_number,
      carrier !== undefined ? carrier : existing.carrier,
      cold_chain !== undefined ? (cold_chain ? 1 : 0) : existing.cold_chain,
      subtotal,
      finalDiscount || 0,
      finalShipping || 0,
      total,
      notes !== undefined ? notes : existing.notes,
      nowISO(),
      id
    );
  });
  tx();
  logActivity('orders', id, 'updated', req.body);
  res.json(withItems(getStmt.get(id)));
});

router.delete('/:id', (req, res) => {
  const id = req.params.id;
  const existing = getStmt.get(id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const tx = db.transaction(() => {
    const oldItems = itemsStmt.all(id);
    for (const it of oldItems) adjustBatchQuantity(it.batch_id, Number(it.quantity || 0));
    db.prepare('DELETE FROM orders WHERE id = ?').run(id);
  });
  tx();
  logActivity('orders', id, 'deleted', null);
  res.status(204).end();
});

module.exports = router;
