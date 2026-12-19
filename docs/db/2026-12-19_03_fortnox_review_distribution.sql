-- One review and one immutable Fortnox invoice, regardless of the number of projects.
begin;
set local lock_timeout = '10s';

-- A payment change alone must not create a new import revision, including during rollout.
create or replace function public.fortnox_supplier_invoice_company_snapshot(p_snapshot jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select public.fortnox_supplier_invoice_routing_snapshot(p_snapshot) || jsonb_strip_nulls(jsonb_build_object(
    'dueDate', case when p_snapshot->>'dueDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then p_snapshot->'dueDate' end,
    'supplierNumber', case when jsonb_typeof(p_snapshot->'supplierNumber') = 'string' then nullif(left(p_snapshot->>'supplierNumber',100),'') end,
    'ocr', case when jsonb_typeof(p_snapshot->'ocr') = 'string' then nullif(left(p_snapshot->>'ocr',100),'') end,
    'vatAmountOre', case when jsonb_typeof(p_snapshot->'vatAmountOre') = 'number'
      and p_snapshot->>'vatAmountOre' ~ '^-?[0-9]{1,11}$' then p_snapshot->'vatAmountOre' end,
    'booked', case when jsonb_typeof(p_snapshot->'booked') = 'boolean' then p_snapshot->'booked' end,
    'cancelled', case when jsonb_typeof(p_snapshot->'cancelled') = 'boolean' then p_snapshot->'cancelled' end,
    'credit', case when jsonb_typeof(p_snapshot->'credit') = 'boolean' then p_snapshot->'credit' end
  ))
$$;
revoke all on function public.fortnox_supplier_invoice_company_snapshot(jsonb) from public, anon, authenticated, service_role;

create or replace function public.fortnox_review_distribution(p_org uuid, p_first uuid, p_body jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  parts jsonb := p_body->'reviewParts';
  rows jsonb := '[]';
  part jsonb;
  ids uuid[] := '{}';
  project uuid;
  amount bigint;
  total bigint := 0;
  outside bigint := 0;
begin
  if jsonb_typeof(parts) is distinct from 'array' then raise exception 'INVOICE_ALLOCATION_INVALID'; end if;
  if jsonb_array_length(parts) not between 2 and 100 or p_first is null or
     parts#>>'{0,caseId}' is distinct from p_first::text then raise exception 'INVOICE_ALLOCATION_INVALID'; end if;
  for part in select value from jsonb_array_elements(parts) loop
    if jsonb_typeof(part) is distinct from 'object' or not part ? 'caseId'
      or (part-array['caseId','amountOre']) <> '{}'::jsonb
      or jsonb_typeof(part->'amountOre') is distinct from 'number'
      or part->>'amountOre' !~ '^[1-9][0-9]{0,10}$' then raise exception 'INVOICE_ALLOCATION_INVALID'; end if;
    amount := (part->>'amountOre')::bigint;
    total := total + amount;
    if part->'caseId' = 'null'::jsonb then
      if outside <> 0 then raise exception 'INVOICE_ALLOCATION_INVALID'; end if;
      outside := amount;
    else
      project := (part->>'caseId')::uuid;
      if project is null or project = any(ids) then raise exception 'INVOICE_ALLOCATION_INVALID'; end if;
      perform 1 from public.action_cases where id=project and org_id=p_org and status not in ('completed','cancelled') for share;
      if not found then raise exception 'FORTNOX_PROJECT_UNAVAILABLE'; end if;
      ids := array_append(ids,project);
      rows := rows || jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'caseId',project,
        'itemId',null,'category','other','description','Leverantörsfaktura från Fortnox','amountOre',amount));
    end if;
  end loop;
  if total is distinct from (p_body->>'netAmountOre')::numeric then raise exception 'INVOICE_ALLOCATION_INVALID'; end if;
  p_body := jsonb_set(p_body-'reviewParts','{allocations}',rows);
  -- Exclusion ownership is for reconciliation only. It never becomes a project cost.
  if outside > 0 then
    p_body := p_body || jsonb_build_object('projectExclusions',jsonb_build_array(jsonb_build_object(
      'caseId',p_first,'description','Ej projekt · Fortnox','amountOre',outside)));
  end if;
  return p_body;
exception when invalid_text_representation or numeric_value_out_of_range then raise exception 'INVOICE_ALLOCATION_INVALID';
end;
$$;
revoke all on function public.fortnox_review_distribution(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

-- Extend the current writer before its only insert; preserve its duplicate checks and event snapshot.
do $$
declare
  definition text := pg_get_functiondef('public.write_reviewed_fortnox_supplier_invoice(uuid,uuid,text,text,uuid,jsonb)'::regprocedure);
  anchor text := 'saved:=public.write_supplier_invoice(p_org_id,p_user_id,invoice_id,0,p_body);';
begin
  if position('public.fortnox_review_distribution(' in definition)=0 then
    if position(anchor in definition)=0 then raise exception 'FORTNOX_ROUTING_SCHEMA_REQUIRED'; end if;
    execute replace(definition,anchor,$change$if p_body ? 'reviewParts' then
    p_body:=public.fortnox_review_distribution(p_org_id,p_case_id,p_body);
  end if;
  $change$ || anchor);
  end if;
end;
$$;

create or replace function public.assign_reviewed_fortnox_invoice(
  p_org_id uuid, p_user_id uuid, p_tenant_id text, p_connection_version bigint,
  p_inbox_id uuid, p_expected_revision integer, p_project_case_id uuid, p_body jsonb, p_reason text, p_parts jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  reviewed jsonb;
  result jsonb;
begin
  if p_project_case_id is null or p_body ? 'reviewParts' then raise exception 'INVOICE_INVALID'; end if;
  reviewed := public.review_fortnox_supplier_invoice(
    p_org_id,p_user_id,p_tenant_id,p_connection_version,p_inbox_id,p_expected_revision,true);
  if reviewed->>'status' is distinct from 'review' or reviewed->>'project_case_id' is not null then
    raise exception 'FORTNOX_INBOX_STALE';
  end if;
  if reviewed#>>'{snapshot,cancelled}'='true' or reviewed#>>'{snapshot,booked}'='false'
      or (reviewed#>>'{snapshot,vatAmountOre}' is not null and p_body is not null and
        reviewed#>'{snapshot,vatAmountOre}' is distinct from p_body->'vatAmountOre') then
    raise exception 'FORTNOX_INBOX_SOURCE_MISMATCH';
  end if;
  if p_parts is not null then
    if p_body is null or p_reason is not null or reviewed->>'supplier_invoice_id' is not null then
      raise exception 'INVOICE_ALLOCATION_INVALID';
    end if;
    p_body := jsonb_set(p_body,'{reviewParts}',p_parts);
  end if;
  result := public.move_fortnox_supplier_invoice(p_org_id,p_user_id,p_tenant_id,p_connection_version,
    p_inbox_id,(reviewed->>'revision')::integer,p_project_case_id,p_body,p_reason);
  if p_parts is not null and result->>'supplier_invoice_id' is null then raise exception 'FORTNOX_IMPORT_WRITE_FAILED'; end if;
  return result;
end;
$$;
revoke all on function public.assign_reviewed_fortnox_invoice(uuid,uuid,text,bigint,uuid,integer,uuid,jsonb,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.assign_reviewed_fortnox_invoice(uuid,uuid,text,bigint,uuid,integer,uuid,jsonb,text,jsonb)
  to service_role;
notify pgrst,'reload schema';
commit;
