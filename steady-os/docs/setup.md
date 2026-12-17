# Steady OS setup

This guide takes Steady OS from an empty Supabase project to a working deployment connected to GoHighLevel.
Nothing here needs secrets to be shared in chat: every value goes into Vercel or `.env.local`.

## 1. Local development (no accounts needed)

Requirements: Node 22+, a local PostgreSQL 15+ server reachable as `postgres:postgres@localhost:5432`.

```bash
cd steady-os
npm install
cp .env.example .env.local     # then set DATABASE_URL, AUTH_MODE=dev and an ENCRYPTION_KEY
npm run db:local               # creates steady_dev, applies the Supabase stand-in and migrations
npm run db:seed-demo           # demo location with sample data + one user per role
npm run dev                    # http://localhost:3000
```

On the localhost sign-in page, pick any `<role>@demo.steady.test` user to see the app with that role's permissions.
The demo location is labelled "Demo · Sample data", shows a banner on every page, and never pushes to GoHighLevel or sends messages.

`supabase/local/auth-shim.sql` stands in for the parts of Supabase Auth that the migrations reference (`auth.users`, `auth.uid()`,
the `anon`, `authenticated` and `service_role` roles). Never run it against a real Supabase project.

## 2. Supabase project

1. Create a project (US East is closest to Charlotte).
2. Apply the migrations: `npx supabase link --project-ref <ref>` then `npx supabase db push`.
3. Auth settings:
   - Authentication > Sign In / Providers > Email: keep Email enabled. **Turn off "Allow new users to sign up".** Accounts are invitation only.
   - Authentication > URL Configuration: Site URL = your app URL; add `<APP_URL>/auth/callback` to Redirect URLs.
   - Turn on MFA (TOTP) for owners when you are ready; the app works with it.
4. Copy into Vercel: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
   and `DATABASE_URL` (Settings > Database > Connection string > Transaction pooler, port 6543).

## 3. First owner

```bash
DATABASE_URL=<pooler url> npm run bootstrap -- --owner-email <your email> --location Charlotte --ghl-location <GoHighLevel locationId>
```

Then in Supabase: Authentication > Users > Invite user with the same email. On first sign-in the invitation becomes an org-wide Owner membership.
Further teammates are invited from Settings > Users and roles.

## 4. GoHighLevel

Steady OS uses GoHighLevel API v2. Two ways to connect, both from **Integrations** in the app:

### Option A: Marketplace app (recommended, required for webhooks)

1. In the GoHighLevel Marketplace developer portal create a private app, distribution "Sub-account".
2. Redirect URL: `<APP_URL>/api/integrations/ghl/callback`
3. Scopes: contacts.readonly, contacts.write, opportunities.readonly, opportunities.write, calendars.readonly,
   calendars/events.readonly, calendars/events.write, conversations.readonly, conversations.write,
   conversations/message.readonly, conversations/message.write, users.readonly, locations.readonly.
4. Webhook URL: `<APP_URL>/api/webhooks/ghl`. Subscribe to: ContactCreate, ContactUpdate, ContactDelete, ContactDndUpdate,
   ContactTagUpdate, OpportunityCreate, OpportunityUpdate, OpportunityStageUpdate, OpportunityStatusUpdate,
   OpportunityMonetaryValueUpdate, OpportunityAssignedToUpdate, OpportunityDelete, AppointmentCreate, AppointmentUpdate,
   AppointmentDelete, InboundMessage, OutboundMessage, AppInstall, AppUninstall.
5. Put the client id and secret in Vercel as `GHL_CLIENT_ID` and `GHL_CLIENT_SECRET`.
6. In Steady OS: Integrations > GoHighLevel > Connect, choose the "Steady Water Co" sub-account.

Webhooks are verified with GoHighLevel's Ed25519 signature (`X-GHL-Signature`). Both the current key and the key that takes
over on 2026-12-21 07:30 UTC are built in; set `GHL_WEBHOOK_PUBLIC_KEYS` only if HighLevel publishes new ones.

### Option B: Private Integration token (quick start, no webhooks)

In GoHighLevel: Settings > Private Integrations > create one with the scopes above. Paste the token into
Integrations > GoHighLevel > "Use a private integration token" in Steady OS (stored encrypted). Without webhooks,
changes arrive through the nightly reconcile and the "Sync now" button only.

### What syncs

Initial import (users, pipelines, calendars, contacts, opportunities, appointments, conversations) runs in the background
after connecting, in pages, respecting GoHighLevel's rate limit (100 requests per 10 seconds). After that: webhooks in near
real time, plus a nightly reconcile. GoHighLevel stays the source of truth for contacts, conversations, calendars and pipelines.

After the first sync, open **Settings > Pipeline stages** and check the mapping of your GoHighLevel stages to Steady stages, and
**Settings > Calendars** to mark which calendar is the free water test. Metrics depend on both.

## 5. Vercel

1. Import the repo, set Root Directory to `steady-os`.
2. Environment variables: everything in `.env.example` with `AUTH_MODE=supabase`. Generate `ENCRYPTION_KEY` with
   `openssl rand -base64 32` and `CRON_SECRET` with `openssl rand -hex 32`. Keep `ENCRYPTION_KEY` safe: losing it means reconnecting GoHighLevel.
3. `vercel.json` schedules the job worker every minute and the reconcile nightly at 07:15 UTC. Per-minute crons need a Vercel Pro plan;
   on Hobby the worker still runs immediately after each webhook, and you can change the worker schedule to daily.

## 6. Health checks

- `GET /api/health` reports database connectivity and configuration (no secrets).
- Integrations shows the GoHighLevel connection status, last sync, recent activity and sync runs.
