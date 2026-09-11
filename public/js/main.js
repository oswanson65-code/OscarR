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
    { path: '#/storefront', label: 'Storefront', icon: '🏬' },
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

  const user = window.CurrentUser;
  if (user) {
    const footer = UI.h('div', { class: 'nav-group', style: 'margin-top: auto; padding-top: 14px; border-top: 1px solid var(--border)' });
    footer.appendChild(UI.h('div', { style: 'padding: 4px 10px; font-size: 13px' }, [
      UI.h('div', { style: 'font-weight: 600' }, user.name),
      UI.h('div', { class: 'muted' }, `${user.email} · ${user.role}`),
    ]));
    footer.appendChild(UI.h('a', { href: '#', class: 'nav-link', onclick: (e) => { e.preventDefault(); openChangePasswordModal(); } }, [
      UI.h('span', { class: 'icon' }, '🔑'), UI.h('span', {}, 'Change password'),
    ]));
    footer.appendChild(UI.h('a', { href: '#', class: 'nav-link', onclick: async (e) => {
      e.preventDefault();
      await Api.auth.logout().catch(() => {});
      location.href = '/login.html';
    } }, [UI.h('span', { class: 'icon' }, '🚪'), UI.h('span', {}, 'Sign out')]));
    sidebar.appendChild(footer);
  }
}

function openChangePasswordModal({ forced = false } = {}) {
  const fields = [
    { key: 'currentPassword', label: 'Current password', type: 'password', required: true },
    { key: 'newPassword', label: 'New password (min 10 characters)', type: 'password', required: true },
  ];
  const body = UI.renderFormFields(fields, {});
  if (forced) body.prepend(UI.h('p', { class: 'muted', style: 'margin-top:0' }, 'You need to set a new password before continuing.'));
  UI.openModal({
    title: forced ? 'Set a new password' : 'Change password',
    bodyEl: body,
    submitLabel: 'Update password',
    dismissable: !forced,
    onSubmit: async (formData) => {
      const { currentPassword, newPassword } = UI.formToObject(fields, formData);
      await Api.auth.changePassword(currentPassword, newPassword);
      if (window.CurrentUser) window.CurrentUser.must_change_password = 0;
      UI.closeModal();
      UI.toast('Password updated');
      // Whatever page triggered this (directly, or via the forced gate below) may
      // have a request permanently stuck pending — a 403 password_change_required
      // deliberately never resolves its caller (see api.js) so it can't run its
      // error path instead of this modal. Re-render fresh now that it's cleared.
      await router();
    },
  });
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
      await renderTeam(main);
    } else if (hash === '#/storefront') {
      await renderStorefrontSettings(main);
    } else {
      main.innerHTML = '<div class="empty-state">Page not found.</div>';
    }
  } catch (err) {
    console.error(err);
    main.innerHTML = `<div class="empty-state">Something went wrong loading this page.<br><span class="muted">${UI.escapeHtml(err.message || String(err))}</span></div>`;
  }
  // Re-arm the forced password-change gate if navigation closed it — the server
  // rejects every other API call until it's cleared, so leaving it dismissed
  // would just mean every page bounces back into it anyway.
  if (window.CurrentUser && window.CurrentUser.must_change_password) {
    openChangePasswordModal({ forced: true });
  }
}

window.addEventListener('hashchange', router);
window.addEventListener('DOMContentLoaded', async () => {
  try {
    const { user } = await Api.auth.me();
    window.CurrentUser = user;
  } catch (e) {
    location.href = '/login.html?next=' + encodeURIComponent(location.pathname + location.hash);
    return;
  }
  buildSidebar();
  await router();
  if (window.CurrentUser.must_change_password) {
    openChangePasswordModal({ forced: true });
  }
});
