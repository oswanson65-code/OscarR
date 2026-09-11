// Mounted in index.js with express.raw() ahead of the global express.json()
// middleware — signature verification needs the exact raw bytes PayRam signed,
// not a re-serialized copy of the parsed JSON, which can legitimately differ
// (key order, number formatting, whitespace) and would break the HMAC check.
const express = require('express');
const { getPaymentProvider } = require('../payments');
const orderService = require('../orderService');
const { logActivity } = require('../helpers');

const router = express.Router();

router.post('/payram', (req, res) => {
  const rawBody = req.body; // a Buffer, thanks to express.raw() in index.js
  if (!Buffer.isBuffer(rawBody)) {
    return res.status(400).json({ error: 'Expected raw request body.' });
  }

  let provider;
  try {
    provider = getPaymentProvider();
  } catch (err) {
    console.error('Webhook received but no payment provider is configured:', err);
    return res.status(500).json({ error: 'Payment provider not configured.' });
  }
  if (provider.name !== 'payram') {
    // A webhook arrived for a provider we're not currently configured to use —
    // safest to reject rather than guess how to interpret it.
    return res.status(404).json({ error: 'Not found' });
  }

  if (!provider.verifyWebhook(rawBody, req.headers)) {
    logActivity('webhooks', null, 'payram_signature_invalid', { ip: req.ip });
    return res.status(401).json({ error: 'Invalid signature.' });
  }

  let event;
  try {
    event = provider.parseWebhook(rawBody);
  } catch (err) {
    return res.status(400).json({ error: 'Malformed webhook payload.' });
  }

  const result = orderService.applyPaymentEvent(event);
  logActivity('webhooks', result.orderId || null, 'payram_webhook', { status: event.status, referenceId: event.referenceId, matched: result.ok });

  // Always 2xx once the signature checks out, even if we didn't find a matching
  // order — PayRam retries non-2xx responses with backoff, and retrying won't
  // make an order that doesn't exist appear.
  res.status(200).json({ received: true });
});

module.exports = router;
