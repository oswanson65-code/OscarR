const CATEGORY_ICONS_P = {
  'GLP-1': '💊',
  'Growth Hormone Secretagogue': '🧬',
  'Healing & Recovery': '🩹',
  'Cognitive & Longevity': '🧠',
  Ancillary: '🧪',
};

async function initProductPage() {
  const container = document.getElementById('product-container');
  const params = new URLSearchParams(location.search);
  const key = params.get('p');
  if (!key) {
    container.innerHTML = '<div class="empty-state"><h2>Product not found</h2><a class="btn primary" href="/store/index.html">Back to shop</a></div>';
    return;
  }
  try {
    const p = await StoreApi.product(key);
    document.title = `${p.name} — Peptide Co`;
    const icon = CATEGORY_ICONS_P[p.category] || '🧪';
    container.innerHTML = `
      <div class="product-detail">
        <div class="icon-tile">${icon}</div>
        <div>
          <div class="meta">${escapeHtml(p.category || '')}</div>
          <h1>${escapeHtml(p.name)}</h1>
          <div class="price" style="font-size:24px;font-weight:800;margin-bottom:8px">${fmtMoney(p.unit_price)}</div>
          <span class="stock-pill ${p.inStock ? 'in' : 'out'}">${p.inStock ? `${p.availableQty} in stock` : 'Out of stock'}</span>
          <p style="color:var(--muted); line-height:1.6; margin-top:16px">${escapeHtml(p.description || '')}</p>
          ${p.dosage_mg ? `<p class="meta">Dosage: ${p.dosage_mg}mg per ${escapeHtml(p.unit || 'unit')}</p>` : ''}
          ${p.coa_url ? `<p><a href="${escapeHtml(p.coa_url)}" target="_blank" rel="noopener">View Certificate of Analysis (COA) →</a></p>` : ''}
          <div class="qty-row">
            <button id="qty-minus" type="button">−</button>
            <input id="qty-input" type="number" min="1" value="1" />
            <button id="qty-plus" type="button">+</button>
          </div>
          <button id="add-btn" class="primary block" ${p.inStock ? '' : 'disabled'}>${p.inStock ? 'Add to cart' : 'Out of stock'}</button>
        </div>
      </div>
    `;
    const qtyInput = document.getElementById('qty-input');
    document.getElementById('qty-minus').addEventListener('click', () => { qtyInput.value = Math.max(1, Number(qtyInput.value) - 1); });
    document.getElementById('qty-plus').addEventListener('click', () => { qtyInput.value = Number(qtyInput.value) + 1; });
    document.getElementById('add-btn').addEventListener('click', () => {
      Cart.add(p, Math.max(1, Number(qtyInput.value) || 1));
      renderStoreHeader();
      const btn = document.getElementById('add-btn');
      btn.textContent = 'Added to cart ✓';
      setTimeout(() => { btn.textContent = 'Add to cart'; }, 1200);
    });
  } catch (e) {
    container.innerHTML = `<div class="empty-state"><h2>Product not found</h2><p>${escapeHtml(e.message)}</p><a class="btn primary" href="/store/index.html">Back to shop</a></div>`;
  }
}

document.addEventListener('DOMContentLoaded', initProductPage);
