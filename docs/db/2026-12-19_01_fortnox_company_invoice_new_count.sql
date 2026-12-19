-- Count only new queue entries committed by this automatic sweep. Old runs stay unknown.
begin;
alter table public.gizmo_fortnox_company_invoice_sync
  add column if not exists counted_sweep_at timestamptz,
  add column if not exists sweep_new_count bigint check (sweep_new_count >= 0),
  add column if not exists last_new_count bigint check (last_new_count >= 0);

-- A run already underway at deployment may have committed pages before counting began.
update public.gizmo_fortnox_company_invoice_sync
  set counted_sweep_at = sweep_started_at
  where sweep_started_at is not null and counted_sweep_at is null;

-- Preserve the existing lease, routing, page consistency and retry checks.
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
  new_count bigint;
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
    -- Page retries keep the original start time. Previously queued rows return existing.
    select count(*) into new_count from jsonb_array_elements(results) item where item->>'outcome'='queued';
    if setting.counted_sweep_at = setting.sweep_started_at then
      new_count:=setting.sweep_new_count+new_count;
    end if;
    sweep_end:=(setting.sweep_started_at at time zone 'Europe/Stockholm')::date;
    if p_has_more then
      insert into public.gizmo_fortnox_company_invoice_sync_seen(org_id,tenant_id,given_number)
        select setting.org_id,setting.tenant_id,invoice->>'givenNumber' from jsonb_array_elements(p_invoices) invoice;
      update public.gizmo_fortnox_company_invoice_sync set
        counted_sweep_at=setting.sweep_started_at,sweep_new_count=new_count,
        sweep_page=p_page+1,sweep_total_pages=total_pages,sweep_total_resources=total_resources,sweep_count=window_count
      where org_id=setting.org_id and tenant_id=setting.tenant_id returning * into setting;
    elsif setting.sweep_to_date<sweep_end then
      update public.gizmo_fortnox_company_invoice_sync set
        counted_sweep_at=setting.sweep_started_at,sweep_new_count=new_count,
        sweep_from_date=setting.sweep_to_date+1,
        sweep_to_date=least((setting.sweep_to_date+interval '1 year')::date,sweep_end),
        sweep_page=1,sweep_total_pages=null,sweep_total_resources=null,sweep_count=0
      where org_id=setting.org_id and tenant_id=setting.tenant_id returning * into setting;
    else
      completed:=true;
      update public.gizmo_fortnox_company_invoice_sync set
        sweep_started_at=null,sweep_connection_version=null,sweep_from_date=null,sweep_to_date=null,
        sweep_page=1,sweep_total_pages=null,sweep_total_resources=null,sweep_count=0,lease_id=null,lease_until=null,
        counted_sweep_at=null,sweep_new_count=null,last_new_count=new_count,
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
revoke all on function public.queue_gizmo_fortnox_company_invoice_sync_page(uuid,integer,jsonb,boolean,integer,integer) from public, anon, authenticated;
grant execute on function public.queue_gizmo_fortnox_company_invoice_sync_page(uuid,integer,jsonb,boolean,integer,integer) to service_role;
commit;
