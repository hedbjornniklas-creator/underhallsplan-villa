-- December pilot. Apply after the existing company queue, review, and sync migrations.
-- Historical selections require a mapped project. Company reconciliation imports
-- booked invoices since the cutover. It still checks the integrity of every Fortnox page.
begin;
set local lock_timeout = '10s';

create or replace function public.fortnox_supplier_invoice_company_cutoff()
returns date language sql immutable set search_path = '' as $$
  select date '2026-12-01';
$$;

-- Replace the previous unnamed date check by its exact prior expression.
do $$
declare
  old_constraint name;
begin
  select conname into old_constraint from pg_constraint
  where conrelid='public.gizmo_fortnox_company_invoice_sync'::regclass and contype='c'
    and pg_get_expr(conbin,conrelid) like '%sweep_from_date%2027-01-01%sweep_to_date%';
  if old_constraint is not null then
    execute format('alter table public.gizmo_fortnox_company_invoice_sync drop constraint %I',old_constraint);
  end if;
end;
$$;

alter table public.gizmo_fortnox_company_invoice_sync
  drop constraint if exists gizmo_fortnox_company_invoice_sync_cutoff_check,
  add constraint gizmo_fortnox_company_invoice_sync_cutoff_check
    check (sweep_from_date is null or sweep_from_date between public.fortnox_supplier_invoice_company_cutoff() and sweep_to_date);

create or replace function public.queue_fortnox_supplier_invoices(
  p_org_id uuid, p_user_id uuid, p_tenant_id text, p_connection_version bigint,
  p_invoices jsonb, p_allow_before_cutoff boolean default false
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item jsonb;
  results jsonb := '[]'::jsonb;
  given text;
  seen text[] := '{}';
  cleaned jsonb;
  invoice_date_text text;
  invoice_date date;
  route_reason text;
  route_outcome text;
  inbox public.fortnox_supplier_invoice_inbox%rowtype;
begin
  perform public.lock_fortnox_supplier_invoice_routing(p_org_id,p_user_id,p_tenant_id,p_connection_version);
  if jsonb_typeof(p_invoices) is distinct from 'array' then raise exception 'INVOICE_INVALID'; end if;
  if jsonb_array_length(p_invoices) not between 1 and 100 then raise exception 'INVOICE_INVALID'; end if;

  for item in select value from jsonb_array_elements(p_invoices)
  loop
    given:=item->>'givenNumber';
    if jsonb_typeof(item->'givenNumber') is distinct from 'string' or given !~ '^[1-9][0-9]{0,9}$'
      or jsonb_typeof(item->'snapshot') is distinct from 'object' then raise exception 'INVOICE_INVALID'; end if;
    if given::bigint > 2147483647 or given=any(seen) then raise exception 'INVOICE_INVALID'; end if;
    seen:=array_append(seen,given);
    invoice_date_text:=item#>>'{snapshot,invoiceDate}';
    if item#>'{snapshot,booked}' is distinct from 'true'::jsonb or coalesce(invoice_date_text,'')='' then
      if p_allow_before_cutoff is true then raise exception 'INVOICE_INVALID'; end if;
      continue;
    end if;
    if invoice_date_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'INVOICE_INVALID'; end if;
    begin
      invoice_date:=invoice_date_text::date;
    exception when datetime_field_overflow or invalid_datetime_format then
      raise exception 'INVOICE_INVALID';
    end;
    if p_allow_before_cutoff is true then
      if invoice_date>=public.fortnox_supplier_invoice_company_cutoff() or not exists (
        select 1 from public.gizmo_fortnox_project_links link
          join public.action_cases project on project.org_id=link.org_id and project.id=link.case_id
        where link.org_id=p_org_id and link.tenant_id=p_tenant_id
          and link.project_number=item#>>'{snapshot,projectNumber}'
          and project.status not in ('completed','cancelled')
      ) then raise exception 'INVOICE_INVALID'; end if;
    elsif invoice_date<public.fortnox_supplier_invoice_company_cutoff() then
      raise exception 'INVOICE_INVALID';
    end if;
    cleaned:=public.fortnox_supplier_invoice_company_snapshot(item->'snapshot');

    select * into inbox from public.fortnox_supplier_invoice_inbox
      where org_id=p_org_id and tenant_id=p_tenant_id and given_number=given for update;
    if not found then
      route_reason:=case
        when public.fortnox_supplier_invoice_metadata_duplicate(p_org_id,p_tenant_id,given,cleaned) then 'possible_duplicate'
        else 'manual_review'
      end;
      insert into public.fortnox_supplier_invoice_inbox(org_id,tenant_id,given_number,status,snapshot,reason,company_intake)
        values(p_org_id,p_tenant_id,given,'review',cleaned,route_reason,true) returning * into inbox;
      route_outcome:='queued';
    else
      -- A paged list or the previous per-project job may omit optional details.
      -- Preserve a value observed earlier when this observation has no value.
      cleaned:=inbox.snapshot || coalesce((
        select jsonb_object_agg(key,value) from jsonb_each(cleaned)
        where value not in ('null'::jsonb,'""'::jsonb)
          or key='projectNumber' and item->'snapshot' ? key
      ), '{}'::jsonb);
      if cleaned is distinct from inbox.snapshot then
        route_reason:=inbox.reason;
        if inbox.status='project' and route_reason is distinct from 'possible_duplicate'
          and exists(select 1 from unnest(array['supplierName','invoiceNumber','invoiceDate','currency','totalAmountOre',
            'dueDate','vatAmountOre','cancelled','credit']) k
            where nullif(inbox.snapshot->>k,'') is not null and cleaned->k is distinct from inbox.snapshot->k) then
          route_reason:='source_changed';
        end if;
        update public.fortnox_supplier_invoice_inbox set snapshot=cleaned, reason=route_reason, company_intake=true,
          revision=revision+1, updated_at=clock_timestamp()
          where id=inbox.id returning * into inbox;
        route_outcome:='updated';
      else
        if not inbox.company_intake then
          update public.fortnox_supplier_invoice_inbox set company_intake=true where id=inbox.id returning * into inbox;
        end if;
        route_outcome:=case when inbox.status='project' or inbox.supplier_invoice_id is not null or inbox.manually_routed
          then 'existing' else 'unchanged' end;
      end if;
    end if;

    results:=results || jsonb_build_array(jsonb_build_object('givenNumber',given,'outcome',route_outcome,'entry',to_jsonb(inbox)));
  end loop;
  return results;
end;
$$;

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
        (public.fortnox_supplier_invoice_company_cutoff()+time '03:00') at time zone 'Europe/Stockholm') end)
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

create or replace function public.claim_gizmo_fortnox_company_invoice_sync()
returns table (org_id uuid,tenant_id text,actor_id uuid,connection_version bigint,lease_id uuid,
  last_completed_at timestamptz,started_at timestamptz,sweep_started_at timestamptz,
  sweep_from_date date,sweep_to_date date,page integer,total_pages integer,total_resources integer)
language plpgsql security definer set search_path = '' as $$
declare
  attempt_time timestamptz := clock_timestamp();
begin
  if auth.role() is distinct from 'service_role' then raise exception 'INVOICE_FORBIDDEN'; end if;
  if (attempt_time at time zone 'Europe/Stockholm')::date < public.fortnox_supplier_invoice_company_cutoff() then return; end if;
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
    sweep_from_date=case when d.fresh_sweep then public.fortnox_supplier_invoice_company_cutoff() else s.sweep_from_date end,
    sweep_to_date=case when d.fresh_sweep then least(make_date(extract(year from public.fortnox_supplier_invoice_company_cutoff())::integer,12,31),(attempt_time at time zone 'Europe/Stockholm')::date) else s.sweep_to_date end,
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

-- Update the next run only for already enabled settings waiting on the old cutoff.
-- Installing this migration does not enable any new organization.
update public.gizmo_fortnox_company_invoice_sync set
  next_run_at=public.next_gizmo_fortnox_supplier_invoice_night(clock_timestamp())
where enabled and sweep_started_at is null
  and next_run_at=(timestamp '2027-01-01 03:00' at time zone 'Europe/Stockholm')
  and next_run_at>public.next_gizmo_fortnox_supplier_invoice_night(clock_timestamp());

-- Stay on the verified queue route, with the older project-sync entry point
-- already stopped by SQL 04.
revoke execute on function public.route_fortnox_supplier_invoice(uuid,uuid,text,bigint,text,text,jsonb,text,uuid,jsonb) from service_role;
revoke all on function public.fortnox_supplier_invoice_company_cutoff() from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
