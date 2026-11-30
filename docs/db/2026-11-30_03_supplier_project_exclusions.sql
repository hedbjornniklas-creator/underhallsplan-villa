-- Explicit invoice portions outside projects. No business-data backfill.
-- Requires 2026-11-30_02_supplier_invoice_choices.
begin;
create or replace function public.assert_supplier_project_exclusions(p_org uuid,p_body jsonb,p_previous jsonb)
returns void language plpgsql set search_path=public,pg_catalog as $$
declare e jsonb; total numeric:=0; allocated numeric; ids uuid[]:='{}'; cid uuid;
begin
  if jsonb_array_length(coalesce(p_previous->'projectExclusions','[]'))>0 and not p_body?'projectExclusions' then
    raise exception 'INVOICE_STALE';
  end if;
  if not p_body?'projectExclusions' then return; end if;
  if jsonb_typeof(p_body->'projectExclusions') is distinct from 'array' then raise exception 'INVOICE_ALLOCATION_INVALID'; end if;
  if jsonb_array_length(p_body->'projectExclusions')>100 then raise exception 'INVOICE_ALLOCATION_INVALID'; end if;
  for e in select value from jsonb_array_elements(p_body->'projectExclusions') loop
    if jsonb_typeof(e) is distinct from 'object' or (e-array['caseId','amountOre','description'])<>'{}'::jsonb
      or jsonb_typeof(e->'caseId') is distinct from 'string' or jsonb_typeof(e->'description') is distinct from 'string'
      or length(btrim(e->>'description')) not between 1 and 500
      or jsonb_typeof(e->'amountOre') is distinct from 'number' or (e->>'amountOre')!~'^\d+$'
      then raise exception 'INVOICE_ALLOCATION_INVALID'; end if;
    cid:=(e->>'caseId')::uuid;
    if cid is null or cid=any(ids) or not exists(select 1 from public.action_cases where org_id=p_org and id=cid)
      or (e->>'amountOre')::numeric not between 1 and 99999999999 then raise exception 'INVOICE_ALLOCATION_INVALID'; end if;
    ids:=array_append(ids,cid); total:=total+(e->>'amountOre')::numeric;
  end loop;
  select coalesce(sum((a->>'amountOre')::numeric),0) into allocated from jsonb_array_elements(p_body->'allocations') a;
  if total+allocated>(p_body->>'netAmountOre')::numeric then raise exception 'INVOICE_ALLOCATION_INVALID'; end if;
exception when invalid_text_representation or numeric_value_out_of_range then raise exception 'INVOICE_ALLOCATION_INVALID';
end $$;
revoke all on function public.assert_supplier_project_exclusions(uuid,jsonb,jsonb) from public,anon,authenticated,service_role;

do $$
declare definition text; anchor text:='  perform public.assert_supplier_customer_billing(p_body,previous.body);';
  strip text:=$s$stripped:=jsonb_set(p_body,'{allocations}',rows);$s$;
begin
  definition:=pg_get_functiondef('public.write_supplier_invoice(uuid,uuid,uuid,integer,jsonb)'::regprocedure);
  if position('perform public.assert_supplier_project_exclusions' in definition)=0 then
    if position(anchor in definition)=0 or position(strip in definition)=0 then raise exception 'INVOICE_WRITER_DEFINITION_UNEXPECTED'; end if;
    definition:=replace(definition,anchor,'  perform public.assert_supplier_project_exclusions(p_org_id,p_body,previous.body);'||chr(10)||anchor);
    definition:=replace(definition,strip,$s$stripped:=jsonb_set(p_body-'projectExclusions','{allocations}',rows);$s$);
    execute definition;
  end if;
  definition:=pg_get_functiondef('public.project_supplier_invoice_context(uuid,uuid,uuid)'::regprocedure);
  if position('projectExclusionsAvailable' in definition)=0 then
    anchor:=$s$return jsonb_build_object('userId',p_actor,$s$;
    if position(anchor in definition)=0 then raise exception 'INVOICE_CONTEXT_DEFINITION_UNEXPECTED'; end if;
    execute replace(definition,anchor,$s$return jsonb_build_object('projectExclusionsAvailable',true,'userId',p_actor,$s$);
  end if;
end $$;
commit;
