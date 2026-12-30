-- Invoices from Flyra, shown next to the ones made here. Flyra stays in charge of its own.
alter table public.invoices add column flyra_id text, add column flyra_seen_at timestamptz, add column flyra_pushed_at timestamptz;
create unique index invoices_flyra on public.invoices (location_id, flyra_id) where flyra_id is not null;

-- Flyra has its own customer page, and may not set a due date. An invoice without one is never called overdue.
alter table public.invoices alter column public_token drop not null, alter column due_on drop not null;
alter table public.invoices add constraint invoices_own_check check (flyra_id is not null or (public_token is not null and due_on is not null));

-- Flyra allows several invoices for one job. The one-per-job rule is for invoices made here.
drop index public.invoices_one_per_job;
create unique index invoices_one_per_job on public.invoices (work_order_id) where work_order_id is not null and status <> 'void' and flyra_id is null;
