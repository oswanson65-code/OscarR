-- Steady OS: GoHighLevel workflows as follow-up playbooks.
-- GoHighLevel keeps the workflows (wording, waits, branches) and sends the messages. Steady OS keeps a copy of the
-- workflow list, maps each workflow to a playbook (src/lib/workflows/playbooks.ts), adds contacts to workflows
-- after consent and duplicate checks, and takes them out again on opt-out or when the deal closes.

-- Workflow list, read from GET /workflows/ (scope workflows.readonly). Names and status only: HighLevel's API
-- does not return workflow steps for this account.
create table public.ghl_workflows (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  ghl_id text not null,
  name text not null,
  status text not null,                       -- 'published' or 'draft' as GoHighLevel reports it
  ghl_version int,
  ghl_updated_at timestamptz,
  removed_at timestamptz,                     -- no longer returned by GoHighLevel (deleted there)
  raw jsonb not null default '{}'::jsonb,
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (location_id, ghl_id)
);

-- Which workflows carry out which playbook. Suggested from the workflow name on first sync; people can change it.
create table public.workflow_playbook_links (
  location_id uuid not null references public.locations(id) on delete cascade,
  workflow_id uuid not null references public.ghl_workflows(id) on delete cascade,
  playbook text not null,
  linked_by uuid references public.profiles(id) on delete set null,  -- null: suggested automatically
  created_at timestamptz not null default now(),
  primary key (workflow_id)                   -- a workflow belongs to at most one playbook
);
create index workflow_playbook_links_playbook on public.workflow_playbook_links (location_id, playbook);

-- Contacts Steady OS added to (or took out of) a GoHighLevel workflow.
create table public.workflow_enrollments (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  workflow_id uuid not null references public.ghl_workflows(id) on delete cascade,
  playbook text,
  status text not null default 'queued'
    check (status in ('queued', 'enrolled', 'failed', 'removing', 'removed', 'demo')),
  source text not null check (source in ('user', 'steady_ai', 'automation')),
  requested_by uuid references public.profiles(id) on delete set null,
  approval_id uuid,                           -- no foreign key: written while the approval row is locked by its decision
  automation_id uuid references public.automations(id) on delete set null,
  run_after timestamptz not null default now(),
  enrolled_at timestamptz,
  removed_at timestamptz,
  remove_reason text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One live enrollment per contact and workflow: the database itself refuses a duplicate.
create unique index workflow_enrollments_active on public.workflow_enrollments (contact_id, workflow_id)
  where status in ('queued', 'enrolled', 'removing');
create index workflow_enrollments_recent on public.workflow_enrollments (location_id, created_at desc);
create trigger workflow_enrollments_touch before update on public.workflow_enrollments
  for each row execute function public.touch_updated_at();

alter table public.locations
  add column ghl_workflows_synced_at timestamptz,
  add column ghl_workflows_error text;

-- Automations can now propose "add to a GoHighLevel workflow" instead of a message. handled_source records who
-- switched an automation to "handled in GoHighLevel": a person ('manual') or the workflow map ('workflow_map').
alter table public.automations add column handled_source text check (handled_source in ('manual', 'workflow_map'));
update public.automations set handled_source = 'manual' where handled_in_ghl;

alter table public.approvals drop constraint approvals_kind_check;
alter table public.approvals add constraint approvals_kind_check
  check (kind in ('send_message', 'move_opportunity', 'add_note', 'create_task', 'enroll_workflow'));

-- ---------------------------------------------------------------------------
-- Row-level security. Writes happen on the server as the system after permission checks, except mapping,
-- which people with automations.manage may change directly.
-- ---------------------------------------------------------------------------
alter table public.ghl_workflows enable row level security;
alter table public.workflow_playbook_links enable row level security;
alter table public.workflow_enrollments enable row level security;

create policy ghl_workflows_select on public.ghl_workflows for select to authenticated
  using (public.has_permission(location_id, 'automations.manage') or public.has_permission(location_id, 'conversations.reply')
    or public.has_permission(location_id, 'ai.approve'));

create policy workflow_links_select on public.workflow_playbook_links for select to authenticated
  using (public.has_permission(location_id, 'automations.manage') or public.has_permission(location_id, 'conversations.reply')
    or public.has_permission(location_id, 'ai.approve'));
create policy workflow_links_write on public.workflow_playbook_links for all to authenticated
  using (public.has_permission(location_id, 'automations.manage')) with check (public.has_permission(location_id, 'automations.manage'));

create policy workflow_enrollments_select on public.workflow_enrollments for select to authenticated
  using (public.has_permission(location_id, 'customers.view') or public.has_permission(location_id, 'automations.manage'));

grant select on public.ghl_workflows, public.workflow_enrollments to authenticated;
grant select, insert, update, delete on public.workflow_playbook_links to authenticated;
grant all on public.ghl_workflows, public.workflow_playbook_links, public.workflow_enrollments to service_role;
revoke all on public.ghl_workflows, public.workflow_playbook_links, public.workflow_enrollments from anon;
