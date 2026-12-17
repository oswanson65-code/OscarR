# Steady OS

AI-powered CRM and business operating system for Steady Water Co., layered on GoHighLevel.
GoHighLevel remains the source of truth for contacts, conversations, calendars and pipelines; Steady OS adds
lead management, an executive dashboard with documented metrics, a growth simulator and a daily action center.

- Plan and roadmap: see the Steady OS plan doc linked in the pull request.
- Setup and deployment: [docs/setup.md](docs/setup.md)
- Stack: Next.js (App Router, TypeScript), Tailwind, Supabase Postgres with row-level security, GoHighLevel API v2.

```bash
npm install && cp .env.example .env.local
npm run db:local && npm run db:seed-demo && npm run dev
npm run typecheck && npm run lint && npm test
```
