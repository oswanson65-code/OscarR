-- Steady CRM without GoHighLevel, part 1: its own booking page, follow-up schedules, and texting, calling and email.
-- Everything starts switched off, so nothing changes for a location until someone turns a part on in Settings.

create table public.channel_settings (
  location_id uuid primary key references public.locations(id) on delete cascade,
  -- Which service carries messages for this location.
  sms_via text not null default 'gohighlevel' check (sms_via in ('gohighlevel', 'twilio')),
  email_via text not null default 'gohighlevel' check (email_via in ('gohighlevel', 'resend')),
  phone_number text unique check (phone_number ~ '^\+1[0-9]{10}$'),
  forward_to text check (forward_to ~ '^\+1[0-9]{10}$'),
  missed_call_text text not null default '' check (length(missed_call_text) <= 600), -- empty: no text back
  email_from text check (length(email_from) <= 200),
  email_reply_to text check (length(email_reply_to) <= 200),
  mailing_address text not null default '' check (length(mailing_address) <= 300),
  booking_on boolean not null default false,
  booking_slug text unique check (booking_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(booking_slug) between 3 and 60), -- /book/<slug>, unique across every company
  booking_title text not null default 'Book your free water test' check (length(booking_title) between 1 and 120),
  booking_intro text not null default 'We come to your home, test your water and show you the results.' check (length(booking_intro) <= 400),
  booking_host text,                                   -- team member who runs water tests; empty = anyone's visits block a time
  booking_minutes int not null default 60 check (booking_minutes between 15 and 480),
  booking_gap_minutes int not null default 30 check (booking_gap_minutes between 0 and 240),
  booking_lead_hours int not null default 4 check (booking_lead_hours between 0 and 168),
  booking_days_ahead int not null default 21 check (booking_days_ahead between 1 and 90),
  booking_hours jsonb not null default '{}'::jsonb,    -- { "1": ["08:00", "17:00"], ... }, 0 = Sunday; empty = the defaults
  booking_days_off date[] not null default '{}',       -- holidays and vacations
  followup_mode text not null default 'off' check (followup_mode in ('off', 'approve', 'auto')),
  followups jsonb not null default '{}'::jsonb,        -- per schedule: { on, since, texts }
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- One row per follow-up step, so a step is never sent twice.
create table public.followup_sends (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  schedule text not null check (schedule in ('new_lead', 'water_test', 'quote')),
  step int not null,
  dedupe_key text not null,
  outcome text not null check (outcome in ('sent', 'needs_approval', 'skipped')),
  reason text,
  created_at timestamptz not null default now(),
  unique (location_id, dedupe_key)
);
create index followup_sends_recent on public.followup_sends (location_id, created_at desc);

alter table public.appointments
  add column source text not null default 'gohighlevel' check (source in ('gohighlevel', 'steady_os')),
  add column public_token text unique,
  add column created_at timestamptz not null default now();

alter table public.messages
  add column provider text,
  add column provider_id text;
create unique index messages_provider on public.messages (provider, provider_id) where provider_id is not null;

-- Set when a customer opts out directly with us (STOP or an unsubscribe link). A GoHighLevel sync can't undo it.
alter table public.contacts add column opted_out_at timestamptz;

alter table public.channel_settings enable row level security;
alter table public.followup_sends enable row level security;
revoke all on public.channel_settings, public.followup_sends from anon, authenticated;
grant all on public.channel_settings, public.followup_sends to service_role;
grant select, insert, update on public.channel_settings to authenticated;
grant select on public.followup_sends to authenticated;

create policy channel_settings_select on public.channel_settings for select to authenticated
  using (public.has_permission(location_id, 'settings.manage') or public.has_permission(location_id, 'appointments.view'));
create policy channel_settings_insert on public.channel_settings for insert to authenticated with check (public.has_permission(location_id, 'settings.manage'));
create policy channel_settings_update on public.channel_settings for update to authenticated
  using (public.has_permission(location_id, 'settings.manage')) with check (public.has_permission(location_id, 'settings.manage'));
create policy followup_sends_select on public.followup_sends for select to authenticated using (public.has_permission(location_id, 'leads.view'));
