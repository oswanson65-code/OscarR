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
cp .env.example .env   # then set SESSION_SECRET at minimum — see Security below
npm run seed            # optional — loads realistic demo data (contacts, orders, inventory, etc.)
npm start
```

Then open **http://localhost:3000**. You'll land on a login page.

- If you ran `npm run seed`, sign in as `oswanson65@gmail.com` / `ChangeMe123!` (also
  `jamie@peptideco.example` / `ChangeMe123!`) — both are flagged to require a password
  change on first login.
- If you didn't seed, the app creates a random admin account on first boot and prints
  the one-time password to the console (see **Security** below).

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

## Security

Every route under `/api` (other than `/api/auth/login`) requires a signed-in session —
there is no unauthenticated access to any business data.

- **Accounts & passwords.** Login accounts live in the `users` table (your team members).
  Passwords are hashed with bcrypt (12 rounds); plaintext is never stored or logged, and
  a temporary password is only ever shown once, at creation/reset time, to the admin who
  generated it. A password must be at least 10 characters.
- **Bootstrap.** If no account with a password exists yet, the server creates one on
  startup — from `ADMIN_EMAIL`/`ADMIN_PASSWORD` if set, otherwise a random password
  printed to the console once (see `server/bootstrap.js`).
- **Lockout & rate limiting.** An account locks for 15 minutes after 5 failed logins
  (`server/auth.js`); login attempts are also rate-limited per IP
  (`server/routes/auth.js`), and the whole API has a generous per-IP ceiling on top of
  that (`server/index.js`). Login failure messages don't reveal whether the email exists.
  Failure details, lockouts, logins/logouts and password changes are written to
  `activity_log`.
- **Forced password rotation.** A temp or reset password sets `must_change_password`,
  which the server enforces on every request (`blockIfPasswordChangeRequired` in
  `server/auth.js`) — not just a UI nag that a request could route around.
- **Roles.** Creating, editing, deactivating or resetting the password of a team
  account is restricted to the `admin` role server-side (`requireRole('admin')` in
  `server/routes/users.js`); everyone else gets read-only access to the team directory.
- **Sessions.** Stored server-side (SQLite-backed `express-session` store, see
  `server/sessionStore.js`, not in a JWT you can't revoke), `httpOnly`, `sameSite=lax`,
  and `secure` (HTTPS-only) automatically once `NODE_ENV=production`. `SESSION_SECRET`
  is required in production — the app refuses to start without it.
- **Transport & headers.** `helmet` sets a locked-down `Content-Security-Policy`
  (`script-src 'self'`, no inline/eval JS anywhere in the app) plus the usual security
  headers. There is no CORS layer — frontend and API share one origin, so there's no
  cross-origin surface to accidentally leave open.
- **No stack traces to the client.** A catch-all error handler in `server/index.js`
  logs the real error server-side and always returns a generic message — Express's
  default behavior of leaking stack traces outside `NODE_ENV=production` is disabled.
- **SQL injection.** Every query is a parameterized `better-sqlite3` prepared statement;
  no request data is ever concatenated into SQL text.
- **What's deliberately out of scope:** email delivery (temp/reset passwords must be
  relayed to the teammate directly by an admin), 2FA, and a CSRF token — the combination
  of `sameSite=lax` cookies and requiring `Content-Type: application/json` on every
  write (which a plain cross-site form can't send) covers the realistic threat model for
  an internal tool; add a token-based CSRF layer if you expose this beyond a trusted network.

Run `cp .env.example .env` and fill it in before deploying anywhere beyond your own
machine — at minimum, set `SESSION_SECRET`.

## Project layout

```
server/
  db.js               SQLite schema (CREATE TABLE ... IF NOT EXISTS) + migrations
  auth.js               password hashing, lockout, requireAuth/requireRole middleware
  bootstrap.js          creates the first admin account on startup if none exists
  sessionStore.js        SQLite-backed express-session store
  helpers.js           shared CRUD-route factory + activity logging
  sql.js               shared SQL fragments (e.g. contact display name)
  seed.js               demo data generator (npm run seed)
  routes/               one file per resource; auth, orders, purchase-orders and users
                         are hand-written, the rest are generic CRUD
  index.js              Express app entry point — helmet, sessions, rate limiting, routes
public/
  index.html
  login.html
  css/style.css
  js/
    api.js              fetch wrapper for every API resource; handles 401/forced-password-change
    login.js             login page logic
    ui.js                DOM helpers: element builder, modals, forms, badges, toasts
    config.js            field/column config for every generic CRUD page
    genericPage.js        renders a searchable/filterable table + add/edit modal from config
    pages/                custom pages: dashboard, pipeline kanban, orders, purchase
                          orders, contact detail, team (accounts)
    main.js               auth bootstrap, sidebar + hash-based router
```

## Notes

- Every table's activity is written to an `activity_log` table for a lightweight audit trail.
- The database file lives in `data/` and is gitignored — back it up like any SQLite file.
