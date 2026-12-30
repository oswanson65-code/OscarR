-- Flyra connection: which record here is which record in Flyra, so nothing is entered or stored twice.
alter table public.contacts add column flyra_customer_id text, add column flyra_lead_id text;
alter table public.ghl_users add column flyra_id text;
alter table public.work_orders add column flyra_id text, add column flyra_pushed_at timestamptz, add column flyra_seen_at timestamptz,
  add column description text not null default '', add column crew text[] not null default '{}';
alter table public.opportunities add column flyra_id text, add column flyra_pushed_at timestamptz;
alter table public.estimates add column flyra_id text;
alter table public.conversations add column flyra_id text;

create unique index contacts_flyra_customer on public.contacts (location_id, flyra_customer_id) where flyra_customer_id is not null;
create unique index contacts_flyra_lead on public.contacts (location_id, flyra_lead_id) where flyra_lead_id is not null;
create unique index ghl_users_flyra on public.ghl_users (location_id, flyra_id) where flyra_id is not null;
create unique index work_orders_flyra on public.work_orders (location_id, flyra_id) where flyra_id is not null;
create unique index opportunities_flyra on public.opportunities (location_id, flyra_id) where flyra_id is not null;
create unique index estimates_flyra on public.estimates (location_id, flyra_id) where flyra_id is not null;
create unique index conversations_flyra on public.conversations (location_id, flyra_id) where flyra_id is not null;

-- An estimate made in Flyra has its customer page there, so it has no link here.
alter table public.estimates alter column public_token drop not null;
alter table public.estimates add constraint estimates_token_check check (public_token is not null or flyra_id is not null);

alter table public.channel_settings drop constraint channel_settings_sms_via_check;
alter table public.channel_settings add constraint channel_settings_sms_via_check check (sms_via in ('gohighlevel', 'twilio', 'flyra'));

-- When the next automatic refresh is due. Taking the slot moves it on, so many open tabs still cause one refresh.
alter table public.integration_connections add column next_sync_at timestamptz;

alter table public.opportunity_stage_history drop constraint opportunity_stage_history_source_check;
alter table public.opportunity_stage_history add constraint opportunity_stage_history_source_check check (source in ('ghl', 'steady_os', 'flyra'));
