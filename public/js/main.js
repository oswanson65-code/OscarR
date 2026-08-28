const NAV = [
  { group: 'Overview', items: [
    { path: '#/', label: 'Dashboard', icon: '📊' },
  ] },
  { group: 'Relationships', items: [
    { path: '#/contacts', label: 'Contacts', icon: '👤' },
    { path: '#/deals', label: 'Pipeline', icon: '🤝' },
    { path: '#/communications', label: 'Communications', icon: '💬' },
    { path: '#/tasks', label: 'Tasks', icon: '✅' },
  ] },
  { group: 'Catalog & Stock', items: [
    { path: '#/products', label: 'Products', icon: '🧪' },
    { path: '#/batches', label: 'Inventory Batches', icon: '📦' },
    { path: '#/suppliers', label: 'Suppliers', icon: '🚚' },
    { path: '#/purchase-orders', label: 'Purchase Orders', icon: '🧾' },
  ] },
  { group: 'Revenue', items: [
    { path: '#/orders', label: 'Sales Orders', icon: '🛒' },
    { path: '#/invoices', label: 'Invoices', icon: '📄' },
    { path: '#/payments', label: 'Payments', icon: '💵' },
  ] },
  { group: 'Compliance & Team', items: [
    { path: '#/compliance-docs', label: 'Compliance Docs', icon: '🛡️' },
    { path: '#/users', label: 'Team', icon: '🧑‍💼' },
  ] },
];

function buildSidebar() {
  const sidebar = document.getElementById('sidebar');
  sidebar.innerHTML = '';
  sidebar.appendChild(UI.h('div', { class: 'brand' }, [
    UI.h('div', { class: 'logo' }, 'Rx'),
    UI.h('div', {}, 'Peptide CRM'),
  ]));
  for (const group of NAV) {
    const g = UI.h('div', { class: 'nav-group' });
    g.appendChild(UI.h('div', { class: 'nav-group-label' }, group.group));
    for (const item of group.items) {
      g.appendChild(UI.h('a', { href: item.path, class: 'nav-link', 'data-path': item.path }, [
        UI.h('span', { class: 'icon' }, item.icon),
        UI.h('span', {}, item.label),
      ]));
    }
    sidebar.appendChild(g);
  }
}

function highlightActiveNav() {
  const hash = location.hash || '#/';
  const base = '#/' + (hash.split('/')[1] || '');
  document.querySelectorAll('#sidebar .nav-link').forEach((a) => {
    a.classList.toggle('active', a.getAttribute('data-path') === base || (base === '#/' && a.getAttribute('data-path') === '#/'));
  });
}

async function router() {
  const main = document.getElementById('main');
  const hash = location.hash || '#/';
  UI.closeModal(); // don't leave a stale modal floating over whatever page we're navigating to
  highlightActiveNav();
  try {
    if (hash === '#/' || hash === '') {
      await renderDashboard(main);
    } else if (hash.startsWith('#/contacts/')) {
      await renderContactDetail(main, hash.split('/')[2]);
    } else if (hash === '#/contacts') {
      await renderGenericPage(main, Config.contacts);
    } else if (hash === '#/deals') {
      await renderDeals(main);
    } else if (hash === '#/products') {
      await renderGenericPage(main, Config.products);
    } else if (hash === '#/suppliers') {
      await renderGenericPage(main, Config.suppliers);
    } else if (hash === '#/batches') {
      await renderGenericPage(main, Config.batches);
    } else if (hash === '#/purchase-orders') {
      await renderPurchaseOrders(main);
    } else if (hash === '#/orders') {
      await renderOrders(main);
    } else if (hash === '#/invoices') {
      await renderGenericPage(main, Config.invoices);
    } else if (hash === '#/payments') {
      await renderGenericPage(main, Config.payments);
    } else if (hash === '#/tasks') {
      await renderGenericPage(main, Config.tasks);
    } else if (hash === '#/communications') {
      await renderGenericPage(main, Config.communications);
    } else if (hash === '#/compliance-docs') {
      await renderGenericPage(main, Config.complianceDocs);
    } else if (hash === '#/users') {
      await renderGenericPage(main, Config.users);
    } else {
      main.innerHTML = '<div class="empty-state">Page not found.</div>';
    }
  } catch (err) {
    console.error(err);
    main.innerHTML = `<div class="empty-state">Something went wrong loading this page.<br><span class="muted">${UI.escapeHtml(err.message || String(err))}</span></div>`;
  }
}

window.addEventListener('hashchange', router);
window.addEventListener('DOMContentLoaded', () => {
  buildSidebar();
  router();
});
