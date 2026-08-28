async function renderGenericPage(container, cfg) {
  const api = cfg.api();
  let rows = [];
  let search = '';
  let activeFilters = {};

  container.innerHTML = '';
  const header = UI.h('div', { class: 'page-header' }, [
    UI.h('div', {}, [
      UI.h('h1', {}, cfg.title),
      UI.h('div', { class: 'sub' }, cfg.subtitle || ''),
    ]),
    UI.h('button', { class: 'primary', onclick: () => openForm() }, cfg.addLabel || '+ Add'),
  ]);
  container.appendChild(header);

  const toolbar = UI.h('div', { class: 'table-toolbar' });
  const searchInput = UI.h('input', { type: 'search', placeholder: 'Search…' });
  searchInput.addEventListener('input', () => { search = searchInput.value.toLowerCase(); renderTable(); });
  toolbar.appendChild(searchInput);

  if (cfg.filters) {
    for (const f of cfg.filters) {
      const sel = UI.h('select', {});
      sel.appendChild(UI.h('option', { value: '' }, `All ${f.label.toLowerCase()}`));
      for (const opt of f.options) sel.appendChild(UI.h('option', { value: opt }, opt.replace(/_/g, ' ')));
      sel.addEventListener('change', () => { activeFilters[f.key] = sel.value; renderTable(); });
      toolbar.appendChild(sel);
    }
  }
  toolbar.appendChild(UI.h('div', { class: 'spacer' }));
  const countLabel = UI.h('span', { class: 'muted' }, '');
  toolbar.appendChild(countLabel);
  container.appendChild(toolbar);

  const tableWrap = UI.h('div', { class: 'card table-wrap' });
  container.appendChild(tableWrap);

  async function load() {
    rows = await api.list();
    renderTable();
  }

  function matches(row) {
    if (search) {
      const hay = (cfg.searchKeys || []).map((k) => String(row[k] || '')).join(' ').toLowerCase();
      if (!hay.includes(search)) return false;
    }
    for (const [key, val] of Object.entries(activeFilters)) {
      if (val && row[key] !== val) return false;
    }
    return true;
  }

  function renderTable() {
    const filtered = rows.filter(matches);
    countLabel.textContent = `${filtered.length} of ${rows.length}`;
    tableWrap.innerHTML = '';
    if (!filtered.length) {
      tableWrap.appendChild(UI.h('div', { class: 'empty-state' }, rows.length ? 'No records match your filters.' : `No ${cfg.entityLabel}s yet — add your first one.`));
      return;
    }
    const table = UI.h('table');
    const thead = UI.h('thead', {}, UI.h('tr', {}, [...cfg.columns.map((c) => UI.h('th', {}, c.label)), UI.h('th', {}, '')]));
    table.appendChild(thead);
    const tbody = UI.h('tbody');
    for (const row of filtered) {
      const tr = UI.h('tr', { class: cfg.rowRoute ? 'clickable' : '' });
      if (cfg.rowRoute) tr.addEventListener('click', (e) => { if (e.target.closest('.row-actions')) return; location.hash = cfg.rowRoute(row); });
      for (const col of cfg.columns) {
        tr.appendChild(UI.h('td', { html: col.render(row) }));
      }
      const actions = UI.h('td', { class: 'row-actions' });
      const editBtn = UI.h('button', { class: 'small ghost', onclick: (e) => { e.stopPropagation(); openForm(row); } }, 'Edit');
      const delBtn = UI.h('button', { class: 'small danger', onclick: async (e) => {
        e.stopPropagation();
        if (!UI.confirmDelete(cfg.entityLabel)) return;
        await api.remove(row.id);
        UI.toast(`${cfg.entityLabel} deleted`);
        load();
      } }, 'Delete');
      actions.appendChild(editBtn);
      actions.appendChild(delBtn);
      tr.appendChild(actions);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
  }

  async function resolveOptions(fields) {
    const resolved = [];
    for (const f of fields) {
      if (f.optionsAsync) {
        try {
          f.options = await f.optionsAsync();
        } catch (e) { f.options = f.options || []; }
      }
      resolved.push(f);
    }
    return resolved;
  }

  async function openForm(existing) {
    const fields = await resolveOptions(cfg.fields);
    const body = UI.renderFormFields(fields, existing || {});
    UI.openModal({
      title: existing ? `Edit ${cfg.entityLabel}` : `New ${cfg.entityLabel}`,
      bodyEl: body,
      submitLabel: existing ? 'Save changes' : 'Create',
      onSubmit: async (formData) => {
        const payload = UI.formToObject(fields, formData);
        if (existing) {
          await api.update(existing.id, payload);
          UI.toast(`${cfg.entityLabel} updated`);
        } else {
          await api.create(payload);
          UI.toast(`${cfg.entityLabel} created`);
        }
        UI.closeModal();
        load();
      },
    });
  }

  load();
}
