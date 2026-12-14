-- Company-wide invoice intake. Apply after the existing routing and sync migrations.
-- Intake updates the Fortnox snapshot without creating or changing project costs.
begin;
set local lock_timeout = '10s';

alter table public.fortnox_supplier_invoice_inbox
  add column if not exists company_intake boolean not null default false;

create or replace function public.fortnox_supplier_invoice_company_snapshot(p_snapshot jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select public.fortnox_supplier_invoice_routing_snapshot(p_snapshot) || jsonb_strip_nulls(jsonb_build_object(
    'dueDate', case when p_snapshot->>'dueDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then p_snapshot->'dueDate' end,
    'supplierNumber', case when jsonb_typeof(p_snapshot->'supplierNumber') = 'string' then nullif(left(p_snapshot->>'supplierNumber',100),'') end,
    'ocr', case when jsonb_typeof(p_snapshot->'ocr') = 'string' then nullif(left(p_snapshot->>'ocr',100),'') end,
    'vatAmountOre', case when jsonb_typeof(p_snapshot->'vatAmountOre') = 'number'
      and p_snapshot->>'vatAmountOre' ~ '^-?[0-9]{1,11}$' then p_snapshot->'vatAmountOre' end,
    'balanceOre', case when jsonb_typeof(p_snapshot->'balanceOre') = 'number'
      and p_snapshot->>'balanceOre' ~ '^-?[0-9]{1,11}$' then p_snapshot->'balanceOre' end,
    'booked', case when jsonb_typeof(p_snapshot->'booked') = 'boolean' then p_snapshot->'booked' end,
    'cancelled', case when jsonb_typeof(p_snapshot->'cancelled') = 'boolean' then p_snapshot->'cancelled' end,
    'credit', case when jsonb_typeof(p_snapshot->'credit') = 'boolean' then p_snapshot->'credit' end,
    'paymentPending', case when jsonb_typeof(p_snapshot->'paymentPending') = 'boolean' then p_snapshot->'paymentPending' end
  ))
$$;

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
    if coalesce(invoice_date_text,'')<>'' then
      if invoice_date_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'INVOICE_INVALID'; end if;
      begin
        invoice_date:=invoice_date_text::date;
      exception when datetime_field_overflow or invalid_datetime_format then
        raise exception 'INVOICE_INVALID';
      end;
      if invoice_date<date '2027-01-01' and p_allow_before_cutoff is distinct from true then
        raise exception 'INVOICE_INVALID';
      end if;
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

-- Keep the historic manual and scheduled API working while enforcing review
-- even if a deployment still calls the previous routing path.
do $$
begin
  if to_regprocedure('public.route_fortnox_supplier_invoice_before_company_queue(uuid,uuid,text,bigint,text,text,jsonb,text,uuid,jsonb)') is null then
    alter function public.route_fortnox_supplier_invoice(uuid,uuid,text,bigint,text,text,jsonb,text,uuid,jsonb)
      rename to route_fortnox_supplier_invoice_before_company_queue;
  end if;
end;
$$;

create or replace function public.route_fortnox_supplier_invoice(
  p_org_id uuid, p_user_id uuid, p_tenant_id text, p_connection_version bigint,
  p_given_number text, p_fortnox_project_number text, p_snapshot jsonb, p_reason text,
  p_expected_project_case_id uuid, p_body jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  entry jsonb;
begin
  perform public.lock_fortnox_supplier_invoice_routing(p_org_id,p_user_id,p_tenant_id,p_connection_version);
  if (p_snapshot->>'invoiceDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and p_snapshot->>'invoiceDate'>='2027-01-01')
    or (p_body->>'invoiceDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and p_body->>'invoiceDate'>='2027-01-01')
    or exists(select 1 from public.fortnox_supplier_invoice_inbox
      where org_id=p_org_id and tenant_id=p_tenant_id and given_number=p_given_number and company_intake) then
    entry:=public.queue_fortnox_supplier_invoices(
      p_org_id,p_user_id,p_tenant_id,p_connection_version,
      jsonb_build_array(jsonb_build_object('givenNumber',p_given_number,'snapshot',p_snapshot)),true
    )#>'{0,entry}';
    return entry || jsonb_build_object('outcome',case when entry->>'status'='review' then 'needs_review'
      when entry->>'supplier_invoice_id' is not null then 'already_imported' else 'project_metadata' end);
  end if;
  return public.route_fortnox_supplier_invoice_before_company_queue(
    p_org_id,p_user_id,p_tenant_id,p_connection_version,p_given_number,p_fortnox_project_number,p_snapshot,
    p_reason,p_expected_project_case_id,p_body
  );
end;
$$;

revoke all on function public.fortnox_supplier_invoice_company_snapshot(jsonb),
  public.queue_fortnox_supplier_invoices(uuid,uuid,text,bigint,jsonb,boolean),
  public.route_fortnox_supplier_invoice_before_company_queue(uuid,uuid,text,bigint,text,text,jsonb,text,uuid,jsonb),
  public.route_fortnox_supplier_invoice(uuid,uuid,text,bigint,text,text,jsonb,text,uuid,jsonb),
  public.import_fortnox_supplier_invoice(uuid,uuid,text,bigint,text,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.queue_fortnox_supplier_invoices(uuid,uuid,text,bigint,jsonb,boolean),
  public.route_fortnox_supplier_invoice(uuid,uuid,text,bigint,text,text,jsonb,text,uuid,jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
