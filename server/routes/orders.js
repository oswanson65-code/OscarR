const express = require('express');
const db = require('../db');
const { newId, nowISO, logActivity } = require('../helpers');
const orderService = require('../orderService');

const router = express.Router();

router.get('/', (req, res) => {
  res.json(orderService.listOrders().map((o) => ({ ...o, items: orderService.getItemsForOrder(o.id) })));
});

router.get('/:id', (req, res) => {
  const order = orderService.getOrderWithItems(req.params.id);
  if (!order) return res.status(404).json({ error: 'Not found' });
  res.json(order);
});

router.post('/', (req, res) => {
  const {
    order_number, contact_id, order_date, status, payment_status, payment_method,
    shipping_address, tracking_number, carrier, cold_chain, discount, shipping_cost, notes, items = [],
  } = req.body;
  const id = orderService.createOrderWithItems(
    { order_number, contact_id, order_date, status, payment_status, payment_method, shipping_address, tracking_number, carrier, cold_chain, discount, shipping_cost, notes, source: 'manual' },
    items
  );
  logActivity('orders', id, 'created', req.body);
  res.status(201).json(orderService.getOrderWithItems(id));
});

router.put('/:id', (req, res) => {
  const id = req.params.id;
  const existing = orderService.getOrder(id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const {
    order_number, contact_id, order_date, status, payment_status, payment_method,
    shipping_address, tracking_number, carrier, cold_chain, discount, shipping_cost, notes, items,
  } = req.body;

  const tx = db.transaction(() => {
    let finalItems = items;
    if (items !== undefined) {
      // restock whatever the previous items had reserved, then re-apply the new items
      orderService.restockOrderItems(id);
      db.prepare('DELETE FROM order_items WHERE order_id = ?').run(id);
      for (const item of items) {
        db.prepare(`INSERT INTO order_items (id, order_id, product_id, batch_id, quantity, unit_price) VALUES (?, ?, ?, ?, ?, ?)`)
          .run(newId(), id, item.product_id, item.batch_id || null, item.quantity || 0, item.unit_price || 0);
        orderService.adjustBatchQuantity(item.batch_id, -Number(item.quantity || 0));
      }
    } else {
      finalItems = orderService.getItemsForOrder(id);
    }

    const subtotal = orderService.computeSubtotal(finalItems);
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
  res.json(orderService.getOrderWithItems(id));
});

router.delete('/:id', (req, res) => {
  const id = req.params.id;
  const existing = orderService.getOrder(id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const tx = db.transaction(() => {
    orderService.restockOrderItems(id);
    db.prepare('DELETE FROM orders WHERE id = ?').run(id);
  });
  tx();
  logActivity('orders', id, 'deleted', null);
  res.status(204).end();
});

module.exports = router;
