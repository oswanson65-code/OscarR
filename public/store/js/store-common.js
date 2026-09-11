// Shared across every /store/*.html page: cart state (localStorage — there is no
// customer account/session, so the cart lives in the browser until checkout),
// the header, and a small fetch wrapper for the public /api/storefront/* API.

const StoreApi = (() => {
  async function request(method, path, body) {
    const res = await fetch(`/api/storefront${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) {
      throw new Error((data && data.error) || `Request failed (${res.status})`);
    }
    return data;
  }
  return {
    config: () => request('GET', '/config'),
    products: () => request('GET', '/products'),
    product: (slugOrId) => request('GET', `/products/${encodeURIComponent(slugOrId)}`),
    checkout: (payload) => request('POST', '/checkout', payload),
    orderStatus: (id, token) => request('GET', `/orders/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}`),
  };
})();

const Cart = (() => {
  const KEY = 'peptide_store_cart_v1';

  function read() {
    try {
      const raw = localStorage.getItem(KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      return [];
    }
  }

  function write(items) {
    try { localStorage.setItem(KEY, JSON.stringify(items)); } catch (e) {}
  }

  function items() {
    return read();
  }

  function count() {
    return read().reduce((sum, it) => sum + it.quantity, 0);
  }

  function add(product, quantity = 1) {
    const items = read();
    const existing = items.find((it) => it.productId === product.id);
    if (existing) {
      existing.quantity += quantity;
    } else {
      items.push({ productId: product.id, name: product.name, unitPrice: product.unit_price, unit: product.unit, quantity });
    }
    write(items);
  }

  function setQuantity(productId, quantity) {
    let items = read();
    if (quantity <= 0) {
      items = items.filter((it) => it.productId !== productId);
    } else {
      const existing = items.find((it) => it.productId === productId);
      if (existing) existing.quantity = quantity;
    }
    write(items);
  }

  function remove(productId) {
    write(read().filter((it) => it.productId !== productId));
  }

  function clear() {
    write([]);
  }

  function subtotal() {
    return read().reduce((sum, it) => sum + it.quantity * it.unitPrice, 0);
  }

  return { items, count, add, setQuantity, remove, clear, subtotal };
})();

function fmtMoney(n) {
  return '$' + Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

async function renderStoreHeader() {
  const badge = document.getElementById('cart-count');
  if (badge) {
    const n = Cart.count();
    badge.textContent = String(n);
    badge.hidden = n === 0;
  }
  const brandName = document.getElementById('store-brand-name');
  if (brandName) {
    try {
      const config = await StoreApi.config();
      brandName.textContent = config.storeName;
      document.title = document.title.replace('Peptide Co', config.storeName);
    } catch (e) {
      // Storefront likely disabled — leave the default brand text in place.
    }
  }
}

document.addEventListener('DOMContentLoaded', renderStoreHeader);
