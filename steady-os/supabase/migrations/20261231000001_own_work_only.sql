-- Technicians work the jobs they are on. Booking, changing and cancelling jobs (jobs.book) stays with the office.
-- Technicians see the jobs they are on and those customers, not everyone's. Other roles are unchanged.
insert into public.role_permissions (role, permission)
select r.role::public.app_role, p.permission
from (values
  ('owner', array['jobs.view_all','jobs.book','customers.view_all']),
  ('executive_admin', array['jobs.view_all','jobs.book','customers.view_all']),
  ('location_manager', array['jobs.view_all','jobs.book','customers.view_all']),
  ('marketing_manager', array['customers.view_all']),
  ('sales_rep', array['jobs.view_all','jobs.book','customers.view_all']),
  ('appointment_setter', array['jobs.view_all','jobs.book','customers.view_all']),
  ('customer_service', array['jobs.view_all','jobs.book','customers.view_all']),
  ('accountant', array['jobs.view_all','customers.view_all'])
) as r(role, perms), unnest(r.perms) as p(permission)
on conflict do nothing;

-- Whose entry on the team list is the signed-in person: linked to their account, or the same email.
create or replace function public.my_staff() returns table (location_id uuid, ghl_id text)
language sql stable security definer set search_path = public as $$
  select u.location_id, u.ghl_id from public.ghl_users u join public.profiles p on p.id = auth.uid()
  where u.active and (u.profile_id = p.id or (u.profile_id is null and u.email = p.email))
$$;
create or replace function public.my_job_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select w.id from public.work_orders w join public.my_staff() s on s.location_id = w.location_id and (w.assigned_ghl_user_id = s.ghl_id or s.ghl_id = any(w.crew))
$$;
create or replace function public.my_customer_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select w.contact_id from public.work_orders w where w.contact_id is not null and w.id in (select public.my_job_ids())
  union
  select a.contact_id from public.appointments a join public.my_staff() s on s.location_id = a.location_id and s.ghl_id = a.assigned_ghl_user_id where a.contact_id is not null
$$;
revoke all on function public.my_staff(), public.my_job_ids(), public.my_customer_ids() from public, anon;
grant execute on function public.my_staff(), public.my_job_ids(), public.my_customer_ids() to authenticated, service_role;

-- The email decides who someone is on the team list, so people can't change their own. It comes from their sign-in.
revoke update on public.profiles from authenticated;
grant update (full_name, default_location_id) on public.profiles to authenticated;

alter policy work_orders_select on public.work_orders
  using (public.has_permission(location_id, 'jobs.view') and (public.has_permission(location_id, 'jobs.view_all') or id in (select public.my_job_ids())));
alter policy work_orders_insert on public.work_orders with check (public.has_permission(location_id, 'jobs.edit') and public.has_permission(location_id, 'jobs.book'));
alter policy work_orders_update on public.work_orders
  using (public.has_permission(location_id, 'jobs.edit') and (public.has_permission(location_id, 'jobs.view_all') or id in (select public.my_job_ids())))
  with check (public.has_permission(location_id, 'jobs.edit') and (public.has_permission(location_id, 'jobs.view_all') or id in (select public.my_job_ids())));

alter policy appointments_select on public.appointments
  using (public.has_permission(location_id, 'appointments.view')
    and (public.has_permission(location_id, 'jobs.view_all') or (location_id, assigned_ghl_user_id) in (select s.location_id, s.ghl_id from public.my_staff() s)));

alter policy contacts_select on public.contacts
  using (public.has_permission(location_id, 'leads.view') or public.has_permission(location_id, 'customers.view_all')
    or (public.has_permission(location_id, 'customers.view') and id in (select public.my_customer_ids())));
alter policy consent_select on public.consent_records
  using (public.has_permission(location_id, 'leads.view') or public.has_permission(location_id, 'customers.view_all')
    or (public.has_permission(location_id, 'customers.view') and contact_id in (select public.my_customer_ids())));
alter policy notes_select on public.internal_notes
  using (public.has_permission(location_id, 'leads.view') or public.has_permission(location_id, 'customers.view_all')
    or (public.has_permission(location_id, 'customers.view') and contact_id in (select public.my_customer_ids())));
alter policy lead_scores_select on public.lead_scores
  using (public.has_permission(location_id, 'leads.view') or public.has_permission(location_id, 'customers.view_all')
    or (public.has_permission(location_id, 'customers.view') and contact_id in (select public.my_customer_ids())));
alter policy contact_attempts_select on public.contact_attempts
  using (public.has_permission(location_id, 'leads.view') or public.has_permission(location_id, 'customers.view_all')
    or (public.has_permission(location_id, 'customers.view') and contact_id in (select public.my_customer_ids())));

-- Work nobody owns yet names a customer, so only people who may see every customer get it.
alter policy tasks_select on public.tasks using (
  public.has_permission(location_id, 'actions.view_team')
  or (public.has_permission(location_id, 'actions.view') and (owner_id = auth.uid() or (owner_id is null and public.has_permission(location_id, 'customers.view_all')))));
alter policy tasks_update on public.tasks using (
  public.has_permission(location_id, 'actions.view_team')
  or (public.has_permission(location_id, 'actions.view') and (owner_id = auth.uid() or (owner_id is null and public.has_permission(location_id, 'customers.view_all')))));

-- Who booked a visit, for lead source results. Marketing can't open appointments, and counting them as itself showed a false zero.
create or replace function public.booked_contact_ids(p_location uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct a.contact_id from public.appointments a
  where a.location_id = p_location and a.contact_id is not null and a.status <> 'invalid' and a.kind not in ('installation', 'service')
    and (auth.uid() is null or public.has_permission(p_location, 'marketing.view') or public.has_permission(p_location, 'dashboard.view') or public.has_permission(p_location, 'jobs.view_all'))
$$;
revoke all on function public.booked_contact_ids(uuid) from public, anon;
grant execute on function public.booked_contact_ids(uuid) to authenticated, service_role;
