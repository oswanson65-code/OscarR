const Api = (() => {
  async function request(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      let msg = `${method} ${url} failed (${res.status})`;
      try {
        const data = await res.json();
        if (data && data.error) msg = data.error;
      } catch (e) {}
      throw new Error(msg);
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
  };
})();
