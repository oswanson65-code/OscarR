-- Steady OS overhaul: cleaner lead list, a main pipeline people choose, logged call attempts, and lead source profit.

-- 1. Contacts that are not leads (automated senders, team members, sample contacts) stay in GoHighLevel and in
--    search, but no longer count as leads or create work. 'auto' values are re-evaluated on every refresh; a
--    person's choice ('manual') always wins.
alter table public.contacts drop constraint contacts_lifecycle_check;
alter table public.contacts add constraint contacts_lifecycle_check check (lifecycle in ('lead', 'customer', 'archived', 'not_lead'));
alter table public.contacts
  add column lifecycle_source text check (lifecycle_source in ('auto', 'manual')),
  add column lifecycle_reason text;

-- 2. Which pipeline opens first. Picked by its stages until a person chooses one in Settings.
alter table public.pipelines add column default_source text not null default 'auto' check (default_source in ('auto', 'manual'));

-- 3. Calls logged by hand, used for the 14-day, twice-a-day follow-up plan.
create table public.contact_attempts (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  outcome text not null check (outcome in ('no_answer', 'left_voicemail', 'reached')),
  author_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index contact_attempts_contact on public.contact_attempts (contact_id, created_at desc);

-- 4. What was spent to get leads, by source (and campaign when known), one row per month.
create table public.marketing_spend (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  source text not null check (length(trim(source)) between 1 and 80),
  campaign text not null default '' check (length(campaign) <= 120),
  amount numeric(12, 2) not null check (amount >= 0),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (location_id, month, source, campaign)
);

alter table public.locations
  add column direct_cost_per_install numeric(12, 2) check (direct_cost_per_install >= 0),
  -- When someone opening the app last triggered a refresh of the action list, and a repair sync with GoHighLevel.
  add column freshened_at timestamptz,
  add column reconciled_at timestamptz;

create index if not exists conversations_inbox on public.conversations (location_id, last_message_at desc nulls last);

alter table public.contact_attempts enable row level security;
alter table public.marketing_spend enable row level security;

create policy contact_attempts_select on public.contact_attempts for select to authenticated
  using (public.has_permission(location_id, 'leads.view') or public.has_permission(location_id, 'customers.view'));
create policy contact_attempts_insert on public.contact_attempts for insert to authenticated
  with check (public.has_permission(location_id, 'leads.edit') and author_id = auth.uid()
    and exists (select 1 from public.contacts c where c.id = contact_id and c.location_id = contact_attempts.location_id));

create policy marketing_spend_select on public.marketing_spend for select to authenticated
  using (public.has_permission(location_id, 'marketing.view') or public.has_permission(location_id, 'dashboard.view'));
create policy marketing_spend_write on public.marketing_spend for all to authenticated
  using (public.has_permission(location_id, 'marketing.view')) with check (public.has_permission(location_id, 'marketing.view'));

grant select, insert on public.contact_attempts to authenticated;
grant select, insert, update, delete on public.marketing_spend to authenticated;
grant all on public.contact_attempts, public.marketing_spend to service_role;
revoke all on public.contact_attempts, public.marketing_spend from anon;
