// Field configs and list-column definitions for every generic CRUD page.
// optionsAsync fields are resolved right before a modal opens (see genericPage.js).

const contactLabel = (c) => c.company_name ? `${c.company_name}${c.first_name ? ' — ' + c.first_name + ' ' + (c.last_name || '') : ''}` : `${c.first_name || ''} ${c.last_name || ''}`.trim();

async function contactOptions() {
  const rows = await Api.contacts.list();
  return rows.map((c) => ({ value: c.id, label: contactLabel(c) }));
}
async function productOptions() {
  const rows = await Api.products.list();
  return rows.map((p) => ({ value: p.id, label: `${p.name} (${UI.fmtMoney(p.unit_price)})` }));
}
async function supplierOptions() {
  const rows = await Api.suppliers.list();
  return rows.map((s) => ({ value: s.id, label: s.name }));
}
async function batchOptions(productId) {
  const rows = await Api.batches.list();
  return rows.filter((b) => !productId || b.product_id === productId).map((b) => ({ value: b.id, label: `${b.lot_number} (${b.quantity} on hand)` }));
}
async function orderOptions() {
  const rows = await Api.orders.list();
  return rows.map((o) => ({ value: o.id, label: `${o.order_number || o.id.slice(0, 8)} — ${o.contact_name || 'no contact'}` }));
}
async function invoiceOptions() {
  const rows = await Api.invoices.list();
  return rows.map((i) => ({ value: i.id, label: `${i.invoice_number || i.id.slice(0, 8)} — ${UI.fmtMoney(i.amount)}` }));
}

const Config = {
  contacts: {
    title: 'Contacts', subtitle: 'Leads, customers, wholesale accounts and distributors.',
    api: () => Api.contacts, addLabel: '+ Add contact', entityLabel: 'contact',
    searchKeys: ['company_name', 'first_name', 'last_name', 'email', 'phone', 'tags'],
    filters: [{ key: 'kind', label: 'Type', options: ['lead', 'customer', 'wholesale', 'distributor', 'vendor_contact'] }],
    fields: [
      { key: 'kind', label: 'Type', type: 'select', options: [
        { value: 'lead', label: 'Lead' }, { value: 'customer', label: 'Customer' },
        { value: 'wholesale', label: 'Wholesale' }, { value: 'distributor', label: 'Distributor' },
        { value: 'vendor_contact', label: 'Vendor contact' },
      ], default: 'lead' },
      { key: 'company_name', label: 'Company (optional)' },
      { key: 'first_name', label: 'First name' },
      { key: 'last_name', label: 'Last name' },
      { key: 'email', label: 'Email', type: 'email' },
      { key: 'phone', label: 'Phone' },
      { key: 'address', label: 'Address' },
      { key: 'source', label: 'Source (referral, website, IG, forum...)' },
      { key: 'status', label: 'Status', type: 'select', options: [
        { value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }, { value: 'do_not_contact', label: 'Do not contact' },
      ], default: 'active' },
      { key: 'tags', label: 'Tags (comma separated)' },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    columns: [
      { label: 'Name', render: (r) => `<strong>${UI.escapeHtml(contactLabel(r))}</strong>` },
      { label: 'Type', render: (r) => UI.badge(r.kind) },
      { label: 'Email', render: (r) => UI.escapeHtml(r.email || '—') },
      { label: 'Phone', render: (r) => UI.escapeHtml(r.phone || '—') },
      { label: 'Status', render: (r) => UI.badge(r.status) },
      { label: 'Tags', render: (r) => (r.tags || '').split(',').filter(Boolean).map((t) => `<span class="badge">${UI.escapeHtml(t.trim())}</span>`).join(' ') || '—' },
    ],
    rowRoute: (r) => `#/contacts/${r.id}`,
  },

  suppliers: {
    title: 'Suppliers', subtitle: 'Vendors you source peptides and raw materials from.',
    api: () => Api.suppliers, addLabel: '+ Add supplier', entityLabel: 'supplier',
    searchKeys: ['name', 'contact_name', 'email', 'country'],
    fields: [
      { key: 'name', label: 'Supplier name', required: true },
      { key: 'contact_name', label: 'Contact person' },
      { key: 'email', label: 'Email', type: 'email' },
      { key: 'phone', label: 'Phone' },
      { key: 'address', label: 'Address' },
      { key: 'country', label: 'Country' },
      { key: 'rating', label: 'Rating (1-5)', type: 'number', default: 3 },
      { key: 'lead_time_days', label: 'Typical lead time (days)', type: 'number' },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    columns: [
      { label: 'Name', render: (r) => `<strong>${UI.escapeHtml(r.name)}</strong>` },
      { label: 'Contact', render: (r) => UI.escapeHtml(r.contact_name || '—') },
      { label: 'Country', render: (r) => UI.escapeHtml(r.country || '—') },
      { label: 'Rating', render: (r) => '★'.repeat(r.rating || 0) + '☆'.repeat(5 - (r.rating || 0)) },
      { label: 'Lead time', render: (r) => (r.lead_time_days ? `${r.lead_time_days}d` : '—') },
    ],
  },

  products: {
    title: 'Products', subtitle: 'Peptide catalog — pricing, dosage and RUO status.',
    api: () => Api.products, addLabel: '+ Add product', entityLabel: 'product',
    searchKeys: ['name', 'sku', 'category'],
    fields: [
      { key: 'name', label: 'Name', required: true },
      { key: 'sku', label: 'SKU' },
      { key: 'category', label: 'Category (GLP-1, GHS, Healing...)' },
      { key: 'form', label: 'Form (lyophilized powder, liquid...)' },
      { key: 'dosage_mg', label: 'Dosage (mg)', type: 'number' },
      { key: 'unit', label: 'Unit (vial, ml, box)', default: 'vial' },
      { key: 'unit_price', label: 'Sale price ($)', type: 'number', default: 0 },
      { key: 'cost_price', label: 'Cost price ($)', type: 'number', default: 0 },
      { key: 'reorder_threshold', label: 'Reorder threshold (units)', type: 'number', default: 10 },
      { key: 'ruo_only', label: 'Research Use Only', type: 'checkbox', default: true },
      { key: 'active', label: 'Active / sellable', type: 'checkbox', default: true },
      { key: 'coa_url', label: 'Default COA link' },
      { key: 'description', label: 'Description', type: 'textarea' },
    ],
    columns: [
      { label: 'Product', render: (r) => `<strong>${UI.escapeHtml(r.name)}</strong><div class="muted">${UI.escapeHtml(r.sku || '')}</div>` },
      { label: 'Category', render: (r) => UI.escapeHtml(r.category || '—') },
      { label: 'Dosage', render: (r) => (r.dosage_mg ? `${r.dosage_mg}mg / ${UI.escapeHtml(r.unit || '')}` : '—') },
      { label: 'Price', render: (r) => UI.fmtMoney(r.unit_price) },
      { label: 'Cost', render: (r) => UI.fmtMoney(r.cost_price) },
      { label: 'RUO', render: (r) => (r.ruo_only ? UI.badge('valid') : '—') },
      { label: 'Status', render: (r) => (r.active ? UI.badge('active') : UI.badge('inactive')) },
    ],
  },

  batches: {
    title: 'Inventory Batches', subtitle: 'Lot-level stock — quantities, expiration and cold-chain storage.',
    api: () => Api.batches, addLabel: '+ Log batch', entityLabel: 'batch',
    searchKeys: ['lot_number', 'product_name', 'supplier_name', 'storage_location'],
    filters: [{ key: 'status', label: 'Status', options: ['in_stock', 'quarantined', 'recalled', 'depleted'] }],
    fields: [
      { key: 'product_id', label: 'Product', type: 'select', options: [], optionsAsync: productOptions, required: true },
      { key: 'supplier_id', label: 'Supplier', type: 'select', options: [{ value: '', label: '—' }], optionsAsync: async () => [{ value: '', label: '—' }, ...(await supplierOptions())] },
      { key: 'lot_number', label: 'Lot / batch number', required: true },
      { key: 'quantity', label: 'Quantity on hand', type: 'number', default: 0 },
      { key: 'cost_per_unit', label: 'Cost per unit ($)', type: 'number', default: 0 },
      { key: 'received_date', label: 'Received date', type: 'date' },
      { key: 'expiration_date', label: 'Expiration date', type: 'date' },
      { key: 'storage_location', label: 'Storage location' },
      { key: 'storage_temp', label: 'Storage temp (-20C, 2-8C, room temp)' },
      { key: 'coa_file', label: 'COA link' },
      { key: 'status', label: 'Status', type: 'select', options: [
        { value: 'in_stock', label: 'In stock' }, { value: 'quarantined', label: 'Quarantined' },
        { value: 'recalled', label: 'Recalled' }, { value: 'depleted', label: 'Depleted' },
      ], default: 'in_stock' },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    columns: [
      { label: 'Product / Lot', render: (r) => `<strong>${UI.escapeHtml(r.product_name || '—')}</strong><div class="muted">Lot ${UI.escapeHtml(r.lot_number || '—')}</div>` },
      { label: 'Supplier', render: (r) => UI.escapeHtml(r.supplier_name || '—') },
      { label: 'Qty', render: (r) => r.quantity },
      { label: 'Storage', render: (r) => `${UI.escapeHtml(r.storage_location || '—')}<div class="muted">${UI.escapeHtml(r.storage_temp || '')}</div>` },
      { label: 'Expires', render: (r) => {
        const days = UI.daysUntil(r.expiration_date);
        const tone = days === null ? '' : days < 0 ? 'bad' : days <= 30 ? 'warn' : 'good';
        return `${UI.fmtDate(r.expiration_date)}${tone ? ` <span class="badge ${tone}">${days < 0 ? 'expired' : days + 'd left'}</span>` : ''}`;
      } },
      { label: 'Status', render: (r) => UI.badge(r.status) },
    ],
  },

  invoices: {
    title: 'Invoices', subtitle: 'Billing documents tied to orders.',
    api: () => Api.invoices, addLabel: '+ Add invoice', entityLabel: 'invoice',
    searchKeys: ['invoice_number', 'contact_name'],
    filters: [{ key: 'status', label: 'Status', options: ['draft', 'sent', 'paid', 'overdue', 'void'] }],
    fields: [
      { key: 'invoice_number', label: 'Invoice number' },
      { key: 'contact_id', label: 'Contact', type: 'select', options: [], optionsAsync: contactOptions, required: true },
      { key: 'order_id', label: 'Related order', type: 'select', options: [{ value: '', label: '—' }], optionsAsync: async () => [{ value: '', label: '—' }, ...(await orderOptions())] },
      { key: 'issue_date', label: 'Issue date', type: 'date' },
      { key: 'due_date', label: 'Due date', type: 'date' },
      { key: 'amount', label: 'Amount ($)', type: 'number', required: true },
      { key: 'status', label: 'Status', type: 'select', options: [
        { value: 'draft', label: 'Draft' }, { value: 'sent', label: 'Sent' }, { value: 'paid', label: 'Paid' },
        { value: 'overdue', label: 'Overdue' }, { value: 'void', label: 'Void' },
      ], default: 'draft' },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    columns: [
      { label: 'Invoice', render: (r) => `<strong>${UI.escapeHtml(r.invoice_number || r.id.slice(0, 8))}</strong>` },
      { label: 'Contact', render: (r) => UI.escapeHtml(r.contact_name || '—') },
      { label: 'Issued', render: (r) => UI.fmtDate(r.issue_date) },
      { label: 'Due', render: (r) => UI.fmtDate(r.due_date) },
      { label: 'Amount', render: (r) => UI.fmtMoney(r.amount) },
      { label: 'Status', render: (r) => UI.badge(r.status) },
    ],
  },

  payments: {
    title: 'Payments', subtitle: 'Payments received against invoices and orders.',
    api: () => Api.payments, addLabel: '+ Log payment', entityLabel: 'payment',
    searchKeys: ['contact_name', 'method', 'reference'],
    fields: [
      { key: 'contact_id', label: 'Contact', type: 'select', options: [], optionsAsync: contactOptions, required: true },
      { key: 'invoice_id', label: 'Invoice', type: 'select', options: [{ value: '', label: '—' }], optionsAsync: async () => [{ value: '', label: '—' }, ...(await invoiceOptions())] },
      { key: 'order_id', label: 'Order', type: 'select', options: [{ value: '', label: '—' }], optionsAsync: async () => [{ value: '', label: '—' }, ...(await orderOptions())] },
      { key: 'amount', label: 'Amount ($)', type: 'number', required: true },
      { key: 'method', label: 'Method (crypto, zelle, wire, card, cash)' },
      { key: 'reference', label: 'Reference / tx id' },
      { key: 'paid_date', label: 'Paid date', type: 'date' },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    columns: [
      { label: 'Contact', render: (r) => UI.escapeHtml(r.contact_name || '—') },
      { label: 'Amount', render: (r) => UI.fmtMoney(r.amount) },
      { label: 'Method', render: (r) => UI.escapeHtml(r.method || '—') },
      { label: 'Reference', render: (r) => UI.escapeHtml(r.reference || '—') },
      { label: 'Paid', render: (r) => UI.fmtDate(r.paid_date) },
    ],
  },

  tasks: {
    title: 'Tasks', subtitle: 'Follow-ups, reorders and reminders across the business.',
    api: () => Api.tasks, addLabel: '+ Add task', entityLabel: 'task',
    searchKeys: ['title', 'description', 'contact_name', 'assigned_to'],
    filters: [{ key: 'status', label: 'Status', options: ['open', 'in_progress', 'done', 'cancelled'] }],
    fields: [
      { key: 'title', label: 'Title', required: true },
      { key: 'description', label: 'Description', type: 'textarea' },
      { key: 'due_date', label: 'Due date', type: 'date' },
      { key: 'priority', label: 'Priority', type: 'select', options: [
        { value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' },
      ], default: 'medium' },
      { key: 'status', label: 'Status', type: 'select', options: [
        { value: 'open', label: 'Open' }, { value: 'in_progress', label: 'In progress' },
        { value: 'done', label: 'Done' }, { value: 'cancelled', label: 'Cancelled' },
      ], default: 'open' },
      { key: 'contact_id', label: 'Related contact', type: 'select', options: [{ value: '', label: '—' }], optionsAsync: async () => [{ value: '', label: '—' }, ...(await contactOptions())] },
      { key: 'related_type', label: 'Related to (contact, deal, order, product, purchase_order)' },
      { key: 'assigned_to', label: 'Assigned to' },
    ],
    columns: [
      { label: 'Task', render: (r) => `<strong>${UI.escapeHtml(r.title)}</strong>${r.description ? `<div class="muted">${UI.escapeHtml(r.description)}</div>` : ''}` },
      { label: 'Contact', render: (r) => UI.escapeHtml(r.contact_name || '—') },
      { label: 'Due', render: (r) => {
        const days = UI.daysUntil(r.due_date);
        const overdue = days !== null && days < 0 && r.status !== 'done';
        return `${UI.fmtDate(r.due_date)}${overdue ? ' <span class="badge bad">overdue</span>' : ''}`;
      } },
      { label: 'Priority', render: (r) => UI.badge(r.priority) },
      { label: 'Assigned', render: (r) => UI.escapeHtml(r.assigned_to || '—') },
      { label: 'Status', render: (r) => UI.badge(r.status) },
    ],
  },

  communications: {
    title: 'Communications', subtitle: 'Calls, emails and notes logged against contacts.',
    api: () => Api.communications, addLabel: '+ Log communication', entityLabel: 'communication',
    searchKeys: ['subject', 'body', 'contact_name', 'type'],
    fields: [
      { key: 'contact_id', label: 'Contact', type: 'select', options: [], optionsAsync: contactOptions, required: true },
      { key: 'type', label: 'Type', type: 'select', options: [
        { value: 'call', label: 'Call' }, { value: 'email', label: 'Email' }, { value: 'meeting', label: 'Meeting' },
        { value: 'note', label: 'Note' }, { value: 'sms', label: 'SMS' },
      ], default: 'note' },
      { key: 'direction', label: 'Direction', type: 'select', options: [
        { value: 'outbound', label: 'Outbound' }, { value: 'inbound', label: 'Inbound' },
      ], default: 'outbound' },
      { key: 'subject', label: 'Subject' },
      { key: 'body', label: 'Details', type: 'textarea' },
      { key: 'occurred_at', label: 'Date/time', type: 'datetime-local' },
      { key: 'created_by', label: 'Logged by' },
    ],
    columns: [
      { label: 'Contact', render: (r) => UI.escapeHtml(r.contact_name || '—') },
      { label: 'Type', render: (r) => UI.badge(r.type) },
      { label: 'Subject', render: (r) => `${UI.escapeHtml(r.subject || '—')}<div class="muted">${UI.escapeHtml((r.body || '').slice(0, 80))}</div>` },
      { label: 'Direction', render: (r) => UI.escapeHtml(r.direction || '—') },
      { label: 'When', render: (r) => UI.fmtDate(r.occurred_at) },
      { label: 'By', render: (r) => UI.escapeHtml(r.created_by || '—') },
    ],
  },

  complianceDocs: {
    title: 'Compliance Docs', subtitle: 'COAs, RUO agreements, licenses and other paperwork.',
    api: () => Api.complianceDocs, addLabel: '+ Add document', entityLabel: 'document',
    searchKeys: ['title', 'doc_type', 'related_type'],
    filters: [{ key: 'status', label: 'Status', options: ['valid', 'expiring', 'expired'] }],
    fields: [
      { key: 'doc_type', label: 'Document type', type: 'select', options: [
        { value: 'COA', label: 'COA (Certificate of Analysis)' }, { value: 'RUO_agreement', label: 'RUO agreement' },
        { value: 'license', label: 'License / permit' }, { value: 'MSDS', label: 'MSDS' }, { value: 'import_permit', label: 'Import permit' },
      ], default: 'COA' },
      { key: 'title', label: 'Title', required: true },
      { key: 'related_type', label: 'Related to (product, batch, contact, supplier)' },
      { key: 'related_id', label: 'Related record ID (optional)' },
      { key: 'file_url', label: 'File link' },
      { key: 'issued_date', label: 'Issued date', type: 'date' },
      { key: 'expiration_date', label: 'Expiration date', type: 'date' },
      { key: 'status', label: 'Status', type: 'select', options: [
        { value: 'valid', label: 'Valid' }, { value: 'expiring', label: 'Expiring' }, { value: 'expired', label: 'Expired' },
      ], default: 'valid' },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    columns: [
      { label: 'Document', render: (r) => `<strong>${UI.escapeHtml(r.title || '—')}</strong>` },
      { label: 'Type', render: (r) => UI.badge(r.doc_type) },
      { label: 'Relates to', render: (r) => UI.escapeHtml(r.related_type || '—') },
      { label: 'Issued', render: (r) => UI.fmtDate(r.issued_date) },
      { label: 'Expires', render: (r) => {
        const days = UI.daysUntil(r.expiration_date);
        const tone = days === null ? '' : days < 0 ? 'bad' : days <= 30 ? 'warn' : 'good';
        return `${UI.fmtDate(r.expiration_date)}${tone ? ` <span class="badge ${tone}">${days < 0 ? 'expired' : days + 'd left'}</span>` : ''}`;
      } },
      { label: 'File', render: (r) => (r.file_url ? `<a href="${UI.escapeHtml(r.file_url)}" target="_blank" rel="noopener">view</a>` : '—') },
      { label: 'Status', render: (r) => UI.badge(r.status) },
    ],
  },

  users: {
    title: 'Team', subtitle: 'People on your team who own contacts, tasks and orders.',
    api: () => Api.users, addLabel: '+ Add team member', entityLabel: 'team member',
    searchKeys: ['name', 'email', 'role'],
    fields: [
      { key: 'name', label: 'Name', required: true },
      { key: 'email', label: 'Email', type: 'email' },
      { key: 'role', label: 'Role', type: 'select', options: [
        { value: 'admin', label: 'Admin' }, { value: 'sales', label: 'Sales' }, { value: 'fulfillment', label: 'Fulfillment' },
      ], default: 'sales' },
    ],
    columns: [
      { label: 'Name', render: (r) => `<strong>${UI.escapeHtml(r.name)}</strong>` },
      { label: 'Email', render: (r) => UI.escapeHtml(r.email || '—') },
      { label: 'Role', render: (r) => UI.badge(r.role) },
    ],
  },
};
