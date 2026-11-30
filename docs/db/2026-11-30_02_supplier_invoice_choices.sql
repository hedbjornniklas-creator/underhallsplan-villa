-- Internal cost allocation to choices/options as well as change orders.
-- Requires 2026-11-07_02_project_supplier_invoices and 2026-11-30_01_supplier_customer_billing.
-- No invoice, planning, contract, price or calculation backfill.
begin;

-- Preserve the locked-contract lookup and existing change-order terms verbatim.
do $$
declare definition text; anchor text:='  if p_change is not null then';
begin
  definition:=pg_get_functiondef('public.supplier_invoice_target(uuid,uuid,uuid,uuid)'::regprocedure);
  if position('INVOICE_OPTION_COST_ONLY' in definition)=0 then
    if position(anchor in definition)=0 then raise exception 'INVOICE_TARGET_DEFINITION_UNEXPECTED'; end if;
    execute replace(definition,anchor,anchor||$s$
    -- INVOICE_OPTION_COST_ONLY: a cost link is not an order or an approved customer price.
    if exists(select 1 from public.action_case_customer_planning p,
      lateral jsonb_array_elements(p.items) x where p.org_id=p_org and p.action_case_id=p_case
      and x->>'id'=p_change::text and coalesce(x#>>'{offer,kind}','option')='option') then
      return jsonb_build_object('mode','unknown','markupPercent',null,'planningKind','option');
    end if;
$s$);
  end if;
end $$;

create or replace function public.project_supplier_invoice_context(p_org uuid,p_case uuid,p_actor uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_catalog as $$
declare state text; targets jsonb; choices jsonb;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.org_members where org_id=p_org and profile_id=p_actor and is_active) then raise exception 'INVOICE_FORBIDDEN'; end if;
  select status into state from public.action_cases where id=p_case and org_id=p_org;
  if not found then raise exception 'INVOICE_NOT_FOUND'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'kind','item','title',title)||public.supplier_invoice_target(p_org,p_case,id,null) order by sort_order,id),'[]')
    into targets from public.action_case_items where org_id=p_org and action_case_id=p_case;
  -- Keep the existing planning-reference kind for old open editors. New editors
  -- distinguish options using planningKind from supplier_invoice_target.
  select coalesce(jsonb_agg(jsonb_build_object('id',x->>'id','kind','change','title',x->>'title')
    ||public.supplier_invoice_target(p_org,p_case,null,(x->>'id')::uuid) order by position),'[]')
    into choices from public.action_case_customer_planning p,
      lateral jsonb_array_elements(p.items) with ordinality as entries(x,position)
    where p.org_id=p_org and p.action_case_id=p_case and coalesce(x#>>'{offer,kind}','option') in ('change','option')
      and nullif(btrim(x->>'title'),'') is not null;
  return jsonb_build_object('userId',p_actor,'status',state,'targets',targets||choices);
end $$;

-- Keep existing CAS, exact retries, source reservations, credit and customer-billing guards.
do $$
declare definition text; old_filter text:=$s$x#>>'{offer,kind}'='change'$s$;
  new_filter text:=$s$coalesce(x#>>'{offer,kind}','option') in ('change','option')$s$;
begin
  definition:=pg_get_functiondef('public.write_supplier_invoice(uuid,uuid,uuid,integer,jsonb)'::regprocedure);
  if position(new_filter in definition)=0 then
    if (length(definition)-length(replace(definition,old_filter,'')))/length(old_filter)<>1
      or position('perform public.assert_supplier_customer_billing(p_body,previous.body);' in definition)=0 then
      raise exception 'INVOICE_WRITER_DEFINITION_UNEXPECTED';
    end if;
    execute replace(definition,old_filter,new_filter);
  end if;
end $$;

-- Legacy one-shot export may not treat an unconverted option as an approved change order.
do $$
declare definition text;
  anchor text:=$s$    target:=public.supplier_invoice_target(p_org,p_case,(a->>'itemId')::uuid,(a->>'changeId')::uuid);$s$;
begin
  definition:=pg_get_functiondef('public.create_supplier_invoice_basis(uuid,uuid,uuid,jsonb)'::regprocedure);
  if position('INVOICE_CHOICE_NOT_ORDERED' in definition)=0 then
    if position(anchor in definition)=0 then raise exception 'INVOICE_BASIS_DEFINITION_UNEXPECTED'; end if;
    execute replace(definition,anchor,anchor||$s$
    if target->>'planningKind'='option' then raise exception 'INVOICE_CHOICE_NOT_ORDERED'; end if;
$s$);
  end if;
end $$;
revoke all on function public.project_supplier_invoice_context(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.project_supplier_invoice_context(uuid,uuid,uuid) to service_role;
commit;
