const express = require('express');
const settingsService = require('../settingsService');
const { requireRole } = require('../auth');
const { logActivity } = require('../helpers');

const router = express.Router();

function providerInfo() {
  const requested = (process.env.PAYMENT_PROVIDER || 'payram').toLowerCase();
  if (requested === 'mock') {
    return { name: 'mock', configured: true, note: 'Development-only stand-in — no real payments are processed.' };
  }
  const configured = Boolean(process.env.PAYRAM_BASE_URL && process.env.PAYRAM_API_KEY);
  return { name: 'payram', configured, note: configured ? null : 'Set PAYRAM_BASE_URL and PAYRAM_API_KEY in the environment (see .env.example).' };
}

// Everyone signed in can see the current settings (useful context anywhere in the
// app); only admins can change them.
router.get('/storefront', (req, res) => {
  res.json({ ...settingsService.getAllSettings(), paymentProvider: providerInfo() });
});

router.put('/storefront', requireRole('admin'), (req, res) => {
  const { storefront_enabled, store_name, ruo_disclaimer } = req.body || {};
  if (storefront_enabled !== undefined) settingsService.setSetting('storefront_enabled', storefront_enabled ? '1' : '0');
  if (store_name !== undefined) settingsService.setSetting('store_name', store_name);
  if (ruo_disclaimer !== undefined) settingsService.setSetting('ruo_disclaimer', ruo_disclaimer);
  logActivity('settings', 'storefront', 'updated', req.body);
  res.json({ ...settingsService.getAllSettings(), paymentProvider: providerInfo() });
});

module.exports = router;
