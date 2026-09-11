// Tiny key/value settings store (see the `settings` table) for storefront-facing
// config an admin should be able to change without touching env vars or code:
// the store name, the legal disclaimer shown at checkout, and the on/off switch.
const db = require('./db');
const { nowISO } = require('./helpers');

const DEFAULTS = {
  storefront_enabled: '0', // off by default — an admin must deliberately turn the public store on
  store_name: 'Peptide Co',
  ruo_disclaimer:
    'All products sold on this site are intended strictly for laboratory and research use only ' +
    '(RUO). They are not drugs, dietary supplements, cosmetics, or medical devices, and are not ' +
    'intended for human or veterinary consumption, diagnostic use, or any clinical purpose. By ' +
    'completing this purchase you certify that you are at least 18 years of age, that you are ' +
    'purchasing solely for legitimate research purposes by a qualified individual or institution, ' +
    'and that you will not use these products in or on humans or animals.',
};

const getStmt = db.prepare('SELECT value FROM settings WHERE key = ?');
const upsertStmt = db.prepare(`
  INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
`);

function getSetting(key) {
  const row = getStmt.get(key);
  return row ? row.value : DEFAULTS[key] !== undefined ? DEFAULTS[key] : null;
}

function setSetting(key, value) {
  upsertStmt.run(key, value, nowISO());
}

function getAllSettings() {
  const keys = Object.keys(DEFAULTS);
  const out = {};
  for (const key of keys) out[key] = getSetting(key);
  return out;
}

function isStorefrontEnabled() {
  return getSetting('storefront_enabled') === '1';
}

module.exports = { getSetting, setSetting, getAllSettings, isStorefrontEnabled, DEFAULTS };
