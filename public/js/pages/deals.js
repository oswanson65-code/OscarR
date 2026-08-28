const DEAL_STAGES = [
  { key: 'new', label: 'New' },
  { key: 'contacted', label: 'Contacted' },
  { key: 'sample_sent', label: 'Sample Sent' },
  { key: 'negotiating', label: 'Negotiating' },
  { key: 'won', label: 'Won' },
  { key: 'lost', label: 'Lost' },
];

function dealFields() {
  return [
    { key: 'title', label: 'Deal title', required: true },
    { key: 'contact_id', label: 'Contact', type: 'select', options: [], optionsAsync: contactOptions, required: true },
    { key: 'stage', label: 'Stage', type: 'select', options: DEAL_STAGES.map((s) => ({ value: s.key, label: s.label })), default: 'new' },
    { key: 'value', label: 'Deal value ($)', type: 'number', default: 0 },
    { key: 'expected_close_date', label: 'Expected close date', type: 'date' },
    { key: 'notes', label: 'Notes', type: 'textarea' },
  ];
}

async function renderDeals(container) {
  container.innerHTML = '';
  container.appendChild(UI.h('div', { class: 'page-header' }, [
    UI.h('div', {}, [
      UI.h('h1', {}, 'Sales Pipeline'),
      UI.h('div', { class: 'sub' }, 'Wholesale and distributor deals moving through your funnel.'),
    ]),
    UI.h('button', { class: 'primary', onclick: () => openDealForm() }, '+ Add deal'),
  ]));

  const board = UI.h('div', { class: 'kanban' });
  container.appendChild(board);

  async function load() {
    const deals = await Api.deals.list();
    board.innerHTML = '';
    for (const stage of DEAL_STAGES) {
      const stageDeals = deals.filter((d) => d.stage === stage.key);
      const total = stageDeals.reduce((s, d) => s + Number(d.value || 0), 0);
      const col = UI.h('div', { class: 'kanban-col' }, [
        UI.h('h3', {}, [UI.h('span', {}, stage.label), UI.h('span', {}, `${stageDeals.length} · ${UI.fmtMoney(total)}`)]),
      ]);
      for (const deal of stageDeals) {
        const card = UI.h('div', { class: 'kanban-card', onclick: () => openDealForm(deal) }, [
          UI.h('div', { class: 'title' }, deal.title),
          UI.h('div', { class: 'meta' }, deal.contact_name || 'No contact'),
          UI.h('div', { class: 'meta' }, `${UI.fmtMoney(deal.value)}${deal.expected_close_date ? ' · ' + UI.fmtDate(deal.expected_close_date) : ''}`),
        ]);
        col.appendChild(card);
      }
      board.appendChild(col);
    }
  }

  async function openDealForm(existing) {
    const fields = dealFields();
    for (const f of fields) if (f.optionsAsync) f.options = await f.optionsAsync();
    const body = UI.renderFormFields(fields, existing || {});
    UI.openModal({
      title: existing ? 'Edit deal' : 'New deal',
      bodyEl: body,
      submitLabel: existing ? 'Save changes' : 'Create deal',
      onSubmit: async (formData) => {
        const payload = UI.formToObject(fields, formData);
        if (existing) await Api.deals.update(existing.id, payload);
        else await Api.deals.create(payload);
        UI.toast(existing ? 'Deal updated' : 'Deal created');
        UI.closeModal();
        load();
      },
    });
  }

  load();
}
