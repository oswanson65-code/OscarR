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

## 2. Deploy on Vercel with Supabase (recommended)

This path needs no hand-copied database keys.

1. In Vercel: Add New > Project > import `OscarR`, set **Root Directory** to `steady-os`, and deploy.
   The first build may fail until the database exists; that is expected.
2. In the project: Storage > Create Database > **Supabase** (Vercel Marketplace). Connect it to the project for all
   environments. Vercel then injects `POSTGRES_URL`, `SUPABASE_URL`, the publishable and secret keys and
   `SUPABASE_JWT_SECRET`; Steady OS reads those names directly.
3. Project > Settings > Environment Variables, add:
   - `STEADY_OWNER_EMAIL`: the email that becomes the Owner (used once, on the first production build).
   - `CRON_SECRET`: any long random string (40+ characters). Vercel sends it to the nightly jobs.
   - Optional: `ENCRYPTION_KEY`. If unset, the token-encryption key is derived from `SUPABASE_JWT_SECRET`
     (rotating that secret then means reconnecting GoHighLevel).
4. Redeploy. Production builds run `scripts/migrate.mjs` first: it applies the migrations, creates the
   organization and the Charlotte location, and the owner invitation. Preview builds never touch the database.
5. Supabase dashboard (open it from Vercel > Storage):
   - Authentication > URL Configuration: Site URL = your Vercel URL; add `<APP_URL>/auth/callback` to Redirect URLs.
   - Authentication > Sign In / Providers > Email: turn off "Allow new users to sign up". Invited people still get in.
6. Open the site, enter the owner email, and click the link in the email. Further teammates are invited from
   Settings > Users and roles, then sign in the same way.

`APP_URL` defaults to the project's production URL on Vercel; set it only for a custom domain.

## 3. Without the Vercel integration

Create a Supabase project yourself, run `npx supabase db push` (or `DATABASE_URL=... npm run db:migrate`), and set
`DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
`ENCRYPTION_KEY` and `CRON_SECRET` in Vercel. `npm run bootstrap -- --owner-email ...` creates the first owner.

## 4. GoHighLevel

Steady OS uses GoHighLevel API v2. Two ways to connect, both from **Integrations** in the app:

### Option A: Marketplace app (recommended, required for webhooks)

1. In the GoHighLevel Marketplace developer portal create a private app, distribution "Sub-account".
2. Redirect URL: `<APP_URL>/api/integrations/crm/callback`. (The portal rejects URLs containing "ghl" or "highlevel";
   the older `/api/integrations/ghl/callback` path still works for existing installs.)
3. Scopes: contacts.readonly, contacts.write, opportunities.readonly, opportunities.write, calendars.readonly,
   calendars/events.readonly, calendars/events.write, conversations.readonly, conversations.write,
   conversations/message.readonly, conversations/message.write, users.readonly, locations.readonly, workflows.readonly.
   (workflows.readonly lets Steady OS read the workflow list. Add it in the portal before reconnecting: an install
   that asks for a scope the app does not have fails.)
   When an agency user installs the app, GoHighLevel returns an agency (Company) token. Steady OS uses it to find the
   sub-account the app was installed on and mint that sub-account's token. This needs no extra scopes. Don't add
   oauth.readonly or oauth.write to the authorize request: the portal doesn't offer them for sub-account apps, and the
   install fails if they are requested.
4. Webhook URL: `<APP_URL>/api/webhooks/crm`. Subscribe to: ContactCreate, ContactUpdate, ContactDelete, ContactDndUpdate,
   ContactTagUpdate, OpportunityCreate, OpportunityUpdate, OpportunityStageUpdate, OpportunityStatusUpdate,
   OpportunityMonetaryValueUpdate, OpportunityAssignedToUpdate, OpportunityDelete, AppointmentCreate, AppointmentUpdate,
   AppointmentDelete, InboundMessage, OutboundMessage, AppInstall, AppUninstall.
5. Put the client id and secret in Vercel as `GHL_CLIENT_ID` and `GHL_CLIENT_SECRET`.
6. In Steady OS: Integrations > GoHighLevel > Connect, choose the "Steady Water Co" sub-account.
   Steady OS sends you to GoHighLevel's `/v2/oauth/chooselocation` page with `version_id` set to the app ID (the part of
   the client id before the dash), the same as the app's install link under Manage > Secrets. GoHighLevel rejects the
   older `/oauth/chooselocation` link with "noAppVersionIdFound". Set `GHL_APP_VERSION_ID` only if the install link shows a
   different `version_id`.

Webhooks are verified with GoHighLevel's Ed25519 signature (`X-GHL-Signature`). Both the current key and the key that takes
over on 2026-12-21 07:30 UTC are built in; set `GHL_WEBHOOK_PUBLIC_KEYS` only if HighLevel publishes new ones.

### Option B: Private Integration token (quick start, no webhooks)

In GoHighLevel: Settings > Private Integrations > create one with the scopes above. Put the token in Vercel as
`GHL_PRIVATE_INTEGRATION_TOKEN` and redeploy, then in Steady OS open Integrations > GoHighLevel, enter the location ID
and click Connect. Without webhooks, changes arrive through the nightly reconcile and the "Sync now" button only.

### What syncs

Initial import (users, pipelines, calendars, contacts, opportunities, appointments, conversations) runs in the background
after connecting, in pages, respecting GoHighLevel's rate limit (100 requests per 10 seconds). After that: webhooks in near
real time, plus a nightly reconcile. GoHighLevel stays the source of truth for contacts, conversations, calendars and pipelines.

After the first sync, open **Settings > Pipeline stages** and check the mapping of your GoHighLevel stages to Steady stages, and
**Settings > Calendars** to mark which calendar is the free water test. Metrics depend on both.

### Flyra

Connected from **Integrations > Flyra** with an API key made at app.flyra.io/developer. The key is tested, then stored encrypted
in `integration_secrets`. Code is in `src/lib/flyra/`.

- **In:** team, customers, leads, jobs, estimates (totals only) and texts. Flyra has no "changed since" filter for most lists and
  allows 5,000 calls a day per key, so a refresh rereads the lists every five minutes at most while people use the app, once a
  day otherwise, and less often when a refresh takes more calls. One area the key can't read never stops the others.
- **Out:** jobs with a time (create, edit, technician, status), typed-in leads, pipeline moves and texts. Actions with a person
  waiting go to Flyra first, and nothing is saved here if it refuses. A create or send whose answer is lost is never repeated.
- **No doubles:** people are matched by phone or email. GoHighLevel's copy of a person or deal wins over Flyra's. Reminders,
  review requests, estimate follow-ups and invoices for records that came from Flyra are left to Flyra.
- A text to someone who last wrote to the Flyra number goes out from that number. New conversations follow Settings > Booking and messages.
- Invoices come in read-only, apart from **Record payment**, which saves the payment on the Flyra invoice (needs Invoices write on the key). Flyra doesn't publish the form of an invoice row, so amounts are read only from fields named in cents, and the total owed is compared with Flyra's own; a difference is shown on the Flyra card.
- An invoice without a due date in Flyra is never called overdue. One whose job was cancelled isn't counted as owed.
- Not covered yet: the list of payments (so "Collected" shows a dash when a location is billed in Flyra), invoice and estimate items, and making or sending estimates and invoices in Flyra from here.
- The tests run against a stand-in built from Flyra's published API description, not a real account.

## 5. Steady AI

1. Create an API key at console.anthropic.com > API keys (set a monthly spend limit under Billing while you are there).
2. In Vercel, open the project > Settings > Environment Variables, add `ANTHROPIC_API_KEY` for Production, then redeploy.
3. Open Integrations > Anthropic and press **Test connection**.

Optional: `STEADY_AI_MODEL` (default `claude-opus-5-6`) and `STEADY_AI_EFFORT` (default `medium`).

How it works:

- Steady AI can only call an allow-list of tools, each checked against the signed-in user's permissions and run under
  row-level security as that user. It never sees data the user could not open themselves.
- Anything that changes data or contacts a customer (send a message, move a deal, add a note, create a task) becomes an
  **approval**. Nothing happens until someone with `ai.approve` (and the matching module permission) approves it on
  the Approvals page. Messages are re-checked against opt-outs, consent, quiet hours and frequency limits at approval time.
- Every tool call is logged (Steady AI > Activity) and every approval decision is in the audit log.
- Lead scores are rules-based and explained factor by factor; weights are in Settings > Lead scoring.
- Marketing automations start in **test mode**, which only records what would have been proposed. In live mode they
  create approvals, never direct sends. Tick "handled in GoHighLevel" for any sequence a GoHighLevel workflow already
  runs, so customers do not get duplicates.

### GoHighLevel workflows (the Workflows page)

- GoHighLevel keeps the follow-up sequences (wording, waits, branches) and sends the messages. Steady OS reads the
  workflow list nightly and on "Refresh from GoHighLevel", and maps each workflow to a follow-up journey ("playbook",
  `src/lib/workflows/playbooks.ts`). The first mapping is suggested from the workflow name; change it with the menu
  on each row. HighLevel's API returns names and published/draft status only, not workflow steps.
- Draft workflows do not run. The page says how many are drafts; publish them in GoHighLevel.
- When a **published** workflow covers a journey that a Steady OS automation also handles (new lead, reminders,
  no-show, no reply, estimate, reactivation), that automation is switched off and marked "handled in GoHighLevel",
  so customers never get both. If the workflow is unpublished or unmapped, the automation is released again (still off).
- Contacts can be added to a published workflow from their profile, by Steady AI (after approval) or by an automation
  set to "Add the contact to a GoHighLevel workflow" (test mode first, then approvals). Every path refuses: opted-out
  or consent-revoked contacts, contacts not yet in GoHighLevel, draft or deleted workflows, workflows that start from
  their own trigger (missed call, opt-outs, alerts), a contact already in that workflow or another one for the same
  journey, a repeat within 30 days, and sales sequences once the deal is won or lost. Adds wait out quiet hours.
- Steady OS takes contacts it added back out of a workflow when they opt out or revoke consent, and out of sales
  sequences when the deal is won or lost (checked after every sync and nightly).

### Booking, texting, calling and email without GoHighLevel

Everything here is per location, under **Settings > Booking and messages**, and off until someone turns it on.

- **Online booking** needs no account. It serves `/book/<address>`. Every appointment and scheduled job blocks its time.
- **Follow-up schedules** (new lead, water test, estimate) only include people who come in after the schedule is turned on. While one is on, the older automatic message or automation about the same thing stays quiet. Turn off the matching GoHighLevel workflow too.
- **Texts and calls**: set `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN`, redeploy, then enter the number in Settings. Saving it points the number's texts and calls at this app. The number needs an approved A2P 10DLC campaign before US carriers deliver its texts.
- **Email**: verify the sending domain at Resend, set `RESEND_API_KEY`, redeploy, then enter the sender and mailing address.
- **Pipeline** (Settings > Pipeline): "Move the pipeline to Steady CRM" keeps stages and deals here. New leads get a deal by themselves, a booked water test, a sent estimate and an approved one move it, and GoHighLevel's deals are no longer read or changed. Switching back copies GoHighLevel's deals again; deals made here stay here.
- **Team list** (Settings > Users and roles): people work can be assigned to, with or without a sign-in.
- **Website leads** (Settings > Website and Facebook): a one-line script adds a question button to any website, `/ask/<key>` is the form by itself, and `POST /api/webhooks/leads/<key>` takes JSON or form posts (name, phone, email, message, zip, `sms_consent`, `page`, utm tags). The key is not a secret; it only lets someone send a lead. It is rate limited.
- **Facebook lead forms**: create a Meta app with the Webhooks product, set `META_APP_SECRET`, redeploy, then use the callback address and verify token shown in Settings to subscribe the app to the Page object's `leadgen` field. Connect the page with its ID and a long-lived page access token that has `leads_retrieval`, `pages_manage_metadata`, `pages_show_list`, `pages_read_engagement` and `ads_management`. Put your text message consent wording in the lead form itself. Remove the page from GoHighLevel's Facebook integration once a test lead arrives here.
- **Texts to the owner's cell** use the location's own Twilio number, so they start once texts go through Twilio.
- **Timing**: schedules run when the app is used, when a webhook arrives, and from the cron. The free Vercel plan only runs crons daily. For reminders on time, use Vercel Pro and set the worker cron in `vercel.json` to every minute.

### Several companies

Each company is an `organizations` row. Everything it owns hangs off its locations, and row-level security keeps companies apart. `tests/integration/companies.test.ts` puts a row in every table for one company and checks that another company's owner can't see, change or delete it. A new table with a `location_id` or `organization_id` is covered by itself.

- **Add one** on the **Companies** page: name, a template, its first location and, if someone else runs it, their email. Only platform admins (`platform_admins`) see that page. The first is the home company's owner. The home company (`is_home`) is the one shown under the platform's own name and logo.
- **Switch** with the company menu at the top of the sidebar. Someone can belong to several companies with a different role in each.
- **Words and fields** are in each company's **Settings > Company words and fields**: what it calls its sales visit, what its AI knows, and extra customer fields.
- **Features** are switched on the Companies page. A switched-off feature takes its permissions away, so its menus, pages and actions all close. Its records stay.
- **In code**, codes such as `water_test` are the same for every company; only labels change. Take the company from `ctx.company` or `loadCompany`, and pass the app's own standing text through `say()`. Never pass it anything a person wrote.
- **Not separate yet**: the Twilio, Resend and Meta keys are shared by the whole install. Each location has its own number, sender and page.

## 6. Background work and plans

Queued work (webhooks, pushes to GoHighLevel, replies, imports) runs right after the request that created it and
hands itself off to a fresh function while work remains, so it works on Vercel's free plan. Crons in `vercel.json`
run once a day (reconcile, a safety sweep, and a 13:05 UTC run that sends messages held for quiet hours), which the Hobby plan allows. On Pro you may add a more frequent
`/api/cron/worker` schedule.

## 7. Health checks

- `GET /api/health` reports database connectivity and configuration (no secrets).
- Integrations shows the GoHighLevel connection status, last sync, recent activity and sync runs.

## Home screens and who sees what

`/` is Steady HQ's home. `/today` is each person's customer work for the day, built from their role in `src/lib/home/`. `/next` shows one to-do at a time with everything needed to
finish it. The menu lists the pages a role uses daily, with the rest under More pages (`HOMES` in `src/lib/home/kinds.ts`).

Technicians see only the jobs they are on (assigned or crew), those customers and their own to-dos. The database enforces it
through `my_job_ids()` and `my_customer_ids()`. A sign-in is matched to the team list by account or by the same email. A technician
with no match sees no jobs, and the owner's home says so. Creating, changing and cancelling jobs needs `jobs.book`.

## Steady HQ

The company's knowledge, training, procedures, hiring, launches and founder workspace. Only the home company (Steady) has it.

- Tables and rules: `supabase/migrations/20270101000002_hq.sql`. Everything people read goes through row-level security, and
  every change goes through an `hq_*` function that checks the person first. Search, files and Ask Steady use the same rules.
- Levels: `team` (limited by audience and location), `managers`, `founder`. Subcontractors see only what names them.
- Starter content: `src/lib/hq/starter/`. The owner adds it once from Home. It arrives as "awaiting approval" and is then edited in
  the app, never in code. Adding it again changes nothing.
- Files: a private Supabase bucket called `hq`, created on the first upload. It needs the Supabase secret key that the Vercel
  integration already provides. Supabase's free plan limits a file to 50 MB, so link long videos from YouTube, Loom or Drive.
- Ask Steady: without an Anthropic key it searches and shows sources. With one, the assistant answers from the same documents.
- Tests: `tests/integration/hq.test.ts` (who can read and change what) and `e2e/hq.spec.ts` (needs a freshly seeded database).

### Inviting people

People > Add person makes an account invitation and shows one personal link, once. The person opens it, picks a password and lands in the training for their role. Links last 7 days, work once, and only a scrambled copy is stored. Nothing is emailed by the app: Copy, Email it and Text it use the sender's own apps. This needs `SUPABASE_SERVICE_ROLE_KEY`, which the Supabase integration already sets.

Staff can't open the older CRM screens. The owner and administrators can, under Settings. To open them to staff again, set `staffCrm: true` in the company's `features` (the database checks it too, in `crm_open()`).

### Google Drive

Steady HQ reads Drive as a service account, never as a person. The steps are on Content Management > Google Drive: make a service account, paste its JSON key, then share each folder with its email as Viewer. It can only read, and only what was shared with it. The key is tested, then stored encrypted.

- Files stay in Drive. People open them through `/api/hq/file/<id>`, which asks the database whether that person may read the document, so employees don't need Drive access. Ending someone's access in Steady HQ doesn't remove access somebody gave them in Drive itself.
- Imports are matched by Drive file ID, so moving, renaming or importing twice never makes a second document. An identical copy is listed, not added.
- A file whose name matches a lesson that is waiting for one (`data.slot`) lands on that lesson.
- Videos up to 500 MB play through the app. A larger one needs "Anyone with the link" on that one file, or an unlisted YouTube copy.
- `HQ_DRIVE_BASE` points at the stand-in in `tests/support/drive.mjs` for tests. It is ignored outside local sign-in and tests.

Browser tests need the stand-in address when the app starts: `HQ_DRIVE_BASE=http://127.0.0.1:4600 npm run start`, then `npm run e2e`.
