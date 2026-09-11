const crypto = require('crypto');
const { PaymentProvider } = require('./provider');

// Maps PayRam's payment states to this app's provider-agnostic vocabulary.
// See https://docs.payram.com/api-integration/payments-api/payment-status
// and https://docs.payram.com/api-integration/payments-api/webhook
const STATUS_MAP = {
  OPEN: 'pending',
  PARTIALLY_FILLED: 'partial',
  FILLED: 'paid',
  OVER_FILLED: 'overpaid',
  CANCELLED: 'cancelled',
};

class PayramProvider extends PaymentProvider {
  /**
   * @param {Object} opts
   * @param {string} opts.baseUrl - your self-hosted PayRam instance URL (Settings → Site URL)
   * @param {string} opts.apiKey - project API key from the PayRam dashboard; this is also
   *   the HMAC key used to verify webhook signatures
   */
  constructor({ baseUrl, apiKey }) {
    super();
    if (!baseUrl || !apiKey) {
      throw new Error('PayramProvider requires both baseUrl and apiKey.');
    }
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey;
  }

  get name() {
    return 'payram';
  }

  async _request(method, path, body) {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        'API-Key': this.apiKey,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data;
    try {
      data = text ? JSON.parse(text) : {};
    } catch (e) {
      throw new Error(`PayRam returned non-JSON response (${res.status}): ${text.slice(0, 300)}`);
    }
    if (!res.ok) {
      throw new Error(`PayRam API error ${res.status}: ${data.error || data.message || text.slice(0, 300)}`);
    }
    return data;
  }

  async createPayment({ amountInUSD, customerEmail, customerID, invoiceID }) {
    const data = await this._request('POST', '/api/v1/payment', {
      amountInUSD: Number(amountInUSD),
      customerEmail,
      customerID,
      invoiceID,
    });
    if (!data.url || !data.reference_id) {
      throw new Error('PayRam create-payment response was missing url/reference_id.');
    }
    return { referenceId: data.reference_id, redirectUrl: data.url };
  }

  async getStatus(referenceId) {
    const data = await this._request('GET', `/api/v1/payment/reference/${encodeURIComponent(referenceId)}`);
    return {
      status: STATUS_MAP[data.paymentState] || 'pending',
      invoiceId: data.invoiceID,
      referenceId: data.referenceID,
      amountInUSD: data.amountInUSD,
    };
  }

  verifyWebhook(rawBody, headers) {
    const header = headers['x-payram-signature'];
    if (!header || typeof header !== 'string') return false;
    const provided = header.startsWith('sha256=') ? header.slice('sha256='.length) : header;
    const expected = crypto.createHmac('sha256', this.apiKey).update(rawBody).digest('hex');
    // Constant-time comparison — a plain string/`===` compare here would leak timing
    // information about how many leading bytes matched, letting an attacker forge a
    // valid signature byte-by-byte over many requests.
    const providedBuf = Buffer.from(provided, 'hex');
    const expectedBuf = Buffer.from(expected, 'hex');
    if (providedBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(providedBuf, expectedBuf);
  }

  parseWebhook(rawBody) {
    const payload = JSON.parse(rawBody.toString('utf8'));
    return {
      status: STATUS_MAP[payload.status] || 'pending',
      invoiceId: payload.invoice_id,
      referenceId: payload.reference_id,
      filledAmountInUSD: payload.filled_amount_in_usd,
      currency: payload.currency,
      transactionHash: payload.payment_info && payload.payment_info[0] ? payload.payment_info[0].transaction_hash : null,
      raw: payload,
    };
  }
}

module.exports = { PayramProvider, STATUS_MAP };
