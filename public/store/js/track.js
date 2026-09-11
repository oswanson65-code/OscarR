function statusLabel(status) {
  return status.replace(/_/g, ' ');
}

async function loadStatus(orderId, token) {
  const container = document.getElementById('track-result');
  container.innerHTML = '<div class="spinner-note">Looking up your order…</div>';
  try {
    const order = await StoreApi.orderStatus(orderId, token);
    container.innerHTML = `
      <div class="card">
        <h2>Order ${escapeHtml(order.orderNumber)}</h2>
        <p>
          Status: <span class="status-badge ${order.status}">${statusLabel(order.status)}</span>
          &nbsp; Payment: <span class="status-badge ${order.paymentStatus}">${statusLabel(order.paymentStatus)}</span>
        </p>
        <p class="meta">Placed ${new Date(order.createdAt).toLocaleDateString()}</p>
        ${order.trackingNumber ? `<p>Tracking: ${escapeHtml(order.trackingNumber)} ${order.carrier ? `(${escapeHtml(order.carrier)})` : ''}</p>` : ''}
        <h2 style="margin-top:18px">Items</h2>
        ${order.items.map((it) => `<div class="summary-row"><span>${escapeHtml(it.productName)}</span><span>× ${it.quantity}</span></div>`).join('')}
        <div class="summary-row total"><span>Total</span><span>${fmtMoney(order.total)}</span></div>
      </div>
    `;
  } catch (e) {
    container.innerHTML = `<div class="error-box">${escapeHtml(e.message)}</div>`;
  }
}

function initTrack() {
  const params = new URLSearchParams(location.search);
  const orderId = params.get('order');
  const token = params.get('token');
  const form = document.getElementById('track-form');

  if (orderId && token) {
    document.getElementById('track-form-card').hidden = true;
    loadStatus(orderId, token);
    return;
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const id = form.orderId.value.trim();
    const tok = form.token.value.trim();
    if (!id || !tok) return;
    history.replaceState(null, '', `/store/track.html?order=${encodeURIComponent(id)}&token=${encodeURIComponent(tok)}`);
    document.getElementById('track-form-card').hidden = true;
    loadStatus(id, tok);
  });

  // If they just checked out in this browser tab, offer a one-click shortcut.
  const lastUrl = sessionStorage.getItem('lastOrderTrackUrl');
  const lastNumber = sessionStorage.getItem('lastOrderNumber');
  if (lastUrl) {
    document.getElementById('last-order-hint').innerHTML = `Just checked out? <a href="${escapeHtml(lastUrl)}">View order ${escapeHtml(lastNumber || '')} →</a>`;
  }
}

document.addEventListener('DOMContentLoaded', initTrack);
