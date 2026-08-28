async function renderTeam(container) {
  container.innerHTML = '<div class="empty-state">Loading team…</div>';
  const isAdmin = window.CurrentUser && window.CurrentUser.role === 'admin';
  const rows = await Api.users.list();
  container.innerHTML = '';

  container.appendChild(UI.h('div', { class: 'page-header' }, [
    UI.h('div', {}, [
      UI.h('h1', {}, 'Team'),
      UI.h('div', { class: 'sub' }, 'Everyone with a login to this CRM.' + (isAdmin ? '' : ' Only admins can add, edit or reset passwords.')),
    ]),
    isAdmin ? UI.h('button', { class: 'primary', onclick: () => openCreateForm() }, '+ Add team member') : null,
  ]));

  const tableWrap = UI.h('div', { class: 'card table-wrap' });
  container.appendChild(tableWrap);

  function renderTable() {
    tableWrap.innerHTML = '';
    if (!rows.length) {
      tableWrap.appendChild(UI.h('div', { class: 'empty-state' }, 'No team members yet.'));
      return;
    }
    const table = UI.h('table');
    table.innerHTML = `<thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Last login</th><th></th></tr></thead>`;
    const tbody = UI.h('tbody');
    for (const u of rows) {
      const tr = UI.h('tr');
      tr.appendChild(UI.h('td', { html: `<strong>${UI.escapeHtml(u.name)}</strong>${u.must_change_password ? ' <span class="badge warn">must change password</span>' : ''}` }));
      tr.appendChild(UI.h('td', {}, u.email || '—'));
      tr.appendChild(UI.h('td', { html: UI.badge(u.role) }));
      tr.appendChild(UI.h('td', { html: u.active ? UI.badge('active') : UI.badge('inactive') }));
      tr.appendChild(UI.h('td', {}, u.last_login_at ? UI.fmtDate(u.last_login_at) : 'never'));
      const actions = UI.h('td', { class: 'row-actions' });
      if (isAdmin) {
        actions.appendChild(UI.h('button', { class: 'small ghost', onclick: () => openEditForm(u) }, 'Edit'));
        actions.appendChild(UI.h('button', { class: 'small ghost', onclick: () => resetPassword(u) }, 'Reset password'));
        if (window.CurrentUser.id !== u.id) {
          actions.appendChild(UI.h('button', { class: 'small danger', onclick: () => deleteUser(u) }, 'Delete'));
        }
      } else if (window.CurrentUser && window.CurrentUser.id === u.id) {
        actions.appendChild(UI.h('span', { class: 'muted' }, 'you'));
      }
      tr.appendChild(actions);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
  }
  renderTable();

  async function refresh() {
    const fresh = await Api.users.list();
    rows.length = 0;
    rows.push(...fresh);
    renderTable();
  }

  function showTempPasswordModal(name, tempPassword) {
    const body = UI.h('div', {}, [
      UI.h('p', {}, `A temporary password was generated for ${name}. Share it with them securely — it will not be shown again.`),
      UI.h('div', { class: 'field' }, [
        UI.h('label', {}, 'Temporary password'),
        UI.h('input', { type: 'text', readonly: 'readonly', value: tempPassword, onclick: (e) => e.target.select() }),
      ]),
      UI.h('p', { class: 'muted' }, "They'll be required to set their own password on first login."),
    ]);
    UI.openModal({ title: 'Temporary password', bodyEl: body, submitLabel: 'Done', onSubmit: async () => UI.closeModal() });
  }

  function openCreateForm() {
    const fields = [
      { key: 'name', label: 'Name', required: true },
      { key: 'email', label: 'Email', type: 'email', required: true },
      { key: 'role', label: 'Role', type: 'select', options: [
        { value: 'admin', label: 'Admin' }, { value: 'sales', label: 'Sales' }, { value: 'fulfillment', label: 'Fulfillment' },
      ], default: 'sales' },
    ];
    const body = UI.renderFormFields(fields, {});
    UI.openModal({
      title: 'New team member', bodyEl: body, submitLabel: 'Create',
      onSubmit: async (formData) => {
        const payload = UI.formToObject(fields, formData);
        const result = await Api.users.create(payload);
        UI.closeModal();
        await refresh();
        showTempPasswordModal(result.user.name, result.tempPassword);
      },
    });
  }

  function openEditForm(user) {
    const fields = [
      { key: 'name', label: 'Name', required: true },
      { key: 'email', label: 'Email', type: 'email', required: true },
      { key: 'role', label: 'Role', type: 'select', options: [
        { value: 'admin', label: 'Admin' }, { value: 'sales', label: 'Sales' }, { value: 'fulfillment', label: 'Fulfillment' },
      ] },
      { key: 'active', label: 'Active (can sign in)', type: 'checkbox' },
    ];
    const body = UI.renderFormFields(fields, user);
    UI.openModal({
      title: `Edit ${user.name}`, bodyEl: body, submitLabel: 'Save changes',
      onSubmit: async (formData) => {
        await Api.users.update(user.id, UI.formToObject(fields, formData));
        UI.toast('Team member updated');
        UI.closeModal();
        refresh();
      },
    });
  }

  async function resetPassword(user) {
    if (!confirm(`Reset the password for ${user.name}? Their current password will stop working immediately.`)) return;
    const res = await fetch(`/api/users/${user.id}/reset-password`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return UI.toast(data.error || 'Could not reset password', 'error');
    refresh();
    showTempPasswordModal(user.name, data.tempPassword);
  }

  async function deleteUser(user) {
    if (!UI.confirmDelete(`${user.name}'s account`)) return;
    await Api.users.remove(user.id);
    UI.toast('Team member removed');
    refresh();
  }
}
