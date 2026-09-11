// This page only exists to make the checkout → payment → fulfillment loop
// testable with PAYMENT_PROVIDER=mock. A real deployment with PAYMENT_PROVIDER=payram
// sends customers to PayRam's own hosted payment page instead — nothing in the app
// links here unless the mock provider generated the redirect.
async function initMockPay() {
  const params = new URLSearchParams(location.search);
  const ref = params.get('ref');
  const amount = params.get('amount');
  document.getElementById('mock-amount').textContent = fmtMoney(amount);
  document.getElementById('mock-ref').textContent = ref;

  document.querySelectorAll('[data-outcome]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      document.querySelectorAll('[data-outcome]').forEach((b) => (b.disabled = true));
      const resultEl = document.getElementById('mock-result');
      resultEl.textContent = 'Submitting…';
      try {
        const res = await fetch('/api/storefront/mock/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ referenceId: ref, outcome: btn.dataset.outcome }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed');
        resultEl.innerHTML = `Done — outcome recorded as <strong>${btn.dataset.outcome}</strong>. <a href="/store/index.html">Return to shop</a>`;
      } catch (e) {
        resultEl.textContent = 'Error: ' + e.message;
        document.querySelectorAll('[data-outcome]').forEach((b) => (b.disabled = false));
      }
    });
  });
}

document.addEventListener('DOMContentLoaded', initMockPay);
