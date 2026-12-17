-- Steady OS Phase 1 core schema.
-- Every business row carries organization_id + location_id and is protected by row-level security.
-- Mirrored GoHighLevel rows keep ghl_id, the raw payload and ghl_updated_at so an older event can
-- never overwrite newer data.

create extension if not exists pgcrypto;
create extension if not exists citext;

-- ---------------------------------------------------------------------------
-- Tenancy, people and permissions
-- ---------------------------------------------------------------------------

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  -- Brand settings are configurable because the brand identity is still being refined.
  brand jsonb not null default jsonb_build_object(
    'displayName', 'Steady Water Co.',
    'primaryColor', '#0B2545',
    'accentColor', '#5FA8D3',
    'logoUrl', null
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.locations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  slug text not null,
  timezone text not null default 'America/New_York',
  service_zip_codes text[] not null default '{}',
  -- Demo locations hold clearly labelled demonstration data and are excluded from live reporting.
  is_demo boolean not null default false,
  ghl_location_id text,
  quiet_hours_start time not null default '20:00',
  quiet_hours_end time not null default '08:00',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, slug),
  unique (ghl_location_id)
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email citext not null unique,
  full_name text,
  avatar_url text,
  default_location_id uuid references public.locations(id) on delete set null,
  ghl_user_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create type public.app_role as enum (
  'owner', 'executive_admin', 'location_manager', 'marketing_manager', 'sales_rep',
  'appointment_setter', 'technician', 'customer_service', 'accountant'
);

-- location_id null = the role applies to every location in the organization (owners, executive admins).
create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  location_id uuid references public.locations(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  role public.app_role not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index memberships_unique on public.memberships
  (profile_id, organization_id, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid), role);

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  location_id uuid references public.locations(id) on delete cascade,
  email citext not null,
  role public.app_role not null,
  invited_by uuid references public.profiles(id) on delete set null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);
create index invitations_email on public.invitations (email) where accepted_at is null;

-- Mirrors src/lib/auth/permissions.ts. A unit test fails if the two drift apart.
create table public.role_permissions (
  role public.app_role not null,
  permission text not null,
  primary key (role, permission)
);

insert into public.role_permissions (role, permission)
select r.role::public.app_role, p.permission
from (values
  ('owner', array['dashboard.view','actions.view','actions.view_team','leads.view','leads.edit','pipeline.view','pipeline.edit','conversations.view','conversations.reply','appointments.view','appointments.edit','customers.view','customers.edit','marketing.view','finance.view','integrations.manage','settings.manage','users.manage','audit.view']),
  ('executive_admin', array['dashboard.view','actions.view','actions.view_team','leads.view','leads.edit','pipeline.view','pipeline.edit','conversations.view','conversations.reply','appointments.view','appointments.edit','customers.view','customers.edit','marketing.view','finance.view','integrations.manage','settings.manage','audit.view']),
  ('location_manager', array['dashboard.view','actions.view','actions.view_team','leads.view','leads.edit','pipeline.view','pipeline.edit','conversations.view','conversations.reply','appointments.view','appointments.edit','customers.view','customers.edit','marketing.view','finance.view']),
  ('marketing_manager', array['actions.view','leads.view','pipeline.view','customers.view','marketing.view']),
  ('sales_rep', array['actions.view','leads.view','leads.edit','pipeline.view','pipeline.edit','conversations.view','conversations.reply','appointments.view','appointments.edit','customers.view','customers.edit']),
  ('appointment_setter', array['actions.view','leads.view','leads.edit','pipeline.view','pipeline.edit','conversations.view','conversations.reply','appointments.view','appointments.edit','customers.view']),
  ('technician', array['actions.view','appointments.view','customers.view']),
  ('customer_service', array['actions.view','leads.view','pipeline.view','conversations.view','conversations.reply','appointments.view','appointments.edit','customers.view','customers.edit']),
  ('accountant', array['actions.view','dashboard.view','finance.view','customers.view'])
) as r(role, perms), unnest(r.perms) as p(permission);

-- ---------------------------------------------------------------------------
-- Authorization helpers used by every RLS policy.
-- SECURITY DEFINER so policies can read memberships without recursive RLS checks.
-- ---------------------------------------------------------------------------

create or replace function public.user_location_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select l.id
  from public.locations l
  join public.memberships m on m.organization_id = l.organization_id
  where m.profile_id = auth.uid()
    and m.active
    and (m.location_id is null or m.location_id = l.id)
$$;

create or replace function public.has_permission(p_location uuid, p_permission text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.memberships m
    join public.locations l on l.organization_id = m.organization_id
    join public.role_permissions rp on rp.role = m.role
    where m.profile_id = auth.uid()
      and m.active
      and l.id = p_location
      and (m.location_id is null or m.location_id = l.id)
      and rp.permission = p_permission
  )
$$;

create or replace function public.has_org_permission(p_org uuid, p_permission text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.memberships m
    join public.role_permissions rp on rp.role = m.role
    where m.profile_id = auth.uid()
      and m.active
      and m.organization_id = p_org
      and m.location_id is null
      and rp.permission = p_permission
  )
$$;

create or replace function public.is_org_member(p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.memberships m
    where m.profile_id = auth.uid() and m.active and m.organization_id = p_org
  )
$$;

-- New auth users get a profile, and any open invitations become memberships.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;

  insert into public.memberships (organization_id, location_id, profile_id, role)
  select i.organization_id, i.location_id, new.id, i.role
  from public.invitations i
  where i.email = new.email and i.accepted_at is null
  on conflict do nothing;

  update public.invitations set accepted_at = now()
  where email = new.email and accepted_at is null;

  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Integrations, webhooks, jobs and sync bookkeeping
-- ---------------------------------------------------------------------------

create type public.integration_status as enum (
  'connected', 'disconnected', 'pending_configuration', 'unavailable', 'sandbox', 'needs_reconnect', 'error'
);

create table public.integration_connections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  location_id uuid references public.locations(id) on delete cascade,
  provider text not null,
  status public.integration_status not null default 'disconnected',
  auth_type text,                   -- 'oauth' | 'private_token'
  external_account_id text,         -- e.g. GoHighLevel locationId
  scopes text[] not null default '{}',
  last_sync_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  last_error_at timestamptz,
  connected_by uuid references public.profiles(id) on delete set null,
  connected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index integration_connections_unique
  on public.integration_connections (provider, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- Encrypted tokens. No RLS policy grants access, so only the service role can read this table.
create table public.integration_secrets (
  connection_id uuid primary key references public.integration_connections(id) on delete cascade,
  access_token_enc text,
  refresh_token_enc text,
  access_token_expires_at timestamptz,
  refresh_lock_until timestamptz,
  updated_at timestamptz not null default now()
);

create table public.oauth_states (
  state text primary key,
  provider text not null,
  location_id uuid not null references public.locations(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table public.integration_activity (
  id bigint generated always as identity primary key,
  connection_id uuid not null references public.integration_connections(id) on delete cascade,
  level text not null check (level in ('info', 'warn', 'error')),
  message text not null,
  detail jsonb,
  created_at timestamptz not null default now()
);
create index integration_activity_conn on public.integration_activity (connection_id, created_at desc);

create table public.webhook_events (
  id bigint generated always as identity primary key,
  provider text not null,
  event_id text not null,
  event_type text,
  location_ref text,
  signature_valid boolean not null,
  payload jsonb not null,
  status text not null default 'received' check (status in ('received', 'processed', 'echo', 'ignored', 'failed')),
  error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (provider, event_id)
);
create index webhook_events_received on public.webhook_events (received_at);

create table public.jobs (
  id bigint generated always as identity primary key,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  location_id uuid references public.locations(id) on delete cascade,
  idempotency_key text unique,
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'dead')),
  attempts int not null default 0,
  max_attempts int not null default 8,
  run_after timestamptz not null default now(),
  locked_until timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index jobs_ready on public.jobs (run_after) where status = 'queued';

create table public.sync_runs (
  id bigint generated always as identity primary key,
  connection_id uuid not null references public.integration_connections(id) on delete cascade,
  kind text not null,               -- 'initial' | 'reconcile' | 'entity'
  entity text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  records_upserted int not null default 0,
  errors int not null default 0,
  error text
);

-- Every write Steady OS sends to GoHighLevel. Used to recognise our own echoes and stop sync loops.
create table public.outbound_writes (
  id bigint generated always as identity primary key,
  location_id uuid not null references public.locations(id) on delete cascade,
  entity text not null,
  ghl_id text not null,
  fields_hash text not null,
  sent_at timestamptz not null default now()
);
create index outbound_writes_lookup on public.outbound_writes (entity, ghl_id, sent_at desc);

-- GoHighLevel users, so assignments can be shown and mapped to Steady OS profiles.
create table public.ghl_users (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  ghl_id text not null,
  name text,
  email citext,
  profile_id uuid references public.profiles(id) on delete set null,
  raw jsonb,
  unique (location_id, ghl_id)
);

-- ---------------------------------------------------------------------------
-- Mirrored CRM data (GoHighLevel is the source of truth)
-- ---------------------------------------------------------------------------

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  ghl_id text,
  first_name text,
  last_name text,
  full_name text generated always as (nullif(trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')), '')) stored,
  email citext,
  phone text,
  address1 text,
  city text,
  state text,
  postal_code text,
  source text,
  tags text[] not null default '{}',
  dnd boolean not null default false,
  dnd_settings jsonb,
  assigned_ghl_user_id text,
  lifecycle text not null default 'lead' check (lifecycle in ('lead', 'customer', 'archived')),
  customer_concerns text,
  custom_fields jsonb,
  ghl_created_at timestamptz,
  ghl_updated_at timestamptz,
  first_contacted_at timestamptz,   -- first outbound human or automated touch, for response time
  raw jsonb,
  sync_state text not null default 'synced' check (sync_state in ('synced', 'pending_push', 'push_failed', 'local_only')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (location_id, ghl_id)
);
create index contacts_loc_created on public.contacts (location_id, ghl_created_at desc);
create index contacts_phone on public.contacts (location_id, phone);
create index contacts_email on public.contacts (location_id, email);
create index contacts_search on public.contacts using gin (
  to_tsvector('simple', coalesce(first_name, '') || ' ' || coalesce(last_name, '') || ' ' || coalesce(email::text, '') || ' ' || coalesce(phone, ''))
);

create table public.lead_attribution (
  contact_id uuid primary key references public.contacts(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  first_source text,
  first_medium text,
  first_campaign text,
  first_ad_set text,
  first_ad text,
  first_landing_page text,
  first_referrer text,
  first_touch_at timestamptz,
  last_source text,
  last_medium text,
  last_campaign text,
  last_ad text,
  last_landing_page text,
  last_touch_at timestamptz,
  utm jsonb,
  click_ids jsonb,                 -- gclid, fbclid, wbraid, gbraid when present
  updated_at timestamptz not null default now()
);

create table public.consent_records (
  id bigint generated always as identity primary key,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  channel text not null check (channel in ('sms', 'email', 'call', 'all')),
  status text not null check (status in ('granted', 'revoked', 'unknown')),
  method text,                     -- 'form', 'ghl_dnd', 'stop_keyword', 'manual'
  evidence jsonb,
  recorded_by uuid references public.profiles(id) on delete set null,
  recorded_at timestamptz not null default now()
);
create index consent_contact on public.consent_records (contact_id, recorded_at desc);

-- The 16 default Steady OS stages. GoHighLevel stages are mapped onto them for reporting.
create type public.steady_stage as enum (
  'new_lead', 'attempting_contact', 'contacted', 'qualified', 'water_test_booked', 'appointment_confirmed',
  'water_test_completed', 'estimate_sent', 'follow_up_required', 'financing_pending', 'closed_won',
  'installation_scheduled', 'installation_completed', 'active_customer', 'closed_lost', 'long_term_nurture'
);

create table public.pipelines (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  ghl_id text,
  name text not null,
  is_default boolean not null default false,
  raw jsonb,
  unique (location_id, ghl_id)
);

create table public.pipeline_stages (
  id uuid primary key default gen_random_uuid(),
  pipeline_id uuid not null references public.pipelines(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  ghl_id text,
  name text not null,
  position int not null,
  steady_stage public.steady_stage,
  unique (pipeline_id, ghl_id)
);

create table public.opportunities (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  ghl_id text,
  contact_id uuid references public.contacts(id) on delete set null,
  pipeline_id uuid references public.pipelines(id) on delete set null,
  stage_id uuid references public.pipeline_stages(id) on delete set null,
  name text,
  status text not null default 'open' check (status in ('open', 'won', 'lost', 'abandoned')),
  monetary_value numeric(12, 2) not null default 0,
  assigned_ghl_user_id text,
  source text,
  lost_reason text,
  next_action text,
  next_action_due timestamptz,
  stage_entered_at timestamptz,
  won_at timestamptz,
  ghl_created_at timestamptz,
  ghl_updated_at timestamptz,
  raw jsonb,
  sync_state text not null default 'synced' check (sync_state in ('synced', 'pending_push', 'push_failed', 'local_only')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (location_id, ghl_id)
);
create index opportunities_stage on public.opportunities (location_id, stage_id) where status = 'open';
create index opportunities_contact on public.opportunities (contact_id);

create table public.opportunity_stage_history (
  id bigint generated always as identity primary key,
  opportunity_id uuid not null references public.opportunities(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  from_stage_id uuid references public.pipeline_stages(id) on delete set null,
  to_stage_id uuid references public.pipeline_stages(id) on delete set null,
  from_status text,
  to_status text,
  changed_by uuid references public.profiles(id) on delete set null,
  source text not null default 'ghl' check (source in ('ghl', 'steady_os')),
  changed_at timestamptz not null default now()
);
create index stage_history_opp on public.opportunity_stage_history (opportunity_id, changed_at);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  ghl_id text,
  contact_id uuid references public.contacts(id) on delete cascade,
  last_message_at timestamptz,
  last_message_preview text,
  last_message_direction text,
  unread_count int not null default 0,
  assigned_to uuid references public.profiles(id) on delete set null,
  status text not null default 'open' check (status in ('open', 'resolved')),
  raw jsonb,
  updated_at timestamptz not null default now(),
  unique (location_id, ghl_id)
);
create index conversations_recent on public.conversations (location_id, last_message_at desc);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete cascade,
  ghl_id text,
  channel text not null,           -- 'sms', 'email', 'call', 'voicemail', 'webchat', 'facebook', 'instagram', 'gmb', 'other'
  direction text not null check (direction in ('inbound', 'outbound')),
  body text,
  subject text,
  status text,
  call_duration_seconds int,
  sent_by uuid references public.profiles(id) on delete set null,
  sent_at timestamptz not null,
  raw jsonb,
  unique (location_id, ghl_id)
);
create index messages_conv on public.messages (conversation_id, sent_at);
create index messages_contact on public.messages (contact_id, sent_at);

create table public.internal_notes (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete cascade,
  opportunity_id uuid references public.opportunities(id) on delete cascade,
  body text not null check (length(body) between 1 and 10000),
  author_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index notes_contact on public.internal_notes (contact_id, created_at desc);

create table public.calendars (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  ghl_id text,
  name text not null,
  kind text not null default 'other' check (kind in ('water_test', 'installation', 'service', 'other')),
  raw jsonb,
  unique (location_id, ghl_id)
);

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  ghl_id text,
  calendar_id uuid references public.calendars(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  title text,
  kind text not null default 'other' check (kind in ('water_test', 'installation', 'service', 'other')),
  status text not null default 'booked' check (status in ('booked', 'confirmed', 'showed', 'noshow', 'cancelled', 'invalid')),
  starts_at timestamptz not null,
  ends_at timestamptz,
  address text,
  assigned_ghl_user_id text,
  ghl_created_at timestamptz,
  ghl_updated_at timestamptz,
  raw jsonb,
  unique (location_id, ghl_id)
);
create index appointments_time on public.appointments (location_id, starts_at);

-- ---------------------------------------------------------------------------
-- Steady OS-owned data
-- ---------------------------------------------------------------------------

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  kind text not null,              -- matches a rule id in src/lib/actions/rules.ts
  title text not null,
  recommended_action text not null,
  priority_score int not null check (priority_score between 0 and 100),
  priority_reasons text[] not null default '{}',
  owner_id uuid references public.profiles(id) on delete set null,
  owner_ghl_user_id text,
  due_at timestamptz,
  contact_id uuid references public.contacts(id) on delete cascade,
  opportunity_id uuid references public.opportunities(id) on delete cascade,
  appointment_id uuid references public.appointments(id) on delete cascade,
  potential_value numeric(12, 2),
  status text not null default 'open' check (status in ('open', 'done', 'snoozed', 'dismissed', 'resolved')),
  snoozed_until timestamptz,
  dedupe_key text not null,
  completed_by uuid references public.profiles(id) on delete set null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (location_id, dedupe_key)
);
create index tasks_open on public.tasks (location_id, priority_score desc) where status = 'open';

create table public.metric_targets (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  metric_id text not null,
  period text not null check (period in ('week', 'month')),
  target numeric not null,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (location_id, metric_id, period)
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  location_id uuid references public.locations(id) on delete cascade,
  kind text not null,
  title text not null,
  body text,
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_unread on public.notifications (profile_id, created_at desc) where read_at is null;

create table public.audit_log (
  id bigint generated always as identity primary key,
  organization_id uuid references public.organizations(id) on delete set null,
  location_id uuid references public.locations(id) on delete set null,
  actor_id uuid,                   -- null = system (worker, webhook)
  actor_kind text not null default 'user' check (actor_kind in ('user', 'system', 'ai')),
  action text not null,
  entity text,
  entity_id text,
  before jsonb,
  after jsonb,
  ip text,
  created_at timestamptz not null default now()
);
create index audit_log_org on public.audit_log (organization_id, created_at desc);

create or replace function public.write_audit(
  p_location uuid, p_action text, p_entity text, p_entity_id text, p_before jsonb, p_after jsonb, p_ip text
) returns void
language plpgsql security definer set search_path = public as $$
declare v_org uuid;
begin
  if p_location is not null then
    if not (p_location in (select public.user_location_ids())) then
      raise exception 'not allowed';
    end if;
    select organization_id into v_org from public.locations where id = p_location;
  end if;
  insert into public.audit_log (organization_id, location_id, actor_id, action, entity, entity_id, before, after, ip)
  values (v_org, p_location, auth.uid(), p_action, p_entity, p_entity_id, p_before, p_after, p_ip);
end $$;

-- updated_at maintenance
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

do $$
declare t text;
begin
  foreach t in array array['organizations','locations','profiles','integration_connections','contacts','opportunities','tasks','jobs','conversations']
  loop
    execute format('create trigger %I_touch before update on public.%I for each row execute function public.touch_updated_at()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table public.organizations enable row level security;
alter table public.locations enable row level security;
alter table public.profiles enable row level security;
alter table public.memberships enable row level security;
alter table public.invitations enable row level security;
alter table public.role_permissions enable row level security;
alter table public.integration_connections enable row level security;
alter table public.integration_secrets enable row level security;
alter table public.oauth_states enable row level security;
alter table public.integration_activity enable row level security;
alter table public.webhook_events enable row level security;
alter table public.jobs enable row level security;
alter table public.sync_runs enable row level security;
alter table public.outbound_writes enable row level security;
alter table public.ghl_users enable row level security;
alter table public.contacts enable row level security;
alter table public.lead_attribution enable row level security;
alter table public.consent_records enable row level security;
alter table public.pipelines enable row level security;
alter table public.pipeline_stages enable row level security;
alter table public.opportunities enable row level security;
alter table public.opportunity_stage_history enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.internal_notes enable row level security;
alter table public.calendars enable row level security;
alter table public.appointments enable row level security;
alter table public.tasks enable row level security;
alter table public.metric_targets enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_log enable row level security;

-- Organizations and locations
create policy org_select on public.organizations for select to authenticated using (public.is_org_member(id));
create policy org_update on public.organizations for update to authenticated
  using (public.has_org_permission(id, 'settings.manage')) with check (public.has_org_permission(id, 'settings.manage'));

create policy loc_select on public.locations for select to authenticated using (id in (select public.user_location_ids()));
create policy loc_update on public.locations for update to authenticated
  using (public.has_permission(id, 'settings.manage')) with check (public.has_permission(id, 'settings.manage'));

-- Profiles: yourself, plus colleagues in an organization you belong to
create policy profiles_select on public.profiles for select to authenticated using (
  id = auth.uid() or exists (
    select 1 from public.memberships m
    where m.profile_id = profiles.id and public.is_org_member(m.organization_id)
  )
);
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy memberships_select on public.memberships for select to authenticated
  using (profile_id = auth.uid() or public.has_org_permission(organization_id, 'users.manage'));
create policy memberships_manage on public.memberships for all to authenticated
  using (public.has_org_permission(organization_id, 'users.manage'))
  with check (public.has_org_permission(organization_id, 'users.manage'));

create policy invitations_manage on public.invitations for all to authenticated
  using (public.has_org_permission(organization_id, 'users.manage'))
  with check (public.has_org_permission(organization_id, 'users.manage'));

create policy role_permissions_read on public.role_permissions for select to authenticated using (true);

-- Integrations: status is visible to managers; secrets, states, webhooks, jobs and outbound writes have no
-- policies at all, so only the service role (worker, webhook handlers) can touch them.
create policy integrations_select on public.integration_connections for select to authenticated
  using (location_id is not null and public.has_permission(location_id, 'integrations.manage'));
create policy integration_activity_select on public.integration_activity for select to authenticated
  using (exists (
    select 1 from public.integration_connections c
    where c.id = integration_activity.connection_id and c.location_id is not null
      and public.has_permission(c.location_id, 'integrations.manage')
  ));
create policy sync_runs_select on public.sync_runs for select to authenticated
  using (exists (
    select 1 from public.integration_connections c
    where c.id = sync_runs.connection_id and c.location_id is not null
      and public.has_permission(c.location_id, 'integrations.manage')
  ));

create policy ghl_users_select on public.ghl_users for select to authenticated
  using (location_id in (select public.user_location_ids()));

-- CRM mirror
create policy contacts_select on public.contacts for select to authenticated
  using (public.has_permission(location_id, 'customers.view') or public.has_permission(location_id, 'leads.view'));
create policy contacts_insert on public.contacts for insert to authenticated
  with check (public.has_permission(location_id, 'leads.edit'));
create policy contacts_update on public.contacts for update to authenticated
  using (public.has_permission(location_id, 'leads.edit') or public.has_permission(location_id, 'customers.edit'))
  with check (public.has_permission(location_id, 'leads.edit') or public.has_permission(location_id, 'customers.edit'));

create policy attribution_select on public.lead_attribution for select to authenticated
  using (public.has_permission(location_id, 'leads.view') or public.has_permission(location_id, 'marketing.view'));

create policy consent_select on public.consent_records for select to authenticated
  using (public.has_permission(location_id, 'customers.view') or public.has_permission(location_id, 'leads.view'));
create policy consent_insert on public.consent_records for insert to authenticated
  with check (
    (public.has_permission(location_id, 'leads.edit') or public.has_permission(location_id, 'customers.edit'))
    and recorded_by = auth.uid()
  );

create policy pipelines_select on public.pipelines for select to authenticated
  using (public.has_permission(location_id, 'pipeline.view'));
create policy stages_select on public.pipeline_stages for select to authenticated
  using (public.has_permission(location_id, 'pipeline.view'));
create policy stages_update on public.pipeline_stages for update to authenticated
  using (public.has_permission(location_id, 'settings.manage')) with check (public.has_permission(location_id, 'settings.manage'));

create policy opps_select on public.opportunities for select to authenticated
  using (public.has_permission(location_id, 'pipeline.view'));
create policy opps_insert on public.opportunities for insert to authenticated
  with check (public.has_permission(location_id, 'pipeline.edit'));
create policy opps_update on public.opportunities for update to authenticated
  using (public.has_permission(location_id, 'pipeline.edit')) with check (public.has_permission(location_id, 'pipeline.edit'));

create policy stage_history_select on public.opportunity_stage_history for select to authenticated
  using (public.has_permission(location_id, 'pipeline.view'));
create policy stage_history_insert on public.opportunity_stage_history for insert to authenticated
  with check (public.has_permission(location_id, 'pipeline.edit') and changed_by = auth.uid());

create policy conversations_select on public.conversations for select to authenticated
  using (public.has_permission(location_id, 'conversations.view'));
create policy conversations_update on public.conversations for update to authenticated
  using (public.has_permission(location_id, 'conversations.reply')) with check (public.has_permission(location_id, 'conversations.reply'));

create policy messages_select on public.messages for select to authenticated
  using (public.has_permission(location_id, 'conversations.view'));
create policy messages_insert on public.messages for insert to authenticated
  with check (public.has_permission(location_id, 'conversations.reply') and sent_by = auth.uid());

create policy notes_select on public.internal_notes for select to authenticated
  using (public.has_permission(location_id, 'customers.view') or public.has_permission(location_id, 'leads.view'));
create policy notes_insert on public.internal_notes for insert to authenticated
  with check (
    (public.has_permission(location_id, 'customers.view') or public.has_permission(location_id, 'leads.view'))
    and author_id = auth.uid()
  );

create policy calendars_select on public.calendars for select to authenticated
  using (public.has_permission(location_id, 'appointments.view'));
create policy calendars_update on public.calendars for update to authenticated
  using (public.has_permission(location_id, 'settings.manage')) with check (public.has_permission(location_id, 'settings.manage'));

create policy appointments_select on public.appointments for select to authenticated
  using (public.has_permission(location_id, 'appointments.view'));
create policy appointments_update on public.appointments for update to authenticated
  using (public.has_permission(location_id, 'appointments.edit')) with check (public.has_permission(location_id, 'appointments.edit'));

-- Tasks: team view for managers, otherwise only your own or unassigned tasks
create policy tasks_select on public.tasks for select to authenticated using (
  public.has_permission(location_id, 'actions.view_team')
  or (public.has_permission(location_id, 'actions.view') and (owner_id = auth.uid() or owner_id is null))
);
create policy tasks_update on public.tasks for update to authenticated using (
  public.has_permission(location_id, 'actions.view_team')
  or (public.has_permission(location_id, 'actions.view') and (owner_id = auth.uid() or owner_id is null))
) with check (location_id in (select public.user_location_ids()));

create policy targets_select on public.metric_targets for select to authenticated
  using (public.has_permission(location_id, 'dashboard.view'));
create policy targets_write on public.metric_targets for all to authenticated
  using (public.has_permission(location_id, 'settings.manage')) with check (public.has_permission(location_id, 'settings.manage'));

create policy notifications_own on public.notifications for select to authenticated using (profile_id = auth.uid());
create policy notifications_mark on public.notifications for update to authenticated
  using (profile_id = auth.uid()) with check (profile_id = auth.uid());

create policy audit_select on public.audit_log for select to authenticated
  using (organization_id is not null and public.has_org_permission(organization_id, 'audit.view'));

-- The anon role never reads business data; sign-in goes through Supabase Auth, not table access.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant all on all tables in schema public to service_role;
-- System-only tables: no user role may touch them at all, even before RLS is consulted.
revoke all on public.integration_secrets, public.oauth_states, public.webhook_events, public.jobs, public.outbound_writes
  from authenticated;
grant all on all sequences in schema public to service_role;
