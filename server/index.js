require('dotenv').config();
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const rateLimit = require('express-rate-limit');

require('./db'); // ensures schema (and migrations) run before anything else touches it
const { bootstrapAdmin } = require('./bootstrap');
const { requireAuth, blockIfPasswordChangeRequired } = require('./auth');
const SqliteSessionStore = require('./sessionStore');
const { getPaymentProvider } = require('./payments');

bootstrapAdmin();

// Surface a misconfigured payment provider at startup rather than on a customer's
// first checkout. Not fatal — the internal CRM works fine with the storefront
// unconfigured or turned off (see settings.storefront_enabled).
try {
  const provider = getPaymentProvider();
  console.log(`Payment provider: ${provider.name}`);
} catch (err) {
  if (err.fatal) throw err; // e.g. PAYMENT_PROVIDER=mock in production — never run like this
  console.warn(`\n[warning] ${err.message}\n`);
}

const app = express();
const isProduction = process.env.NODE_ENV === 'production';

// Frontend and API are served from this same Express app on one origin, so there's
// no cross-origin traffic to allow — no CORS middleware means no accidental wildcard.
if (process.env.TRUST_PROXY) app.set('trust proxy', 1);

app.disable('x-powered-by');
app.use(
  helmet({
    // Every script lives in a same-origin .js file (no inline <script> or eval
    // anywhere in the app), so script-src can be locked to 'self'. Inline `style="…"`
    // attributes are used throughout the UI, so style-src needs 'unsafe-inline'.
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'self'"],
      },
    },
  })
);

// Mounted BEFORE the global JSON body parser: PayRam signs the exact raw bytes
// of the webhook body, and express.json() would otherwise consume the stream
// and hand the route a parsed object instead of the Buffer signature
// verification needs. See routes/storefrontWebhooks.js.
app.use(
  '/api/storefront/webhooks',
  express.raw({ type: 'application/json', limit: '256kb' }),
  require('./routes/storefrontWebhooks')
);

app.use(express.json({ limit: '1mb' }));

app.use(
  session({
    name: 'crm.sid',
    secret: process.env.SESSION_SECRET || (() => {
      if (isProduction) throw new Error('SESSION_SECRET must be set in production. See .env.example.');
      console.warn('\n[warning] SESSION_SECRET is not set — using an insecure development default. Set it in .env before deploying.\n');
      return 'dev-only-insecure-secret-change-me';
    })(),
    store: new SqliteSessionStore(),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProduction, // requires HTTPS in front of the app in production
      maxAge: 8 * 60 * 60 * 1000, // 8 hours, refreshed on activity
    },
  })
);

// A generous ceiling on the whole API, independent of the tighter login-specific
// limiter in routes/auth.js — mainly a backstop against a runaway client or script.
app.use(
  '/api',
  rateLimit({
    windowMs: 60 * 1000,
    limit: 300,
    standardHeaders: true,
    legacyHeaders: false,
  })
);

app.use('/api/auth', require('./routes/auth'));

// Public storefront routes (catalog, checkout, order status) — mounted before the
// requireAuth gate below since customers never sign in. routes/storefront.js gates
// itself on settings.storefront_enabled instead.
app.use('/api/storefront', require('./routes/storefront'));

// Everything else under /api requires a signed-in session with a password that
// isn't a pending temp/reset one — /api/auth/change-password (mounted above) is
// how that gets cleared, and stays reachable since it's outside this chain.
app.use('/api', requireAuth);
app.use('/api', blockIfPasswordChangeRequired);

app.use('/api/contacts', require('./routes/contacts'));
app.use('/api/deals', require('./routes/deals'));
app.use('/api/products', require('./routes/products'));
app.use('/api/suppliers', require('./routes/suppliers'));
app.use('/api/batches', require('./routes/batches'));
app.use('/api/purchase-orders', require('./routes/purchaseOrders'));
app.use('/api/orders', require('./routes/orders'));
app.use('/api/invoices', require('./routes/invoices'));
app.use('/api/payments', require('./routes/payments'));
app.use('/api/tasks', require('./routes/tasks'));
app.use('/api/communications', require('./routes/communications'));
app.use('/api/compliance-docs', require('./routes/complianceDocs'));
app.use('/api/users', require('./routes/users'));
app.use('/api/settings', require('./routes/settings'));
app.use('/api/dashboard', require('./routes/dashboard'));

app.use(express.static(path.join(__dirname, '..', 'public')));

// SPA fallback: any non-API GET serves the app shell so client-side routing works.
// The shell itself is static HTML with no data in it — every page then calls the
// authenticated API above, which is what actually gates access to real data.
app.use((req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// Centralized error handler: never let a stack trace or raw driver error reach the
// client (Express's default error page does exactly that outside production).
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return;
  res.status(err.status || 500).json({ error: 'Something went wrong processing that request.' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Peptide CRM running at http://localhost:${PORT}`);
});
