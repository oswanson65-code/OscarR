/**
 * The contract every payment provider must implement. PayRam (payram.js) is the
 * shipped, working implementation; mock.js is a local stand-in for development
 * without live credentials. To add another processor, implement this same shape
 * and register it in index.js — nothing else in the app needs to change, since
 * routes/storefront.js and routes/storefrontWebhooks.js only ever call through
 * this interface, never a provider directly.
 *
 * @typedef {Object} CreatePaymentParams
 * @property {string} amountInUSD - decimal string or number, e.g. 129.50
 * @property {string} customerEmail
 * @property {string} customerID - your own id for the customer (we pass the contact id)
 * @property {string} invoiceID - your own id for the order (we pass the order id) — must be
 *   echoed back by the provider on status checks/webhooks so we can find the order again
 *
 * @typedef {Object} CreatePaymentResult
 * @property {string} referenceId - the provider's id for this payment attempt
 * @property {string} redirectUrl - where to send the customer's browser to pay
 *
 * @typedef {Object} PaymentStatusResult
 * @property {'pending'|'partial'|'paid'|'overpaid'|'cancelled'} status - normalized,
 *   provider-agnostic status (see mapProviderStatus in each implementation)
 * @property {string} invoiceId - echoes back what you sent as invoiceID
 * @property {string} referenceId
 * @property {string} [amountInUSD]
 *
 * @typedef {Object} WebhookEvent
 * @property {'pending'|'partial'|'paid'|'overpaid'|'cancelled'} status
 * @property {string} invoiceId
 * @property {string} referenceId
 * @property {string} [filledAmountInUSD]
 * @property {string} [transactionHash]
 * @property {string} [currency]
 * @property {Object} raw - the untouched provider payload, kept for audit/debugging
 */

class PaymentProvider {
  /** @returns {string} short machine name, e.g. 'payram' — stored on orders.payment_provider */
  get name() {
    throw new Error('not implemented');
  }

  /** @param {CreatePaymentParams} params @returns {Promise<CreatePaymentResult>} */
  async createPayment(params) {
    throw new Error('not implemented');
  }

  /** @param {string} referenceId @returns {Promise<PaymentStatusResult>} */
  async getStatus(referenceId) {
    throw new Error('not implemented');
  }

  /**
   * Verifies a webhook's authenticity against the RAW request body bytes (not the
   * parsed/re-serialized JSON — signatures are computed over the exact bytes sent).
   * @param {Buffer} rawBody
   * @param {import('express').IncomingHttpHeaders} headers
   * @returns {boolean}
   */
  verifyWebhook(rawBody, headers) {
    throw new Error('not implemented');
  }

  /** @param {Buffer} rawBody @returns {WebhookEvent} */
  parseWebhook(rawBody) {
    throw new Error('not implemented');
  }
}

module.exports = { PaymentProvider };
