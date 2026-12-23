-- Several companies on one platform. Each organization is a company: it starts from a template, keeps its own words
-- in `profile`, switches features off in `features`, and adds its own customer fields.

alter table public.organizations
  add column template text not null default 'water_treatment' check (template in ('water_treatment', 'home_service')),
  add column profile jsonb not null default '{}' check (jsonb_typeof(profile) = 'object'),
  -- Only features that were switched off or on by hand are listed; anything missing is on.
  add column features jsonb not null default '{}' check (jsonb_typeof(features) = 'object'),
  -- The company that runs the platform. Its people see the platform's own name and logo in the app.
  add column is_home boolean not null default false;
create unique index organizations_one_home on public.organizations (is_home) where is_home;
update public.organizations set is_home = true where id = (select id from public.organizations order by created_at limit 1);

-- A company's admins edit its name, look and words. Its template and features belong to whoever runs the platform.
revoke update on public.organizations from authenticated;
grant update (name, brand, profile, updated_at) on public.organizations to authenticated;
-- Companies are added and removed by the platform only.
revoke insert, delete on public.organizations from authenticated;

-- People who may add companies and choose their features. Owning one of the companies is not enough. Only the server reads this.
create table public.platform_admins (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.platform_admins enable row level security;
revoke all on public.platform_admins from anon, authenticated;
grant all on public.platform_admins to service_role;
insert into public.platform_admins (profile_id)
  select distinct m.profile_id from public.memberships m join public.organizations o on o.id = m.organization_id
  where o.is_home and m.role = 'owner' and m.active and m.location_id is null;

create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_admins where profile_id = auth.uid())
$$;
revoke all on function public.is_platform_admin() from public;
grant execute on function public.is_platform_admin() to authenticated, service_role;

-- Extra customer fields a company defines for itself. The answers sit on the contact, keyed by field id.
create table public.custom_fields (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  label text not null check (length(label) between 1 and 80),
  kind text not null check (kind in ('text', 'long_text', 'number', 'date', 'choice', 'yes_no')),
  options text[] not null default '{}',
  position int not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index custom_fields_label on public.custom_fields (organization_id, lower(label)) where not archived;
alter table public.custom_fields enable row level security;
revoke all on public.custom_fields from anon, authenticated;
grant select, insert, update on public.custom_fields to authenticated;
grant all on public.custom_fields to service_role;
create policy custom_fields_select on public.custom_fields for select to authenticated using (public.is_org_member(organization_id));
create policy custom_fields_insert on public.custom_fields for insert to authenticated with check (public.has_org_permission(organization_id, 'settings.manage'));
create policy custom_fields_update on public.custom_fields for update to authenticated
  using (public.has_org_permission(organization_id, 'settings.manage')) with check (public.has_org_permission(organization_id, 'settings.manage'));
alter table public.contacts add column custom jsonb not null default '{}' check (jsonb_typeof(custom) = 'object');

-- A row can never name one company and sit in another company's location.
create or replace function public.check_location_company() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.location_id is not null and not exists (select 1 from public.locations where id = new.location_id and organization_id = new.organization_id) then
    raise exception 'The location does not belong to this company' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.check_location_company() from public;
do $$
declare t text;
begin
  for t in
    select c.table_name from information_schema.columns c join information_schema.columns l on l.table_schema = c.table_schema and l.table_name = c.table_name and l.column_name = 'location_id'
      join information_schema.tables x on x.table_schema = c.table_schema and x.table_name = c.table_name and x.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and c.column_name = 'organization_id' and c.table_name <> 'audit_log'
  loop
    execute format('create trigger %I before insert or update of organization_id, location_id on public.%I for each row execute function public.check_location_company()', t || '_company', t);
  end loop;
end $$;
