async function initCheckout() {
  const items = Cart.items();
  const summaryEl = document.getElementById('checkout-summary');
  const formEl = document.getElementById('checkout-form');
  const disclaimerEl = document.getElementById('disclaimer-text');
  const errorEl = document.getElementById('checkout-error');

  if (!items.length) {
    document.getElementById('checkout-layout').innerHTML = `
      <div class="empty-state"><h2>Your cart is empty</h2><a class="btn primary" href="/store/index.html">Browse products</a></div>
    `;
    return;
  }

  const subtotal = Cart.subtotal();
  summaryEl.innerHTML = `
    ${items.map((it) => `
      <div class="summary-row"><span>${escapeHtml(it.name)} × ${it.quantity}</span><span>${fmtMoney(it.unitPrice * it.quantity)}</span></div>
    `).join('')}
    <div class="summary-row total"><span>Total</span><span>${fmtMoney(subtotal)}</span></div>
  `;

  try {
    const config = await StoreApi.config();
    disclaimerEl.textContent = config.ruoDisclaimer;
  } catch (e) {
    document.getElementById('checkout-layout').innerHTML = `<div class="empty-state"><h2>Store unavailable</h2><p>${escapeHtml(e.message)}</p></div>`;
    return;
  }

  formEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorEl.hidden = true;
    const submitBtn = formEl.querySelector('button[type=submit]');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Starting payment…';

    try {
      const payload = {
        items: items.map((it) => ({ productId: it.productId, quantity: it.quantity })),
        email: formEl.email.value.trim(),
        firstName: formEl.firstName.value.trim(),
        lastName: formEl.lastName.value.trim(),
        phone: formEl.phone.value.trim(),
        shippingAddress: formEl.shippingAddress.value.trim(),
        ruoAccepted: formEl.ruoAccepted.checked,
      };
      const result = await StoreApi.checkout(payload);
      Cart.clear();
      // Save the tracking link before leaving — PayRam's hosted payment page
      // doesn't redirect back to us, so this is the customer's only way to check
      // their order status afterwards unless they bookmark or write it down.
      sessionStorage.setItem('lastOrderTrackUrl', result.trackUrl);
      sessionStorage.setItem('lastOrderNumber', result.orderNumber);
      document.getElementById('checkout-layout').innerHTML = `
        <div class="card" style="max-width:520px; margin:0 auto; text-align:center">
          <h2>Redirecting you to payment…</h2>
          <p class="meta">Order ${escapeHtml(result.orderNumber)}</p>
          <p style="margin:16px 0">Save this link now — it's the only way to check your order status:</p>
          <p><a href="${escapeHtml(result.trackUrl)}">${location.origin}${escapeHtml(result.trackUrl)}</a></p>
          <a class="btn primary block" style="margin-top:18px" href="${escapeHtml(result.redirectUrl)}">Continue to secure payment →</a>
        </div>
      `;
      // Give the customer a moment to read/copy the tracking link before auto-continuing.
      setTimeout(() => { location.href = result.redirectUrl; }, 6000);
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Continue to payment';
    }
  });
}

document.addEventListener('DOMContentLoaded', initCheckout);
