const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded'];
const PAYMENT_STATUSES = ['unpaid', 'partial', 'paid', 'refunded'];

function buildLineItemsEditor({ items = [], products, batches }) {
  const wrap = UI.h('div', { class: 'line-items' });
  const table = UI.h('table');
  table.innerHTML = `<thead><tr><th>Product</th><th>Batch / lot</th><th>Qty</th><th>Unit price</th><th></th></tr></thead>`;
  const tbody = UI.h('tbody');
  table.appendChild(tbody);
  wrap.appendChild(table);
  const addBtn = UI.h('button', { type: 'button', class: 'small ghost' }, '+ Add line item');
  wrap.appendChild(addBtn);
  const totalLine = UI.h('div', { class: 'muted', style: 'margin-top:8px; text-align:right' }, '');
  wrap.appendChild(totalLine);

  function productOptionsHtml(selected) {
    return products.map((p) => `<option value="${p.id}" data-price="${p.unit_price}" ${p.id === selected ? 'selected' : ''}>${UI.escapeHtml(p.name)}</option>`).join('');
  }
  function batchOptionsHtml(productId, selected) {
    const opts = ['<option value="">— no specific batch —</option>']
      .concat(batches.filter((b) => b.product_id === productId).map((b) => `<option value="${b.id}" ${b.id === selected ? 'selected' : ''}>${UI.escapeHtml(b.lot_number)} (${b.quantity} on hand)</option>`));
    return opts.join('');
  }

  function recalc() {
    let total = 0;
    tbody.querySelectorAll('tr').forEach((tr) => {
      const qty = Number(tr.querySelector('.qty').value || 0);
      const price = Number(tr.querySelector('.price').value || 0);
      total += qty * price;
    });
    totalLine.textContent = `Line items subtotal: ${UI.fmtMoney(total)}`;
  }

  function addRow(item = {}) {
    const tr = UI.h('tr');
    const productSelect = UI.h('select', { class: 'product-select', html: productOptionsHtml(item.product_id) });
    const batchSelect = UI.h('select', { class: 'batch-select', html: batchOptionsHtml(item.product_id || (products[0] && products[0].id), item.batch_id) });
    const qtyInput = UI.h('input', { class: 'qty', type: 'number', min: '0', value: item.quantity ?? 1 });
    const priceInput = UI.h('input', { class: 'price', type: 'number', step: 'any', min: '0', value: item.unit_price ?? (products[0] ? products[0].unit_price : 0) });
    const removeBtn = UI.h('button', { type: 'button', class: 'small danger' }, '✕');

    productSelect.addEventListener('change', () => {
      const opt = productSelect.selectedOptions[0];
      priceInput.value = opt ? opt.dataset.price : 0;
      batchSelect.innerHTML = batchOptionsHtml(productSelect.value, null);
      recalc();
    });
    qtyInput.addEventListener('input', recalc);
    priceInput.addEventListener('input', recalc);
    removeBtn.addEventListener('click', () => { tr.remove(); recalc(); });

    tr.appendChild(UI.h('td', {}, productSelect));
    tr.appendChild(UI.h('td', {}, batchSelect));
    tr.appendChild(UI.h('td', {}, qtyInput));
    tr.appendChild(UI.h('td', {}, priceInput));
    tr.appendChild(UI.h('td', {}, removeBtn));
    tbody.appendChild(tr);
    recalc();
  }

  addBtn.addEventListener('click', () => addRow());
  if (items.length) items.forEach(addRow); else addRow();

  function collect() {
    return [...tbody.querySelectorAll('tr')].map((tr) => ({
      product_id: tr.querySelector('.product-select').value,
      batch_id: tr.querySelector('.batch-select').value || null,
      quantity: Number(tr.querySelector('.qty').value || 0),
      unit_price: Number(tr.querySelector('.price').value || 0),
    })).filter((it) => it.product_id && it.quantity > 0);
  }

  return { el: wrap, collect };
}

async function renderOrders(container) {
  container.innerHTML = '<div class="empty-state">Loading orders…</div>';
  const [orders, contacts, products, batches] = await Promise.all([
    Api.orders.list(), Api.contacts.list(), Api.products.list(), Api.batches.list(),
  ]);
  container.innerHTML = '';

  container.appendChild(UI.h('div', { class: 'page-header' }, [
    UI.h('div', {}, [UI.h('h1', {}, 'Sales Orders'), UI.h('div', { class: 'sub' }, 'Orders, fulfillment status and payment tracking.')]),
    UI.h('button', { class: 'primary', onclick: () => openOrderForm() }, '+ New order'),
  ]));

  const tableWrap = UI.h('div', { class: 'card table-wrap' });
  container.appendChild(tableWrap);

  function renderTable() {
    tableWrap.innerHTML = '';
    if (!orders.length) {
      tableWrap.appendChild(UI.h('div', { class: 'empty-state' }, 'No orders yet — create your first one.'));
      return;
    }
    const table = UI.h('table');
    table.innerHTML = `<thead><tr><th>Order</th><th>Contact</th><th>Source</th><th>Date</th><th>Status</th><th>Payment</th><th>Total</th><th>Tracking</th><th></th></tr></thead>`;
    const tbody = UI.h('tbody');
    for (const o of orders) {
      const tr = UI.h('tr', { class: 'clickable', onclick: (e) => { if (e.target.closest('.row-actions')) return; openOrderForm(o); } });
      tr.appendChild(UI.h('td', { html: `<strong>${UI.escapeHtml(o.order_number || o.id.slice(0, 8))}</strong>` }));
      tr.appendChild(UI.h('td', {}, o.contact_name || '—'));
      tr.appendChild(UI.h('td', { html: o.source === 'storefront' ? '<span class="badge info">storefront</span>' : '<span class="muted">manual</span>' }));
      tr.appendChild(UI.h('td', {}, UI.fmtDate(o.order_date)));
      tr.appendChild(UI.h('td', { html: UI.badge(o.status) }));
      tr.appendChild(UI.h('td', { html: UI.badge(o.payment_status) }));
      tr.appendChild(UI.h('td', {}, UI.fmtMoney(o.total)));
      tr.appendChild(UI.h('td', {}, o.tracking_number ? `${o.tracking_number}${o.carrier ? ' (' + o.carrier + ')' : ''}` : '—'));
      const actions = UI.h('td', { class: 'row-actions' });
      actions.appendChild(UI.h('button', { class: 'small danger', onclick: async (e) => {
        e.stopPropagation();
        if (!UI.confirmDelete('order')) return;
        await Api.orders.remove(o.id);
        UI.toast('Order deleted');
        refresh();
      } }, 'Delete'));
      tr.appendChild(actions);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
  }
  renderTable();

  async function refresh() {
    const fresh = await Api.orders.list();
    orders.length = 0;
    orders.push(...fresh);
    renderTable();
  }

  function openOrderForm(existing) {
    const contactOpts = contacts.map((c) => ({ value: c.id, label: contactLabel(c) }));
    const topFields = [
      { key: 'order_number', label: 'Order number' },
      { key: 'contact_id', label: 'Customer', type: 'select', options: contactOpts, required: true },
      { key: 'order_date', label: 'Order date', type: 'date', default: new Date().toISOString().slice(0, 10) },
      { key: 'status', label: 'Status', type: 'select', options: ORDER_STATUSES.map((s) => ({ value: s, label: s })) },
      { key: 'payment_status', label: 'Payment status', type: 'select', options: PAYMENT_STATUSES.map((s) => ({ value: s, label: s })) },
      { key: 'payment_method', label: 'Payment method' },
    ];
    const shipFields = [
      { key: 'shipping_address', label: 'Shipping address', type: 'textarea' },
      { key: 'tracking_number', label: 'Tracking number' },
      { key: 'carrier', label: 'Carrier' },
      { key: 'cold_chain', label: 'Requires cold-chain shipping', type: 'checkbox', default: true },
      { key: 'discount', label: 'Discount ($)', type: 'number', default: 0 },
      { key: 'shipping_cost', label: 'Shipping cost ($)', type: 'number', default: 0 },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ];

    const body = UI.h('div');
    body.appendChild(UI.renderFormFields(topFields, existing || {}));
    body.appendChild(UI.h('hr', { class: 'sep' }));
    body.appendChild(UI.h('label', { style: 'display:block; margin-bottom:6px; font-size:12px; color:var(--muted)' }, 'Line items'));
    const lineEditor = buildLineItemsEditor({ items: existing ? existing.items : [], products, batches });
    body.appendChild(lineEditor.el);
    body.appendChild(UI.h('hr', { class: 'sep' }));
    body.appendChild(UI.renderFormFields(shipFields, existing || {}));

    UI.openModal({
      title: existing ? `Edit order ${existing.order_number || ''}` : 'New order',
      bodyEl: body,
      wide: true,
      submitLabel: existing ? 'Save changes' : 'Create order',
      onSubmit: async (formData) => {
        const payload = { ...UI.formToObject(topFields, formData), ...UI.formToObject(shipFields, formData) };
        payload.items = lineEditor.collect();
        if (existing) await Api.orders.update(existing.id, payload);
        else await Api.orders.create(payload);
        UI.toast(existing ? 'Order updated' : 'Order created');
        UI.closeModal();
        refresh();
      },
    });
  }
}
