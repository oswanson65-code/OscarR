function lineItemHtml(item) {
  return `
    <div class="line-item" data-id="${escapeHtml(item.productId)}">
      <div>
        <div class="name">${escapeHtml(item.name)}</div>
        <div class="sub">${fmtMoney(item.unitPrice)} each</div>
      </div>
      <input type="number" min="1" value="${item.quantity}" class="qty-input" />
      <div>${fmtMoney(item.unitPrice * item.quantity)}</div>
      <button type="button" class="ghost remove-btn">Remove</button>
    </div>
  `;
}

function renderCart() {
  const container = document.getElementById('cart-container');
  const items = Cart.items();
  if (!items.length) {
    container.innerHTML = `
      <div class="empty-state">
        <h2>Your cart is empty</h2>
        <a class="btn primary" href="/store/index.html">Browse products</a>
      </div>
    `;
    return;
  }
  const subtotal = Cart.subtotal();
  container.innerHTML = `
    <div class="card">${items.map(lineItemHtml).join('')}</div>
    <div class="card" style="margin-top:16px; max-width:360px; margin-left:auto">
      <div class="summary-row total"><span>Subtotal</span><span>${fmtMoney(subtotal)}</span></div>
      <p class="meta" style="margin-top:6px">Shipping and any applicable fees are calculated at checkout.</p>
      <a href="/store/checkout.html" class="btn primary block" style="margin-top:14px; text-align:center">Proceed to checkout</a>
    </div>
  `;
  container.querySelectorAll('.line-item').forEach((row) => {
    const id = row.dataset.id;
    row.querySelector('.qty-input').addEventListener('change', (e) => {
      const qty = Math.max(0, Math.floor(Number(e.target.value) || 0));
      Cart.setQuantity(id, qty);
      renderCart();
      renderStoreHeader();
    });
    row.querySelector('.remove-btn').addEventListener('click', () => {
      Cart.remove(id);
      renderCart();
      renderStoreHeader();
    });
  });
}

document.addEventListener('DOMContentLoaded', renderCart);
