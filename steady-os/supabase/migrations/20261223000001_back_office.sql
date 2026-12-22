-- Steady CRM back office: price book, estimates customers approve online, jobs, invoices, payments and service plans.
-- These records belong to Steady CRM (GoHighLevel stays the source of truth for contacts, messages and pipelines).

-- ---------------------------------------------------------------------------
-- New permissions (mirrors src/lib/auth/permissions.ts; a unit test fails if they drift apart)
--   jobs.view / jobs.edit        see the schedule and jobs / create, schedule and finish them
--   billing.view / billing.edit  see estimates, invoices, plans and prices / create, send and take payment
-- ---------------------------------------------------------------------------
insert into public.role_permissions (role, permission)
select r.role::public.app_role, p.permission
from (values
  ('owner', array['jobs.view', 'jobs.edit', 'billing.view', 'billing.edit']),
  ('executive_admin', array['jobs.view', 'jobs.edit', 'billing.view', 'billing.edit']),
  ('location_manager', array['jobs.view', 'jobs.edit', 'billing.view', 'billing.edit']),
  ('sales_rep', array['jobs.view', 'jobs.edit', 'billing.view', 'billing.edit']),
  ('appointment_setter', array['jobs.view', 'jobs.edit']),
  ('technician', array['jobs.view', 'jobs.edit']),
  ('customer_service', array['jobs.view', 'jobs.edit', 'billing.view', 'billing.edit']),
  ('accountant', array['jobs.view', 'billing.view', 'billing.edit'])
) as r(role, perms), unnest(r.perms) as p(permission)
on conflict do nothing;

create table public.back_office_settings (
  location_id uuid primary key references public.locations(id) on delete cascade,
  tax_rate numeric(6, 5) not null default 0 check (tax_rate >= 0 and tax_rate < 1),
  invoice_due_days int not null default 7 check (invoice_due_days between 0 and 120),
  estimate_valid_days int not null default 30 check (estimate_valid_days between 1 and 365),
  payment_instructions text not null default '' check (length(payment_instructions) <= 1000),
  payment_url text check (payment_url like 'https://%'),
  review_url text check (review_url like 'https://%'),
  estimate_terms text not null default '' check (length(estimate_terms) <= 5000),
  auto_job boolean not null default true,       -- an approved estimate becomes a job
  auto_invoice boolean not null default true,   -- a finished job becomes an invoice
  -- off: no customer messages. approve: each one waits on the Approvals page. auto: they send on their own.
  message_mode text not null default 'approve' check (message_mode in ('off', 'approve', 'auto')),
  messages jsonb not null default '{}'::jsonb,  -- per message kind: { on, text }
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table public.document_counters (
  location_id uuid not null references public.locations(id) on delete cascade,
  kind text not null check (kind in ('estimate', 'job', 'invoice')),
  last_number int not null,
  primary key (location_id, kind)
);

create or replace function public.next_document_number(p_location uuid, p_kind text) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is not null and not (p_location in (select public.user_location_ids())) then
    raise exception 'not allowed';
  end if;
  insert into public.document_counters (location_id, kind, last_number) values (p_location, p_kind, 1001)
  on conflict (location_id, kind) do update set last_number = document_counters.last_number + 1
  returning last_number into n;
  return n;
end $$;
revoke all on function public.next_document_number(uuid, text) from public;
grant execute on function public.next_document_number(uuid, text) to authenticated, service_role;

create table public.price_book_items (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 160),
  description text not null default '' check (length(description) <= 1000),
  category text not null default 'equipment' check (category in ('equipment', 'installation', 'service', 'supplies')),
  price numeric(12, 2) not null check (price >= 0),
  cost numeric(12, 2) check (cost >= 0),
  taxable boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index price_book_loc on public.price_book_items (location_id, category, name);

-- Lines are stored on each document, so a later price change never rewrites what a customer already agreed to.
create table public.estimates (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  number int not null,
  contact_id uuid references public.contacts(id) on delete set null,
  title text not null check (length(trim(title)) between 1 and 160),
  message text not null default '' check (length(message) <= 4000),
  terms text not null default '' check (length(terms) <= 5000),
  options jsonb not null,                       -- [{ id, name, description, recommended, lines, discount }]
  tax_rate numeric(6, 5) not null default 0,
  deposit_percent int not null default 0 check (deposit_percent between 0 and 100),
  total numeric(12, 2) not null default 0,      -- the approved option, or the recommended one until then
  status text not null default 'draft' check (status in ('draft', 'sent', 'viewed', 'accepted', 'declined', 'expired')),
  salesperson_ghl_user_id text,
  public_token text not null unique,
  expires_on date,
  sent_at timestamptz,
  viewed_at timestamptz,
  decided_at timestamptz,
  accepted_option_id text,
  signed_name text,
  signed_ip text,
  decline_reason text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (location_id, number)
);
create index estimates_recent on public.estimates (location_id, created_at desc);
create index estimates_contact on public.estimates (contact_id);

create table public.service_plans (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  name text not null check (length(trim(name)) between 1 and 160),
  visit_title text not null default 'Maintenance visit' check (length(trim(visit_title)) between 1 and 160),
  price numeric(12, 2) not null check (price >= 0),
  taxable boolean not null default false,
  bill_every_months int not null check (bill_every_months between 1 and 60),
  visit_every_months int not null check (visit_every_months between 1 and 60),
  visit_time time,                              -- null: the visit waits for someone to pick a time
  assigned_ghl_user_id text,
  start_on date not null,
  next_bill_on date not null,
  next_visit_on date not null,
  status text not null default 'active' check (status in ('active', 'paused', 'cancelled')),
  paused_until date,
  cancelled_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index service_plans_loc on public.service_plans (location_id, status);

create table public.work_orders (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  number int not null,
  contact_id uuid references public.contacts(id) on delete set null,
  estimate_id uuid references public.estimates(id) on delete set null,
  plan_id uuid references public.service_plans(id) on delete set null,
  kind text not null default 'installation' check (kind in ('installation', 'service', 'delivery', 'other')),
  title text not null check (length(trim(title)) between 1 and 160),
  status text not null default 'unscheduled' check (status in ('unscheduled', 'scheduled', 'on_the_way', 'in_progress', 'completed', 'cancelled')),
  due_on date,                                  -- for visits waiting on a time: roughly when they should happen
  starts_at timestamptz,
  ends_at timestamptz,
  assigned_ghl_user_id text,
  salesperson_ghl_user_id text,
  address text,
  must_read text not null default '' check (length(must_read) <= 1000),
  notes text not null default '' check (length(notes) <= 5000),
  checklist jsonb not null default '[]'::jsonb, -- [{ label, done }]
  lines jsonb not null default '[]'::jsonb,
  discount numeric(12, 2) not null default 0 check (discount >= 0),
  tax_rate numeric(6, 5) not null default 0,
  total numeric(12, 2) not null default 0,
  completed_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (location_id, number),
  unique (estimate_id),                         -- approving an estimate twice can never create two jobs
  check (starts_at is null or ends_at is null or ends_at > starts_at),
  check (status not in ('scheduled', 'on_the_way') or starts_at is not null)
);
create index work_orders_time on public.work_orders (location_id, starts_at);
create index work_orders_open on public.work_orders (location_id, status);
create index work_orders_contact on public.work_orders (contact_id);
create unique index work_orders_plan_visit on public.work_orders (plan_id, due_on) where plan_id is not null;

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  number int not null,
  contact_id uuid references public.contacts(id) on delete set null,
  kind text not null default 'job' check (kind in ('job', 'deposit', 'plan', 'other')),
  estimate_id uuid references public.estimates(id) on delete set null,
  work_order_id uuid references public.work_orders(id) on delete set null,
  plan_id uuid references public.service_plans(id) on delete set null,
  period_on date,                               -- plan invoices: the billing date this one covers
  title text not null check (length(trim(title)) between 1 and 160),
  lines jsonb not null,
  discount numeric(12, 2) not null default 0 check (discount >= 0),
  tax_rate numeric(6, 5) not null default 0,
  tax numeric(12, 2) not null default 0,
  credit numeric(12, 2) not null default 0 check (credit >= 0), -- deposit already invoiced
  total numeric(12, 2) not null check (total >= 0),
  amount_paid numeric(12, 2) not null default 0 check (amount_paid >= 0),
  status text not null default 'draft' check (status in ('draft', 'sent', 'paid', 'void')),
  public_token text not null unique,
  due_on date not null,
  sent_at timestamptz,
  viewed_at timestamptz,
  paid_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (location_id, number)
);
create index invoices_recent on public.invoices (location_id, created_at desc);
create index invoices_open on public.invoices (location_id, due_on) where status in ('draft', 'sent');
create index invoices_contact on public.invoices (contact_id);
create unique index invoices_one_per_job on public.invoices (work_order_id) where work_order_id is not null and status <> 'void';
create unique index invoices_one_deposit on public.invoices (estimate_id) where kind = 'deposit' and status <> 'void';
create unique index invoices_plan_period on public.invoices (plan_id, period_on) where plan_id is not null and period_on is not null;

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  amount numeric(12, 2) not null check (amount > 0),
  method text not null check (method in ('card', 'cash', 'check', 'zelle', 'bank', 'financing', 'other')),
  reference text not null default '' check (length(reference) <= 200),
  received_at timestamptz not null default now(),
  recorded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index payments_time on public.payments (location_id, received_at desc);
create index payments_invoice on public.payments (invoice_id);

-- One row per automatic customer message, so the same reminder is never created twice.
create table public.back_office_messages (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete cascade,
  kind text not null check (kind in ('estimate_follow_up', 'visit_reminder', 'invoice_reminder', 'review_request')),
  dedupe_key text not null,
  outcome text not null check (outcome in ('sent', 'needs_approval', 'skipped')),
  reason text,
  created_at timestamptz not null default now(),
  unique (location_id, dedupe_key)
);
create index back_office_messages_recent on public.back_office_messages (location_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['price_book_items', 'estimates', 'service_plans', 'work_orders', 'invoices'] loop
    execute format('create trigger %I_touch before update on public.%I for each row execute function public.touch_updated_at()', t, t);
  end loop;
  foreach t in array array['back_office_settings', 'document_counters', 'price_book_items', 'estimates', 'service_plans', 'work_orders', 'invoices', 'payments', 'back_office_messages'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

grant select, insert, update on public.back_office_settings, public.estimates, public.service_plans, public.work_orders, public.invoices to authenticated;
grant select, insert, update, delete on public.price_book_items to authenticated;
grant select on public.payments, public.back_office_messages to authenticated; -- payments are written only with their invoice balance

create policy bo_settings_select on public.back_office_settings for select to authenticated
  using (public.has_permission(location_id, 'billing.view') or public.has_permission(location_id, 'jobs.view'));
create policy bo_settings_insert on public.back_office_settings for insert to authenticated with check (public.has_permission(location_id, 'settings.manage'));
create policy bo_settings_update on public.back_office_settings for update to authenticated
  using (public.has_permission(location_id, 'settings.manage')) with check (public.has_permission(location_id, 'settings.manage'));

create policy price_book_select on public.price_book_items for select to authenticated using (public.has_permission(location_id, 'billing.view'));
create policy price_book_write on public.price_book_items for all to authenticated
  using (public.has_permission(location_id, 'billing.edit')) with check (public.has_permission(location_id, 'billing.edit'));

create policy estimates_select on public.estimates for select to authenticated using (public.has_permission(location_id, 'billing.view'));
create policy estimates_insert on public.estimates for insert to authenticated with check (public.has_permission(location_id, 'billing.edit'));
create policy estimates_update on public.estimates for update to authenticated
  using (public.has_permission(location_id, 'billing.edit')) with check (public.has_permission(location_id, 'billing.edit'));

create policy plans_select on public.service_plans for select to authenticated using (public.has_permission(location_id, 'billing.view'));
create policy plans_insert on public.service_plans for insert to authenticated with check (public.has_permission(location_id, 'billing.edit'));
create policy plans_update on public.service_plans for update to authenticated
  using (public.has_permission(location_id, 'billing.edit')) with check (public.has_permission(location_id, 'billing.edit'));

create policy work_orders_select on public.work_orders for select to authenticated using (public.has_permission(location_id, 'jobs.view'));
create policy work_orders_insert on public.work_orders for insert to authenticated with check (public.has_permission(location_id, 'jobs.edit'));
create policy work_orders_update on public.work_orders for update to authenticated
  using (public.has_permission(location_id, 'jobs.edit')) with check (public.has_permission(location_id, 'jobs.edit'));

create policy invoices_select on public.invoices for select to authenticated using (public.has_permission(location_id, 'billing.view'));
create policy invoices_insert on public.invoices for insert to authenticated with check (public.has_permission(location_id, 'billing.edit'));
create policy invoices_update on public.invoices for update to authenticated
  using (public.has_permission(location_id, 'billing.edit')) with check (public.has_permission(location_id, 'billing.edit'));

create policy payments_select on public.payments for select to authenticated using (public.has_permission(location_id, 'billing.view'));
create policy bo_messages_select on public.back_office_messages for select to authenticated using (public.has_permission(location_id, 'billing.view'));
