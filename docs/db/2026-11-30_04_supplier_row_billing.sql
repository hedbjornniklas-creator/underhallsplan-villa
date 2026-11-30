-- Explicit per-allocation price basis. No invoice, price or contract backfill.
-- Requires 2026-11-30_03_supplier_project_exclusions.
begin;
create or replace function public.assert_supplier_customer_billing(p_body jsonb,p_previous jsonb)
returns void language plpgsql set search_path=public,pg_catalog as $$
declare a jsonb; b jsonb; prior jsonb; k text; n numeric; bound boolean;
begin
  for a in select value from jsonb_array_elements(p_body->'allocations') loop
    select x into prior from jsonb_array_elements(coalesce(p_previous->'allocations','[]')) x where x->>'id'=a->>'id';
    if prior?'customerBilling' and not a?'customerBilling' then raise exception 'INVOICE_STALE'; end if;
    if not a?'customerBilling' then continue; end if;
    b:=a->'customerBilling';
    if prior#>'{customerBilling,version}'='2'::jsonb and b->'version' is distinct from '2'::jsonb then raise exception 'INVOICE_STALE'; end if;
    if a->>'id' is null or jsonb_typeof(b) is distinct from 'object' or b->'version' not in ('1'::jsonb,'2'::jsonb)
      or not b?'version' or coalesce(b->>'mode','') not in ('agreement','separate','none','fixed','pending')
      or b->'version'='1'::jsonb and b->>'mode' in ('fixed','pending') then raise exception 'INVOICE_INVALID'; end if;
    bound:=b->'version'='2'::jsonb and b->>'mode'='agreement';
    for k in select jsonb_object_keys(b) loop
      if k not in ('version','mode')
        and not (b->>'mode'='separate' and k in ('description','markupPercent','vatRate','evidence'))
        and not (bound and k in ('agreementKey','fingerprint')) then raise exception 'INVOICE_INVALID'; end if;
    end loop;
    if bound and (jsonb_typeof(b->'agreementKey') is distinct from 'string' or (b->>'agreementKey')!~'^(base|change):[^[:space:][:cntrl:]]{1,240}$'
      or jsonb_typeof(b->'fingerprint') is distinct from 'string' or (b->>'fingerprint')!~'^[a-f0-9]{64}$') then raise exception 'INVOICE_INVALID'; end if;
    if b->>'mode'='separate' then
      if jsonb_typeof(b->'description') is distinct from 'string' or length(b->>'description')>1500
        or jsonb_typeof(b->'evidence') is distinct from 'string' or length(b->>'evidence')>2000
        or not b?'markupPercent' or not b?'vatRate' then raise exception 'INVOICE_INVALID'; end if;
      if b->'markupPercent'<>'null'::jsonb then
        if jsonb_typeof(b->'markupPercent')<>'number' then raise exception 'INVOICE_INVALID'; end if;
        n:=(b->>'markupPercent')::numeric;
        if n<0 or n>1000 or n<>round(n,2) then raise exception 'INVOICE_INVALID'; end if;
      end if;
      if b->'vatRate'<>'null'::jsonb and (jsonb_typeof(b->'vatRate')<>'number' or (b->>'vatRate')::numeric not in (0,6,12,25)) then raise exception 'INVOICE_INVALID'; end if;
    end if;
  end loop;
end $$;
revoke all on function public.assert_supplier_customer_billing(jsonb,jsonb) from public,anon,authenticated,service_role;
do $$
declare definition text; anchor text;
begin
  definition:=pg_get_functiondef('public.create_supplier_invoice_basis(uuid,uuid,uuid,jsonb)'::regprocedure);
  anchor:=$s$if a#>>'{customerBilling,mode}' in ('none','separate') then$s$;
  if position($s$a#>>'{customerBilling,version}'='2'$s$ in definition)=0 then
    if position(anchor in definition)=0 then raise exception 'SUPPLIER_BILLING_BASIS_UNEXPECTED'; end if;
    execute replace(definition,anchor,$s$if a#>>'{customerBilling,mode}' in ('none','separate') or a#>>'{customerBilling,version}'='2' then$s$);
  end if;
  definition:=pg_get_functiondef('public.project_supplier_invoice_context(uuid,uuid,uuid)'::regprocedure);
  if position('rowBillingAvailable' in definition)=0 then
    anchor:=$s$return jsonb_build_object('projectExclusionsAvailable',true,$s$;
    if position(anchor in definition)=0 then raise exception 'INVOICE_CONTEXT_DEFINITION_UNEXPECTED'; end if;
    execute replace(definition,anchor,$s$return jsonb_build_object('rowBillingAvailable',true,'projectExclusionsAvailable',true,$s$);
  end if;
end $$;
commit;
