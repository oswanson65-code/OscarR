async function renderDashboard(container) {
  container.innerHTML = '<div class="empty-state">Loading dashboard…</div>';
  const data = await Api.dashboard();
  container.innerHTML = '';

  container.appendChild(UI.h('div', { class: 'page-header' }, [
    UI.h('div', {}, [
      UI.h('h1', {}, 'Dashboard'),
      UI.h('div', { class: 'sub' }, `Business snapshot as of ${UI.fmtDate(data.today)}`),
    ]),
  ]));

  const kpis = [
    { label: 'Revenue (paid orders)', value: UI.fmtMoney(data.kpis.revenue), tone: 'good' },
    { label: 'Outstanding balance', value: UI.fmtMoney(data.kpis.outstanding), tone: data.kpis.outstanding > 0 ? 'warn' : '' },
    { label: 'Open orders', value: data.kpis.openOrders, tone: '' },
    { label: 'Open pipeline value', value: UI.fmtMoney(data.kpis.pipelineValue), tone: '' },
    { label: 'Open deals', value: data.kpis.openDeals, tone: '' },
    { label: 'Active customers', value: data.kpis.activeCustomers, tone: '' },
  ];
  const kpiGrid = UI.h('div', { class: 'grid cols-3' });
  for (const k of kpis) {
    kpiGrid.appendChild(UI.h('div', { class: 'card kpi' }, [
      UI.h('div', { class: 'label' }, k.label),
      UI.h('div', { class: `value ${k.tone}` }, String(k.value)),
    ]));
  }
  container.appendChild(kpiGrid);
  container.appendChild(UI.h('div', { style: 'height:16px' }));

  const row = UI.h('div', { class: 'grid cols-2' });

  // Low stock
  const lowStockCard = UI.h('div', { class: 'card' }, [UI.h('h3', { class: 'mt-0' }, `⚠ Low stock (${data.lowStock.length})`)]);
  if (data.lowStock.length) {
    const t = UI.h('table');
    t.innerHTML = `<thead><tr><th>Product</th><th>On hand</th><th>Reorder at</th></tr></thead>`;
    const tb = UI.h('tbody');
    for (const p of data.lowStock) {
      tb.appendChild(UI.h('tr', {}, [
        UI.h('td', {}, p.name),
        UI.h('td', { html: `<span class="badge ${p.on_hand === 0 ? 'bad' : 'warn'}">${p.on_hand}</span>` }),
        UI.h('td', {}, String(p.reorder_threshold)),
      ]));
    }
    t.appendChild(tb);
    lowStockCard.appendChild(t);
  } else {
    lowStockCard.appendChild(UI.h('div', { class: 'muted' }, 'All products above reorder threshold.'));
  }
  row.appendChild(lowStockCard);

  // Expiring batches
  const expCard = UI.h('div', { class: 'card' }, [UI.h('h3', { class: 'mt-0' }, `⏳ Expiring within 30 days (${data.expiringBatches.length})`)]);
  if (data.expiringBatches.length) {
    const t = UI.h('table');
    t.innerHTML = `<thead><tr><th>Product</th><th>Lot</th><th>Qty</th><th>Expires</th></tr></thead>`;
    const tb = UI.h('tbody');
    for (const b of data.expiringBatches) {
      tb.appendChild(UI.h('tr', {}, [
        UI.h('td', {}, b.product_name || '—'),
        UI.h('td', {}, b.lot_number || '—'),
        UI.h('td', {}, String(b.quantity)),
        UI.h('td', { html: UI.fmtDate(b.expiration_date) }),
      ]));
    }
    t.appendChild(tb);
    expCard.appendChild(t);
  } else {
    expCard.appendChild(UI.h('div', { class: 'muted' }, 'Nothing expiring soon.'));
  }
  row.appendChild(expCard);

  container.appendChild(row);
  container.appendChild(UI.h('div', { style: 'height:16px' }));

  const row2 = UI.h('div', { class: 'grid cols-2' });

  // Upcoming tasks
  const taskCard = UI.h('div', { class: 'card' }, [UI.h('h3', { class: 'mt-0' }, `✅ Upcoming tasks (${data.upcomingTasks.length})`)]);
  if (data.upcomingTasks.length) {
    for (const t of data.upcomingTasks) {
      taskCard.appendChild(UI.h('div', { class: 'timeline-item' }, [
        UI.h('div', { html: `${UI.escapeHtml(t.title)}${t.contact_name ? ` — <span class="muted">${UI.escapeHtml(t.contact_name)}</span>` : ''}` }),
        UI.h('div', { class: 'when', html: `Due ${UI.fmtDate(t.due_date)} · ${UI.badge(t.priority)}` }),
      ]));
    }
  } else {
    taskCard.appendChild(UI.h('div', { class: 'muted' }, 'No open tasks due soon.'));
  }
  row2.appendChild(taskCard);

  // Top products
  const topCard = UI.h('div', { class: 'card' }, [UI.h('h3', { class: 'mt-0' }, '🏆 Top products by revenue')]);
  if (data.topProducts.length) {
    const t = UI.h('table');
    t.innerHTML = `<thead><tr><th>Product</th><th>Units sold</th><th>Revenue</th></tr></thead>`;
    const tb = UI.h('tbody');
    for (const p of data.topProducts) {
      tb.appendChild(UI.h('tr', {}, [UI.h('td', {}, p.name), UI.h('td', {}, String(p.units_sold)), UI.h('td', {}, UI.fmtMoney(p.revenue))]));
    }
    t.appendChild(tb);
    topCard.appendChild(t);
  } else {
    topCard.appendChild(UI.h('div', { class: 'muted' }, 'No sales recorded yet.'));
  }
  row2.appendChild(topCard);

  container.appendChild(row2);
  container.appendChild(UI.h('div', { style: 'height:16px' }));

  const recentCard = UI.h('div', { class: 'card' }, [UI.h('h3', { class: 'mt-0' }, 'Recent orders')]);
  if (data.recentOrders.length) {
    const t = UI.h('table');
    t.innerHTML = `<thead><tr><th>Order</th><th>Contact</th><th>Status</th><th>Payment</th><th>Total</th></tr></thead>`;
    const tb = UI.h('tbody');
    for (const o of data.recentOrders) {
      const tr = UI.h('tr', { class: 'clickable', onclick: () => { location.hash = `#/orders`; } }, [
        UI.h('td', {}, o.order_number || o.id.slice(0, 8)),
        UI.h('td', {}, o.contact_name || '—'),
        UI.h('td', { html: UI.badge(o.status) }),
        UI.h('td', { html: UI.badge(o.payment_status) }),
        UI.h('td', {}, UI.fmtMoney(o.total)),
      ]);
      tb.appendChild(tr);
    }
    t.appendChild(tb);
    recentCard.appendChild(t);
  } else {
    recentCard.appendChild(UI.h('div', { class: 'muted' }, 'No orders yet.'));
  }
  container.appendChild(recentCard);
}
