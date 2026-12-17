-- Steady OS Phase 2: Steady AI, approvals, AI audit history, rules-based lead scoring and automation management.
-- Every table carries location_id and is protected by row-level security, like the Phase 1 schema.

-- ---------------------------------------------------------------------------
-- New permissions (mirrors src/lib/auth/permissions.ts; a unit test fails if they drift apart)
--   ai.use              ask Steady AI questions (each tool still checks the module permission it reads)
--   ai.approve          approve or reject actions Steady AI or an automation proposed
--   automations.manage  turn automations on or off, change their settings and test them
-- ---------------------------------------------------------------------------

insert into public.role_permissions (role, permission)
select r.role::public.app_role, p.permission
from (values
  ('owner', array['ai.use', 'ai.approve', 'automations.manage']),
  ('executive_admin', array['ai.use', 'ai.approve', 'automations.manage']),
  ('location_manager', array['ai.use', 'ai.approve', 'automations.manage']),
  ('marketing_manager', array['ai.use']),
  ('sales_rep', array['ai.use', 'ai.approve']),
  ('appointment_setter', array['ai.use', 'ai.approve']),
  ('technician', array['ai.use']),
  ('customer_service', array['ai.use', 'ai.approve']),
  ('accountant', array['ai.use'])
) as r(role, perms), unnest(r.perms) as p(permission)
on conflict do nothing;

-- Audit entries written on behalf of a user by Steady AI or an automation (actor_kind = 'ai').
create or replace function public.write_ai_audit(
  p_location uuid, p_action text, p_entity text, p_entity_id text, p_after jsonb
) returns void
language plpgsql security definer set search_path = public as $$
declare v_org uuid;
begin
  if not (p_location in (select public.user_location_ids())) then
    raise exception 'not allowed';
  end if;
  select organization_id into v_org from public.locations where id = p_location;
  insert into public.audit_log (organization_id, location_id, actor_id, actor_kind, action, entity, entity_id, after)
  values (v_org, p_location, auth.uid(), 'ai', p_action, p_entity, p_entity_id, p_after);
end $$;

-- ---------------------------------------------------------------------------
-- Steady AI conversations
-- ---------------------------------------------------------------------------

create table public.ai_threads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  title text not null default 'New conversation',
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ai_threads_owner on public.ai_threads (profile_id, updated_at desc);

-- One row per message in the model conversation, stored exactly as sent to or received from the API so a
-- conversation can be replayed without edits. kind = 'notice' rows are shown to the user but never replayed.
create table public.ai_messages (
  id bigint generated always as identity primary key,
  thread_id uuid not null references public.ai_threads(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  kind text not null check (kind in ('user', 'assistant', 'tool_results', 'notice')),
  content jsonb not null,
  text text,                       -- plain text for display and search
  model text,
  usage jsonb,
  created_at timestamptz not null default now()
);
create index ai_messages_thread on public.ai_messages (thread_id, id);
create index ai_messages_search on public.ai_messages using gin (to_tsvector('english', coalesce(text, '')));

-- Every tool Steady AI ran, with its input, outcome and timing: the AI activity history.
create table public.ai_tool_calls (
  id bigint generated always as identity primary key,
  thread_id uuid references public.ai_threads(id) on delete set null,
  location_id uuid not null references public.locations(id) on delete cascade,
  profile_id uuid references public.profiles(id) on delete set null,
  tool_use_id text not null,
  tool_name text not null,
  input jsonb not null,
  status text not null check (status in ('ok', 'error', 'denied', 'invalid_input', 'approval_requested')),
  result_summary text,
  record_count int,
  approval_id uuid,
  duration_ms int,
  created_at timestamptz not null default now()
);
create index ai_tool_calls_loc on public.ai_tool_calls (location_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Approvals: nothing Steady AI or an automation proposes happens until a person approves it.
-- ---------------------------------------------------------------------------

create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  kind text not null check (kind in ('send_message', 'move_opportunity', 'add_note', 'create_task')),
  title text not null,
  summary text,
  payload jsonb not null,
  contact_id uuid references public.contacts(id) on delete cascade,
  source text not null check (source in ('steady_ai', 'automation')),
  requested_by uuid references public.profiles(id) on delete set null,
  thread_id uuid references public.ai_threads(id) on delete set null,
  automation_id uuid,
  status text not null default 'pending'
    check (status in ('pending', 'rejected', 'executed', 'scheduled', 'failed', 'expired')),
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  decision_note text,
  executed_at timestamptz,
  result jsonb,
  error text,
  expires_at timestamptz not null default now() + interval '7 days',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index approvals_pending on public.approvals (location_id, created_at desc) where status = 'pending';
create index approvals_contact on public.approvals (contact_id);

-- ---------------------------------------------------------------------------
-- Rules-based lead scoring (0 to 100) with per-location weights and employee overrides
-- ---------------------------------------------------------------------------

create table public.lead_scoring_config (
  location_id uuid primary key references public.locations(id) on delete cascade,
  weights jsonb not null default '{}'::jsonb,   -- factor id -> points; missing factors use the defaults in code
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table public.lead_scores (
  contact_id uuid primary key references public.contacts(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  score int not null check (score between 0 and 100),
  factors jsonb not null default '[]'::jsonb,     -- [{ id, label, points }]
  computed_at timestamptz not null default now(),
  override_score int check (override_score between 0 and 100),
  override_reason text,
  overridden_by uuid references public.profiles(id) on delete set null,
  overridden_at timestamptz
);
create index lead_scores_rank on public.lead_scores (location_id, (coalesce(override_score, score)) desc);

-- ---------------------------------------------------------------------------
-- Automations: Steady OS follow-up rules that propose messages for approval, with test mode and history
-- ---------------------------------------------------------------------------

create table public.automations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  template text not null,
  enabled boolean not null default false,
  mode text not null default 'test' check (mode in ('test', 'live')),
  config jsonb not null default '{}'::jsonb,
  handled_in_ghl boolean not null default false,  -- a GoHighLevel workflow already does this: never run here
  last_run_at timestamptz,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (location_id, template)
);

create table public.automation_runs (
  id bigint generated always as identity primary key,
  automation_id uuid not null references public.automations(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete cascade,
  mode text not null check (mode in ('test', 'live')),
  outcome text not null check (outcome in ('approval_created', 'would_create', 'skipped', 'failed')),
  reason text,
  approval_id uuid references public.approvals(id) on delete set null,
  dedupe_key text not null,
  created_at timestamptz not null default now(),
  unique (automation_id, mode, dedupe_key)
);
create index automation_runs_recent on public.automation_runs (automation_id, created_at desc);

alter table public.approvals add constraint approvals_automation_fk
  foreign key (automation_id) references public.automations(id) on delete set null;

do $$
declare t text;
begin
  foreach t in array array['ai_threads', 'approvals', 'automations']
  loop
    execute format('create trigger %I_touch before update on public.%I for each row execute function public.touch_updated_at()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table public.ai_threads enable row level security;
alter table public.ai_messages enable row level security;
alter table public.ai_tool_calls enable row level security;
alter table public.approvals enable row level security;
alter table public.lead_scoring_config enable row level security;
alter table public.lead_scores enable row level security;
alter table public.automations enable row level security;
alter table public.automation_runs enable row level security;

-- Conversations are private to their author; people with audit access can review them.
create policy ai_threads_select on public.ai_threads for select to authenticated using (
  (profile_id = auth.uid() and public.has_permission(location_id, 'ai.use'))
  or public.has_permission(location_id, 'audit.view')
);
create policy ai_threads_insert on public.ai_threads for insert to authenticated
  with check (profile_id = auth.uid() and public.has_permission(location_id, 'ai.use'));
create policy ai_threads_update on public.ai_threads for update to authenticated
  using (profile_id = auth.uid()) with check (profile_id = auth.uid());

create policy ai_messages_select on public.ai_messages for select to authenticated using (
  exists (select 1 from public.ai_threads t where t.id = ai_messages.thread_id)
);
create policy ai_messages_insert on public.ai_messages for insert to authenticated with check (
  exists (select 1 from public.ai_threads t where t.id = ai_messages.thread_id and t.profile_id = auth.uid())
);

create policy ai_tool_calls_select on public.ai_tool_calls for select to authenticated using (
  (profile_id = auth.uid() and public.has_permission(location_id, 'ai.use'))
  or public.has_permission(location_id, 'audit.view')
);
create policy ai_tool_calls_insert on public.ai_tool_calls for insert to authenticated
  with check (profile_id = auth.uid() and public.has_permission(location_id, 'ai.use'));

-- Approvals: whoever may decide them sees them, and so does the person who asked for them.
create policy approvals_select on public.approvals for select to authenticated using (
  public.has_permission(location_id, 'ai.approve')
  or requested_by = auth.uid()
  or public.has_permission(location_id, 'audit.view')
);
create policy approvals_insert on public.approvals for insert to authenticated
  with check (requested_by = auth.uid() and public.has_permission(location_id, 'ai.use'));
create policy approvals_update on public.approvals for update to authenticated
  using (public.has_permission(location_id, 'ai.approve')) with check (public.has_permission(location_id, 'ai.approve'));

create policy scoring_config_select on public.lead_scoring_config for select to authenticated
  using (public.has_permission(location_id, 'leads.view'));
create policy scoring_config_write on public.lead_scoring_config for all to authenticated
  using (public.has_permission(location_id, 'settings.manage')) with check (public.has_permission(location_id, 'settings.manage'));

create policy lead_scores_select on public.lead_scores for select to authenticated
  using (public.has_permission(location_id, 'leads.view') or public.has_permission(location_id, 'customers.view'));
create policy lead_scores_override on public.lead_scores for update to authenticated
  using (public.has_permission(location_id, 'leads.edit')) with check (public.has_permission(location_id, 'leads.edit'));

create policy automations_select on public.automations for select to authenticated
  using (public.has_permission(location_id, 'automations.manage') or public.has_permission(location_id, 'ai.approve'));
create policy automations_write on public.automations for all to authenticated
  using (public.has_permission(location_id, 'automations.manage')) with check (public.has_permission(location_id, 'automations.manage'));

create policy automation_runs_select on public.automation_runs for select to authenticated
  using (public.has_permission(location_id, 'automations.manage'));

grant select, insert, update, delete on public.ai_threads, public.ai_messages, public.ai_tool_calls, public.approvals,
  public.lead_scoring_config, public.lead_scores, public.automations, public.automation_runs to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant all on public.ai_threads, public.ai_messages, public.ai_tool_calls, public.approvals,
  public.lead_scoring_config, public.lead_scores, public.automations, public.automation_runs to service_role;
grant all on all sequences in schema public to service_role;
revoke all on public.ai_threads, public.ai_messages, public.ai_tool_calls, public.approvals,
  public.lead_scoring_config, public.lead_scores, public.automations, public.automation_runs from anon;
