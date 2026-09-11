const crypto = require('crypto');
const { PaymentProvider } = require('./provider');

/**
 * A stand-in for PayRam so the entire storefront → checkout → payment →
 * fulfillment flow can be built and tested without live credentials or a
 * deployed PayRam instance. It is never selectable in production (see the
 * guard in server/payments/index.js) — this is a development tool only, not
 * a "test mode" for real money.
 *
 * Instead of redirecting to an external host, createPayment points the
 * customer at our own /store/mock-pay.html, which lets a developer click
 * "simulate paid / partial / cancelled". That page calls
 * POST /api/storefront/mock/complete, which runs the exact same order
 * reconciliation code a real PayRam webhook would (see orderService.applyPaymentEvent) —
 * only the transport and signature verification are mocked, not the business logic.
 */
class MockProvider extends PaymentProvider {
  constructor() {
    super();
    // In-memory only — this is a dev convenience, not durable state. A restart
    // resets every in-flight mock payment, which is fine for local testing.
    this._payments = new Map(); // referenceId -> { invoiceId, amountInUSD, status }
  }

  get name() {
    return 'mock';
  }

  async createPayment({ amountInUSD, invoiceID }) {
    const referenceId = crypto.randomUUID();
    this._payments.set(referenceId, { invoiceId: invoiceID, amountInUSD, status: 'pending' });
    const redirectUrl = `/store/mock-pay.html?ref=${encodeURIComponent(referenceId)}&invoice=${encodeURIComponent(invoiceID)}&amount=${encodeURIComponent(amountInUSD)}`;
    return { referenceId, redirectUrl };
  }

  async getStatus(referenceId) {
    const p = this._payments.get(referenceId);
    if (!p) throw new Error('Unknown mock payment reference.');
    return { status: p.status, invoiceId: p.invoiceId, referenceId, amountInUSD: p.amountInUSD };
  }

  /** Used by the mock-complete route, not part of the PaymentProvider interface. */
  markComplete(referenceId, status) {
    const p = this._payments.get(referenceId);
    if (!p) throw new Error('Unknown mock payment reference.');
    p.status = status;
    return p;
  }

  // No real webhook transport exists for the mock provider — /api/storefront/mock/complete
  // builds the event directly and hands it to orderService.applyPaymentEvent. These two
  // methods exist only so the class fully implements the interface.
  verifyWebhook() {
    return true;
  }

  parseWebhook(rawBody) {
    return JSON.parse(rawBody.toString('utf8'));
  }
}

module.exports = { MockProvider };
