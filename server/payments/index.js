const { PayramProvider } = require('./payram');
const { MockProvider } = require('./mock');

let cachedProvider = null;

/**
 * Returns the configured payment provider, constructed once and cached. Which
 * provider is active is controlled entirely by env vars — nothing in routes/
 * ever imports payram.js or mock.js directly, so adding another processor later
 * means writing one more class matching provider.js and adding a case here.
 */
function getPaymentProvider() {
  if (cachedProvider) return cachedProvider;

  const requested = (process.env.PAYMENT_PROVIDER || 'payram').toLowerCase();
  const isProduction = process.env.NODE_ENV === 'production';

  if (requested === 'mock') {
    if (isProduction) {
      // Marked fatal so index.js's startup try/catch — which otherwise only warns
      // about a payment provider that isn't configured yet — rethrows this one and
      // refuses to boot instead of quietly running with fake payments accepted as real.
      const err = new Error('PAYMENT_PROVIDER=mock cannot be used with NODE_ENV=production — it accepts fake payments as real. Configure PayRam instead.');
      err.fatal = true;
      throw err;
    }
    console.warn('\n[warning] Using the MOCK payment provider — no real payments are being processed. Set PAYMENT_PROVIDER=payram with real credentials for production.\n');
    cachedProvider = new MockProvider();
    return cachedProvider;
  }

  if (requested === 'payram') {
    const baseUrl = process.env.PAYRAM_BASE_URL;
    const apiKey = process.env.PAYRAM_API_KEY;
    if (!baseUrl || !apiKey) {
      throw new Error(
        'PAYMENT_PROVIDER=payram requires PAYRAM_BASE_URL and PAYRAM_API_KEY to be set (see .env.example). ' +
        'For local development without a live PayRam instance, set PAYMENT_PROVIDER=mock instead.'
      );
    }
    cachedProvider = new PayramProvider({ baseUrl, apiKey });
    return cachedProvider;
  }

  throw new Error(`Unknown PAYMENT_PROVIDER "${requested}". Supported: payram, mock.`);
}

module.exports = { getPaymentProvider };
