const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const dataDir = path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, 'crm.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'lead',
  company_name TEXT,
  first_name TEXT,
  last_name TEXT,
  email TEXT,
  phone TEXT,
  address TEXT,
  source TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  tags TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deals (
  id TEXT PRIMARY KEY,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'new',
  value REAL DEFAULT 0,
  expected_close_date TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  sku TEXT,
  name TEXT NOT NULL,
  category TEXT,
  form TEXT,
  dosage_mg REAL,
  unit TEXT DEFAULT 'vial',
  unit_price REAL DEFAULT 0,
  cost_price REAL DEFAULT 0,
  ruo_only INTEGER DEFAULT 1,
  reorder_threshold INTEGER DEFAULT 10,
  description TEXT,
  coa_url TEXT,
  active INTEGER DEFAULT 1,
  storefront_visible INTEGER NOT NULL DEFAULT 0,
  slug TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS suppliers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  contact_name TEXT,
  email TEXT,
  phone TEXT,
  address TEXT,
  country TEXT,
  rating INTEGER DEFAULT 3,
  lead_time_days INTEGER,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inventory_batches (
  id TEXT PRIMARY KEY,
  product_id TEXT REFERENCES products(id) ON DELETE CASCADE,
  supplier_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
  lot_number TEXT,
  quantity INTEGER DEFAULT 0,
  cost_per_unit REAL DEFAULT 0,
  received_date TEXT,
  expiration_date TEXT,
  storage_location TEXT,
  storage_temp TEXT,
  coa_file TEXT,
  status TEXT NOT NULL DEFAULT 'in_stock',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id TEXT PRIMARY KEY,
  po_number TEXT,
  supplier_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
  order_date TEXT,
  expected_date TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  shipping_cost REAL DEFAULT 0,
  total REAL DEFAULT 0,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS purchase_order_items (
  id TEXT PRIMARY KEY,
  po_id TEXT REFERENCES purchase_orders(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  quantity INTEGER DEFAULT 0,
  unit_cost REAL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  order_number TEXT,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  order_date TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  payment_status TEXT NOT NULL DEFAULT 'unpaid',
  payment_method TEXT,
  shipping_address TEXT,
  tracking_number TEXT,
  carrier TEXT,
  cold_chain INTEGER DEFAULT 0,
  subtotal REAL DEFAULT 0,
  discount REAL DEFAULT 0,
  shipping_cost REAL DEFAULT 0,
  total REAL DEFAULT 0,
  notes TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  payment_provider TEXT,
  payment_reference TEXT,
  access_token TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  batch_id TEXT REFERENCES inventory_batches(id) ON DELETE SET NULL,
  quantity INTEGER DEFAULT 0,
  unit_price REAL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  invoice_number TEXT,
  order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  issue_date TEXT,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  amount REAL DEFAULT 0,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  invoice_id TEXT REFERENCES invoices(id) ON DELETE SET NULL,
  order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  amount REAL DEFAULT 0,
  method TEXT,
  reference TEXT,
  paid_date TEXT,
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  due_date TEXT,
  priority TEXT DEFAULT 'medium',
  status TEXT NOT NULL DEFAULT 'open',
  related_type TEXT,
  related_id TEXT,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  assigned_to TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS communications (
  id TEXT PRIMARY KEY,
  contact_id TEXT REFERENCES contacts(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'note',
  subject TEXT,
  body TEXT,
  direction TEXT DEFAULT 'outbound',
  occurred_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS compliance_docs (
  id TEXT PRIMARY KEY,
  related_type TEXT,
  related_id TEXT,
  doc_type TEXT NOT NULL DEFAULT 'COA',
  title TEXT,
  file_url TEXT,
  issued_date TEXT,
  expiration_date TEXT,
  status TEXT NOT NULL DEFAULT 'valid',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE,
  role TEXT DEFAULT 'sales',
  password_hash TEXT,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  failed_login_count INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  last_login_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  sid TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS activity_log (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  action TEXT NOT NULL,
  details TEXT,
  created_at TEXT NOT NULL
);

-- Simple key/value store for storefront-facing settings an admin can edit without
-- a redeploy (store name, legal disclaimer text, on/off switch).
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_deals_contact ON deals(contact_id);
CREATE INDEX IF NOT EXISTS idx_batches_product ON inventory_batches(product_id);
CREATE INDEX IF NOT EXISTS idx_orders_contact ON orders(contact_id);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_tasks_contact ON tasks(contact_id);
CREATE INDEX IF NOT EXISTS idx_comms_contact ON communications(contact_id);
CREATE INDEX IF NOT EXISTS idx_orders_payment_reference ON orders(payment_reference);
CREATE INDEX IF NOT EXISTS idx_products_storefront ON products(storefront_visible, active);
`);

// One-off migration: earlier versions created compliance_docs.related_type as NOT NULL,
// but a document isn't always tied to a specific record (e.g. a general business
// license). SQLite can't drop a NOT NULL constraint in place, so rebuild the table.
const relatedTypeCol = db.prepare(`PRAGMA table_info(compliance_docs)`).all().find((c) => c.name === 'related_type');
if (relatedTypeCol && relatedTypeCol.notnull) {
  db.exec(`
    ALTER TABLE compliance_docs RENAME TO compliance_docs_old;
    CREATE TABLE compliance_docs (
      id TEXT PRIMARY KEY,
      related_type TEXT,
      related_id TEXT,
      doc_type TEXT NOT NULL DEFAULT 'COA',
      title TEXT,
      file_url TEXT,
      issued_date TEXT,
      expiration_date TEXT,
      status TEXT NOT NULL DEFAULT 'valid',
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO compliance_docs SELECT * FROM compliance_docs_old;
    DROP TABLE compliance_docs_old;
  `);
}

// Adds any column in `columns` ([name, ddl] pairs) that isn't already on `table`.
// ALTER TABLE ADD COLUMN is safe for these because every column here either
// allows NULL or has a constant default — SQLite can add those without rewriting
// existing rows.
function addColumnsIfMissing(table, columns) {
  const existing = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
  for (const [name, def] of columns) {
    if (!existing.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
  }
}

// One-off migration: add the auth columns to users for databases created before
// login existed.
addColumnsIfMissing('users', [
  ['password_hash', 'TEXT'],
  ['must_change_password', 'INTEGER NOT NULL DEFAULT 0'],
  ['active', 'INTEGER NOT NULL DEFAULT 1'],
  ['failed_login_count', 'INTEGER NOT NULL DEFAULT 0'],
  ['locked_until', 'TEXT'],
  ['last_login_at', 'TEXT'],
]);

// One-off migration: storefront support added after these tables already existed
// in some databases — add the columns the storefront and PayRam integration need.
addColumnsIfMissing('products', [
  ['storefront_visible', 'INTEGER NOT NULL DEFAULT 0'],
  ['slug', 'TEXT'],
]);
addColumnsIfMissing('orders', [
  ['source', "TEXT NOT NULL DEFAULT 'manual'"],
  ['payment_provider', 'TEXT'],
  ['payment_reference', 'TEXT'],
  ['access_token', 'TEXT'],
]);

module.exports = db;
