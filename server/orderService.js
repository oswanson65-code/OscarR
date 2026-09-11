// Order creation and inventory math shared between the authenticated Sales Orders
// route (server/routes/orders.js) and the public storefront checkout
// (server/routes/storefront.js), plus payment-event reconciliation shared between
// the real PayRam webhook and the mock-provider dev shortcut
// (server/routes/storefrontWebhooks.js). Keeping this in one place means the two
// order-creation call sites and the two payment-confirmation call sites can never
// drift into inconsistent inventory or payment behavior.
const db = require('./db');
const { newId, nowISO, logActivity } = require('./helpers');

const itemsStmt = db.prepare(`
  SELECT order_items.*, products.name AS product_name, inventory_batches.lot_number
  FROM order_items
  LEFT JOIN products ON products.id = order_items.product_id
  LEFT JOIN inventory_batches ON inventory_batches.id = order_items.batch_id
  WHERE order_id = ?
`);
const { CONTACT_NAME_SQL } = require('./sql');
const getOrderStmt = db.prepare(`
  SELECT orders.*, ${CONTACT_NAME_SQL} AS contact_name
  FROM orders LEFT JOIN contacts ON contacts.id = orders.contact_id
  WHERE orders.id = ?
`);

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

const listStmt = db.prepare(`
  SELECT orders.*, ${CONTACT_NAME_SQL} AS contact_name
  FROM orders LEFT JOIN contacts ON contacts.id = orders.contact_id
  ORDER BY orders.order_date DESC, orders.created_at DESC
`);

function listOrders() {
  return listStmt.all();
}

function getOrder(id) {
  return getOrderStmt.get(id);
}

function getOrderWithItems(id) {
  const order = getOrder(id);
  if (!order) return null;
  return { ...order, items: itemsStmt.all(id) };
}

function getItemsForOrder(id) {
  return itemsStmt.all(id);
}

/**
 * Creates an order, its line items, and applies the inventory decrement for each
 * item's batch — all in one transaction. `fields` matches the orders table's
 * writable columns; `items` is [{product_id, batch_id, quantity, unit_price}].
 * Returns the new order's id.
 */
function createOrderWithItems(fields, items = []) {
  const id = newId();
  const ts = nowISO();
  const subtotal = computeSubtotal(items);
  const total = subtotal - Number(fields.discount || 0) + Number(fields.shipping_cost || 0);

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO orders (
        id, order_number, contact_id, order_date, status, payment_status, payment_method,
        shipping_address, tracking_number, carrier, cold_chain, subtotal, discount, shipping_cost, total, notes,
        source, payment_provider, payment_reference, access_token, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      fields.order_number || null,
      fields.contact_id || null,
      fields.order_date || null,
      fields.status || 'pending',
      fields.payment_status || 'unpaid',
      fields.payment_method || null,
      fields.shipping_address || null,
      fields.tracking_number || null,
      fields.carrier || null,
      fields.cold_chain ? 1 : 0,
      subtotal,
      fields.discount || 0,
      fields.shipping_cost || 0,
      total,
      fields.notes || null,
      fields.source || 'manual',
      fields.payment_provider || null,
      fields.payment_reference || null,
      fields.access_token || null,
      ts,
      ts
    );

    for (const item of items) {
      db.prepare(`INSERT INTO order_items (id, order_id, product_id, batch_id, quantity, unit_price) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(newId(), id, item.product_id, item.batch_id || null, item.quantity || 0, item.unit_price || 0);
      adjustBatchQuantity(item.batch_id, -Number(item.quantity || 0));
    }
  });
  tx();
  logActivity('orders', id, 'created', { source: fields.source || 'manual' });
  return id;
}

/** Restocks every batch an order's items reserved — mirrors createOrderWithItems's decrement. */
function restockOrderItems(orderId) {
  const items = itemsStmt.all(orderId);
  for (const it of items) adjustBatchQuantity(it.batch_id, Number(it.quantity || 0));
}

/**
 * Applies a normalized payment event (see payments/provider.js WebhookEvent) to
 * whichever order it belongs to. Called by both the real PayRam webhook and the
 * mock provider's dev-only complete endpoint, so this is the single place that
 * decides what a payment status transition means for an order.
 *
 * Idempotent: re-delivering the same event (PayRam retries webhooks) just re-applies
 * the same state rather than double-creating a payment row or double-restocking.
 */
function applyPaymentEvent(event) {
  const order = db.prepare('SELECT * FROM orders WHERE payment_reference = ? OR id = ?').get(event.referenceId, event.invoiceId);
  if (!order) {
    return { ok: false, reason: 'order_not_found' };
  }

  const alreadyApplied = db.prepare('SELECT 1 FROM payments WHERE reference = ? AND method = ?').get(event.referenceId, order.payment_provider || 'crypto');

  const tx = db.transaction(() => {
    if (event.status === 'paid' || event.status === 'overpaid') {
      db.prepare(`UPDATE orders SET payment_status = 'paid', status = CASE WHEN status = 'pending' THEN 'processing' ELSE status END, updated_at = ? WHERE id = ?`)
        .run(nowISO(), order.id);
      if (!alreadyApplied) {
        db.prepare(`
          INSERT INTO payments (id, order_id, contact_id, amount, method, reference, paid_date, notes, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          newId(), order.id, order.contact_id, Number(event.filledAmountInUSD || order.total),
          order.payment_provider || 'crypto', event.referenceId, nowISO().slice(0, 10),
          event.transactionHash ? `tx: ${event.transactionHash}` : null, nowISO()
        );
      }
      logActivity('orders', order.id, 'payment_confirmed', { status: event.status, referenceId: event.referenceId });
    } else if (event.status === 'partial') {
      db.prepare(`UPDATE orders SET payment_status = 'partial', updated_at = ? WHERE id = ?`).run(nowISO(), order.id);
      logActivity('orders', order.id, 'payment_partial', { referenceId: event.referenceId });
    } else if (event.status === 'cancelled') {
      if (order.payment_status !== 'paid') {
        // Only restock/cancel if we hadn't already recognized this as paid — a
        // late "cancelled" arriving after a "paid" event should never undo a sale.
        restockOrderItems(order.id);
        db.prepare(`UPDATE orders SET status = 'cancelled', payment_status = 'unpaid', updated_at = ? WHERE id = ?`).run(nowISO(), order.id);
        logActivity('orders', order.id, 'payment_cancelled', { referenceId: event.referenceId });
      }
    }
    // 'pending' events (payment link created, no deposit yet) need no action.
  });
  tx();

  return { ok: true, orderId: order.id };
}

/**
 * Turns a cart ([{product_id, quantity}], no batch specified — a storefront
 * customer never sees lot numbers) into concrete order line items by drawing
 * from in-stock batches, soonest-expiring first, splitting across batches when
 * one alone doesn't cover the requested quantity. Returns
 * { ok: true, items } or { ok: false, error, productId } if any product doesn't
 * have enough stock — callers should treat that as a 409/checkout failure, not
 * partially allocate.
 */
function allocateInventory(cartItems) {
  const allocated = [];
  for (const { product_id, quantity } of cartItems) {
    const product = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(product_id);
    if (!product) return { ok: false, error: 'One of the items in your cart is no longer available.', productId: product_id };

    const batches = db.prepare(`
      SELECT * FROM inventory_batches
      WHERE product_id = ? AND status = 'in_stock' AND quantity > 0
      ORDER BY (expiration_date IS NULL), expiration_date ASC, created_at ASC
    `).all(product_id);

    let remaining = Number(quantity);
    for (const batch of batches) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, batch.quantity);
      allocated.push({ product_id, batch_id: batch.id, quantity: take, unit_price: product.unit_price });
      remaining -= take;
    }
    if (remaining > 0) {
      return { ok: false, error: `Not enough stock of "${product.name}" — only ${Number(quantity) - remaining} available.`, productId: product_id };
    }
  }
  return { ok: true, items: allocated };
}

module.exports = {
  allocateInventory,
  computeSubtotal,
  adjustBatchQuantity,
  listOrders,
  getOrder,
  getOrderWithItems,
  getItemsForOrder,
  createOrderWithItems,
  restockOrderItems,
  applyPaymentEvent,
};
