-- Company-wide nightly reconciliation. Reuses the existing Fortnox wake-up.
-- Installation does not opt in an organization or configure a cron schedule.
begin;
set local lock_timeout = '10s';

create table if not exists public.gizmo_fortnox_company_invoice_sync (
  org_id uuid not null references public.organizations(id) on delete restrict,
  tenant_id text not null check (tenant_id ~ '^[1-9][0-9]{0,31}$'),
  enabled boolean not null default false,
  enabled_by uuid references public.profiles(id) on delete set null,
  revision bigint not null default 1 check (revision between 1 and 9007199254740991),
  next_run_at timestamptz,
  last_attempt_at timestamptz,
  last_completed_at timestamptz,
  last_error text,
  sweep_started_at timestamptz,
  sweep_connection_version bigint,
  sweep_from_date date,
  sweep_to_date date,
  sweep_page integer not null default 1 check (sweep_page > 0),
  sweep_total_pages integer,
  sweep_total_resources integer,
  sweep_count bigint not null default 0 check (sweep_count >= 0),
  lease_id uuid unique,
  lease_until timestamptz,
  primary key (org_id,tenant_id),
  check (enabled = (next_run_at is not null)),
  check ((lease_id is null) = (lease_until is null)),
  check (lease_id is null or (enabled and last_attempt_at is not null and sweep_started_at is not null)),
  check ((sweep_started_at is null) = (sweep_connection_version is null)
     and (sweep_started_at is null) = (sweep_from_date is null) and (sweep_from_date is null) = (sweep_to_date is null)),
  check (sweep_from_date is null or sweep_from_date between date '2027-01-01' and sweep_to_date),
  check ((sweep_total_pages is null) = (sweep_total_resources is null))
);

alter table public.gizmo_fortnox_company_invoice_sync enable row level security;
alter table public.gizmo_fortnox_company_invoice_sync force row level security;
revoke all on public.gizmo_fortnox_company_invoice_sync from public, anon, authenticated, service_role;
grant select (org_id,tenant_id,enabled,enabled_by,revision,next_run_at,last_attempt_at,last_completed_at,last_error)
  on public.gizmo_fortnox_company_invoice_sync to service_role;

create index if not exists gizmo_fortnox_company_invoice_sync_due_idx
  on public.gizmo_fortnox_company_invoice_sync(next_run_at,org_id,tenant_id) where enabled;

-- A repeated invoice on two provider pages means the offset moved, even when
-- the count is constant. Track only the active annual window.
create table if not exists public.gizmo_fortnox_company_invoice_sync_seen (
  org_id uuid not null,
  tenant_id text not null,
  given_number text not null,
  primary key (org_id,tenant_id,given_number),
  foreign key (org_id,tenant_id) references public.gizmo_fortnox_company_invoice_sync(org_id,tenant_id) on delete cascade
);
alter table public.gizmo_fortnox_company_invoice_sync_seen enable row level security;
alter table public.gizmo_fortnox_company_invoice_sync_seen force row level security;
revoke all on public.gizmo_fortnox_company_invoice_sync_seen from public, anon, authenticated, service_role;

create or replace function public.set_gizmo_fortnox_company_invoice_sync(
  p_org_id uuid, p_actor uuid, p_tenant_id text, p_connection_version bigint,
  p_expected_revision bigint, p_enabled boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  setting public.gizmo_fortnox_company_invoice_sync%rowtype;
begin
  perform public.lock_fortnox_supplier_invoice_routing(p_org_id,p_actor,p_tenant_id,p_connection_version);
  if p_expected_revision is null or p_expected_revision<0 or p_enabled is null then
    raise exception 'FORTNOX_SYNC_INVALID';
  end if;
  select * into setting from public.gizmo_fortnox_company_invoice_sync
    where org_id=p_org_id and tenant_id=p_tenant_id for update;
  if coalesce(setting.revision,0)<>p_expected_revision then raise exception 'FORTNOX_SYNC_STALE'; end if;
  if setting.enabled is distinct from p_enabled or (p_enabled and setting.enabled_by is distinct from p_actor) then
    insert into public.gizmo_fortnox_company_invoice_sync (org_id,tenant_id,enabled,enabled_by,next_run_at)
    values (p_org_id,p_tenant_id,p_enabled,case when p_enabled then p_actor end,case when p_enabled then
      greatest(public.next_gizmo_fortnox_supplier_invoice_night(clock_timestamp()),
        timestamp '2027-01-01 03:00' at time zone 'Europe/Stockholm') end)
    on conflict (org_id,tenant_id) do update set
      enabled=excluded.enabled, enabled_by=excluded.enabled_by, next_run_at=excluded.next_run_at,
      revision=gizmo_fortnox_company_invoice_sync.revision+1, last_error=null,
      sweep_started_at=null, sweep_connection_version=null, sweep_from_date=null, sweep_to_date=null,
      sweep_page=1, sweep_total_pages=null, sweep_total_resources=null, sweep_count=0, lease_id=null, lease_until=null
    returning * into setting;
    delete from public.gizmo_fortnox_company_invoice_sync_seen where org_id=p_org_id and tenant_id=p_tenant_id;
  end if;
  return jsonb_build_object('org_id',setting.org_id,'tenant_id',setting.tenant_id,'enabled',setting.enabled,
    'enabled_by',setting.enabled_by,'revision',setting.revision,'next_run_at',setting.next_run_at,
    'last_attempt_at',setting.last_attempt_at,'last_completed_at',setting.last_completed_at,'last_error',setting.last_error);
end;
$$;

create or replace view public.gizmo_fortnox_company_invoice_sync_ready as
select s.org_id,s.tenant_id,s.enabled_by,c.connection_version,s.next_run_at,s.lease_until
from public.gizmo_fortnox_company_invoice_sync s
join public.org_members m on m.org_id=s.org_id and m.profile_id=s.enabled_by and m.is_active and m.role='admin'
join public.fortnox_connections c on c.org_id=s.org_id and c.tenant_id=s.tenant_id
  and c.status='connected' and c.last_verified_at is not null and c.granted_scopes @> array['supplierinvoice']::text[]
where s.enabled;
revoke all on public.gizmo_fortnox_company_invoice_sync_ready from public, anon, authenticated, service_role;

create or replace function public.claim_gizmo_fortnox_company_invoice_sync()
returns table (org_id uuid,tenant_id text,actor_id uuid,connection_version bigint,lease_id uuid,
  last_completed_at timestamptz,started_at timestamptz,sweep_started_at timestamptz,
  sweep_from_date date,sweep_to_date date,page integer,total_pages integer,total_resources integer)
language plpgsql security definer set search_path = '' as $$
declare
  attempt_time timestamptz := clock_timestamp();
begin
  if auth.role() is distinct from 'service_role' then raise exception 'INVOICE_FORBIDDEN'; end if;
  if (attempt_time at time zone 'Europe/Stockholm')::date < date '2027-01-01' then return; end if;
  return query
  with due as (
    select s.org_id,s.tenant_id,r.connection_version,
      s.sweep_connection_version is distinct from r.connection_version as fresh_sweep
    from public.gizmo_fortnox_company_invoice_sync s
    join public.gizmo_fortnox_company_invoice_sync_ready r using (org_id,tenant_id)
    where s.next_run_at<=attempt_time and (s.lease_until is null or s.lease_until<=attempt_time)
    order by s.next_run_at,s.org_id,s.tenant_id
    limit 1 for update of s skip locked
  )
  update public.gizmo_fortnox_company_invoice_sync s set
    last_attempt_at=attempt_time, lease_id=gen_random_uuid(), lease_until=attempt_time + interval '5 minutes',
    sweep_connection_version=d.connection_version,
    sweep_started_at=case when d.fresh_sweep then attempt_time else s.sweep_started_at end,
    sweep_from_date=case when d.fresh_sweep then date '2027-01-01' else s.sweep_from_date end,
    sweep_to_date=case when d.fresh_sweep then least(date '2027-12-31',(attempt_time at time zone 'Europe/Stockholm')::date) else s.sweep_to_date end,
    sweep_page=case when d.fresh_sweep then 1 else s.sweep_page end,
    sweep_total_pages=case when not d.fresh_sweep then s.sweep_total_pages end,
    sweep_total_resources=case when not d.fresh_sweep then s.sweep_total_resources end,
    sweep_count=case when d.fresh_sweep then 0 else s.sweep_count end
  from due d where s.org_id=d.org_id and s.tenant_id=d.tenant_id
  returning s.org_id,s.tenant_id,s.enabled_by,s.sweep_connection_version,s.lease_id,
    s.last_completed_at,s.last_attempt_at,s.sweep_started_at,s.sweep_from_date,s.sweep_to_date,
    s.sweep_page,s.sweep_total_pages,s.sweep_total_resources;
end;
$$;

create or replace function public.queue_gizmo_fortnox_company_invoice_sync_page(
  p_lease_id uuid, p_page integer, p_invoices jsonb, p_has_more boolean,
  p_total_pages integer default null, p_total_resources integer default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  claimed_org uuid;
  setting public.gizmo_fortnox_company_invoice_sync%rowtype;
  window_count bigint;
  page_count integer;
  total_pages integer;
  total_resources integer;
  sweep_end date;
  results jsonb := '[]'::jsonb;
  should_reset boolean;
  completed boolean := false;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'INVOICE_FORBIDDEN'; end if;
  if p_page is null or p_page not between 1 and 1000000 or p_has_more is null
    or jsonb_typeof(p_invoices) is distinct from 'array'
    or (p_total_pages is null)<>(p_total_resources is null)
    or p_total_pages not between 0 and 1000000 or p_total_resources<0 then raise exception 'FORTNOX_SYNC_INVALID'; end if;
  page_count:=jsonb_array_length(p_invoices);
  if page_count>100 then raise exception 'FORTNOX_SYNC_INVALID'; end if;
  select s.org_id into claimed_org from public.gizmo_fortnox_company_invoice_sync s where s.lease_id=p_lease_id;
  if not found then raise exception 'FORTNOX_SYNC_STALE'; end if;

  perform pg_advisory_xact_lock(hashtextextended('supplier-invoice-org:' || claimed_org::text,0));
  select * into setting from public.gizmo_fortnox_company_invoice_sync s
    where s.org_id=claimed_org and s.lease_id=p_lease_id and s.enabled and s.lease_until>clock_timestamp() for update;
  if not found or p_page<>setting.sweep_page then raise exception 'FORTNOX_SYNC_STALE'; end if;
  perform public.lock_fortnox_supplier_invoice_routing(setting.org_id,setting.enabled_by,setting.tenant_id,setting.sweep_connection_version);
  if exists (select 1 from jsonb_array_elements(p_invoices) invoice
    where coalesce(invoice#>>'{snapshot,invoiceDate}','')<>'' and
      (invoice#>>'{snapshot,invoiceDate}' < setting.sweep_from_date::text or invoice#>>'{snapshot,invoiceDate}' > setting.sweep_to_date::text))
  then raise exception 'FORTNOX_SYNC_INVALID'; end if;

  window_count:=setting.sweep_count+page_count;
  total_pages:=coalesce(p_total_pages,setting.sweep_total_pages);
  total_resources:=coalesce(p_total_resources,setting.sweep_total_resources);
  if p_page=1 then
    delete from public.gizmo_fortnox_company_invoice_sync_seen where org_id=setting.org_id and tenant_id=setting.tenant_id;
  end if;
  should_reset:=(p_total_pages is not null and setting.sweep_total_pages is not null
      and (p_total_pages,p_total_resources) is distinct from (setting.sweep_total_pages,setting.sweep_total_resources))
    or (p_page>1 and exists(
      select 1 from jsonb_array_elements(p_invoices) invoice
      join public.gizmo_fortnox_company_invoice_sync_seen seen on seen.org_id=setting.org_id and seen.tenant_id=setting.tenant_id
        and seen.given_number=invoice->>'givenNumber'
    ))
    or (p_has_more and page_count=0)
    or (total_pages is not null and (
      p_page > greatest(1,total_pages) or p_has_more is distinct from (p_page<total_pages)
      or (total_pages=0 and total_resources<>0)
      or (p_has_more and window_count>=total_resources)
      or (not p_has_more and window_count<>total_resources)
    ));

  if should_reset then
    update public.gizmo_fortnox_company_invoice_sync set
      sweep_page=1, sweep_total_pages=null, sweep_total_resources=null, sweep_count=0,
      lease_id=null, lease_until=null, next_run_at=clock_timestamp()+interval '10 minutes',
      last_error='FORTNOX_SYNC_PAGE_CHANGED'
    where org_id=setting.org_id and tenant_id=setting.tenant_id returning * into setting;
  else
    if page_count>0 then
      results:=public.queue_fortnox_supplier_invoices(setting.org_id,setting.enabled_by,setting.tenant_id,
        setting.sweep_connection_version,p_invoices);
    end if;
    sweep_end:=(setting.sweep_started_at at time zone 'Europe/Stockholm')::date;
    if p_has_more then
      insert into public.gizmo_fortnox_company_invoice_sync_seen(org_id,tenant_id,given_number)
        select setting.org_id,setting.tenant_id,invoice->>'givenNumber' from jsonb_array_elements(p_invoices) invoice;
      update public.gizmo_fortnox_company_invoice_sync set
        sweep_page=p_page+1,sweep_total_pages=total_pages,sweep_total_resources=total_resources,sweep_count=window_count
      where org_id=setting.org_id and tenant_id=setting.tenant_id returning * into setting;
    elsif setting.sweep_to_date<sweep_end then
      update public.gizmo_fortnox_company_invoice_sync set
        sweep_from_date=setting.sweep_to_date+1,
        sweep_to_date=least((setting.sweep_to_date+interval '1 year')::date,sweep_end),
        sweep_page=1,sweep_total_pages=null,sweep_total_resources=null,sweep_count=0
      where org_id=setting.org_id and tenant_id=setting.tenant_id returning * into setting;
    else
      completed:=true;
      update public.gizmo_fortnox_company_invoice_sync set
        sweep_started_at=null,sweep_connection_version=null,sweep_from_date=null,sweep_to_date=null,
        sweep_page=1,sweep_total_pages=null,sweep_total_resources=null,sweep_count=0,lease_id=null,lease_until=null,
        last_completed_at=setting.sweep_started_at,last_error=null,
        next_run_at=public.next_gizmo_fortnox_supplier_invoice_night(clock_timestamp())
      where org_id=setting.org_id and tenant_id=setting.tenant_id returning * into setting;
    end if;
  end if;
  if should_reset or not p_has_more then
    delete from public.gizmo_fortnox_company_invoice_sync_seen where org_id=setting.org_id and tenant_id=setting.tenant_id;
  end if;
  return jsonb_build_object('results',results,'completed',completed,'reset',should_reset,
    'sweepFromDate',setting.sweep_from_date,'sweepToDate',setting.sweep_to_date,
    'page',case when not completed then setting.sweep_page end);
end;
$$;

create or replace function public.finish_gizmo_fortnox_company_invoice_sync(p_lease_id uuid,p_error text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  setting public.gizmo_fortnox_company_invoice_sync%rowtype;
  reset_page boolean := p_error is not distinct from 'FORTNOX_SYNC_PAGE_CHANGED';
begin
  if auth.role() is distinct from 'service_role' then raise exception 'INVOICE_FORBIDDEN'; end if;
  if p_error is not null and p_error !~ '^[A-Z][A-Z0-9_]{0,79}$' then raise exception 'FORTNOX_SYNC_INVALID'; end if;
  update public.gizmo_fortnox_company_invoice_sync s set
    lease_id=null, lease_until=null, last_error=p_error,
    next_run_at=case when reset_page then clock_timestamp()+interval '10 minutes'
      when p_error is not null then clock_timestamp()+interval '30 minutes' else clock_timestamp() end,
    sweep_page=case when reset_page then 1 else s.sweep_page end,
    sweep_total_pages=case when not reset_page then s.sweep_total_pages end,
    sweep_total_resources=case when not reset_page then s.sweep_total_resources end,
    sweep_count=case when reset_page then 0 else s.sweep_count end
  where lease_id=p_lease_id and lease_until>clock_timestamp() and enabled returning * into setting;
  if not found then return false; end if;
  if reset_page then
    delete from public.gizmo_fortnox_company_invoice_sync_seen where org_id=setting.org_id and tenant_id=setting.tenant_id;
  end if;
  return true;
end;
$$;

-- Retire scheduled project intake. Leave its historical settings and reports
-- visible, and let an older dispatcher safely see an empty claimed batch.
create or replace function public.claim_gizmo_fortnox_project_invoice_sync(p_limit integer)
returns table (org_id uuid,tenant_id text,case_id uuid,project_number text,actor_id uuid,connection_version bigint,
  lease_id uuid,last_completed_at timestamptz,started_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'INVOICE_FORBIDDEN'; end if;
  if p_limit is null or p_limit not between 1 and 5 then raise exception 'FORTNOX_SYNC_INVALID'; end if;
  return;
end;
$$;

-- A worker that had already leased an old project can no longer route it.
revoke execute on function public.route_gizmo_fortnox_project_invoice_sync(uuid,text,jsonb,text,jsonb) from service_role;

create or replace function public.invoke_gizmo_fortnox_project_invoice_cron()
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  request_id bigint;
  wake_time timestamptz := clock_timestamp();
  config record;
begin
  if not exists (select 1 from public.gizmo_fortnox_company_invoice_sync_ready
    where next_run_at<=wake_time and (lease_until is null or lease_until<=wake_time)) then return null; end if;
  select * into config from public.gizmo_fortnox_invoice_cron_config();
  select net.http_get(
    url:=config.endpoint,headers:=jsonb_build_object('Authorization','Bearer ' || config.secret,'Accept','application/json'),
    timeout_milliseconds:=115000
  ) into request_id;
  return request_id;
end;
$$;

revoke all on function public.set_gizmo_fortnox_company_invoice_sync(uuid,uuid,text,bigint,bigint,boolean),
  public.claim_gizmo_fortnox_company_invoice_sync(),
  public.queue_gizmo_fortnox_company_invoice_sync_page(uuid,integer,jsonb,boolean,integer,integer),
  public.finish_gizmo_fortnox_company_invoice_sync(uuid,text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_gizmo_fortnox_company_invoice_sync(uuid,uuid,text,bigint,bigint,boolean),
  public.claim_gizmo_fortnox_company_invoice_sync(),
  public.queue_gizmo_fortnox_company_invoice_sync_page(uuid,integer,jsonb,boolean,integer,integer),
  public.finish_gizmo_fortnox_company_invoice_sync(uuid,text) to service_role;

notify pgrst, 'reload schema';
commit;
