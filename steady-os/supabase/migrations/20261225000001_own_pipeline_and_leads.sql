-- Steady CRM without GoHighLevel, part 2: its own pipeline and team list, website and Facebook leads, and alerts to the owner's cell.
-- Everything starts switched off, so nothing changes for a location until someone turns a part on in Settings.

alter table public.channel_settings
  add column pipeline_via text not null default 'gohighlevel' check (pipeline_via in ('gohighlevel', 'steady_os')),
  add column pipeline_since timestamptz,               -- new leads from here on get a deal by themselves
  add column lead_on boolean not null default false,   -- website form, chat button and the address other forms send to
  add column lead_key text unique,                     -- names the location in public addresses
  add column lead_title text not null default 'Ask us about your water' check (length(lead_title) between 1 and 80),
  add column alert_phone text check (alert_phone ~ '^\+1[0-9]{10}$'),
  add column alerts text[] not null default '{}' check (alerts <@ array['new_lead', 'booking', 'missed_call', 'text']);

-- People added here have an id that starts with own_. Someone who left stays on old records but can't be picked.
alter table public.ghl_users add column active boolean not null default true;

-- True when this location's deals live here and not in GoHighLevel.
create function public.own_pipeline(loc uuid) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.channel_settings where location_id = loc and pipeline_via = 'steady_os') $$;
revoke all on function public.own_pipeline(uuid) from public, anon;
grant execute on function public.own_pipeline(uuid) to authenticated, service_role;

-- The Facebook page a location's lead forms belong to. Holds an encrypted token, so only the server can read it.
create table public.meta_pages (
  location_id uuid primary key references public.locations(id) on delete cascade,
  page_id text not null unique check (page_id ~ '^[0-9]{5,30}$'),
  page_name text not null,
  token_enc text not null,
  connected_at timestamptz not null default now(),
  last_lead_at timestamptz,
  last_error text
);
alter table public.meta_pages enable row level security;
revoke all on public.meta_pages from anon, authenticated;
grant all on public.meta_pages to service_role;
