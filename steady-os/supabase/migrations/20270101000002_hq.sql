-- Steady HQ: company knowledge, training, launches and internal work.
-- People read under row-level security. Every write to knowledge and progress goes through the functions below, because
-- signed-in people can also reach these tables through Supabase's own API, where the app's checks don't run.

-- Mirrors src/lib/auth/permissions.ts. A unit test fails if the two drift apart.
--   hq.view       read what is meant for them
--   hq.edit       write drafts and propose changes
--   hq.approve    approve for their own location
--   hq.standards  approve for the whole company
--   hq.manage     manager-only material, training of their people, launches
--   hq.founder    the founder workspace
insert into public.role_permissions (role, permission)
select r.role::public.app_role, p.permission
from (values
  ('owner', array['hq.view','hq.edit','hq.approve','hq.standards','hq.manage','hq.founder']),
  ('executive_admin', array['hq.view','hq.edit','hq.approve','hq.standards','hq.manage']),
  ('general_manager', array['dashboard.view','actions.view','actions.view_team','leads.view','leads.edit','pipeline.view','pipeline.edit','conversations.view','conversations.reply','appointments.view','appointments.edit','customers.view','customers.view_all','customers.edit','marketing.view','finance.view','ai.use','ai.approve','automations.manage','jobs.view','jobs.edit','jobs.book','jobs.view_all','billing.view','billing.edit','hq.view','hq.edit','hq.approve','hq.manage']),
  ('location_manager', array['hq.view','hq.edit','hq.approve','hq.manage']),
  ('marketing_manager', array['hq.view','hq.edit']),
  ('sales_rep', array['hq.view']),
  ('appointment_setter', array['hq.view']),
  ('technician', array['hq.view']),
  ('customer_service', array['hq.view']),
  ('accountant', array['hq.view']),
  ('employee', array['hq.view','ai.use']),
  ('trainee', array['hq.view','ai.use']),
  ('subcontractor', array['hq.view','ai.use'])
) as r(role, perms), unnest(r.perms) as p(permission)
on conflict do nothing;

-- ---------------------------------------------------------------- who may do what
-- The locations where the signed-in person holds a permission, plus the company itself when they hold it everywhere.
-- Used as (select hq_where('...')), so it runs once per query and not once per row.
create or replace function public.hq_where(p text) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct x.id), '{}') from (
    select l.id from memberships m join role_permissions rp on rp.role = m.role join locations l on l.organization_id = m.organization_id and (m.location_id is null or m.location_id = l.id)
      where m.profile_id = auth.uid() and m.active and rp.permission = p
    union all
    select m.organization_id from memberships m join role_permissions rp on rp.role = m.role where m.profile_id = auth.uid() and m.active and rp.permission = p and m.location_id is null
  ) x
$$;
-- The companies where they hold it anywhere.
create or replace function public.hq_orgs(p text) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct m.organization_id), '{}') from memberships m join role_permissions rp on rp.role = m.role
  where m.profile_id = auth.uid() and m.active and rp.permission = p
$$;
-- Their roles, as company:role. "company:*" is added for everyone who isn't only a subcontractor.
create or replace function public.hq_roles() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct x.r), '{}') from (
    select m.organization_id::text || ':' || m.role::text as r from memberships m where m.profile_id = auth.uid() and m.active
    union all select m.organization_id::text || ':*' from memberships m where m.profile_id = auth.uid() and m.active and m.role <> 'subcontractor'
  ) x
$$;
create or replace function public.hq_keys(p_org uuid, p_audience public.app_role[]) returns text[]
language sql immutable set search_path = public as $$
  select case when cardinality(p_audience) = 0 then array[p_org::text || ':*'] else (select array_agg(p_org::text || ':' || a::text) from unnest(p_audience) a) end
$$;
-- True when the signed-in person manages this one, in every place that person works or everywhere.
create or replace function public.hq_manages(p_profile uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from memberships t join memberships m on m.organization_id = t.organization_id and (m.location_id is null or m.location_id = t.location_id)
      join role_permissions rp on rp.role = m.role and rp.permission = 'hq.manage'
    where t.profile_id = p_profile and t.active and m.profile_id = auth.uid() and m.active)
$$;

-- ---------------------------------------------------------------- knowledge
create table public.hq_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  location_id uuid references public.locations(id) on delete cascade, -- empty: the whole company
  base_id uuid references public.hq_items(id) on delete set null,     -- the company document a local version replaces
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,90}$'),
  kind text not null check (kind in ('sop', 'policy', 'guide', 'lesson', 'course', 'answer', 'product', 'script', 'file', 'link', 'video', 'role', 'template', 'news')),
  title text not null check (length(title) between 2 and 200),
  summary text not null default '',
  body text not null default '',
  data jsonb not null default '{}' check (jsonb_typeof(data) = 'object'),
  department text not null default 'company' check (department in ('company', 'sales', 'operations', 'installations', 'marketing', 'hiring', 'care', 'locations')),
  tags text[] not null default '{}',
  audience public.app_role[] not null default '{}', -- empty: every employee, but not subcontractors
  level text not null default 'team' check (level in ('team', 'managers', 'founder')),
  shared_with uuid[] not null default '{}',         -- people let in to a founder document
  status text not null default 'draft' check (status in ('draft', 'review', 'approved', 'archived')),
  version int not null default 1,
  requires_ack boolean not null default false,
  ack_version int not null default 1,               -- the version people must have read
  owner_id uuid references public.profiles(id) on delete set null,
  source_kind text not null default 'draft' check (source_kind in ('company', 'manufacturer', 'public', 'skool', 'draft')),
  source_url text,
  file_path text, file_name text, file_type text, file_size bigint, file_hash text,
  review_days int check (review_days between 1 and 1500),
  reviewed_at timestamptz, reviewed_by uuid references public.profiles(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  search tsvector not null default ''::tsvector
);
create unique index hq_items_slug on public.hq_items (organization_id, slug);
create index hq_items_search on public.hq_items using gin (search);
create index hq_items_kind on public.hq_items (organization_id, kind, status);
create index hq_items_base on public.hq_items (base_id) where base_id is not null;
create index hq_items_hash on public.hq_items (organization_id, file_hash) where file_hash is not null;

create or replace function public.hq_index() returns trigger
language plpgsql set search_path = public as $$
begin
  new.search := setweight(to_tsvector('english', new.title), 'A')
    || setweight(to_tsvector('english', array_to_string(new.tags, ' ') || ' ' || new.summary || ' ' || regexp_replace(coalesce(new.file_name, ''), '[-_.]', ' ', 'g')), 'B')
    || setweight(to_tsvector('english', new.body), 'C') || setweight(jsonb_to_tsvector('english', new.data, '["string"]'), 'C');
  return new;
end $$;
create trigger hq_items_index before insert or update on public.hq_items for each row execute function public.hq_index();

-- The right answers to a lesson's questions. Nobody can read this table; hq_complete marks against it.
create table public.hq_answers (item_id uuid primary key references public.hq_items(id) on delete cascade, answers int[] not null);

-- Every published version, and changes waiting for a decision.
create table public.hq_versions (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.hq_items(id) on delete cascade,
  version int not null, state text not null check (state in ('published', 'proposed', 'rejected')),
  content jsonb not null, note text not null default '', ask_ack boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null, created_at timestamptz not null default now(),
  decided_by uuid references public.profiles(id) on delete set null, decided_at timestamptz
);
create index hq_versions_item on public.hq_versions (item_id, created_at desc);

create table public.hq_links (
  from_id uuid not null references public.hq_items(id) on delete cascade,
  to_id uuid not null references public.hq_items(id) on delete cascade,
  rel text not null default 'related' check (rel in ('related', 'lesson')),
  section text not null default '', position int not null default 0,
  primary key (from_id, to_id, rel), check (from_id <> to_id)
);
create index hq_links_to on public.hq_links (to_id);

-- ---------------------------------------------------------------- training
create table public.hq_progress (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  item_id uuid not null references public.hq_items(id) on delete cascade,
  passed_at timestamptz, score int, attempts int not null default 0,
  ack_version int, ack_at timestamptz,
  signoff_by uuid references public.profiles(id) on delete set null, signoff_at timestamptz, signoff_note text,
  expires_on date,
  primary key (profile_id, item_id)
);
-- What a person saved, opened and wrote for themselves. Managers can't read it.
create table public.hq_shelf (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  item_id uuid not null references public.hq_items(id) on delete cascade,
  saved boolean not null default false, viewed_at timestamptz, note text not null default '' check (length(note) <= 8000),
  primary key (profile_id, item_id)
);
create table public.hq_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  location_id uuid references public.locations(id) on delete cascade,
  item_id uuid not null references public.hq_items(id) on delete cascade,
  profile_id uuid references public.profiles(id) on delete cascade,
  role public.app_role, target text not null, due_on date, -- target: the person or role as text, for the one-per-target rule
  assigned_by uuid references public.profiles(id) on delete set null, created_at timestamptz not null default now(),
  check ((profile_id is null) <> (role is null))
);
create unique index hq_assignments_one on public.hq_assignments (item_id, target, coalesce(location_id, organization_id));

-- ---------------------------------------------------------------- internal work: tasks, projects, ideas, decisions, questions and launches
create table public.hq_work (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  location_id uuid references public.locations(id) on delete cascade,
  kind text not null check (kind in ('task', 'project', 'idea', 'decision', 'question', 'note', 'launch', 'step')),
  title text not null check (length(title) between 2 and 400), detail text not null default '',
  status text not null default 'open' check (status in ('open', 'doing', 'blocked', 'done', 'dropped')),
  level text not null default 'managers' check (level in ('managers', 'founder')),
  shared_with uuid[] not null default '{}',
  owner_id uuid references public.profiles(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  due_on date, department text,
  parent_id uuid references public.hq_work(id) on delete cascade, section text not null default '', position int not null default 0,
  critical boolean not null default false, depends_on uuid[] not null default '{}', item_ids uuid[] not null default '{}',
  evidence text not null default '', blocker text not null default '',
  needs_approval boolean not null default false, approved_by uuid references public.profiles(id) on delete set null, approved_at timestamptz,
  answer text not null default '',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), done_at timestamptz
);
create index hq_work_parent on public.hq_work (parent_id, position);
create index hq_work_owner on public.hq_work (owner_id, status);

do $$ declare t text; begin
  foreach t in array array['hq_items', 'hq_assignments', 'hq_work'] loop
    execute format('create trigger %I before insert or update of organization_id, location_id on public.%I for each row execute function public.check_location_company()', t || '_company', t);
  end loop;
  foreach t in array array['hq_items', 'hq_answers', 'hq_versions', 'hq_links', 'hq_progress', 'hq_shelf', 'hq_assignments', 'hq_work'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
grant select on public.hq_items, public.hq_versions, public.hq_links, public.hq_progress, public.hq_assignments to authenticated;
grant select, insert, update, delete on public.hq_shelf, public.hq_work to authenticated;

create policy hq_items_read on public.hq_items for select to authenticated using (
  organization_id = any ((select public.hq_orgs('hq.view'))::uuid[])
  and (location_id is null or location_id = any ((select public.hq_where('hq.view'))::uuid[]))
  and case level
    when 'founder' then organization_id = any ((select public.hq_orgs('hq.founder'))::uuid[]) or (status = 'approved' and auth.uid() = any (shared_with))
    when 'managers' then case when location_id is null then organization_id = any ((select public.hq_orgs('hq.manage'))::uuid[]) else location_id = any ((select public.hq_where('hq.manage'))::uuid[]) end
    else case when location_id is null then organization_id = any ((select public.hq_orgs('hq.edit'))::uuid[]) else location_id = any ((select public.hq_where('hq.edit'))::uuid[]) end
      or (status = 'approved' and public.hq_keys(organization_id, audience) && (select public.hq_roles())::text[])
  end);
-- The inner reads run under the reader's own rules on hq_items.
create policy hq_versions_read on public.hq_versions for select to authenticated using (
  exists (select 1 from public.hq_items i where i.id = item_id and i.organization_id = any ((select public.hq_orgs('hq.edit'))::uuid[])));
create policy hq_links_read on public.hq_links for select to authenticated using (
  exists (select 1 from public.hq_items i where i.id = from_id) and exists (select 1 from public.hq_items i where i.id = to_id));
create policy hq_progress_read on public.hq_progress for select to authenticated using (profile_id = auth.uid() or public.hq_manages(profile_id));
create policy hq_shelf_own on public.hq_shelf for all to authenticated using (profile_id = auth.uid())
  with check (profile_id = auth.uid() and exists (select 1 from public.hq_items i where i.id = item_id));
create policy hq_assignments_read on public.hq_assignments for select to authenticated using (
  profile_id = auth.uid()
  or (role is not null and organization_id::text || ':' || role::text = any ((select public.hq_roles())::text[]) and (location_id is null or location_id = any ((select public.hq_where('hq.view'))::uuid[])))
  or coalesce(location_id, organization_id) = any ((select public.hq_where('hq.manage'))::uuid[])
  or (profile_id is not null and public.hq_manages(profile_id)));

-- May the signed-in person run this piece of work?
create or replace function public.hq_runs(p_org uuid, p_loc uuid, p_level text) returns boolean
language sql stable security definer set search_path = public as $$
  select case when p_level = 'founder' then p_org = any (hq_orgs('hq.founder')) else coalesce(p_loc, p_org) = any (hq_where('hq.manage')) end
$$;
create policy hq_work_read on public.hq_work for select to authenticated using (
  owner_id = auth.uid() or created_by = auth.uid() or auth.uid() = any (shared_with) or public.hq_runs(organization_id, location_id, level));
create policy hq_work_add on public.hq_work for insert to authenticated with check (
  created_by = auth.uid() and organization_id = any ((select public.hq_orgs('hq.view'))::uuid[]) and (location_id is null or location_id = any ((select public.hq_where('hq.view'))::uuid[]))
  and (public.hq_runs(organization_id, location_id, level)
    or (kind in ('question', 'idea') and level = 'managers' and owner_id is null and status = 'open' and parent_id is null and approved_at is null and answer = '')));
create policy hq_work_change on public.hq_work for update to authenticated
  using (owner_id = auth.uid() or public.hq_runs(organization_id, location_id, level)) with check (owner_id = auth.uid() or public.hq_runs(organization_id, location_id, level));
create policy hq_work_remove on public.hq_work for delete to authenticated using (public.hq_runs(organization_id, location_id, level));

-- The person a task was handed to can move it along. Only whoever runs it can change what it is, and approval has its own rule.
create or replace function public.hq_work_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare waiting text;
begin
  new.updated_at := now();
  if auth.uid() is not null then
    if tg_op = 'UPDATE' and not hq_runs(old.organization_id, old.location_id, old.level) and
      (to_jsonb(new) - array['status', 'evidence', 'blocker', 'updated_at', 'done_at', 'search']) is distinct from (to_jsonb(old) - array['status', 'evidence', 'blocker', 'updated_at', 'done_at', 'search']) then
      raise exception 'Only a manager can change that part of this task' using errcode = '42501';
    end if;
    if new.approved_at is not null and (tg_op = 'INSERT' or old.approved_at is null) then
      if new.approved_by is distinct from auth.uid() or not (coalesce(new.location_id, new.organization_id) = any (hq_where('hq.approve')) or new.organization_id = any (hq_where('hq.standards'))) then
        raise exception 'You can''t approve this' using errcode = '42501';
      end if;
    end if;
    if new.owner_id is not null and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id)
      and not exists (select 1 from memberships where profile_id = new.owner_id and organization_id = new.organization_id and active) then
      raise exception 'That person isn''t on the team' using errcode = '23514';
    end if;
  end if;
  if new.status = 'done' and (tg_op = 'INSERT' or old.status <> 'done') then
    select string_agg(title, ', ') into waiting from hq_work where id = any (new.depends_on) and status <> 'dropped' and (status <> 'done' or (needs_approval and approved_at is null));
    if waiting is not null then raise exception 'Finish this first: %', waiting using errcode = 'P0001'; end if;
    new.done_at := now();
  elsif new.status <> 'done' then new.done_at := null; new.approved_at := null; new.approved_by := null; end if;
  return new;
end $$;
create trigger hq_work_guard before insert or update on public.hq_work for each row execute function public.hq_work_guard();

-- ---------------------------------------------------------------- writing knowledge
create or replace function public.hq_log(p_org uuid, p_loc uuid, p_action text, p_id uuid, p_after jsonb) returns void
language sql security definer set search_path = public as $$
  insert into audit_log (organization_id, location_id, actor_id, action, entity, entity_id, after) values (p_org, p_loc, auth.uid(), p_action, 'hq_item', p_id::text, p_after)
$$;
create or replace function public.hq_may(i public.hq_items, p text) returns boolean
language sql stable security definer set search_path = public as $$
  select case p
    when 'edit' then case i.level when 'founder' then i.organization_id = any (hq_orgs('hq.founder'))
      when 'managers' then case when i.location_id is null then i.organization_id = any (hq_orgs('hq.manage')) else i.location_id = any (hq_where('hq.manage')) end
      else case when i.location_id is null then i.organization_id = any (hq_orgs('hq.edit')) else i.location_id = any (hq_where('hq.edit')) end end
    when 'approve' then hq_may(i, 'edit') and (i.organization_id = any (hq_where('hq.standards')) or (i.location_id is not null and i.location_id = any (hq_where('hq.approve'))))
    else false end
$$;

-- Puts saved content on the live document.
create or replace function public.hq_apply(p_id uuid, c jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_org uuid; a int[];
begin
  update hq_items set
    kind = c->>'kind', title = c->>'title', summary = coalesce(c->>'summary', ''), body = coalesce(c->>'body', ''),
    data = case when c->'data' ? 'quiz' then jsonb_set(c->'data', '{quiz}', coalesce((select jsonb_agg(q - 'a' order by o) from jsonb_array_elements(c->'data'->'quiz') with ordinality x(q, o)), '[]')) else coalesce(c->'data', '{}') end,
    department = coalesce(c->>'department', 'company'), tags = array(select jsonb_array_elements_text(coalesce(c->'tags', '[]'))),
    audience = array(select jsonb_array_elements_text(coalesce(c->'audience', '[]')))::app_role[], level = coalesce(c->>'level', 'team'),
    shared_with = array(select jsonb_array_elements_text(coalesce(c->'shared_with', '[]')))::uuid[], requires_ack = coalesce((c->>'requires_ack')::boolean, false),
    owner_id = nullif(c->>'owner_id', '')::uuid, source_kind = coalesce(c->>'source_kind', 'draft'), source_url = nullif(c->>'source_url', ''),
    file_path = c->>'file_path', file_name = c->>'file_name', file_type = c->>'file_type', file_size = (c->>'file_size')::bigint, file_hash = c->>'file_hash',
    review_days = (c->>'review_days')::int, updated_at = now()
  where id = p_id returning organization_id into v_org;
  delete from hq_answers where item_id = p_id;
  select array_agg(coalesce((q->>'a')::int, 0) order by o) into a from jsonb_array_elements(coalesce(c->'data'->'quiz', '[]')) with ordinality x(q, o);
  if a is not null then insert into hq_answers (item_id, answers) values (p_id, a); end if;
  if c ? 'links' then
    delete from hq_links where from_id = p_id;
    insert into hq_links (from_id, to_id, rel, section, position)
      select p_id, t.id, coalesce(l->>'rel', 'related'), coalesce(l->>'section', ''), o::int
      from jsonb_array_elements(c->'links') with ordinality x(l, o)
      join hq_items t on t.organization_id = v_org and t.id <> p_id and (t.id::text = l->>'to' or t.slug = l->>'to')
      on conflict do nothing;
  end if;
end $$;

-- Saves a document. mode: draft (keep working), submit (ask for approval), publish (make it the approved version).
-- Changing an approved document without the right to approve it stores a proposal and leaves the live one alone.
create or replace function public.hq_save(p_org uuid, p_loc uuid, p_id uuid, p_base uuid, c jsonb, p_mode text, p_note text default '', p_ack boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cur hq_items; want hq_items; v_id uuid := p_id; v_slug text; v_state text; v_version int;
begin
  if p_mode not in ('draft', 'submit', 'publish') then raise exception 'Unknown action'; end if;
  if p_id is not null then
    select * into cur from hq_items where id = p_id for update;
    if cur.id is null or not hq_may(cur, 'edit') then raise exception 'You can''t change this document' using errcode = '42501'; end if;
    p_org := cur.organization_id; p_loc := cur.location_id;
  end if;
  want.organization_id := p_org; want.location_id := p_loc; want.level := coalesce(c->>'level', 'team');
  if not hq_may(want, 'edit') then raise exception 'You can''t save it for that audience' using errcode = '42501'; end if;
  if p_mode = 'publish' and not hq_may(want, 'approve') then raise exception 'You can''t approve this. Send it for approval instead' using errcode = '42501'; end if;
  v_state := case p_mode when 'publish' then 'approved' when 'submit' then 'review' else 'draft' end;

  if p_id is null then
    if p_base is not null and (p_loc is null or not exists (select 1 from hq_items where id = p_base and organization_id = p_org and location_id is null)) then raise exception 'That document can''t have a local version'; end if;
    v_slug := coalesce(nullif(c->>'slug', ''), left(trim(both '-' from regexp_replace(lower(c->>'title'), '[^a-z0-9]+', '-', 'g')), 70));
    if v_slug !~ '^[a-z0-9][a-z0-9-]{1,90}$' then v_slug := 'item'; end if;
    if exists (select 1 from hq_items where organization_id = p_org and slug = v_slug) then v_slug := v_slug || '-' || substr(gen_random_uuid()::text, 1, 6); end if;
    insert into hq_items (organization_id, location_id, base_id, slug, kind, title, status, created_by) values (p_org, p_loc, p_base, v_slug, c->>'kind', c->>'title', v_state, auth.uid()) returning id into v_id;
    perform hq_apply(v_id, c); v_version := 1;
  elsif cur.status in ('draft', 'review') then
    perform hq_apply(v_id, c); v_version := cur.version;
    update hq_items set status = v_state where id = v_id;
  elsif p_mode = 'publish' and hq_may(cur, 'approve') then
    v_version := cur.version + 1; perform hq_apply(v_id, c);
    update hq_items set status = 'approved', version = v_version, ack_version = case when p_ack then v_version else ack_version end where id = v_id;
  else
    insert into hq_versions (item_id, version, state, content, note, ask_ack, created_by) values (v_id, cur.version + 1, 'proposed', c, p_note, p_ack, auth.uid());
    perform hq_log(p_org, p_loc, 'hq.propose', v_id, jsonb_build_object('title', c->>'title'));
    return jsonb_build_object('id', v_id, 'slug', cur.slug, 'state', 'proposed');
  end if;
  if p_mode = 'publish' then
    update hq_items set reviewed_at = now(), reviewed_by = auth.uid() where id = v_id;
    insert into hq_versions (item_id, version, state, content, note, ask_ack, created_by, decided_by, decided_at) values (v_id, v_version, 'published', c, p_note, p_ack, auth.uid(), auth.uid(), now());
  end if;
  perform hq_log(p_org, p_loc, 'hq.' || p_mode, v_id, jsonb_build_object('title', c->>'title', 'version', v_version));
  return (select jsonb_build_object('id', id, 'slug', slug, 'state', status) from hq_items where id = v_id);
end $$;

-- The document as it is now, in the shape hq_save takes. Only for people who may change it, because it holds quiz answers.
create or replace function public.hq_content(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i hq_items; a int[]; d jsonb;
begin
  select * into i from hq_items where id = p_id;
  if i.id is null or (auth.uid() is not null and not hq_may(i, 'edit')) then return null; end if;
  select answers into a from hq_answers where item_id = p_id;
  d := i.data;
  if a is not null then d := jsonb_set(d, '{quiz}', (select jsonb_agg(q || jsonb_build_object('a', a[o]) order by o) from jsonb_array_elements(d->'quiz') with ordinality x(q, o))); end if;
  return (to_jsonb(i) - array['id', 'organization_id', 'location_id', 'base_id', 'slug', 'status', 'version', 'ack_version', 'reviewed_at', 'reviewed_by', 'created_by', 'created_at', 'updated_at', 'search'])
    || jsonb_build_object('data', d, 'links', coalesce((select jsonb_agg(jsonb_build_object('to', to_id, 'rel', rel, 'section', section) order by position) from hq_links where from_id = p_id), '[]'));
end $$;

-- Approve, send back, archive, restore, or mark as still correct. Works on many at once.
create or replace function public.hq_status(p_ids uuid[], p_to text) returns int
language plpgsql security definer set search_path = public as $$
declare i hq_items; n int := 0;
begin
  if p_to not in ('approved', 'draft', 'archived', 'checked') then raise exception 'Unknown action'; end if;
  for i in select * from hq_items where id = any (p_ids) for update loop
    if not hq_may(i, 'approve') then raise exception 'You can''t approve "%"', i.title using errcode = '42501'; end if;
    if p_to = 'checked' then update hq_items set reviewed_at = now(), reviewed_by = auth.uid() where id = i.id and status = 'approved';
    elsif p_to = 'approved' then
      if i.status = 'approved' then continue; end if;
      update hq_items set status = 'approved', reviewed_at = now(), reviewed_by = auth.uid(), updated_at = now() where id = i.id;
      insert into hq_versions (item_id, version, state, content, created_by, decided_by, decided_at) values (i.id, i.version, 'published', hq_content(i.id), coalesce(i.created_by, auth.uid()), auth.uid(), now());
    else update hq_items set status = p_to, updated_at = now() where id = i.id; end if;
    perform hq_log(i.organization_id, i.location_id, 'hq.' || p_to, i.id, jsonb_build_object('title', i.title));
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.hq_decide(p_version uuid, p_ok boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v hq_versions; i hq_items; want hq_items;
begin
  select * into v from hq_versions where id = p_version and state = 'proposed' for update;
  if v.id is null then raise exception 'That change was already decided'; end if;
  select * into i from hq_items where id = v.item_id for update;
  want := i; want.level := coalesce(v.content->>'level', 'team');
  if not hq_may(i, 'approve') or not hq_may(want, 'approve') then raise exception 'You can''t approve this' using errcode = '42501'; end if;
  if p_ok then
    perform hq_apply(i.id, v.content);
    update hq_items set status = 'approved', version = i.version + 1, ack_version = case when v.ask_ack then i.version + 1 else ack_version end, reviewed_at = now(), reviewed_by = auth.uid() where id = i.id;
  end if;
  update hq_versions set state = case when p_ok then 'published' else 'rejected' end, version = i.version + 1, decided_by = auth.uid(), decided_at = now() where id = v.id;
  perform hq_log(i.organization_id, i.location_id, case when p_ok then 'hq.accept' else 'hq.reject' end, i.id, jsonb_build_object('title', i.title));
end $$;

-- Adds starter documents, all waiting for approval. Anything whose address already exists is left exactly as it is.
create or replace function public.hq_import(p_org uuid, p_items jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare c jsonb; v_id uuid; made uuid[] := '{}'; todo jsonb[] := '{}'; k int;
begin
  if not p_org = any (hq_where('hq.standards')) or not p_org = any (hq_orgs('hq.founder')) then raise exception 'Only the owner can add the starter library' using errcode = '42501'; end if;
  for c in select * from jsonb_array_elements(p_items) loop
    insert into hq_items (organization_id, slug, kind, title, status, created_by) values (p_org, c->>'slug', c->>'kind', c->>'title', 'review', auth.uid())
      on conflict (organization_id, slug) do nothing returning id into v_id;
    if v_id is not null then made := made || v_id; todo := todo || c; end if;
  end loop;
  -- Links can point at documents further down the list, so contents go in once every document exists.
  for k in 1 .. coalesce(cardinality(made), 0) loop perform hq_apply(made[k], todo[k]); end loop;
  perform hq_log(p_org, null, 'hq.import', null, jsonb_build_object('added', coalesce(cardinality(made), 0)));
  return coalesce(cardinality(made), 0);
end $$;

-- ---------------------------------------------------------------- learning
create or replace function public.hq_member(p_item uuid) returns public.hq_items
language plpgsql stable security definer set search_path = public as $$
declare i hq_items;
begin
  select * into i from hq_items where id = p_item and status = 'approved';
  if i.id is null or not i.organization_id = any (hq_orgs('hq.view')) or (i.location_id is not null and not i.location_id = any (hq_where('hq.view')))
    or (i.level = 'team' and not hq_may(i, 'edit') and not hq_keys(i.organization_id, i.audience) && hq_roles()) or (i.level = 'managers' and not hq_may(i, 'edit'))
    or (i.level = 'founder' and not hq_may(i, 'edit') and not auth.uid() = any (i.shared_with)) then raise exception 'That isn''t available to you' using errcode = '42501'; end if;
  return i;
end $$;

create or replace function public.hq_complete(p_item uuid, p_answers int[] default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i hq_items := hq_member(p_item); k int[]; n int; good int; v_score int; ok boolean := true; wrong int[];
begin
  select answers into k from hq_answers where item_id = p_item;
  n := coalesce(cardinality(k), 0);
  if n > 0 then
    if coalesce(cardinality(p_answers), 0) <> n then raise exception 'Answer every question first'; end if;
    select coalesce(array_agg(x - 1), '{}') into wrong from generate_series(1, n) x where p_answers[x] is distinct from k[x];
    good := n - cardinality(wrong); v_score := round(100.0 * good / n); ok := v_score >= coalesce((i.data->>'pass')::int, 80);
  end if;
  insert into hq_progress (profile_id, item_id, passed_at, score, attempts) values (auth.uid(), p_item, case when ok then now() end, v_score, 1)
    on conflict (profile_id, item_id) do update set attempts = hq_progress.attempts + 1, score = excluded.score, passed_at = coalesce(excluded.passed_at, hq_progress.passed_at);
  if ok then update hq_progress set expires_on = case when i.data ? 'valid_days' and not coalesce((i.data->>'practical')::boolean, false) then current_date + (i.data->>'valid_days')::int end where profile_id = auth.uid() and item_id = p_item; end if;
  return jsonb_build_object('passed', ok, 'score', v_score, 'wrong', to_jsonb(coalesce(wrong, '{}')));
end $$;

create or replace function public.hq_ack(p_item uuid) returns void
language plpgsql security definer set search_path = public as $$
declare i hq_items := hq_member(p_item);
begin
  insert into hq_progress (profile_id, item_id, ack_version, ack_at) values (auth.uid(), p_item, i.version, now())
    on conflict (profile_id, item_id) do update set ack_version = excluded.ack_version, ack_at = now();
end $$;

-- A manager confirms they watched someone do the work, or asks them to do the lesson again.
create or replace function public.hq_signoff(p_item uuid, p_profile uuid, p_ok boolean, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare i hq_items;
begin
  select * into i from hq_items where id = p_item;
  if not hq_manages(p_profile) then raise exception 'You don''t manage that person' using errcode = '42501'; end if;
  if p_profile = auth.uid() then raise exception 'Someone else has to sign off your own work' using errcode = '42501'; end if;
  if p_ok then
    update hq_progress set signoff_by = auth.uid(), signoff_at = now(), signoff_note = p_note, expires_on = case when i.data ? 'valid_days' then current_date + (i.data->>'valid_days')::int end
      where profile_id = p_profile and item_id = p_item and passed_at is not null;
    if not found then raise exception 'They need to finish the lesson first'; end if;
  else
    update hq_progress set passed_at = null, signoff_by = null, signoff_at = null, signoff_note = p_note, expires_on = null where profile_id = p_profile and item_id = p_item;
  end if;
  perform hq_log(i.organization_id, i.location_id, case when p_ok then 'hq.signoff' else 'hq.retrain' end, p_item, jsonb_build_object('person', p_profile, 'note', p_note));
end $$;

create or replace function public.hq_assign(p_org uuid, p_loc uuid, p_item uuid, p_profile uuid, p_role public.app_role, p_due date) returns void
language plpgsql security definer set search_path = public as $$
declare i hq_items;
begin
  select * into i from hq_items where id = p_item and organization_id = p_org and status = 'approved';
  if i.id is null then raise exception 'Approve it first, then assign it'; end if;
  if (p_profile is not null and not hq_manages(p_profile)) or not coalesce(p_loc, p_org) = any (hq_where('hq.manage')) then raise exception 'You can''t assign that' using errcode = '42501'; end if;
  insert into hq_assignments (organization_id, location_id, item_id, profile_id, role, target, due_on, assigned_by) values (p_org, p_loc, p_item, p_profile, p_role, coalesce(p_profile::text, p_role::text), p_due, auth.uid())
    on conflict (item_id, target, coalesce(location_id, organization_id)) do update set due_on = excluded.due_on, assigned_by = excluded.assigned_by;
  if p_profile is not null then insert into notifications (profile_id, location_id, kind, title, body, link) values (p_profile, p_loc, 'hq', 'Training assigned: ' || i.title, case when p_due is not null then 'Due ' || to_char(p_due, 'FMMon FMDD') end, case when i.kind = 'course' then '/learn/' else '/item/' end || i.slug); end if;
end $$;
create or replace function public.hq_unassign(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from hq_assignments where id = p_id and (coalesce(location_id, organization_id) = any (hq_where('hq.manage')) or (profile_id is not null and hq_manages(profile_id)));
end $$;

-- The people a manager is responsible for. Everyone else gets just themselves.
create or replace function public.hq_people(p_org uuid) returns table (id uuid, name text, email text, roles text[], locations text[], location_ids uuid[])
language sql stable security definer set search_path = public as $$
  select p.id, coalesce(p.full_name, p.email::text), p.email::text, array_agg(distinct m.role::text), array_agg(distinct coalesce(l.name, 'All locations')), array_agg(distinct m.location_id) filter (where m.location_id is not null)
  from memberships m join profiles p on p.id = m.profile_id left join locations l on l.id = m.location_id
  where m.organization_id = p_org and m.active and (m.profile_id = auth.uid() or hq_manages(m.profile_id))
  group by p.id order by 2
$$;

-- A teammate's name, for "assigned to" and "suggested by". Only within a company you both work for. Never an email address.
create or replace function public.hq_name(p_profile uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(trim(p.full_name), ''), split_part(p.email::text, '@', 1)) from profiles p
  where p.id = p_profile and exists (select 1 from memberships t join memberships m on m.organization_id = t.organization_id where t.profile_id = p.id and m.profile_id = auth.uid() and m.active)
$$;

-- Who has to read a document, and who has.
create or replace function public.hq_readers(p_item uuid) returns table (id uuid, name text, version int, at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, coalesce(p.full_name, p.email::text), g.ack_version, g.ack_at
  from hq_items i join memberships m on m.organization_id = i.organization_id and m.active and (i.location_id is null or m.location_id is null or m.location_id = i.location_id)
    join profiles p on p.id = m.profile_id left join hq_progress g on g.item_id = i.id and g.profile_id = p.id
  where i.id = p_item and i.level = 'team' and hq_manages(p.id)
    and (case when cardinality(i.audience) = 0 then m.role <> 'subcontractor' else m.role = any (i.audience) end)
  group by p.id, g.ack_version, g.ack_at order by 2
$$;

do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'hq\_%' loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to service_role', f);
    if f ~ '^hq_(apply|log|index|work_guard|member)\(' then execute format('revoke all on function %s from authenticated', f); else execute format('grant execute on function %s to authenticated', f); end if;
  end loop;
end $$;
