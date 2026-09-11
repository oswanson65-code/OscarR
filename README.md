# Peptide CRM

A self-hosted CRM built for running a peptide business end to end: relationships,
sales pipeline, product/batch inventory, purchase orders, sales orders, invoicing,
payments, compliance paperwork, tasks and communications — plus a public storefront
customers can actually buy from, with crypto checkout via **PayRam** — all in one app.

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
- The seed also turns the public storefront **on**, at **http://localhost:3000/store/index.html**,
  with 5 of the 9 seeded products visible. Start the server with `PAYMENT_PROVIDER=mock`
  to click all the way through checkout without live PayRam credentials — see
  **Storefront & payments** below before doing this for real.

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
- **Storefront** — a public shop (no customer login) at `/store/` for whichever products
  an admin opts in, with cart, checkout, crypto payment via PayRam, and an order-tracking
  page — every storefront order, the contact it creates, and the payment it collects show
  up in the CRM exactly like a manually-entered order would. See below.

## Storefront & payments

`/store/index.html` is a small, separate customer-facing site (its own HTML/CSS/JS,
no login) that reads from and writes to the same database as the CRM:

- **Catalog** (`/store/index.html`, `/store/product.html?p=<slug>`) — only products with
  *Show in public storefront* checked (Products page in the CRM) and `active` are listed;
  everything else (cost price, supplier, lot numbers, inactive/internal-only products)
  stays invisible to the public API.
- **Cart** (`/store/cart.html`) lives in `localStorage` — there's no customer account,
  so nothing server-side exists until checkout.
- **Checkout** (`/store/checkout.html`) collects contact info, shipping address, and a
  required RUO/18+/research-purpose acknowledgement (the exact wording is editable from
  the CRM's **Storefront** settings page, admin-only). Submitting it:
  1. Finds or creates a CRM contact by email (`kind=customer`, `source=storefront`).
  2. Allocates real inventory batches for the cart — soonest-expiring stock first, split
     across multiple lots if needed — and creates a pending Sales Order with those exact
     line items, decrementing on-hand quantity immediately (`server/orderService.js`).
     This happens synchronously before any network call to the payment provider, so two
     customers checking out at once can't both be allocated the last unit.
  3. Calls the active payment provider to start a payment and redirects the browser there.
     If that call fails, the reservation is released and the order is cancelled
     automatically rather than left stuck holding stock hostage.
- **Order tracking** (`/store/track.html?order=<id>&token=<token>`) — the token is a
  random value generated at checkout (not the customer's email or order number), shown
  once on the pre-redirect screen. There's no email delivery in this app, so that link
  is the only way a customer gets back to their order status — tell them to save it.
- **Fulfillment** — once payment clears, the order status moves from `pending` to
  `processing` automatically; from there it's a normal order in Sales Orders, fulfilled
  the same way as any manually-entered one (tracking number, carrier, status updates).

### Payment provider: PayRam (and how to add another)

Every payment call goes through one interface (`server/payments/provider.js`) — routes
never import a specific provider directly. `PAYMENT_PROVIDER` in the environment picks
which implementation is active:

- **`payram`** (default) — the real thing. Requires `PAYRAM_BASE_URL` (your self-hosted
  PayRam instance's URL, from its dashboard under Settings → Site URL) and
  `PAYRAM_API_KEY` (a project API key from the same dashboard, under Settings → API Keys
  — this key is also the HMAC secret used to verify webhook authenticity, so treat it
  like any other production secret). After deploying, register this app's webhook
  endpoint in the PayRam dashboard:
  ```
  https://<your-domain>/api/storefront/webhooks/payram
  ```
  PayRam signs each webhook with `X-Payram-Signature: sha256=<hmac>`
  (`server/payments/payram.js` verifies it with a constant-time comparison against the
  raw request body — not the re-parsed JSON, which can legitimately serialize
  differently). A webhook that fails verification is rejected with 401 and never touches
  an order. Payment states `FILLED`/`OVER_FILLED` mark the order paid and create a
  Payment row; `PARTIALLY_FILLED` flags it partial for a human to follow up on;
  `CANCELLED` restocks the reserved inventory and cancels the order — unless it had
  already been marked paid, in which case a late cancellation is ignored rather than
  undoing a completed sale. Re-delivered webhooks (PayRam retries non-2xx responses)
  are idempotent — they don't double-create a payment or double-restock.
- **`mock`** — a local stand-in for development so the entire loop (checkout → pay →
  fulfillment) can be exercised without a live PayRam instance or real crypto. It routes
  the customer to `/store/mock-pay.html` instead of a real payment page, where clicking
  "Simulate: Paid in full / Partial / Cancel" runs through the exact same order
  reconciliation code (`orderService.applyPaymentEvent`) a real webhook would — only the
  transport and signature are faked. **Refused outright if `NODE_ENV=production`** — the
  app won't even start — so it can never accidentally accept fake payments as real.
- **Adding a different processor** — implement the same shape as
  `server/payments/provider.js` (createPayment, getStatus, verifyWebhook, parseWebhook),
  add a case for it in `server/payments/index.js`, and add a route mirroring
  `server/routes/storefrontWebhooks.js` if it delivers webhooks. Nothing else changes —
  `server/orderService.js` and `server/routes/storefront.js` only ever talk to the
  interface.

Manage the storefront itself — the on/off switch, store name, and the RUO disclaimer
text — from the CRM's **Storefront** page (admin-only to edit; anyone signed in can view
it). The store defaults to **off**; you also have to explicitly mark each product
*Show in public storefront* before it's purchasable, even with the switch on.

## Security

Every route under `/api` requires a signed-in session, with two deliberate exceptions:
`/api/auth/login` (how you get a session in the first place) and `/api/storefront/*`
(the public shop — no unauthenticated access to any *internal* business data, but
customers were never going to have CRM logins). The storefront's public endpoints only
ever expose the safe subset of a product (never cost, supplier, or lot data) and gate
themselves on the storefront being turned on; see **Storefront & payments** above.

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
- **Storefront-specific.** Checkout is public and unauthenticated by design (customers
  don't have accounts), so CSRF doesn't apply there the way it does to the session-cookie
  protected CRM — there's no victim session to ride along on. It's rate-limited per IP
  separately from the general API ceiling, only ever purchases products an admin
  explicitly marked storefront-visible (even if a client sends some other product id),
  and every payment webhook is signature-verified before it can change an order's status
  — see **Storefront & payments** above.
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
  db.js                  SQLite schema (CREATE TABLE ... IF NOT EXISTS) + migrations
  auth.js                 password hashing, lockout, requireAuth/requireRole middleware
  bootstrap.js            creates the first admin account on startup if none exists
  sessionStore.js         SQLite-backed express-session store
  helpers.js             shared CRUD-route factory + activity logging
  sql.js                 shared SQL fragments (e.g. contact display name)
  settingsService.js       key/value store for storefront-facing settings
  orderService.js          shared order creation, inventory allocation and payment-event
                           reconciliation — used by both the internal Sales Orders route
                           and the public storefront checkout/webhook
  seed.js                 demo data generator (npm run seed)
  payments/
    provider.js            the interface every payment processor implements
    payram.js               real PayRam implementation (API calls, webhook signing)
    mock.js                 dev-only stand-in — see Storefront & payments above
    index.js                picks the active provider from PAYMENT_PROVIDER
  routes/                 one file per resource; auth, orders, purchase-orders, products,
                          users, storefront and storefrontWebhooks are hand-written, the
                          rest are generic CRUD
  index.js                Express app entry point — helmet, sessions, rate limiting, routes
public/
  index.html               the CRM app shell (authenticated)
  login.html
  css/style.css
  js/
    api.js                fetch wrapper for every API resource; handles 401/forced-password-change
    login.js               login page logic
    ui.js                  DOM helpers: element builder, modals, forms, badges, toasts
    config.js              field/column config for every generic CRUD page
    genericPage.js          renders a searchable/filterable table + add/edit modal from config
    pages/                  custom pages: dashboard, pipeline kanban, orders, purchase
                            orders, contact detail, team (accounts), storefront settings
    main.js                 auth bootstrap, sidebar + hash-based router
  store/                  the public storefront (no login) — separate HTML/CSS/JS, talks
                          only to /api/storefront/*
    index.html, product.html, cart.html, checkout.html, track.html   customer-facing pages
    mock-pay.html          only reachable when PAYMENT_PROVIDER=mock
    css/store.css
    js/store-common.js      cart (localStorage) + header + the storefront API wrapper
    js/{catalog,product,cart,checkout,track,mock-pay}.js   one file per page
```

## Notes

- Every table's activity is written to an `activity_log` table for a lightweight audit trail.
- The database file lives in `data/` and is gitignored — back it up like any SQLite file.
