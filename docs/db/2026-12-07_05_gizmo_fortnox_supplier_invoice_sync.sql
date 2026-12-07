-- Per-project nightly Fortnox invoice sync. Apply after the project routing migration.
-- Installation creates no dispatch schedule and opts in no project.
begin;
set local lock_timeout = '10s';

do $$
begin
  if to_regprocedure('public.route_fortnox_supplier_invoice(uuid,uuid,text,bigint,text,text,jsonb,text,uuid,jsonb)') is null then
    raise exception 'FORTNOX_ROUTING_SCHEMA_REQUIRED';
  end if;
end;
$$;

create table if not exists public.gizmo_fortnox_project_invoice_sync (
  org_id uuid not null,
  tenant_id text not null,
  case_id uuid not null,
  project_number text not null,
  enabled boolean not null default false,
  enabled_by uuid references public.profiles(id) on delete set null,
  revision bigint not null default 1 check (revision between 1 and 9007199254740991),
  next_run_at timestamptz,
  last_attempt_at timestamptz,
  last_completed_at timestamptz,
  last_counts jsonb,
  last_error text,
  consecutive_failures integer not null default 0 check (consecutive_failures between 0 and 3),
  lease_id uuid unique,
  lease_until timestamptz,
  lease_connection_version bigint,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (org_id, tenant_id, case_id),
  foreign key (org_id, tenant_id, case_id)
    references public.gizmo_fortnox_project_links(org_id, tenant_id, case_id) on delete cascade,
  check (enabled = (next_run_at is not null)),
  check ((lease_id is null) = (lease_until is null) and (lease_id is null) = (lease_connection_version is null)),
  check (lease_id is null or (enabled and last_attempt_at is not null))
);

alter table public.gizmo_fortnox_project_invoice_sync enable row level security;
alter table public.gizmo_fortnox_project_invoice_sync force row level security;
revoke all on public.gizmo_fortnox_project_invoice_sync from public, anon, authenticated, service_role;
grant select on public.gizmo_fortnox_project_invoice_sync to service_role;

create index if not exists gizmo_fortnox_project_invoice_sync_due_idx
  on public.gizmo_fortnox_project_invoice_sync(next_run_at, org_id, tenant_id, case_id) where enabled;

create or replace function public.next_gizmo_fortnox_supplier_invoice_night(p_after timestamptz)
returns timestamptz language sql immutable set search_path = '' as $$
  select case when local_time::time < time '03:00'
    then local_time::date + time '03:00'
    else (local_time::date + 1) + time '03:00' end at time zone 'Europe/Stockholm'
  from (select p_after at time zone 'Europe/Stockholm' as local_time) local;
$$;

create or replace function public.pause_gizmo_fortnox_invoice_sync_after_remap()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.project_number is distinct from old.project_number then
    update public.gizmo_fortnox_project_invoice_sync s set
      project_number = new.project_number, enabled = false, enabled_by = null, next_run_at = null,
      revision = s.revision + 1, last_attempt_at = null, last_completed_at = null,
      last_counts = null, last_error = null, consecutive_failures = 0,
      lease_id = null, lease_until = null, lease_connection_version = null, updated_at = clock_timestamp()
    where s.org_id = new.org_id and s.tenant_id = new.tenant_id and s.case_id = new.case_id;
  end if;
  return new;
end;
$$;

drop trigger if exists pause_gizmo_fortnox_invoice_sync_after_remap on public.gizmo_fortnox_project_links;
create trigger pause_gizmo_fortnox_invoice_sync_after_remap
  after update of project_number on public.gizmo_fortnox_project_links
  for each row execute function public.pause_gizmo_fortnox_invoice_sync_after_remap();

create or replace function public.set_gizmo_fortnox_project_invoice_sync(
  p_org_id uuid, p_actor uuid, p_case_id uuid, p_project_number text,
  p_connection_version bigint, p_expected_revision bigint, p_enabled boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  target_tenant text;
  target_number text;
  setting public.gizmo_fortnox_project_invoice_sync%rowtype;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'INVOICE_FORBIDDEN'; end if;
  if p_org_id is null or p_actor is null or p_case_id is null or p_enabled is null
    or p_expected_revision is null or p_expected_revision < 0
    or p_connection_version is null or p_connection_version < 1
    or p_project_number is null or p_project_number !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,49}$' then
    raise exception 'FORTNOX_SYNC_INVALID';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('supplier-invoice-org:' || p_org_id::text,0));
  perform public.organization_assert_admin(p_actor,p_org_id);
  perform 1 from public.org_members where org_id=p_org_id and profile_id=p_actor and is_active and role='admin' for share;
  if not found then raise exception 'ORG_ADMIN_REQUIRED'; end if;
  select c.tenant_id into target_tenant from public.fortnox_connections c
    where c.org_id=p_org_id and c.connection_version=p_connection_version
      and c.status='connected' and c.last_verified_at is not null
      and c.granted_scopes @> array['supplierinvoice']::text[] for share;
  if not found then raise exception 'FORTNOX_IMPORT_CONNECTION_STALE'; end if;
  perform 1 from public.action_cases c where c.id=p_case_id and c.org_id=p_org_id
    and (not p_enabled or c.status not in ('completed','cancelled')) for share;
  if not found then raise exception 'FORTNOX_PROJECT_UNAVAILABLE'; end if;
  select l.project_number into target_number from public.gizmo_fortnox_project_links l
    where l.org_id=p_org_id and l.tenant_id=target_tenant and l.case_id=p_case_id for share;
  if target_number is distinct from p_project_number then raise exception 'FORTNOX_PROJECT_LINK_STALE'; end if;

  select * into setting from public.gizmo_fortnox_project_invoice_sync s
    where s.org_id=p_org_id and s.tenant_id=target_tenant and s.case_id=p_case_id for update;
  if coalesce(setting.revision,0) <> p_expected_revision then raise exception 'FORTNOX_SYNC_STALE'; end if;
  if setting.enabled is not distinct from p_enabled and
    (not p_enabled or setting.enabled_by=p_actor) then
    return to_jsonb(setting) - array['lease_id','lease_until','lease_connection_version'];
  end if;

  insert into public.gizmo_fortnox_project_invoice_sync (
    org_id, tenant_id, case_id, project_number, enabled, enabled_by, next_run_at
  ) values (p_org_id, target_tenant, p_case_id, target_number, p_enabled,
    case when p_enabled then p_actor end,
    case when p_enabled then public.next_gizmo_fortnox_supplier_invoice_night(clock_timestamp()) end)
  on conflict (org_id, tenant_id, case_id) do update set
    enabled=excluded.enabled, enabled_by=excluded.enabled_by, next_run_at=excluded.next_run_at,
    revision=gizmo_fortnox_project_invoice_sync.revision+1, last_error=null, consecutive_failures=0,
    lease_id=null, lease_until=null, lease_connection_version=null, updated_at=clock_timestamp()
  returning * into setting;
  return to_jsonb(setting) - array['lease_id','lease_until','lease_connection_version'];
end;
$$;

-- Only jobs still matching their approved project, active grant, and live connection can run.
create or replace view public.gizmo_fortnox_project_invoice_sync_ready as
select s.org_id,s.tenant_id,s.case_id,s.project_number,s.enabled_by,c.connection_version,s.next_run_at,s.lease_until
from public.gizmo_fortnox_project_invoice_sync s
join public.gizmo_fortnox_project_links l using (org_id,tenant_id,case_id,project_number)
join public.action_cases a on a.id=s.case_id and a.org_id=s.org_id and a.status not in ('completed','cancelled')
join public.org_members m on m.org_id=s.org_id and m.profile_id=s.enabled_by and m.is_active and m.role='admin'
join public.fortnox_connections c on c.org_id=s.org_id and c.tenant_id=s.tenant_id
  and c.status='connected' and c.last_verified_at is not null and c.granted_scopes @> array['supplierinvoice']::text[]
where s.enabled;
revoke all on public.gizmo_fortnox_project_invoice_sync_ready from public, anon, authenticated, service_role;

create or replace function public.claim_gizmo_fortnox_project_invoice_sync(p_limit integer)
returns table (org_id uuid,tenant_id text,case_id uuid,project_number text,actor_id uuid,connection_version bigint,
  lease_id uuid,last_completed_at timestamptz,started_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  attempt_time timestamptz := clock_timestamp();
begin
  if auth.role() is distinct from 'service_role' then raise exception 'INVOICE_FORBIDDEN'; end if;
  if p_limit is null or p_limit not between 1 and 5 then raise exception 'FORTNOX_SYNC_INVALID'; end if;

  return query
  with due as (
    select s.org_id,s.tenant_id,s.case_id,r.connection_version
    from public.gizmo_fortnox_project_invoice_sync s
    join public.gizmo_fortnox_project_invoice_sync_ready r using (org_id,tenant_id,case_id)
    where s.next_run_at <= attempt_time and (s.lease_until is null or s.lease_until <= attempt_time)
    order by s.next_run_at,s.org_id,s.tenant_id,s.case_id
    limit p_limit for update of s skip locked
  )
  update public.gizmo_fortnox_project_invoice_sync s set
    lease_id=gen_random_uuid(), lease_until=attempt_time + interval '5 minutes',
    lease_connection_version=d.connection_version, last_attempt_at=attempt_time
  from due d where s.org_id=d.org_id and s.tenant_id=d.tenant_id and s.case_id=d.case_id
  returning s.org_id,s.tenant_id,s.case_id,s.project_number,s.enabled_by,s.lease_connection_version,
    s.lease_id,s.last_completed_at,s.last_attempt_at;
end;
$$;

create or replace function public.route_gizmo_fortnox_project_invoice_sync(
  p_lease_id uuid, p_given_number text, p_snapshot jsonb, p_reason text, p_body jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  claimed_org uuid;
  setting public.gizmo_fortnox_project_invoice_sync%rowtype;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'INVOICE_FORBIDDEN'; end if;
  select s.org_id into claimed_org from public.gizmo_fortnox_project_invoice_sync s where s.lease_id=p_lease_id;
  if not found then raise exception 'FORTNOX_SYNC_STALE'; end if;

  perform pg_advisory_xact_lock(hashtextextended('supplier-invoice-org:' || claimed_org::text,0));
  select * into setting from public.gizmo_fortnox_project_invoice_sync s
    where s.org_id=claimed_org and s.lease_id=p_lease_id and s.enabled and s.lease_until>clock_timestamp() for update;
  if not found then raise exception 'FORTNOX_SYNC_STALE'; end if;
  perform public.lock_fortnox_supplier_invoice_routing(setting.org_id,setting.enabled_by,setting.tenant_id,setting.lease_connection_version);
  perform 1 from public.gizmo_fortnox_project_links l
    join public.action_cases a on a.id=l.case_id and a.org_id=l.org_id
    where l.org_id=setting.org_id and l.tenant_id=setting.tenant_id and l.case_id=setting.case_id
      and l.project_number=setting.project_number and a.status not in ('completed','cancelled') for share of l,a;
  if not found then raise exception 'FORTNOX_SYNC_STALE'; end if;
  if jsonb_typeof(p_snapshot) is distinct from 'object' or p_snapshot->>'projectNumber' is distinct from setting.project_number then
    raise exception 'FORTNOX_SYNC_INVALID';
  end if;
  -- The header may match while Fortnox lists different projects on invoice lines.
  -- Store the evidence for review without letting that header allocate any cost.
  if p_reason='mixed_projects' then
    return public.route_fortnox_supplier_invoice(setting.org_id,setting.enabled_by,setting.tenant_id,
      setting.lease_connection_version,p_given_number,null,p_snapshot,p_reason,null,null);
  end if;
  return public.route_fortnox_supplier_invoice(setting.org_id,setting.enabled_by,setting.tenant_id,
    setting.lease_connection_version,p_given_number,setting.project_number,p_snapshot,p_reason,setting.case_id,p_body);
end;
$$;

create or replace function public.finish_gizmo_fortnox_project_invoice_sync(p_lease_id uuid,p_counts jsonb,p_error text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  claimed_org uuid;
  finished_at timestamptz := clock_timestamp();
  failure text := p_error;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'INVOICE_FORBIDDEN'; end if;
  if jsonb_typeof(p_counts) is distinct from 'object' then raise exception 'FORTNOX_SYNC_INVALID'; end if;
  if exists (
    select 1 from jsonb_each(p_counts) as count_value(key,value)
    where key not in ('matched','imported','existing','pending','review','skipped')
      or jsonb_typeof(value) <> 'number' or value::text !~ '^[0-9]{1,6}$'
  ) or (p_error is not null and p_error !~ '^[A-Z][A-Z0-9_]{0,79}$') then
    raise exception 'FORTNOX_SYNC_INVALID';
  end if;

  select s.org_id into claimed_org from public.gizmo_fortnox_project_invoice_sync s where s.lease_id=p_lease_id;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('supplier-invoice-org:' || claimed_org::text,0));
  finished_at := clock_timestamp();
  if failure is null and not exists (
    select 1 from public.gizmo_fortnox_project_invoice_sync s
    join public.gizmo_fortnox_project_invoice_sync_ready r using (org_id,tenant_id,case_id)
    where s.org_id=claimed_org and s.lease_id=p_lease_id and r.connection_version=s.lease_connection_version
  ) then failure := 'FORTNOX_SYNC_STALE'; end if;

  update public.gizmo_fortnox_project_invoice_sync s set
    last_completed_at=case when failure is null then s.last_attempt_at else s.last_completed_at end,
    last_counts=p_counts, last_error=failure,
    next_run_at=case when failure is null or s.consecutive_failures>=2
        then public.next_gizmo_fortnox_supplier_invoice_night(finished_at)
      when s.consecutive_failures=0 then finished_at + interval '15 minutes'
      else finished_at + interval '1 hour' end,
    consecutive_failures=case when failure is null then 0 else least(s.consecutive_failures+1,3) end,
    lease_id=null, lease_until=null, lease_connection_version=null
  where s.org_id=claimed_org and s.lease_id=p_lease_id and s.lease_until>finished_at and s.enabled;
  return found and (p_error is not null or failure is null);
end;
$$;

-- A DBA runs configure_gizmo_fortnox_project_invoice_cron after the worker is deployed.
-- Vault config is validated without returning secrets or dispatching a request.
create or replace function public.gizmo_fortnox_invoice_cron_config()
returns table(endpoint text, secret text) language plpgsql security definer set search_path = '' as $$
begin
  select btrim(s.decrypted_secret) into endpoint from vault.decrypted_secrets s
    where s.name in ('hushub_fortnox_supplier_invoice_cron_url','hushub_task_followup_endpoint_url')
    order by (s.name='hushub_fortnox_supplier_invoice_cron_url') desc,s.updated_at desc limit 1;
  select btrim(s.decrypted_secret) into secret from vault.decrypted_secrets s
    where s.name in ('hushub_fortnox_supplier_invoice_cron_secret','hushub_task_followup_cron_secret')
    order by (s.name='hushub_fortnox_supplier_invoice_cron_secret') desc,s.updated_at desc limit 1;
  endpoint := regexp_replace(endpoint, '/api/cron/tasks/followup$', '/api/cron/fortnox/supplier-invoices');
  if endpoint is null or endpoint !~ '^https://[A-Za-z0-9.-]+/api/cron/fortnox/supplier-invoices$'
    or secret is null or length(secret) not between 16 and 512 or secret ~ '[[:space:]]' then
    raise exception 'FORTNOX_SYNC_VAULT_CONFIG_REQUIRED' using errcode='55000';
  end if;
  return next;
end;
$$;

create or replace function public.invoke_gizmo_fortnox_project_invoice_cron()
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  request_id bigint;
  wake_time timestamptz := clock_timestamp();
  config record;
begin
  if not exists (select 1 from public.gizmo_fortnox_project_invoice_sync_ready
    where next_run_at<=wake_time and (lease_until is null or lease_until<=wake_time)) then return null; end if;
  select * into config from public.gizmo_fortnox_invoice_cron_config();
  select net.http_get(
    url:=config.endpoint,headers:=jsonb_build_object('Authorization','Bearer ' || config.secret,'Accept','application/json'),
    timeout_milliseconds:=115000
  ) into request_id;
  return request_id;
end;
$$;

create or replace function public.configure_gizmo_fortnox_project_invoice_cron()
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  job_id bigint;
begin
  if not exists (select 1 from pg_extension where extname='pg_cron')
    or not exists (select 1 from pg_extension where extname='pg_net')
    or not exists (select 1 from pg_extension where extname='supabase_vault') then
    raise exception 'FORTNOX_SYNC_CRON_EXTENSIONS_REQUIRED' using errcode='55000';
  end if;
  perform public.gizmo_fortnox_invoice_cron_config();
  select cron.schedule('hushub-gizmo-fortnox-supplier-invoices', '*/10 * * * *',
    'select public.invoke_gizmo_fortnox_project_invoice_cron();') into job_id;
  return job_id;
end;
$$;

revoke all on function public.next_gizmo_fortnox_supplier_invoice_night(timestamptz),
  public.pause_gizmo_fortnox_invoice_sync_after_remap(),
  public.gizmo_fortnox_invoice_cron_config(), public.invoke_gizmo_fortnox_project_invoice_cron(),
  public.configure_gizmo_fortnox_project_invoice_cron()
  from public, anon, authenticated, service_role;
revoke all on function public.set_gizmo_fortnox_project_invoice_sync(uuid,uuid,uuid,text,bigint,bigint,boolean),
  public.claim_gizmo_fortnox_project_invoice_sync(integer),
  public.route_gizmo_fortnox_project_invoice_sync(uuid,text,jsonb,text,jsonb),
  public.finish_gizmo_fortnox_project_invoice_sync(uuid,jsonb,text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_gizmo_fortnox_project_invoice_sync(uuid,uuid,uuid,text,bigint,bigint,boolean),
  public.claim_gizmo_fortnox_project_invoice_sync(integer),
  public.route_gizmo_fortnox_project_invoice_sync(uuid,text,jsonb,text,jsonb),
  public.finish_gizmo_fortnox_project_invoice_sync(uuid,jsonb,text) to service_role;

notify pgrst, 'reload schema';
commit;
