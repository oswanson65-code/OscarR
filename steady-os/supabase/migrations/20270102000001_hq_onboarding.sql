-- Steady HQ as an onboarding and training app: invitations with a personal link, access that can end on a date, extra
-- permissions per person, location details, company files that stay in Google Drive, and staff kept out of the old CRM.

-- ---------------------------------------------------------------- people
alter table public.memberships
  add column access_until date,                       -- last day they can sign in and see anything; empty: no end
  add column extra text[] not null default '{}' check (extra <@ array['hq.edit', 'hq.approve', 'hq.manage']),
  add column title text not null default '' check (length(title) <= 80),
  add column phone text not null default '' check (length(phone) <= 40),
  add column manager_id uuid references public.profiles(id) on delete set null,
  add column started_on date,
  add column welcomed_at timestamptz;                 -- when they were first taken to their training
update public.memberships set welcomed_at = now();

alter table public.invitations
  add column full_name text not null default '' check (length(full_name) <= 120),
  add column phone text not null default '' check (length(phone) <= 40),
  add column title text not null default '' check (length(title) <= 80),
  add column manager_id uuid references public.profiles(id) on delete set null,
  add column started_on date,
  add column access_until date,
  add column extra text[] not null default '{}' check (extra <@ array['hq.edit', 'hq.approve', 'hq.manage']),
  add column course_id uuid references public.hq_items(id) on delete set null,
  add column profile_id uuid references public.profiles(id) on delete cascade, -- a new sign-in link for someone already here
  add column token_hash text unique,                  -- the link itself is never stored
  add column expires_at timestamptz;

-- hq.people: add people, change their role or location and end their access. General managers only at their own location.
insert into public.role_permissions (role, permission)
select r::app_role, p from (values
  ('owner', array['hq.people']),
  ('executive_admin', array['hq.people']),
  ('general_manager', array['hq.people'])
) as v(r, ps), unnest(ps) as p on conflict do nothing;

create or replace function public.access_live(m public.memberships) returns boolean
language sql stable set search_path = public as $$ select m.active and (m.access_until is null or m.access_until >= (now() at time zone 'America/New_York')::date) $$;

-- Customers, money and pipelines live in Flyra. For the home company the older CRM screens and their data stay with the
-- owner and administrators, unless organizations.features says staffCrm: true.
create or replace function public.crm_open(p_org uuid, p_role public.app_role, p_permission text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_permission like 'hq.%' or p_permission = 'ai.use' or p_role in ('owner', 'executive_admin')
    or exists (select 1 from organizations o where o.id = p_org and (not o.is_home or coalesce((o.features->>'staffCrm')::boolean, false)))
$$;

create or replace function public.user_location_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select l.id from public.locations l join public.memberships m on m.organization_id = l.organization_id
  where m.profile_id = auth.uid() and access_live(m) and (m.location_id is null or m.location_id = l.id)
$$;
create or replace function public.has_permission(p_location uuid, p_permission text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.memberships m join public.locations l on l.organization_id = m.organization_id
      join public.role_permissions rp on rp.role = m.role
    where m.profile_id = auth.uid() and access_live(m) and l.id = p_location and (m.location_id is null or m.location_id = l.id)
      and rp.permission = p_permission and crm_open(m.organization_id, m.role, p_permission))
$$;
create or replace function public.has_org_permission(p_org uuid, p_permission text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.memberships m join public.role_permissions rp on rp.role = m.role
    where m.profile_id = auth.uid() and access_live(m) and m.organization_id = p_org and m.location_id is null
      and rp.permission = p_permission and crm_open(m.organization_id, m.role, p_permission))
$$;
create or replace function public.is_org_member(p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.memberships m where m.profile_id = auth.uid() and access_live(m) and m.organization_id = p_org)
$$;

-- What each person holds through their role and through extras. Only the functions below read it.
create view public.hq_grants as
  select m.profile_id, m.organization_id, m.location_id, m.role, rp.permission from public.memberships m join public.role_permissions rp on rp.role = m.role where public.access_live(m)
  union select m.profile_id, m.organization_id, m.location_id, m.role, x.p from public.memberships m, unnest(m.extra) x(p) where public.access_live(m);
revoke all on public.hq_grants from public, anon, authenticated;
grant select on public.hq_grants to service_role;

create or replace function public.hq_where(p text) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct x.id), '{}') from (
    select l.id from hq_grants g join locations l on l.organization_id = g.organization_id and (g.location_id is null or g.location_id = l.id) where g.profile_id = auth.uid() and g.permission = p
    union all select g.organization_id from hq_grants g where g.profile_id = auth.uid() and g.permission = p and g.location_id is null
  ) x
$$;
create or replace function public.hq_orgs(p text) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct g.organization_id), '{}') from hq_grants g where g.profile_id = auth.uid() and g.permission = p
$$;
create or replace function public.hq_roles() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct x.r), '{}') from (
    select m.organization_id::text || ':' || m.role::text as r from memberships m where m.profile_id = auth.uid() and access_live(m)
    union all select m.organization_id::text || ':*' from memberships m where m.profile_id = auth.uid() and access_live(m) and m.role <> 'subcontractor'
  ) x
$$;
create or replace function public.hq_manages(p_profile uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships t join hq_grants g on g.organization_id = t.organization_id and (g.location_id is null or g.location_id = t.location_id) and g.permission = 'hq.manage'
    where t.profile_id = p_profile and t.active and g.profile_id = auth.uid())
$$;

-- May the signed-in person hand out this role and these extras in this place? Nobody can give more than they hold.
create or replace function public.hq_may_give(p_org uuid, p_loc uuid, p_role public.app_role, p_extra text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(p_loc, p_org) = any (hq_where('hq.people')) and (
    exists (select 1 from memberships m where m.profile_id = auth.uid() and access_live(m) and m.organization_id = p_org and m.role = 'owner' and m.location_id is null)
    or (exists (select 1 from memberships m where m.profile_id = auth.uid() and access_live(m) and m.organization_id = p_org and m.role = 'executive_admin' and m.location_id is null) and p_role not in ('owner', 'executive_admin'))
    or (p_loc is not null and p_role not in ('owner', 'executive_admin', 'general_manager', 'accountant') and p_extra <@ array['hq.edit']))
$$;

-- Adds someone. The caller stores only the hash of the link it shows. Someone who already signs in here gets the role at once.
create or replace function public.hq_invite(p_org uuid, p_loc uuid, v jsonb, p_hash text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_role app_role := (v->>'role')::app_role; v_extra text[] := array(select jsonb_array_elements_text(coalesce(v->'extra', '[]'))); v_mail citext := lower(trim(v->>'email')); p profiles; v_id uuid; v_course uuid := nullif(v->>'course_id', '')::uuid; v_until date := nullif(v->>'access_until', '')::date; v_boss uuid := nullif(v->>'manager_id', '')::uuid;
begin
  if not hq_may_give(p_org, p_loc, v_role, v_extra) then raise exception 'You can''t give that role or those permissions there' using errcode = '42501'; end if;
  if p_loc is not null and not exists (select 1 from locations where id = p_loc and organization_id = p_org) then raise exception 'Unknown location'; end if;
  if v_until is not null and v_until < current_date then raise exception 'Access can''t end in the past'; end if;
  if v_course is not null and not exists (select 1 from hq_items where id = v_course and organization_id = p_org and kind = 'course' and status = 'approved') then raise exception 'Publish that training first'; end if;
  if v_boss is not null and not exists (select 1 from memberships where profile_id = v_boss and organization_id = p_org and active) then raise exception 'That manager isn''t on the team'; end if;
  select * into p from profiles where email = v_mail;
  if p.id is not null then
    if exists (select 1 from memberships where profile_id = p.id and organization_id = p_org and access_live(memberships)) then raise exception 'They''re already on the team. Open their page to change their role or location'; end if;
    delete from memberships where profile_id = p.id and organization_id = p_org;
    insert into memberships (organization_id, location_id, profile_id, role, extra, title, phone, manager_id, started_on, access_until)
      values (p_org, p_loc, p.id, v_role, v_extra, coalesce(v->>'title', ''), coalesce(v->>'phone', ''), v_boss, nullif(v->>'started_on', '')::date, v_until);
    if v_course is not null then insert into hq_assignments (organization_id, location_id, item_id, profile_id, target, assigned_by) values (p_org, p_loc, v_course, p.id, p.id::text, auth.uid()) on conflict do nothing; end if;
    insert into audit_log (organization_id, location_id, actor_id, action, entity, entity_id, after) values (p_org, p_loc, auth.uid(), 'hq.person_add', 'profile', p.id::text, v - 'phone');
    return jsonb_build_object('state', 'added', 'profile', p.id);
  end if;
  delete from invitations where organization_id = p_org and email = v_mail and accepted_at is null;
  insert into invitations (organization_id, location_id, email, role, invited_by, full_name, phone, title, manager_id, started_on, access_until, extra, course_id, token_hash, expires_at)
    values (p_org, p_loc, v_mail, v_role, auth.uid(), coalesce(v->>'full_name', ''), coalesce(v->>'phone', ''), coalesce(v->>'title', ''), v_boss, nullif(v->>'started_on', '')::date, v_until, v_extra, v_course, p_hash, now() + interval '7 days') returning id into v_id;
  insert into audit_log (organization_id, location_id, actor_id, action, entity, entity_id, after) values (p_org, p_loc, auth.uid(), 'hq.person_invite', 'invitation', v_id::text, v - 'phone');
  return jsonb_build_object('state', 'invited', 'id', v_id);
end $$;

-- A fresh link for an open invitation. The old link stops working.
create or replace function public.hq_reinvite(p_id uuid, p_hash text) returns void
language plpgsql security definer set search_path = public as $$
declare i invitations;
begin
  select * into i from invitations where id = p_id and accepted_at is null and profile_id is null for update;
  if i.id is null then raise exception 'That invitation was already used or removed'; end if;
  if not hq_may_give(i.organization_id, i.location_id, i.role, i.extra) then raise exception 'You can''t change that invitation' using errcode = '42501'; end if;
  update invitations set token_hash = p_hash, expires_at = now() + interval '7 days', invited_by = auth.uid() where id = p_id;
end $$;
create or replace function public.hq_uninvite(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare i invitations;
begin
  select * into i from invitations where id = p_id and accepted_at is null;
  if i.id is null then return; end if;
  if not hq_may_give(i.organization_id, i.location_id, i.role, i.extra) then raise exception 'You can''t change that invitation' using errcode = '42501'; end if;
  delete from invitations where id = p_id;
  insert into audit_log (organization_id, location_id, actor_id, action, entity, entity_id) values (i.organization_id, i.location_id, auth.uid(), 'hq.person_uninvite', 'invitation', p_id::text);
end $$;
create or replace function public.hq_invites(p_org uuid) returns table (id uuid, email text, full_name text, role text, location text, course text, expires_at timestamptz, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select i.id, i.email::text, i.full_name, i.role::text, coalesce(l.name, 'All locations'), c.title, i.expires_at, i.created_at
  from invitations i left join locations l on l.id = i.location_id left join hq_items c on c.id = i.course_id
  where i.organization_id = p_org and i.accepted_at is null and i.profile_id is null and coalesce(i.location_id, i.organization_id) = any (hq_where('hq.people')) order by i.created_at desc
$$;

-- Changes someone's role, place, extras or end date, or ends their access. Their training record always stays.
create or replace function public.hq_person(p_org uuid, p_profile uuid, v jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare m memberships; n memberships;
begin
  if p_profile = auth.uid() then raise exception 'Someone else has to change your own access' using errcode = '42501'; end if;
  for m in select * from memberships where profile_id = p_profile and organization_id = p_org loop
    if not hq_may_give(p_org, m.location_id, m.role, m.extra) then raise exception 'You can''t change this person''s access' using errcode = '42501'; end if;
  end loop;
  if m.id is null then raise exception 'They aren''t on this team'; end if;
  if v ? 'active' then
    update memberships set active = (v->>'active')::boolean, access_until = case when (v->>'active')::boolean and access_until < current_date then null else access_until end where profile_id = p_profile and organization_id = p_org;
  else
    -- One role in one place, chosen by whoever is editing.
    select * into n from memberships where profile_id = p_profile and organization_id = p_org order by active desc, created_at limit 1;
    n.role := (v->>'role')::app_role; n.location_id := nullif(v->>'location_id', '')::uuid; n.extra := array(select jsonb_array_elements_text(coalesce(v->'extra', '[]')));
    if not hq_may_give(p_org, n.location_id, n.role, n.extra) then raise exception 'You can''t give that role or those permissions there' using errcode = '42501'; end if;
    if n.location_id is not null and not exists (select 1 from locations where id = n.location_id and organization_id = p_org) then raise exception 'Unknown location'; end if;
    delete from memberships where profile_id = p_profile and organization_id = p_org and id <> n.id;
    update memberships set role = n.role, location_id = n.location_id, extra = n.extra, title = coalesce(v->>'title', ''), phone = coalesce(v->>'phone', ''), manager_id = nullif(nullif(v->>'manager_id', ''), p_profile::text)::uuid,
      started_on = nullif(v->>'started_on', '')::date, access_until = nullif(v->>'access_until', '')::date where id = n.id;
  end if;
  insert into audit_log (organization_id, location_id, actor_id, action, entity, entity_id, before, after) values (p_org, m.location_id, auth.uid(), 'hq.person_change', 'profile', p_profile::text, to_jsonb(m) - 'phone', v - 'phone');
end $$;

-- A one-time link to choose a new password, for someone who can't get in. Owner only, never for another owner or for
-- someone who also belongs to a different company.
create or replace function public.hq_reset_link(p_org uuid, p_profile uuid, p_hash text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from memberships m where m.profile_id = auth.uid() and access_live(m) and m.organization_id = p_org and m.role = 'owner' and m.location_id is null)
    or p_profile = auth.uid() or exists (select 1 from memberships where profile_id = p_profile and (role = 'owner' or organization_id <> p_org))
    or exists (select 1 from platform_admins where profile_id = p_profile)
    or not exists (select 1 from memberships m where m.profile_id = p_profile and access_live(m) and m.organization_id = p_org) then raise exception 'You can''t reset this person''s sign-in' using errcode = '42501'; end if;
  delete from invitations where profile_id = p_profile and accepted_at is null;
  insert into invitations (organization_id, location_id, email, role, invited_by, profile_id, token_hash, expires_at)
    select p_org, m.location_id, p.email, m.role, auth.uid(), p.id, p_hash, now() + interval '2 days' from memberships m join profiles p on p.id = m.profile_id where m.profile_id = p_profile and m.organization_id = p_org and m.active limit 1;
  insert into audit_log (organization_id, actor_id, action, entity, entity_id) values (p_org, auth.uid(), 'hq.person_reset', 'profile', p_profile::text);
end $$;

-- First sign-in: the invitation becomes a role, a place and the training that goes with it.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'full_name', (select nullif(i.full_name, '') from public.invitations i where i.email = new.email and i.accepted_at is null order by i.created_at desc limit 1), split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  insert into public.memberships (organization_id, location_id, profile_id, role, extra, title, phone, manager_id, started_on, access_until)
  select i.organization_id, i.location_id, new.id, i.role, i.extra, i.title, i.phone, i.manager_id, i.started_on, i.access_until
  from public.invitations i where i.email = new.email and i.accepted_at is null and i.profile_id is null and (i.expires_at is null or i.expires_at > now())
  on conflict do nothing;
  insert into public.hq_assignments (organization_id, location_id, item_id, profile_id, target, assigned_by)
  select i.organization_id, i.location_id, i.course_id, new.id, new.id::text, i.invited_by
  from public.invitations i where i.email = new.email and i.accepted_at is null and i.course_id is not null and (i.expires_at is null or i.expires_at > now())
  on conflict do nothing;
  update public.invitations set accepted_at = now() where email = new.email and accepted_at is null and (expires_at is null or expires_at > now());
  return new;
end $$;

-- True once: the first time they open Home, so they land in their training instead.
create or replace function public.hq_welcome(p_org uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update memberships set welcomed_at = now() where profile_id = auth.uid() and organization_id = p_org and welcomed_at is null;
  return found;
end $$;

drop function public.hq_people(uuid);
create function public.hq_people(p_org uuid) returns table (id uuid, name text, email text, roles text[], locations text[], location_ids uuid[], title text, phone text, manager uuid, started_on text, access_until text, extra text[], active boolean, last_seen timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, coalesce(p.full_name, p.email::text), p.email::text, array_agg(distinct m.role::text), array_agg(distinct coalesce(l.name, 'All locations')), array_agg(distinct m.location_id) filter (where m.location_id is not null),
    max(m.title), max(m.phone), (array_agg(m.manager_id) filter (where m.manager_id is not null))[1], max(m.started_on)::text, max(m.access_until)::text, array(select distinct e from memberships y, unnest(y.extra) e where y.profile_id = p.id and y.organization_id = p_org and y.active), bool_or(access_live(m)),
    (select max(s.viewed_at) from hq_shelf s where s.profile_id = p.id)
  from memberships m join profiles p on p.id = m.profile_id left join locations l on l.id = m.location_id
  where m.organization_id = p_org and (m.profile_id = auth.uid() or ((m.active or coalesce(m.location_id, m.organization_id) = any (hq_where('hq.people'))) and (hq_manages(m.profile_id) or coalesce(m.location_id, m.organization_id) = any (hq_where('hq.people')))))
  group by p.id order by 2
$$;

-- Start a course over for one person.
create or replace function public.hq_restart(p_course uuid, p_profile uuid) returns void
language plpgsql security definer set search_path = public as $$
declare i hq_items;
begin
  select * into i from hq_items where id = p_course and kind = 'course';
  if i.id is null or not hq_manages(p_profile) or not i.organization_id = any (hq_orgs('hq.manage')) then raise exception 'You don''t manage that person' using errcode = '42501'; end if;
  update hq_progress set passed_at = null, score = null, signoff_by = null, signoff_at = null, signoff_note = 'Started over', expires_on = null
    where profile_id = p_profile and item_id in (select to_id from hq_links where from_id = p_course and rel = 'lesson');
  perform hq_log(i.organization_id, i.location_id, 'hq.restart', p_course, jsonb_build_object('person', p_profile));
end $$;

-- ---------------------------------------------------------------- locations
-- City, state, territory, manager, water utilities, price notes and who to call. Everyone who works there can read it.
alter table public.locations add column hq jsonb not null default '{}' check (jsonb_typeof(hq) = 'object');
create or replace function public.hq_place(p_loc uuid, v jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not p_loc = any (hq_where('hq.manage')) then raise exception 'You can''t change that location' using errcode = '42501'; end if;
  update locations set hq = v, updated_at = now() where id = p_loc;
  insert into audit_log (organization_id, location_id, actor_id, action, entity, entity_id, after) select organization_id, id, auth.uid(), 'hq.place', 'location', id::text, v from locations where id = p_loc;
end $$;
-- Copies what one location wrote for itself, as drafts to check, and the training its roles must do. Company documents
-- already apply everywhere, so they are never copied.
create or replace function public.hq_copy_place(p_from uuid, p_to uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i hq_items; v_org uuid; d int := 0; a int := 0;
begin
  select organization_id into v_org from locations where id = p_to;
  if p_from = p_to or not exists (select 1 from locations where id = p_from and organization_id = v_org) or not (p_from = any (hq_where('hq.manage')) and p_to = any (hq_where('hq.manage'))) then raise exception 'You can''t copy between those locations' using errcode = '42501'; end if;
  for i in select * from hq_items where location_id = p_from and status in ('approved', 'review', 'draft') and level <> 'founder' loop
    if exists (select 1 from hq_items where location_id = p_to and title = i.title and kind = i.kind and status <> 'archived') then continue; end if;
    perform hq_save(v_org, p_to, null, i.base_id, hq_content(i.id), 'draft'); d := d + 1;
  end loop;
  insert into hq_assignments (organization_id, location_id, item_id, role, target, assigned_by)
    select v_org, p_to, x.item_id, x.role, x.target, auth.uid() from hq_assignments x join hq_items t on t.id = x.item_id and t.location_id is null where x.location_id = p_from and x.role is not null on conflict do nothing;
  get diagnostics a = row_count;
  return jsonb_build_object('documents', d, 'assignments', a);
end $$;

-- ---------------------------------------------------------------- files that stay in Google Drive
alter table public.hq_items add column drive_id text, add column drive jsonb;
create unique index hq_items_drive on public.hq_items (organization_id, drive_id) where drive_id is not null and status <> 'archived';
create table public.hq_drive_folders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  folder_id text not null, name text not null,
  auto_publish boolean not null default false,        -- off: everything found waits for approval
  department text not null default 'company', audience public.app_role[] not null default '{}', level text not null default 'team' check (level in ('team', 'managers', 'founder')),
  location_id uuid references public.locations(id) on delete set null,
  added_by uuid references public.profiles(id) on delete set null, created_at timestamptz not null default now(),
  checked_at timestamptz, last_error text,
  unique (organization_id, folder_id)
);
create table public.hq_drive_runs (
  id uuid primary key default gen_random_uuid(),
  folder uuid not null references public.hq_drive_folders(id) on delete cascade,
  at timestamptz not null default now(), by uuid references public.profiles(id) on delete set null,
  found int not null default 0, added int not null default 0, matched int not null default 0, changed int not null default 0, missing int not null default 0, twins jsonb not null default '[]', error text
);
create index hq_drive_runs_folder on public.hq_drive_runs (folder, at desc);
do $$ declare t text; begin
  foreach t in array array['hq_drive_folders', 'hq_drive_runs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
create policy hq_drive_folders_read on public.hq_drive_folders for select to authenticated using (organization_id = any ((select public.hq_where('hq.standards'))::uuid[]));
create policy hq_drive_runs_read on public.hq_drive_runs for select to authenticated using (exists (select 1 from public.hq_drive_folders f where f.id = folder));

-- How often each person opens something, so Home can show them what they use most.
alter table public.hq_shelf add column views int not null default 0;

-- ---------------------------------------------------------------- starter library, second edition
-- Adds what is missing, refreshes starter documents nobody has touched yet, and archives untouched ones that were
-- replaced. Anything approved or edited is left exactly as it is.
drop function public.hq_import(uuid, jsonb);
create function public.hq_import(p_org uuid, p_items jsonb, p_retired text[] default '{}') returns int
language plpgsql security definer set search_path = public as $$
declare c jsonb; v_id uuid; made uuid[] := '{}'; todo jsonb[] := '{}'; k int; n int := 0;
begin
  if not p_org = any (hq_where('hq.standards')) or not p_org = any (hq_orgs('hq.founder')) then raise exception 'Only the owner can add the starter library' using errcode = '42501'; end if;
  for c in select * from jsonb_array_elements(p_items) loop
    insert into hq_items (organization_id, slug, kind, title, status, created_by) values (p_org, c->>'slug', c->>'kind', c->>'title', 'review', auth.uid())
      on conflict (organization_id, slug) do nothing returning id into v_id;
    if v_id is not null then n := n + 1; else select id into v_id from hq_items where organization_id = p_org and slug = c->>'slug' and status = 'review' and updated_at = created_at and drive_id is null; end if;
    if v_id is not null then made := made || v_id; todo := todo || c; end if;
  end loop;
  -- Links can point at documents further down the list, so contents go in once every document exists.
  for k in 1 .. coalesce(cardinality(made), 0) loop perform hq_apply(made[k], todo[k]); update hq_items set created_at = now() where id = made[k]; end loop;
  update hq_items set status = 'archived' where organization_id = p_org and slug = any (p_retired) and status = 'review' and updated_at = created_at;
  perform hq_log(p_org, null, 'hq.import', null, jsonb_build_object('added', n));
  return n;
end $$;

do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and (p.proname like 'hq\_%' or p.proname in ('access_live', 'crm_open')) loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to service_role', f);
    if f ~ '^hq_(apply|log|index|work_guard|member)\(' then execute format('revoke all on function %s from authenticated', f); else execute format('grant execute on function %s to authenticated', f); end if;
  end loop;
end $$;

-- A document only serves the Drive file it was given. Pointing it somewhere else drops that right until it is given again.
create or replace function public.hq_drive_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.drive_id is not null and new.drive_id = old.drive_id and new.source_url is distinct from old.source_url and position(new.drive_id in coalesce(new.source_url, '')) = 0 then new.drive_id := null; new.drive := null; end if;
  return new;
end $$;
create trigger hq_items_drive_guard before update on public.hq_items for each row execute function public.hq_drive_guard();
revoke all on function public.hq_drive_guard() from public, anon, authenticated;
