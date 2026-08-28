const PO_STATUSES = ['draft', 'ordered', 'in_transit', 'received', 'cancelled'];

function buildPoLineItemsEditor({ items = [], products }) {
  const wrap = UI.h('div', { class: 'line-items' });
  const table = UI.h('table');
  table.innerHTML = `<thead><tr><th>Product</th><th>Qty</th><th>Unit cost</th><th></th></tr></thead>`;
  const tbody = UI.h('tbody');
  table.appendChild(tbody);
  wrap.appendChild(table);
  const addBtn = UI.h('button', { type: 'button', class: 'small ghost' }, '+ Add line item');
  wrap.appendChild(addBtn);
  const totalLine = UI.h('div', { class: 'muted', style: 'margin-top:8px; text-align:right' }, '');
  wrap.appendChild(totalLine);

  function productOptionsHtml(selected) {
    return products.map((p) => `<option value="${p.id}" data-cost="${p.cost_price}" ${p.id === selected ? 'selected' : ''}>${UI.escapeHtml(p.name)}</option>`).join('');
  }

  function recalc() {
    let total = 0;
    tbody.querySelectorAll('tr').forEach((tr) => {
      total += Number(tr.querySelector('.qty').value || 0) * Number(tr.querySelector('.cost').value || 0);
    });
    totalLine.textContent = `Line items subtotal: ${UI.fmtMoney(total)}`;
  }

  function addRow(item = {}) {
    const tr = UI.h('tr');
    const productSelect = UI.h('select', { class: 'product-select', html: productOptionsHtml(item.product_id) });
    const qtyInput = UI.h('input', { class: 'qty', type: 'number', min: '0', value: item.quantity ?? 1 });
    const costInput = UI.h('input', { class: 'cost', type: 'number', step: 'any', min: '0', value: item.unit_cost ?? (products[0] ? products[0].cost_price : 0) });
    const removeBtn = UI.h('button', { type: 'button', class: 'small danger' }, '✕');

    productSelect.addEventListener('change', () => {
      const opt = productSelect.selectedOptions[0];
      costInput.value = opt ? opt.dataset.cost : 0;
      recalc();
    });
    qtyInput.addEventListener('input', recalc);
    costInput.addEventListener('input', recalc);
    removeBtn.addEventListener('click', () => { tr.remove(); recalc(); });

    tr.appendChild(UI.h('td', {}, productSelect));
    tr.appendChild(UI.h('td', {}, qtyInput));
    tr.appendChild(UI.h('td', {}, costInput));
    tr.appendChild(UI.h('td', {}, removeBtn));
    tbody.appendChild(tr);
    recalc();
  }

  addBtn.addEventListener('click', () => addRow());
  if (items.length) items.forEach(addRow); else addRow();

  function collect() {
    return [...tbody.querySelectorAll('tr')].map((tr) => ({
      product_id: tr.querySelector('.product-select').value,
      quantity: Number(tr.querySelector('.qty').value || 0),
      unit_cost: Number(tr.querySelector('.cost').value || 0),
    })).filter((it) => it.product_id && it.quantity > 0);
  }

  return { el: wrap, collect };
}

async function renderPurchaseOrders(container) {
  container.innerHTML = '<div class="empty-state">Loading purchase orders…</div>';
  const [pos, suppliers, products] = await Promise.all([Api.purchaseOrders.list(), Api.suppliers.list(), Api.products.list()]);
  container.innerHTML = '';

  container.appendChild(UI.h('div', { class: 'page-header' }, [
    UI.h('div', {}, [UI.h('h1', {}, 'Purchase Orders'), UI.h('div', { class: 'sub' }, 'Restocking orders placed with your suppliers.')]),
    UI.h('button', { class: 'primary', onclick: () => openPoForm() }, '+ New purchase order'),
  ]));

  const tableWrap = UI.h('div', { class: 'card table-wrap' });
  container.appendChild(tableWrap);

  function renderTable() {
    tableWrap.innerHTML = '';
    if (!pos.length) {
      tableWrap.appendChild(UI.h('div', { class: 'empty-state' }, 'No purchase orders yet.'));
      return;
    }
    const table = UI.h('table');
    table.innerHTML = `<thead><tr><th>PO#</th><th>Supplier</th><th>Ordered</th><th>Expected</th><th>Status</th><th>Total</th><th></th></tr></thead>`;
    const tbody = UI.h('tbody');
    for (const po of pos) {
      const tr = UI.h('tr', { class: 'clickable', onclick: (e) => { if (e.target.closest('.row-actions')) return; openPoForm(po); } });
      tr.appendChild(UI.h('td', { html: `<strong>${UI.escapeHtml(po.po_number || po.id.slice(0, 8))}</strong>` }));
      tr.appendChild(UI.h('td', {}, po.supplier_name || '—'));
      tr.appendChild(UI.h('td', {}, UI.fmtDate(po.order_date)));
      tr.appendChild(UI.h('td', {}, UI.fmtDate(po.expected_date)));
      tr.appendChild(UI.h('td', { html: UI.badge(po.status) }));
      tr.appendChild(UI.h('td', {}, UI.fmtMoney(po.total)));
      const actions = UI.h('td', { class: 'row-actions' });
      actions.appendChild(UI.h('button', { class: 'small danger', onclick: async (e) => {
        e.stopPropagation();
        if (!UI.confirmDelete('purchase order')) return;
        await Api.purchaseOrders.remove(po.id);
        UI.toast('Purchase order deleted');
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
    const fresh = await Api.purchaseOrders.list();
    pos.length = 0;
    pos.push(...fresh);
    renderTable();
  }

  function openPoForm(existing) {
    const supplierOpts = suppliers.map((s) => ({ value: s.id, label: s.name }));
    const topFields = [
      { key: 'po_number', label: 'PO number' },
      { key: 'supplier_id', label: 'Supplier', type: 'select', options: supplierOpts, required: true },
      { key: 'order_date', label: 'Order date', type: 'date', default: new Date().toISOString().slice(0, 10) },
      { key: 'expected_date', label: 'Expected delivery', type: 'date' },
      { key: 'status', label: 'Status', type: 'select', options: PO_STATUSES.map((s) => ({ value: s, label: s })) },
      { key: 'shipping_cost', label: 'Shipping cost ($)', type: 'number', default: 0 },
    ];
    const bottomFields = [{ key: 'notes', label: 'Notes', type: 'textarea' }];

    const body = UI.h('div');
    body.appendChild(UI.renderFormFields(topFields, existing || {}));
    body.appendChild(UI.h('hr', { class: 'sep' }));
    body.appendChild(UI.h('label', { style: 'display:block; margin-bottom:6px; font-size:12px; color:var(--muted)' }, 'Line items'));
    const lineEditor = buildPoLineItemsEditor({ items: existing ? existing.items : [], products });
    body.appendChild(lineEditor.el);
    body.appendChild(UI.h('hr', { class: 'sep' }));
    body.appendChild(UI.renderFormFields(bottomFields, existing || {}));

    UI.openModal({
      title: existing ? `Edit purchase order ${existing.po_number || ''}` : 'New purchase order',
      bodyEl: body,
      wide: true,
      submitLabel: existing ? 'Save changes' : 'Create purchase order',
      onSubmit: async (formData) => {
        const payload = { ...UI.formToObject(topFields, formData), ...UI.formToObject(bottomFields, formData) };
        payload.items = lineEditor.collect();
        if (existing) await Api.purchaseOrders.update(existing.id, payload);
        else await Api.purchaseOrders.create(payload);
        UI.toast(existing ? 'Purchase order updated' : 'Purchase order created');
        UI.closeModal();
        refresh();
      },
    });
  }
}
