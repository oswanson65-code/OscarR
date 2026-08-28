const Api = (() => {
  async function request(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401 && !url.startsWith('/api/auth/')) {
      // Session expired or was never established — bounce to login rather than
      // letting every page on screen fail with a confusing error.
      location.href = '/login.html?next=' + encodeURIComponent(location.pathname + location.search + location.hash);
      return new Promise(() => {}); // never resolves; navigation is already underway
    }
    if (!res.ok) {
      let data = null;
      try { data = await res.json(); } catch (e) {}
      if (res.status === 403 && data && data.error === 'password_change_required' && !url.startsWith('/api/auth/')) {
        // The server enforces this regardless of what the UI does — surface the
        // same forced modal here too, in case it isn't already open (e.g. this
        // tab's modal was lost to a navigation and a stale page tried a write).
        if (typeof openChangePasswordModal === 'function') openChangePasswordModal({ forced: true });
        return new Promise(() => {});
      }
      throw new Error((data && data.error) || `${method} ${url} failed (${res.status})`);
    }
    if (res.status === 204) return null;
    return res.json();
  }

  const make = (base) => ({
    list: () => request('GET', base),
    get: (id) => request('GET', `${base}/${id}`),
    create: (body) => request('POST', base, body),
    update: (id, body) => request('PUT', `${base}/${id}`, body),
    remove: (id) => request('DELETE', `${base}/${id}`),
  });

  return {
    contacts: make('/api/contacts'),
    deals: make('/api/deals'),
    products: make('/api/products'),
    suppliers: make('/api/suppliers'),
    batches: make('/api/batches'),
    purchaseOrders: make('/api/purchase-orders'),
    orders: make('/api/orders'),
    invoices: make('/api/invoices'),
    payments: make('/api/payments'),
    tasks: make('/api/tasks'),
    communications: make('/api/communications'),
    complianceDocs: make('/api/compliance-docs'),
    users: make('/api/users'),
    dashboard: () => request('GET', '/api/dashboard'),
    auth: {
      me: () => request('GET', '/api/auth/me'),
      login: (email, password) => request('POST', '/api/auth/login', { email, password }),
      logout: () => request('POST', '/api/auth/logout'),
      changePassword: (currentPassword, newPassword) => request('POST', '/api/auth/change-password', { currentPassword, newPassword }),
    },
  };
})();
