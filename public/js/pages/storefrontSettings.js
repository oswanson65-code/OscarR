async function renderStorefrontSettings(container) {
  container.innerHTML = '<div class="empty-state">Loading storefront settings…</div>';
  const isAdmin = window.CurrentUser && window.CurrentUser.role === 'admin';
  const res = await fetch('/api/settings/storefront');
  const settings = await res.json();
  container.innerHTML = '';

  container.appendChild(UI.h('div', { class: 'page-header' }, [
    UI.h('div', {}, [
      UI.h('h1', {}, 'Storefront'),
      UI.h('div', { class: 'sub' }, 'The public shop customers see, and the payment processor behind it.'),
    ]),
    UI.h('a', { href: '/store/index.html', target: '_blank', rel: 'noopener', class: 'btn' }, 'View public store ↗'),
  ]));

  const grid = UI.h('div', { class: 'grid cols-2' });

  // --- payment provider status card ---
  const pp = settings.paymentProvider;
  const ppCard = UI.h('div', { class: 'card' }, [
    UI.h('h3', { class: 'mt-0' }, 'Payment processor'),
    UI.h('div', { html: `Active provider: ${UI.badge(pp.name)}` }),
    UI.h('div', { class: 'muted', style: 'margin-top:8px' },
      pp.configured
        ? (pp.name === 'mock' ? 'Development mode — no real payments are processed.' : 'Configured and ready to accept payments.')
        : (pp.note || 'Not fully configured.')
    ),
    pp.name === 'payram' ? UI.h('p', { class: 'muted', style: 'margin-top:10px' }, [
      'PayRam is configured via environment variables (', UI.h('code', {}, 'PAYRAM_BASE_URL'), ' and ', UI.h('code', {}, 'PAYRAM_API_KEY'), '), not here — see the README for setup and how to register the webhook URL in your PayRam dashboard.',
    ]) : null,
  ]);
  grid.appendChild(ppCard);

  // --- status card ---
  const statusCard = UI.h('div', { class: 'card' }, [
    UI.h('h3', { class: 'mt-0' }, 'Status'),
    UI.h('div', { html: `Storefront is currently: ${settings.storefront_enabled === '1' ? UI.badge('active') : UI.badge('inactive')}` }),
    UI.h('div', { class: 'muted', style: 'margin-top:8px' },
      'Only products marked "Show in storefront" on the Products page are purchasable, regardless of this switch.'
    ),
  ]);
  grid.appendChild(statusCard);
  container.appendChild(grid);
  container.appendChild(UI.h('div', { style: 'height:16px' }));

  // --- editable settings form ---
  const formCard = UI.h('div', { class: 'card' });
  formCard.appendChild(UI.h('h3', { class: 'mt-0' }, 'Store settings'));
  if (!isAdmin) {
    formCard.appendChild(UI.h('div', { class: 'muted' }, 'Only admins can change these settings.'));
  }
  const fields = [
    { key: 'storefront_enabled', label: 'Storefront enabled (accept public orders)', type: 'checkbox' },
    { key: 'store_name', label: 'Store name', required: true },
    { key: 'ruo_disclaimer', label: 'Research-use-only disclaimer (shown at checkout)', type: 'textarea' },
  ];
  const values = { ...settings, storefront_enabled: settings.storefront_enabled === '1' };
  const formBody = UI.renderFormFields(fields, values);
  if (!isAdmin) {
    formBody.querySelectorAll('input, textarea, select').forEach((el) => (el.disabled = true));
  }
  formCard.appendChild(formBody);
  if (isAdmin) {
    const saveBtn = UI.h('button', { class: 'primary', onclick: async () => {
      const payload = {
        storefront_enabled: formBody.querySelector('#f-storefront_enabled').checked,
        store_name: formBody.querySelector('#f-store_name').value,
        ruo_disclaimer: formBody.querySelector('#f-ruo_disclaimer').value,
      };
      const r = await fetch('/api/settings/storefront', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        UI.toast(d.error || 'Could not save settings', 'error');
        return;
      }
      UI.toast('Storefront settings saved');
      renderStorefrontSettings(container);
    } }, 'Save settings');
    formCard.appendChild(saveBtn);
  }
  container.appendChild(formCard);
}
