-- Read model only. No writes to the billing flow, invoices, journal or reservations.
begin;
create table if not exists public.gizmo_invoice_status (
  action_case_id uuid primary key references public.action_cases(id) on delete cascade,
  org_id uuid not null references public.organizations(id),
  tenant_id text not null, connection_version bigint not null,
  customer_id uuid not null, customer_number text not null,
  checks jsonb not null default '{}' check(jsonb_typeof(checks)='object'),
  cursor_at timestamptz, failed_at timestamptz, last_attempt_at timestamptz,
  next_run_at timestamptz not null default now(), lease_id uuid, lease_until timestamptz
);
alter table public.gizmo_invoice_status enable row level security;
alter table public.gizmo_invoice_status force row level security;
revoke all on public.gizmo_invoice_status from public,anon,authenticated,service_role;
grant select,update on public.gizmo_invoice_status to service_role;

-- Neither the polling worker nor an old snapshot can cross a customer/tenant switch.
create or replace view public.gizmo_invoice_status_targets as
select f.org_id, f.action_case_id, c.tenant_id, c.connection_version,
  b.customer_id, cust.name as customer_name, cust.fortnox_customer_number as customer_number,
  s.checks, s.cursor_at, s.failed_at, s.next_run_at, s.last_attempt_at, s.lease_until
from public.action_case_billing_flows f
join public.action_case_billing b using(org_id,action_case_id)
join public.organization_customers cust on cust.id=b.customer_id and cust.org_id=f.org_id and cust.is_active
join public.fortnox_connections c on c.org_id=f.org_id and c.tenant_id=cust.fortnox_tenant_id
join public.org_members m on m.org_id=c.org_id and m.profile_id=c.connected_by_profile_id and m.is_active and m.role='admin'
left join public.gizmo_invoice_status s on s.action_case_id=f.action_case_id and s.org_id=f.org_id
  and s.tenant_id=c.tenant_id and s.connection_version=c.connection_version
  and s.customer_id=b.customer_id and s.customer_number=cust.fortnox_customer_number
where c.status='connected' and c.last_verified_at is not null and c.granted_scopes @> array['invoice','inbox']::text[]
  and f.body->>'economyClosed' is distinct from 'true'
  and exists(select from jsonb_array_elements(f.body->'fortnoxDrafts') d
    where d->>'stage'='ready' and d->>'tenantId'=c.tenant_id and d->>'customerNumber'=cust.fortnox_customer_number
      and not exists(select from jsonb_array_elements(f.body->'invoices') inv,
        jsonb_array_elements(inv->'lines') l where l->>'basisId'=d->>'basisId'));
revoke all on public.gizmo_invoice_status_targets from public,anon,authenticated;
grant select on public.gizmo_invoice_status_targets to service_role;

create or replace function public.claim_gizmo_invoice_status(p_org uuid, p_case uuid, p_force boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  target record;
  job public.gizmo_invoice_status%rowtype;
begin
  if (p_org is null) <> (p_case is null) or (p_force and p_case is null) then return null; end if;
  select * into target from public.gizmo_invoice_status_targets
    where (p_case is null or (org_id=p_org and action_case_id=p_case))
      and (lease_until is null or lease_until < now())
      and (next_run_at is null or next_run_at<=now() or (p_force and last_attempt_at<now()-interval '30 seconds'))
    order by next_run_at nulls first,action_case_id limit 1;
  if not found or not pg_try_advisory_xact_lock(hashtextextended(target.action_case_id::text,0)) then return null; end if;
  insert into public.gizmo_invoice_status as s
    (org_id,action_case_id,tenant_id,connection_version,customer_id,customer_number,lease_id,lease_until,last_attempt_at)
    values(target.org_id,target.action_case_id,target.tenant_id,target.connection_version,target.customer_id,
      target.customer_number,gen_random_uuid(),now()+interval '100 seconds',now())
  on conflict (action_case_id) do update set
    tenant_id=excluded.tenant_id, connection_version=excluded.connection_version,
    customer_id=excluded.customer_id, customer_number=excluded.customer_number,
    checks=coalesce(target.checks,'{}'::jsonb), cursor_at=target.cursor_at, failed_at=target.failed_at,
    lease_id=excluded.lease_id, lease_until=excluded.lease_until,last_attempt_at=now()
    where s.org_id=excluded.org_id and (s.lease_until is null or s.lease_until<now())
      and (target.next_run_at is null or s.last_attempt_at is not distinct from target.last_attempt_at)
  returning * into job;
  if not found then return null; end if;
  return to_jsonb(job)||jsonb_build_object('customer_name',target.customer_name);
end;
$$;
revoke all on function public.claim_gizmo_invoice_status(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.claim_gizmo_invoice_status(uuid,uuid,boolean) to service_role;

-- Keep both existing wake conditions (night import and original archive).
create or replace function public.invoke_gizmo_fortnox_project_invoice_cron()
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  request_id bigint;
  wake_time timestamptz := clock_timestamp();
  config record;
begin
  if not exists (select 1 from public.gizmo_fortnox_company_invoice_sync_ready
      where next_run_at<=wake_time and (lease_until is null or lease_until<=wake_time))
    and not exists (select 1 from public.fortnox_invoice_archive_ready r join public.fortnox_invoice_archive a using(inbox_id)
      where a.next_attempt_at<=wake_time and (a.lease_until is null or a.lease_until<=wake_time))
    and not exists (select 1 from public.gizmo_invoice_status_targets
      where (next_run_at is null or next_run_at<=wake_time) and (lease_until is null or lease_until<=wake_time))
    then return null; end if;
  select * into config from public.gizmo_fortnox_invoice_cron_config();
  select net.http_get(
    url:=config.endpoint,headers:=jsonb_build_object('Authorization','Bearer ' || config.secret,'Accept','application/json'),
    timeout_milliseconds:=115000
  ) into request_id;
  return request_id;
end;
$$;
notify pgrst, 'reload schema';
commit;
