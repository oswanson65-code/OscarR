// Populates the CRM with realistic demo data so the UI isn't empty on first run.
// Run with: npm run seed  (safe to re-run — it clears existing rows first, including
// login accounts — the printed password below is your way back in afterwards).
const dayjs = require('dayjs');
const db = require('./db');
const { newId, nowISO } = require('./helpers');
const { hashPassword } = require('./auth');

const tables = [
  'activity_log', 'communications', 'compliance_docs', 'payments', 'invoices',
  'order_items', 'orders', 'purchase_order_items', 'purchase_orders',
  'inventory_batches', 'tasks', 'deals', 'products', 'suppliers', 'contacts', 'users',
];
for (const t of tables) db.prepare(`DELETE FROM ${t}`).run();

const ts = nowISO();
const d = (offset) => dayjs().add(offset, 'day').format('YYYY-MM-DD');

function insert(table, cols, rows) {
  const stmt = db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
  const ids = [];
  for (const row of rows) {
    const id = newId();
    ids.push(id);
    stmt.run(id, ...row);
  }
  return ids;
}

// --- users (both get a login so the seeded demo is usable end to end) ---
const DEMO_PASSWORD = process.env.SEED_PASSWORD || 'ChangeMe123!';
const demoPasswordHash = hashPassword(DEMO_PASSWORD);
const [admin, salesRep] = insert('users', ['id', 'name', 'email', 'role', 'password_hash', 'must_change_password', 'active', 'created_at'], [
  ['Oscar Swanson', 'oswanson65@gmail.com', 'admin', demoPasswordHash, 1, 1, ts],
  ['Jamie Reyes', 'jamie@peptideco.example', 'sales', demoPasswordHash, 1, 1, ts],
]);

// --- suppliers ---
const [supA, supB, supC] = insert('suppliers', [
  'id', 'name', 'contact_name', 'email', 'phone', 'address', 'country', 'rating', 'lead_time_days', 'notes', 'created_at', 'updated_at',
], [
  ['Cascade Biolabs', 'Wei Zhang', 'wei@cascadebio.example', '+86 138 0000 1111', 'Nantong, Jiangsu', 'China', 5, 12, 'Primary GMP lyophilization partner. Fast COA turnaround.', ts, ts],
  ['Meridian Peptide Sciences', 'Anna Kowalski', 'anna@meridianpep.example', '+1 555 201 4432', 'San Diego, CA', 'USA', 4, 5, 'Domestic, higher cost but same-week shipping.', ts, ts],
  ['Helix Research Chemicals', 'Tomas Varga', 'tomas@helixrc.example', '+36 20 555 0199', 'Budapest', 'Hungary', 3, 20, 'Backup vendor. Occasional COA delays.', ts, ts],
]);

// --- products ---
// Last two columns: storefront_visible, slug. Only a curated subset is opted into
// the public store — GLP-1 stays wholesale-only in this demo, matching how a real
// business might keep its highest-margin/most-regulated lines off the public site.
const productRows = [
  ['BPC-157', 'BPC-157', 'Healing & Recovery', 'lyophilized powder', 5, 'vial', 45.0, 18.0, 1, 25, '5mg lyophilized vial, research use only.', 'https://example.com/coa/bpc157-lot.pdf', 1, 1, 'bpc-157'],
  ['TB-500', 'TB-500', 'Healing & Recovery', 'lyophilized powder', 5, 'vial', 55.0, 22.0, 1, 20, 'Thymosin Beta-4 fragment, 5mg vial.', 'https://example.com/coa/tb500-lot.pdf', 1, 1, 'tb-500'],
  ['Semaglutide-5', 'Semaglutide', 'GLP-1', 'lyophilized powder', 5, 'vial', 95.0, 40.0, 1, 15, '5mg vial.', 'https://example.com/coa/sema5-lot.pdf', 1, 0, null],
  ['Tirzepatide-10', 'Tirzepatide', 'GLP-1', 'lyophilized powder', 10, 'vial', 140.0, 62.0, 1, 15, '10mg vial.', 'https://example.com/coa/tirz10-lot.pdf', 1, 0, null],
  ['Ipamorelin-5', 'Ipamorelin', 'Growth Hormone Secretagogue', 'lyophilized powder', 5, 'vial', 35.0, 14.0, 1, 30, '5mg vial.', 'https://example.com/coa/ipa5-lot.pdf', 1, 1, 'ipamorelin'],
  ['CJC-1295-NoDAC', 'CJC-1295 (no DAC)', 'Growth Hormone Secretagogue', 'lyophilized powder', 2, 'vial', 38.0, 15.0, 1, 30, '2mg vial.', 'https://example.com/coa/cjc-lot.pdf', 1, 1, 'cjc-1295'],
  ['PT-141', 'PT-141', 'Other', 'lyophilized powder', 10, 'vial', 40.0, 16.0, 1, 20, '10mg vial.', 'https://example.com/coa/pt141-lot.pdf', 1, 0, null],
  ['NAD+-500', 'NAD+', 'Cognitive & Longevity', 'lyophilized powder', 500, 'vial', 65.0, 28.0, 1, 12, '500mg vial.', 'https://example.com/coa/nad-lot.pdf', 1, 1, 'nad-plus'],
  ['Bacteriostatic-Water-30', 'Bacteriostatic Water', 'Ancillary', 'liquid', 0, 'bottle', 8.0, 2.5, 0, 40, '30ml bacteriostatic water for reconstitution.', '', 1, 0, null],
];
const productIds = insert('products', [
  'id', 'sku', 'name', 'category', 'form', 'dosage_mg', 'unit', 'unit_price', 'cost_price', 'ruo_only', 'reorder_threshold', 'description', 'coa_url', 'active', 'storefront_visible', 'slug', 'created_at', 'updated_at',
], productRows.map((r) => [...r, ts, ts]));
const [bpc, tb500, sema, tirz, ipa, cjc, pt141, nad, bacwater] = productIds;

// --- inventory batches ---
insert('inventory_batches', [
  'id', 'product_id', 'supplier_id', 'lot_number', 'quantity', 'cost_per_unit', 'received_date', 'expiration_date',
  'storage_location', 'storage_temp', 'coa_file', 'status', 'notes', 'created_at', 'updated_at',
], [
  [bpc, supA, 'BPC-24091', 120, 18.0, d(-40), d(500), 'Freezer A - Shelf 1', '-20C', 'https://example.com/coa/BPC-24091.pdf', 'in_stock', '', ts, ts],
  [bpc, supA, 'BPC-24102', 8, 18.5, d(-5), d(520), 'Freezer A - Shelf 1', '-20C', 'https://example.com/coa/BPC-24102.pdf', 'in_stock', 'Running low, reorder soon.', ts, ts],
  [tb500, supA, 'TB-24088', 60, 22.0, d(-30), d(45), 'Freezer A - Shelf 2', '-20C', 'https://example.com/coa/TB-24088.pdf', 'in_stock', 'Expiring within 45 days — prioritize for outgoing orders.', ts, ts],
  [sema, supB, 'SEMA-24071', 40, 40.0, d(-60), d(400), 'Freezer B - Shelf 1', '-20C', 'https://example.com/coa/SEMA-24071.pdf', 'in_stock', '', ts, ts],
  [tirz, supB, 'TIRZ-24075', 10, 62.0, d(-20), d(410), 'Freezer B - Shelf 1', '-20C', 'https://example.com/coa/TIRZ-24075.pdf', 'in_stock', 'Below reorder threshold.', ts, ts],
  [ipa, supC, 'IPA-24050', 90, 14.0, d(-70), d(380), 'Freezer A - Shelf 3', '-20C', 'https://example.com/coa/IPA-24050.pdf', 'in_stock', '', ts, ts],
  [cjc, supC, 'CJC-24051', 75, 15.0, d(-70), d(380), 'Freezer A - Shelf 3', '-20C', 'https://example.com/coa/CJC-24051.pdf', 'in_stock', '', ts, ts],
  [pt141, supB, 'PT-24060', 50, 16.0, d(-50), d(300), 'Freezer B - Shelf 2', '-20C', 'https://example.com/coa/PT-24060.pdf', 'in_stock', '', ts, ts],
  [nad, supA, 'NAD-24040', 30, 28.0, d(-80), d(20), 'Freezer A - Shelf 4', '-20C', 'https://example.com/coa/NAD-24040.pdf', 'in_stock', 'Expiring soon.', ts, ts],
  [bacwater, null, 'BACW-24001', 200, 2.5, d(-90), d(700), 'Dry Storage - Bin 3', 'room temp', '', 'in_stock', '', ts, ts],
]);

// --- contacts ---
const contactRows = [
  ['customer', 'Iron Vitality Wellness', 'Marcus', 'Lin', 'marcus@ironvitality.example', '+1 555 402 8891', '4410 Wellness Blvd, Austin, TX', 'referral', 'active', 'clinic,repeat-buyer', 'Buys BPC-157 + TB-500 monthly for injury recovery clients.'],
  ['wholesale', 'PureSpectrum Labs', 'Denise', 'Okafor', 'denise@purespectrum.example', '+1 555 776 2210', '900 Commerce Dr, Denver, CO', 'trade show', 'active', 'wholesale,glp1', 'Wholesale distributor, orders GLP-1 line in bulk quarterly.'],
  ['customer', null, 'Ryan', 'Talbot', 'ryan.talbot@example.com', '+1 555 118 3345', '22 Birchwood Ln, Columbus, OH', 'instagram', 'active', 'individual', 'Longevity/NAD+ enthusiast, orders every 6-8 weeks.'],
  ['lead', 'Summit Performance Clinic', 'Elena', 'Voss', 'elena@summitperformance.example', '+1 555 990 1123', '77 Alpine Way, Boulder, CO', 'website', 'active', 'clinic,warm-lead', 'Requested wholesale pricing sheet for CJC-1295/Ipamorelin blend.'],
  ['distributor', 'NorthPeak Distribution', 'Carlos', 'Mendez', 'carlos@northpeak.example', '+1 555 340 7765', '15 Freight Rd, Salt Lake City, UT', 'referral', 'active', 'distributor,priority', 'Regional distributor covering the mountain west.'],
  ['lead', null, 'Priya', 'Nair', 'priya.nair@example.com', '+1 555 662 9981', '8 Maple Ct, Raleigh, NC', 'forum', 'active', 'individual,cold-lead', 'Asked about PT-141 pricing, has not ordered yet.'],
  ['customer', 'Vantage Recovery Center', 'Blake', 'Simmons', 'blake@vantagerecovery.example', '+1 555 823 4471', '312 Riverside Ave, Nashville, TN', 'trade show', 'inactive', 'clinic,dormant', 'Was a monthly buyer, no orders in 5 months — follow up.'],
];
const contactIds = insert('contacts', [
  'id', 'kind', 'company_name', 'first_name', 'last_name', 'email', 'phone', 'address', 'source', 'status', 'tags', 'notes', 'created_at', 'updated_at',
], contactRows.map((r) => [...r, ts, ts]));
const [ironVitality, pureSpectrum, ryan, summit, northPeak, priya, vantage] = contactIds;

// --- deals ---
insert('deals', ['id', 'contact_id', 'title', 'stage', 'value', 'expected_close_date', 'notes', 'created_at', 'updated_at'], [
  [summit, 'Summit Performance - CJC/Ipamorelin wholesale', 'negotiating', 3200, d(10), 'Waiting on their clinic director to approve first PO.', ts, ts],
  [northPeak, 'NorthPeak Q3 distribution agreement', 'sample_sent', 8500, d(21), 'Sent sample kit of top 5 SKUs, following up next week.', ts, ts],
  [priya, 'Priya Nair - PT-141 starter order', 'contacted', 200, d(14), 'Sent pricing, awaiting response.', ts, ts],
  [pureSpectrum, 'PureSpectrum Q3 GLP-1 restock', 'won', 6400, d(-5), 'Closed — recurring quarterly order.', ts, ts],
  [vantage, 'Vantage re-engagement', 'lost', 0, d(-30), 'Went quiet after switching suppliers.', ts, ts],
]);

// --- orders + items ---
function makeOrder(orderNumber, contactId, status, paymentStatus, offsetDays, items, extra = {}) {
  const orderId = newId();
  const orderTs = dayjs().add(offsetDays, 'day').toISOString();
  const subtotal = items.reduce((s, it) => s + it.qty * it.price, 0);
  const shipping = extra.shipping_cost ?? 15;
  const discount = extra.discount ?? 0;
  const total = subtotal - discount + shipping;
  db.prepare(`
    INSERT INTO orders (id, order_number, contact_id, order_date, status, payment_status, payment_method,
      shipping_address, tracking_number, carrier, cold_chain, subtotal, discount, shipping_cost, total, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    orderId, orderNumber, contactId, dayjs().add(offsetDays, 'day').format('YYYY-MM-DD'), status, paymentStatus,
    extra.payment_method || 'crypto', extra.shipping_address || '', extra.tracking_number || '', extra.carrier || 'FedEx',
    extra.cold_chain ? 1 : 1, subtotal, discount, shipping, total, extra.notes || '', orderTs, orderTs
  );
  for (const it of items) {
    db.prepare(`INSERT INTO order_items (id, order_id, product_id, batch_id, quantity, unit_price) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(newId(), orderId, it.product_id, it.batch_id || null, it.qty, it.price);
  }
  return orderId;
}

const order1 = makeOrder('SO-1001', ironVitality, 'delivered', 'paid', -12, [
  { product_id: bpc, qty: 10, price: 45 },
  { product_id: tb500, qty: 10, price: 55 },
], { tracking_number: '778812349900', notes: 'Recurring monthly clinic order.' });

const order2 = makeOrder('SO-1002', pureSpectrum, 'delivered', 'paid', -6, [
  { product_id: sema, qty: 20, price: 90 },
  { product_id: tirz, qty: 10, price: 135 },
], { tracking_number: '778812350011', discount: 100, notes: 'Wholesale pricing applied.' });

const order3 = makeOrder('SO-1003', ryan, 'shipped', 'paid', -2, [
  { product_id: nad, qty: 2, price: 65 },
], { tracking_number: '778812350099' });

const order4 = makeOrder('SO-1004', northPeak, 'processing', 'partial', -1, [
  { product_id: ipa, qty: 15, price: 35 },
  { product_id: cjc, qty: 15, price: 38 },
], { notes: 'Deposit received, balance due on delivery.' });

const order5 = makeOrder('SO-1005', priya, 'pending', 'unpaid', 0, [
  { product_id: pt141, qty: 3, price: 40 },
]);

// --- invoices + payments ---
function makeInvoice(invNum, orderId, contactId, amount, status, issueOffset, dueOffset) {
  const id = newId();
  db.prepare(`
    INSERT INTO invoices (id, invoice_number, order_id, contact_id, issue_date, due_date, status, amount, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, invNum, orderId, contactId, d(issueOffset), d(dueOffset), status, amount, '', ts, ts);
  return id;
}
const inv1 = makeInvoice('INV-2001', order1, ironVitality, 985, 'paid', -12, -2);
const inv2 = makeInvoice('INV-2002', order2, pureSpectrum, 3065, 'paid', -6, 4);
const inv3 = makeInvoice('INV-2003', order4, northPeak, 1610, 'sent', -1, 13);

insert('payments', ['id', 'invoice_id', 'order_id', 'contact_id', 'amount', 'method', 'reference', 'paid_date', 'notes', 'created_at'], [
  [inv1, order1, ironVitality, 985, 'crypto', 'BTC-tx-88213', d(-11), '', ts],
  [inv2, order2, pureSpectrum, 3065, 'wire', 'WIRE-55621', d(-5), '', ts],
  [inv3, order4, northPeak, 800, 'zelle', 'ZL-99231', d(-1), 'Deposit only, balance outstanding.', ts],
]);

// --- purchase orders (+ line items) ---
const [po1, po2] = insert('purchase_orders', ['id', 'po_number', 'supplier_id', 'order_date', 'expected_date', 'status', 'shipping_cost', 'total', 'notes', 'created_at', 'updated_at'], [
  ['PO-501', supA, d(-15), d(-3), 'received', 60, 2260, 'Restocked BPC-157 and TB-500.', ts, ts],
  ['PO-502', supB, d(-3), d(9), 'ordered', 90, 3170, 'Restocking Semaglutide and Tirzepatide ahead of low stock.', ts, ts],
]);
insert('purchase_order_items', ['id', 'po_id', 'product_id', 'quantity', 'unit_cost'], [
  [po1, bpc, 100, 18],
  [po1, tb500, 20, 22],
  [po2, sema, 30, 40],
  [po2, tirz, 20, 62],
]);

// --- tasks ---
insert('tasks', ['id', 'title', 'description', 'due_date', 'priority', 'status', 'related_type', 'related_id', 'contact_id', 'assigned_to', 'created_at', 'updated_at'], [
  ['Follow up on Summit Performance wholesale quote', 'Check if clinic director approved the PO.', d(2), 'high', 'open', 'deal', null, summit, 'Jamie Reyes', ts, ts],
  ['Send NorthPeak sample follow-up', 'Ask about sample kit feedback and timeline to close.', d(4), 'medium', 'open', 'deal', null, northPeak, 'Jamie Reyes', ts, ts],
  ['Reorder Tirzepatide from Meridian', 'Batch TIRZ-24075 below reorder threshold (10 left).', d(1), 'high', 'open', 'product', tirz, null, 'Oscar Swanson', ts, ts],
  ['Re-engage Vantage Recovery Center', 'No orders in 5 months — send check-in email with new pricing.', d(7), 'low', 'open', 'contact', null, vantage, 'Jamie Reyes', ts, ts],
  ['Confirm COA received for PO-502', 'Verify lab results before batch is logged into inventory.', d(9), 'medium', 'open', 'purchase_order', null, null, 'Oscar Swanson', ts, ts],
  ['Ship SO-1005 to Priya Nair', 'Pending payment confirmation before fulfillment.', d(1), 'medium', 'open', 'order', order5, priya, 'Jamie Reyes', ts, ts],
]);

// --- communications ---
insert('communications', ['id', 'contact_id', 'type', 'subject', 'body', 'direction', 'occurred_at', 'created_by', 'created_at'], [
  [summit, 'email', 'Wholesale pricing sheet', 'Sent the CJC-1295/Ipamorelin wholesale pricing tiers as requested.', 'outbound', dayjs().add(-3, 'day').toISOString(), 'Jamie Reyes', ts],
  [summit, 'call', 'Follow-up call', 'Spoke with Elena, she is presenting the quote to the clinic director this week.', 'outbound', dayjs().add(-1, 'day').toISOString(), 'Jamie Reyes', ts],
  [northPeak, 'note', 'Sample kit shipped', 'Sent 5-SKU sample kit via FedEx, tracking 778811223344.', 'outbound', dayjs().add(-6, 'day').toISOString(), 'Jamie Reyes', ts],
  [priya, 'email', 'PT-141 pricing inquiry', 'Priya asked about pricing and MOQ for PT-141.', 'inbound', dayjs().add(-2, 'day').toISOString(), 'Jamie Reyes', ts],
  [vantage, 'note', 'Account gone quiet', 'No response to last two check-in emails, flagged for re-engagement task.', 'outbound', dayjs().add(-20, 'day').toISOString(), 'Oscar Swanson', ts],
]);

// --- compliance docs ---
insert('compliance_docs', ['id', 'related_type', 'related_id', 'doc_type', 'title', 'file_url', 'issued_date', 'expiration_date', 'status', 'notes', 'created_at', 'updated_at'], [
  ['product', bpc, 'COA', 'BPC-157 Lot BPC-24091 COA', 'https://example.com/coa/BPC-24091.pdf', d(-40), d(500), 'valid', 'HPLC purity 99.2%', ts, ts],
  ['product', nad, 'COA', 'NAD+ Lot NAD-24040 COA', 'https://example.com/coa/NAD-24040.pdf', d(-80), d(20), 'valid', 'Expiring soon — request updated COA with next restock.', ts, ts],
  ['contact', ironVitality, 'RUO_agreement', 'Research Use Only agreement - Iron Vitality Wellness', 'https://example.com/legal/ruo-ironvitality.pdf', d(-100), null, 'valid', 'Signed on file.', ts, ts],
  ['supplier', supA, 'license', 'Cascade Biolabs manufacturing license', 'https://example.com/legal/cascade-license.pdf', d(-200), d(165), 'valid', '', ts, ts],
]);

// --- storefront settings ---
// Turned on for the demo so the seeded catalog is immediately visible at
// /store/index.html. A real deployment should review the disclaimer text and
// payment provider configuration before doing this for real.
const settingsService = require('./settingsService');
settingsService.setSetting('storefront_enabled', '1');
settingsService.setSetting('store_name', 'Peptide Co');

console.log('Seed complete:');
console.log(`  users: ${db.prepare('SELECT COUNT(*) c FROM users').get().c}`);
console.log(`  contacts: ${db.prepare('SELECT COUNT(*) c FROM contacts').get().c}`);
console.log(`  suppliers: ${db.prepare('SELECT COUNT(*) c FROM suppliers').get().c}`);
console.log(`  products: ${db.prepare('SELECT COUNT(*) c FROM products').get().c}`);
console.log(`  inventory_batches: ${db.prepare('SELECT COUNT(*) c FROM inventory_batches').get().c}`);
console.log(`  deals: ${db.prepare('SELECT COUNT(*) c FROM deals').get().c}`);
console.log(`  orders: ${db.prepare('SELECT COUNT(*) c FROM orders').get().c}`);
console.log(`  invoices: ${db.prepare('SELECT COUNT(*) c FROM invoices').get().c}`);
console.log(`  payments: ${db.prepare('SELECT COUNT(*) c FROM payments').get().c}`);
console.log(`  purchase_orders: ${db.prepare('SELECT COUNT(*) c FROM purchase_orders').get().c}`);
console.log(`  tasks: ${db.prepare('SELECT COUNT(*) c FROM tasks').get().c}`);
console.log(`  communications: ${db.prepare('SELECT COUNT(*) c FROM communications').get().c}`);
console.log(`  compliance_docs: ${db.prepare('SELECT COUNT(*) c FROM compliance_docs').get().c}`);
console.log('\nDemo logins (password change required on first login):');
console.log(`  oswanson65@gmail.com / ${DEMO_PASSWORD}  (admin)`);
console.log(`  jamie@peptideco.example / ${DEMO_PASSWORD}  (sales)`);
console.log('\nStorefront: enabled, with 5 products visible at /store/index.html');
console.log('  Start the server with PAYMENT_PROVIDER=mock to test checkout without live PayRam credentials.');
