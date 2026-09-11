const express = require('express');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const { newId, nowISO, logActivity } = require('../helpers');
const orderService = require('../orderService');
const settingsService = require('../settingsService');
const { getPaymentProvider } = require('../payments');

const router = express.Router();

function storeDisabledResponse(res) {
  return res.status(503).json({ error: 'The store is not currently accepting orders.' });
}

/** Every route here is public — gate all of them on the storefront being enabled. */
router.use((req, res, next) => {
  if (!settingsService.isStorefrontEnabled()) return storeDisabledResponse(res);
  next();
});

router.get('/config', (req, res) => {
  res.json({
    storeName: settingsService.getSetting('store_name'),
    ruoDisclaimer: settingsService.getSetting('ruo_disclaimer'),
    currency: 'USD',
  });
});

const PUBLIC_PRODUCT_COLUMNS = `
  products.id, products.slug, products.name, products.category, products.form,
  products.dosage_mg, products.unit, products.unit_price, products.description, products.coa_url
`;

function withStock(product) {
  const stock = db.prepare(`
    SELECT COALESCE(SUM(quantity), 0) AS qty FROM inventory_batches
    WHERE product_id = ? AND status = 'in_stock'
  `).get(product.id);
  return { ...product, inStock: stock.qty > 0, availableQty: stock.qty };
}

router.get('/products', (req, res) => {
  const rows = db.prepare(`
    SELECT ${PUBLIC_PRODUCT_COLUMNS} FROM products
    WHERE storefront_visible = 1 AND active = 1
    ORDER BY name ASC
  `).all();
  res.json(rows.map(withStock));
});

router.get('/products/:slugOrId', (req, res) => {
  const row = db.prepare(`
    SELECT ${PUBLIC_PRODUCT_COLUMNS} FROM products
    WHERE (slug = ? OR id = ?) AND storefront_visible = 1 AND active = 1
  `).get(req.params.slugOrId, req.params.slugOrId);
  if (!row) return res.status(404).json({ error: 'Product not found.' });
  res.json(withStock(row));
});

function findOrCreateContact({ email, firstName, lastName, phone, address }) {
  const existing = db.prepare('SELECT * FROM contacts WHERE lower(email) = lower(?)').get(email);
  if (existing) {
    // Fill in anything we now know that wasn't on file yet, without clobbering
    // notes/tags/status a staff member may have already set on this contact.
    db.prepare(`
      UPDATE contacts SET
        first_name = COALESCE(first_name, ?), last_name = COALESCE(last_name, ?),
        phone = COALESCE(phone, ?), address = COALESCE(address, ?), updated_at = ?
      WHERE id = ?
    `).run(firstName || null, lastName || null, phone || null, address || null, nowISO(), existing.id);
    return existing.id;
  }
  const id = newId();
  const ts = nowISO();
  db.prepare(`
    INSERT INTO contacts (id, kind, first_name, last_name, email, phone, address, source, status, created_at, updated_at)
    VALUES (?, 'customer', ?, ?, ?, ?, ?, 'storefront', 'active', ?, ?)
  `).run(id, firstName || null, lastName || null, email, phone || null, address || null, ts, ts);
  logActivity('contacts', id, 'created', { source: 'storefront' });
  return id;
}

const checkoutLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many checkout attempts. Please wait a bit and try again.' },
});

router.post('/checkout', checkoutLimiter, async (req, res) => {
  const { items, email, firstName, lastName, phone, shippingAddress, ruoAccepted } = req.body || {};

  if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'Your cart is empty.' });
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'A valid email is required.' });
  if (!firstName || !lastName) return res.status(400).json({ error: 'First and last name are required.' });
  if (!shippingAddress) return res.status(400).json({ error: 'A shipping address is required.' });
  if (!ruoAccepted) return res.status(400).json({ error: 'You must accept the research-use-only terms to check out.' });

  const cleanItems = items
    .map((it) => ({ product_id: String(it.productId || it.product_id || ''), quantity: Math.floor(Number(it.quantity)) }))
    .filter((it) => it.product_id && it.quantity > 0);
  if (!cleanItems.length) return res.status(400).json({ error: 'Your cart is empty.' });

  // Only items an admin has actually opted into the storefront can be purchased,
  // even if a client sent a product id it found some other way.
  for (const it of cleanItems) {
    const visible = db.prepare('SELECT 1 FROM products WHERE id = ? AND storefront_visible = 1 AND active = 1').get(it.product_id);
    if (!visible) return res.status(400).json({ error: 'One of the items in your cart is not available.' });
  }

  // Allocation + order creation happen synchronously (no await between them), so
  // there is no window for a second concurrent checkout to oversell the same units.
  const allocation = orderService.allocateInventory(cleanItems);
  if (!allocation.ok) return res.status(409).json({ error: allocation.error });

  const contactId = findOrCreateContact({ email, firstName, lastName, phone, address: shippingAddress });
  const accessToken = crypto.randomBytes(24).toString('hex');
  const orderNumber = `WEB-${Date.now().toString(36).toUpperCase()}`;

  const orderId = orderService.createOrderWithItems(
    {
      order_number: orderNumber,
      contact_id: contactId,
      order_date: nowISO().slice(0, 10),
      status: 'pending',
      payment_status: 'unpaid',
      payment_method: 'crypto',
      shipping_address: shippingAddress,
      cold_chain: 1,
      notes: 'Placed via the storefront.',
      source: 'storefront',
      access_token: accessToken,
    },
    allocation.items
  );

  try {
    const provider = getPaymentProvider();
    const order = orderService.getOrder(orderId);
    const { referenceId, redirectUrl } = await provider.createPayment({
      amountInUSD: order.total,
      customerEmail: email,
      customerID: contactId,
      invoiceID: orderId,
    });
    db.prepare('UPDATE orders SET payment_provider = ?, payment_reference = ?, updated_at = ? WHERE id = ?')
      .run(provider.name, referenceId, nowISO(), orderId);

    res.status(201).json({
      orderId,
      orderNumber,
      accessToken,
      trackUrl: `/store/track.html?order=${orderId}&token=${accessToken}`,
      redirectUrl,
    });
  } catch (err) {
    // The payment provider call failed after we'd already reserved inventory —
    // release it and cancel the order rather than leaving stock stuck reserved
    // against an order that will never be paid.
    console.error('Checkout payment provider error:', err);
    orderService.restockOrderItems(orderId);
    db.prepare(`UPDATE orders SET status = 'cancelled', notes = ? WHERE id = ?`)
      .run('Cancelled automatically: payment provider request failed.', orderId);
    res.status(502).json({ error: 'We could not start your payment. Please try again in a moment.' });
  }
});

router.get('/orders/:id', (req, res) => {
  const order = orderService.getOrder(req.params.id);
  const token = req.query.token;
  if (!order || !order.access_token || order.access_token !== token) {
    return res.status(404).json({ error: 'Order not found.' });
  }
  const items = orderService.getItemsForOrder(order.id);
  res.json({
    orderNumber: order.order_number,
    status: order.status,
    paymentStatus: order.payment_status,
    total: order.total,
    createdAt: order.created_at,
    trackingNumber: order.tracking_number,
    carrier: order.carrier,
    items: items.map((it) => ({ productName: it.product_name, quantity: it.quantity })),
  });
});

// Only reachable when PAYMENT_PROVIDER=mock — lets local development exercise the
// full checkout → payment → fulfillment loop without a live PayRam instance. See
// server/payments/mock.js for what this simulates.
router.post('/mock/complete', (req, res) => {
  const provider = getPaymentProvider();
  if (provider.name !== 'mock') return res.status(404).json({ error: 'Not found' });
  const { referenceId, outcome } = req.body || {};
  if (!['paid', 'partial', 'cancelled'].includes(outcome)) {
    return res.status(400).json({ error: 'outcome must be paid, partial, or cancelled.' });
  }
  try {
    const payment = provider.markComplete(referenceId, outcome);
    const result = orderService.applyPaymentEvent({
      status: outcome,
      invoiceId: payment.invoiceId,
      referenceId,
      filledAmountInUSD: payment.amountInUSD,
    });
    res.json(result);
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

module.exports = router;
