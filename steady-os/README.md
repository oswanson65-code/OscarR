# Steady OS

AI-powered CRM and business operating system for Steady Water Co., layered on GoHighLevel.
GoHighLevel remains the source of truth for contacts, conversations, calendars and pipelines; Steady OS adds
lead management, an executive dashboard with documented metrics, a growth simulator and a daily action center.
Phase 2 adds Steady AI (an assistant over verified business data whose actions all go through human approval),
an AI audit history, rules-based lead scoring, a follow-up center and marketing automation management.
The back office (`src/lib/backoffice`) runs the work after a sale: an estimate approved online becomes a job, a finished
job becomes an invoice, and service plans bill and book themselves. Customer reminders wait for approval by default
(Settings, Back office). It runs inside the `actions.recompute` job, so it needs no extra setup.

One install holds several companies (`src/lib/company`): each has its own customers, team, words, features and customer
fields, kept apart by row-level security. See "Several companies" in [docs/setup.md](docs/setup.md).

- Plan and roadmap: see the Steady OS plan doc linked in the pull request.
- Setup and deployment: [docs/setup.md](docs/setup.md)
- Stack: Next.js (App Router, TypeScript), Tailwind, Supabase Postgres with row-level security, GoHighLevel API v2, Anthropic API (Claude).

```bash
npm install && cp .env.example .env.local
npm run db:local && npm run db:seed-demo && npm run dev
npm run typecheck && npm run lint && npm test
```
