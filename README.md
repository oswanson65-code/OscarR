# Peptide CRM

A self-hosted CRM built for running a peptide business end to end: relationships,
sales pipeline, product/batch inventory, purchase orders, sales orders, invoicing,
payments, compliance paperwork, tasks and communications — all in one app.

## Stack

- **Backend:** Node.js + Express + SQLite (via `better-sqlite3`), no external services required.
- **Frontend:** Plain HTML/CSS/JS single-page app (no build step, no framework) served statically by Express.
- **Storage:** A single SQLite file at `data/crm.db`, created automatically on first run.

## Getting started

```bash
npm install
npm run seed   # optional — loads realistic demo data (contacts, orders, inventory, etc.)
npm start
```

Then open **http://localhost:3000**.

Set `PORT=xxxx` to run on a different port.

## What it tracks

- **Contacts** — leads, retail customers, wholesale accounts, distributors and vendor
  contacts, with tags, source, status and notes. Each contact has a 360° detail page
  showing their deals, orders, open tasks and full communication timeline.
- **Pipeline** — a kanban board of deals moving through New → Contacted → Sample Sent →
  Negotiating → Won/Lost, with deal value and expected close date.
- **Products** — your peptide catalog: SKU, category, dosage, form, sale/cost price,
  Research-Use-Only flag, and a reorder threshold used for low-stock alerts.
- **Inventory batches** — lot-level stock: quantity on hand, cost per unit, received/expiration
  dates, storage location and temperature (cold-chain), COA link and status
  (in stock / quarantined / recalled / depleted).
- **Suppliers & Purchase Orders** — vendor directory with lead time and rating, and POs
  with line items that roll up to a total automatically.
- **Sales Orders** — order line items (product + specific batch/lot), fulfillment status,
  payment status, tracking/carrier, cold-chain shipping flag, discounts and shipping cost.
  Creating or editing an order automatically decrements the chosen batch's on-hand quantity;
  deleting or editing it back out restocks it.
- **Invoices & Payments** — billing documents tied to orders/contacts, and a payment ledger
  (method, reference/tx id, date).
- **Compliance docs** — COAs, RUO agreements, licenses, MSDS and import permits, each with
  an expiration date so the dashboard can flag anything expiring soon.
- **Tasks** — follow-ups, reorder reminders, and anything else tied to a contact, deal,
  order or purchase order, with priority/due date/assignee.
- **Communications** — a logged timeline of calls, emails, meetings and notes per contact.
- **Dashboard** — revenue, outstanding balance, open pipeline value, low-stock products,
  batches/documents expiring within 30 days, upcoming tasks, and top products by revenue.

## Project layout

```
server/
  db.js               SQLite schema (CREATE TABLE ... IF NOT EXISTS)
  helpers.js           shared CRUD-route factory + activity logging
  sql.js               shared SQL fragments (e.g. contact display name)
  seed.js               demo data generator (npm run seed)
  routes/               one file per resource; orders/purchase-orders are hand-written
                         (line items + inventory side-effects), the rest are generic CRUD
  index.js              Express app entry point
public/
  index.html
  css/style.css
  js/
    api.js              fetch wrapper for every API resource
    ui.js                DOM helpers: element builder, modals, forms, badges, toasts
    config.js            field/column config for every generic CRUD page
    genericPage.js        renders a searchable/filterable table + add/edit modal from config
    pages/                custom pages: dashboard, pipeline kanban, orders, purchase
                          orders, contact detail
    main.js               sidebar + hash-based router
```

## Notes

- Every table's activity is written to an `activity_log` table for a lightweight audit trail.
- The database file lives in `data/` and is gitignored — back it up like any SQLite file.
- There's no authentication layer; this is designed to run privately (e.g. on a local
  network or behind your own reverse proxy/VPN).
