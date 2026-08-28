async function renderContactDetail(container, id) {
  container.innerHTML = '<div class="empty-state">Loading contact…</div>';
  const [contact, deals, orders, tasks, comms] = await Promise.all([
    Api.contacts.get(id).catch(() => null),
    Api.deals.list(),
    Api.orders.list(),
    Api.tasks.list(),
    Api.communications.list(),
  ]);
  if (!contact) {
    container.innerHTML = '<div class="empty-state">Contact not found. <a href="#/contacts">Back to contacts</a></div>';
    return;
  }
  const myDeals = deals.filter((d) => d.contact_id === id);
  const myOrders = orders.filter((o) => o.contact_id === id);
  const myTasks = tasks.filter((t) => t.contact_id === id);
  const myComms = comms.filter((c) => c.contact_id === id).sort((a, b) => new Date(b.occurred_at || b.created_at) - new Date(a.occurred_at || a.created_at));

  container.innerHTML = '';
  container.appendChild(UI.h('div', { class: 'page-header' }, [
    UI.h('div', {}, [
      UI.h('h1', {}, contactLabel(contact)),
      UI.h('div', { class: 'sub' }, `${contact.kind.replace(/_/g, ' ')} · ${contact.email || 'no email'} · ${contact.phone || 'no phone'}`),
    ]),
    UI.h('div', {}, [
      UI.h('a', { href: '#/contacts', class: 'btn small', style: 'margin-right:8px' }, '← All contacts'),
      UI.h('button', { class: 'small', onclick: () => editContact() }, 'Edit contact'),
    ]),
  ]));

  const grid = UI.h('div', { class: 'detail-grid' });

  const left = UI.h('div');
  const infoCard = UI.h('div', { class: 'card' }, [
    UI.h('h3', { class: 'mt-0' }, 'Overview'),
    UI.h('div', { html: `Status: ${UI.badge(contact.status)}` }),
  ]);
  const addrLine = UI.h('div', { class: 'muted', style: 'margin-top:8px' }, contact.address || 'No address on file');
  infoCard.appendChild(addrLine);
  if (contact.tags) {
    infoCard.appendChild(UI.h('div', { style: 'margin-top:8px', html: contact.tags.split(',').filter(Boolean).map((t) => `<span class="badge">${UI.escapeHtml(t.trim())}</span>`).join(' ') }));
  }
  if (contact.notes) {
    infoCard.appendChild(UI.h('hr', { class: 'sep' }));
    infoCard.appendChild(UI.h('div', { class: 'muted' }, contact.notes));
  }
  left.appendChild(infoCard);
  left.appendChild(UI.h('div', { style: 'height:14px' }));

  const dealsCard = UI.h('div', { class: 'card' }, [UI.h('h3', { class: 'mt-0' }, `Deals (${myDeals.length})`)]);
  if (myDeals.length) {
    for (const d of myDeals) dealsCard.appendChild(UI.h('div', { class: 'timeline-item' }, [
      UI.h('div', {}, `${d.title} — ${UI.fmtMoney(d.value)}`),
      UI.h('div', { class: 'when', html: UI.badge(d.stage) }),
    ]));
  } else {
    dealsCard.appendChild(UI.h('div', { class: 'muted' }, 'No deals yet.'));
  }
  left.appendChild(dealsCard);
  left.appendChild(UI.h('div', { style: 'height:14px' }));

  const ordersCard = UI.h('div', { class: 'card' }, [UI.h('h3', { class: 'mt-0' }, `Orders (${myOrders.length})`)]);
  if (myOrders.length) {
    for (const o of myOrders) ordersCard.appendChild(UI.h('div', { class: 'timeline-item' }, [
      UI.h('div', {}, `${o.order_number || o.id.slice(0, 8)} — ${UI.fmtMoney(o.total)}`),
      UI.h('div', { class: 'when', html: `${UI.badge(o.status)} ${UI.badge(o.payment_status)} · ${UI.fmtDate(o.order_date)}` }),
    ]));
  } else {
    ordersCard.appendChild(UI.h('div', { class: 'muted' }, 'No orders yet.'));
  }
  left.appendChild(ordersCard);

  const right = UI.h('div');

  const tasksCard = UI.h('div', { class: 'card' }, [
    UI.h('div', { class: 'page-header', style: 'margin-bottom:10px' }, [
      UI.h('h3', { class: 'mt-0' }, `Open tasks (${myTasks.filter((t) => t.status !== 'done').length})`),
      UI.h('button', { class: 'small', onclick: () => quickAddTask() }, '+ Task'),
    ]),
  ]);
  if (myTasks.length) {
    for (const t of myTasks) tasksCard.appendChild(UI.h('div', { class: 'timeline-item' }, [
      UI.h('div', {}, t.title),
      UI.h('div', { class: 'when', html: `${UI.badge(t.status)} · due ${UI.fmtDate(t.due_date)}` }),
    ]));
  } else {
    tasksCard.appendChild(UI.h('div', { class: 'muted' }, 'No tasks for this contact.'));
  }
  right.appendChild(tasksCard);
  right.appendChild(UI.h('div', { style: 'height:14px' }));

  const commsCard = UI.h('div', { class: 'card' }, [
    UI.h('div', { class: 'page-header', style: 'margin-bottom:10px' }, [
      UI.h('h3', { class: 'mt-0' }, `Communication timeline (${myComms.length})`),
      UI.h('button', { class: 'small', onclick: () => quickAddComm() }, '+ Log communication'),
    ]),
  ]);
  if (myComms.length) {
    for (const c of myComms) commsCard.appendChild(UI.h('div', { class: 'timeline-item' }, [
      UI.h('div', { html: `${UI.badge(c.type)} ${c.subject ? '— ' + UI.escapeHtml(c.subject) : ''}` }),
      UI.h('div', { class: 'muted', style: 'margin:4px 0' }, c.body || ''),
      UI.h('div', { class: 'when' }, UI.fmtDate(c.occurred_at || c.created_at)),
    ]));
  } else {
    commsCard.appendChild(UI.h('div', { class: 'muted' }, 'No communications logged yet.'));
  }
  right.appendChild(commsCard);

  grid.appendChild(left);
  grid.appendChild(right);
  container.appendChild(grid);

  function editContact() {
    const fields = Config.contacts.fields;
    const body = UI.renderFormFields(fields, contact);
    UI.openModal({
      title: 'Edit contact',
      bodyEl: body,
      submitLabel: 'Save changes',
      onSubmit: async (formData) => {
        await Api.contacts.update(contact.id, UI.formToObject(fields, formData));
        UI.toast('Contact updated');
        UI.closeModal();
        renderContactDetail(container, id);
      },
    });
  }

  function quickAddTask() {
    const fields = Config.tasks.fields.filter((f) => f.key !== 'contact_id');
    const body = UI.renderFormFields(fields, {});
    UI.openModal({
      title: `New task for ${contactLabel(contact)}`,
      bodyEl: body,
      submitLabel: 'Add task',
      onSubmit: async (formData) => {
        const payload = UI.formToObject(fields, formData);
        payload.contact_id = id;
        await Api.tasks.create(payload);
        UI.toast('Task added');
        UI.closeModal();
        renderContactDetail(container, id);
      },
    });
  }

  function quickAddComm() {
    const fields = Config.communications.fields.filter((f) => f.key !== 'contact_id');
    const body = UI.renderFormFields(fields, { occurred_at: new Date().toISOString().slice(0, 16) });
    UI.openModal({
      title: `Log communication with ${contactLabel(contact)}`,
      bodyEl: body,
      submitLabel: 'Save',
      onSubmit: async (formData) => {
        const payload = UI.formToObject(fields, formData);
        payload.contact_id = id;
        await Api.communications.create(payload);
        UI.toast('Communication logged');
        UI.closeModal();
        renderContactDetail(container, id);
      },
    });
  }
}
