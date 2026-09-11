const CATEGORY_ICONS = {
  'GLP-1': '💊',
  'Growth Hormone Secretagogue': '🧬',
  'Healing & Recovery': '🩹',
  'Cognitive & Longevity': '🧠',
  Ancillary: '🧪',
};

function productCardHtml(p) {
  const icon = CATEGORY_ICONS[p.category] || '🧪';
  return `
    <div class="card product-card">
      <a href="/store/product.html?p=${encodeURIComponent(p.slug || p.id)}">
        <div class="icon-tile">${icon}</div>
      </a>
      <div class="name"><a href="/store/product.html?p=${encodeURIComponent(p.slug || p.id)}">${escapeHtml(p.name)}</a></div>
      <div class="meta">${escapeHtml(p.category || '')}${p.dosage_mg ? ` · ${p.dosage_mg}mg / ${escapeHtml(p.unit || '')}` : ''}</div>
      <div class="price-row">
        <span class="price">${fmtMoney(p.unit_price)}</span>
        <span class="stock-pill ${p.inStock ? 'in' : 'out'}">${p.inStock ? 'In stock' : 'Out of stock'}</span>
      </div>
      <button class="primary block" data-add="${p.id}" ${p.inStock ? '' : 'disabled'}>${p.inStock ? 'Add to cart' : 'Out of stock'}</button>
    </div>
  `;
}

async function initCatalog() {
  const grid = document.getElementById('catalog-grid');
  try {
    const products = await StoreApi.products();
    if (!products.length) {
      grid.outerHTML = '<div class="empty-state"><h2>Nothing here yet</h2><p>Check back soon.</p></div>';
      return;
    }
    grid.innerHTML = products.map(productCardHtml).join('');
    grid.querySelectorAll('[data-add]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const product = products.find((p) => p.id === btn.dataset.add);
        Cart.add(product, 1);
        renderStoreHeader();
        btn.textContent = 'Added ✓';
        setTimeout(() => { btn.textContent = 'Add to cart'; }, 1200);
      });
    });
  } catch (e) {
    grid.outerHTML = `<div class="empty-state"><h2>Store unavailable</h2><p>${escapeHtml(e.message)}</p></div>`;
  }
}

document.addEventListener('DOMContentLoaded', initCatalog);
