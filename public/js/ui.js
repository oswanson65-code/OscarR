const UI = (() => {
  function h(tag, attrs = {}, children = []) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined) el.setAttribute(k, v);
    }
    for (const child of [].concat(children)) {
      if (child === null || child === undefined) continue;
      el.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return el;
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtMoney(n) {
    const num = Number(n || 0);
    return '$' + num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtDate(str) {
    if (!str) return '—';
    const d = new Date(str);
    if (isNaN(d.getTime())) return str;
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function daysUntil(str) {
    if (!str) return null;
    const target = new Date(str + 'T00:00:00');
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    return Math.round((target - now) / 86400000);
  }

  const STATUS_TONE = {
    active: 'good', paid: 'good', delivered: 'good', received: 'good', done: 'good', valid: 'good', in_stock: 'good', won: 'good',
    pending: 'warn', partial: 'warn', processing: 'warn', ordered: 'warn', open: 'warn', draft: 'warn', sent: 'warn', expiring: 'warn', quarantined: 'warn',
    unpaid: 'bad', cancelled: 'bad', refunded: 'bad', overdue: 'bad', lost: 'bad', expired: 'bad', recalled: 'bad', void: 'bad',
    shipped: 'info', contacted: 'info', negotiating: 'info', sample_sent: 'info', new: 'info', lead: 'info', in_transit: 'info',
  };

  function badge(text) {
    if (!text) return '<span class="badge">—</span>';
    const tone = STATUS_TONE[text] || '';
    return `<span class="badge ${tone}">${escapeHtml(String(text).replace(/_/g, ' '))}</span>`;
  }

  function toast(message, type = 'info') {
    let container = document.getElementById('toast-container');
    if (!container) {
      container = h('div', { id: 'toast-container', class: 'toast-container' });
      document.body.appendChild(container);
    }
    const t = h('div', { class: `toast ${type === 'error' ? 'error' : ''}` }, message);
    container.appendChild(t);
    setTimeout(() => t.remove(), 4200);
  }

  function closeModal() {
    const overlay = document.getElementById('modal-overlay');
    if (overlay) overlay.remove();
  }

  function openModal({ title, bodyEl, onSubmit, submitLabel = 'Save', wide = false, dismissable = true }) {
    closeModal();
    const overlayAttrs = { id: 'modal-overlay', class: 'modal-overlay' };
    if (dismissable) overlayAttrs.onclick = (e) => { if (e.target.id === 'modal-overlay') closeModal(); };
    const overlay = h('div', overlayAttrs);
    const modal = h('div', { class: 'modal', style: wide ? 'max-width: 820px' : '' });
    const form = h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          await onSubmit(new FormData(form), form);
        } catch (err) {
          toast(err.message || 'Something went wrong', 'error');
        }
      },
    });
    if (dismissable) modal.appendChild(h('span', { class: 'close-x', onclick: closeModal }, '✕'));
    modal.appendChild(h('h2', {}, title));
    form.appendChild(bodyEl);
    const actionButtons = dismissable
      ? [h('button', { type: 'button', class: 'ghost', onclick: closeModal }, 'Cancel'), h('button', { type: 'submit', class: 'primary' }, submitLabel)]
      : [h('button', { type: 'submit', class: 'primary' }, submitLabel)];
    const actions = h('div', { class: 'modal-actions' }, actionButtons);
    form.appendChild(actions);
    modal.appendChild(form);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    const firstInput = form.querySelector('input, select, textarea');
    if (firstInput) firstInput.focus();
    return form;
  }

  /** Renders a <div> of .field blocks from a field config array. `values` pre-fills for edit mode. */
  function renderFormFields(fields, values = {}) {
    const wrap = h('div');
    for (const f of fields) {
      if (f.type === 'hidden') continue;
      const val = values[f.key] !== undefined && values[f.key] !== null ? values[f.key] : (f.default !== undefined ? f.default : '');
      const field = h('div', { class: 'field' });
      field.appendChild(h('label', { for: `f-${f.key}` }, f.label));
      let input;
      if (f.type === 'select') {
        input = h('select', { id: `f-${f.key}`, name: f.key, ...(f.required ? { required: 'required' } : {}) });
        for (const opt of f.options) {
          const optEl = h('option', { value: opt.value }, opt.label);
          if (String(val) === String(opt.value)) optEl.setAttribute('selected', 'selected');
          input.appendChild(optEl);
        }
      } else if (f.type === 'textarea') {
        input = h('textarea', { id: `f-${f.key}`, name: f.key }, String(val));
      } else if (f.type === 'checkbox') {
        field.className = 'field checkbox-field';
        input = h('input', { type: 'checkbox', id: `f-${f.key}`, name: f.key });
        if (val) input.setAttribute('checked', 'checked');
        field.innerHTML = '';
        field.appendChild(input);
        field.appendChild(h('label', { for: `f-${f.key}`, style: 'margin:0' }, f.label));
        wrap.appendChild(field);
        continue;
      } else {
        input = h('input', {
          type: f.type || 'text',
          id: `f-${f.key}`,
          name: f.key,
          step: f.type === 'number' ? (f.step || 'any') : null,
          ...(f.required ? { required: 'required' } : {}),
        });
        input.value = val;
      }
      field.appendChild(input);
      wrap.appendChild(field);
    }
    return wrap;
  }

  function formToObject(fields, formData) {
    const obj = {};
    for (const f of fields) {
      if (f.type === 'checkbox') {
        obj[f.key] = formData.get(f.key) ? 1 : 0;
      } else if (f.type === 'number') {
        const v = formData.get(f.key);
        obj[f.key] = v === '' || v === null ? null : Number(v);
      } else {
        const v = formData.get(f.key);
        obj[f.key] = v === '' ? null : v;
      }
    }
    return obj;
  }

  function confirmDelete(label) {
    return window.confirm(`Delete ${label}? This cannot be undone.`);
  }

  return { h, escapeHtml, fmtMoney, fmtDate, daysUntil, badge, toast, openModal, closeModal, renderFormFields, formToObject, confirmDelete };
})();
