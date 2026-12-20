-- Change an explicit review choice in one transaction. Older clients retain the stricter exclude-only RPC.
begin;
set local lock_timeout = '10s';

-- Reuse an existing ledger identity. Only replace pristine project shares, never a moment or billing source.
create or replace function public.revise_fortnox_project_choice(
  p_org_id uuid, p_user_id uuid, p_tenant_id text, p_connection_version bigint,
  p_inbox_id uuid, p_expected_revision integer, p_invoice_revision integer,
  p_parts jsonb, p_draft jsonb, p_reviewed boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  inbox public.fortnox_supplier_invoice_inbox%rowtype;
  invoice public.supplier_invoices%rowtype;
  previous_project uuid;
  previous_allocations jsonb;
  next_body jsonb;
  first_case uuid;
  part jsonb;
  project uuid;
begin
  perform public.lock_fortnox_supplier_invoice_routing(p_org_id,p_user_id,p_tenant_id,p_connection_version);
  select * into inbox from public.fortnox_supplier_invoice_inbox
    where id=p_inbox_id and org_id=p_org_id and tenant_id=p_tenant_id for update;
  if not found or inbox.revision is distinct from p_expected_revision then raise exception 'FORTNOX_INBOX_STALE'; end if;
  select * into invoice from public.supplier_invoices where id=inbox.supplier_invoice_id
    and org_id=p_org_id and source='fortnox' and external_id=p_tenant_id || ':' || inbox.given_number for update;
  if not found or invoice.revision is distinct from p_invoice_revision
    or invoice.body->>'approvalStatus' is distinct from 'registered'
    or inbox.snapshot->>'cancelled'='true' or inbox.import_detail->>'cancelled'='true'
    or inbox.snapshot->>'booked'='false' or inbox.import_detail->>'booked'='false'
    or (inbox.reason is not null and inbox.reason<>'detached')
    then raise exception 'FORTNOX_INBOX_SOURCE_MISMATCH'; end if;

  previous_project := inbox.project_case_id;
  previous_allocations := invoice.body->'allocations';
  if (previous_project is null) is distinct from (previous_allocations='[]'::jsonb)
    or (previous_project is not null and previous_allocations#>>'{0,caseId}' is distinct from previous_project::text)
    or exists(select from jsonb_array_elements(previous_allocations) a where
      a->>'itemId' is not null or a->>'changeId' is not null or a ? 'customerBilling'
      or a->>'category' is distinct from 'other' or a->>'description' not in ('','Leverantörsfaktura från Fortnox'))
    or exists(select from jsonb_array_elements(previous_allocations) a group by a->>'caseId' having count(*)>1)
    or exists(select from jsonb_array_elements(invoice.body->'projectExclusions') e where
        e->>'description' is distinct from 'Ej projekt · Fortnox' or e->>'caseId' is distinct from previous_project::text)
    then raise exception 'FORTNOX_INBOX_SOURCE_MISMATCH'; end if;
  if exists(select from public.supplier_invoice_basis_sources where org_id=p_org_id and invoice_id=invoice.id)
    or exists(select from public.action_case_billing_supplier_claims where org_id=p_org_id and invoice_id=invoice.id)
    then raise exception 'INVOICE_SOURCE_IN_USE'; end if;
  for project in select (a->>'caseId')::uuid from jsonb_array_elements(previous_allocations) a loop
    perform 1 from public.action_cases where id=project and org_id=p_org_id and status not in ('completed','cancelled') for share;
    if not found then raise exception 'FORTNOX_PROJECT_UNAVAILABLE'; end if;
  end loop;

  if p_reviewed is null or (p_reviewed and (p_parts is not null or p_draft is not null))
    or (p_parts is not null and p_draft is not null) then raise exception 'INVOICE_INVALID'; end if;
  next_body := jsonb_set(invoice.body-'projectExclusions','{allocations}','[]'::jsonb);
  if p_parts is not null then
    first_case := (p_parts#>>'{0,caseId}')::uuid;
    if first_case is null or jsonb_typeof(p_parts)<>'array' then raise exception 'INVOICE_ALLOCATION_INVALID'; end if;
    if jsonb_array_length(p_parts)=1 then
      perform 1 from public.action_cases where id=first_case and org_id=p_org_id and status not in ('completed','cancelled') for share;
      if not found then raise exception 'FORTNOX_PROJECT_UNAVAILABLE'; end if;
      if p_parts#>'{0,amountOre}' is distinct from to_jsonb((invoice.body->>'netAmountOre')::bigint *
        case when invoice.body->>'documentKind'='credit' then -1 else 1 end) then raise exception 'INVOICE_ALLOCATION_INVALID'; end if;
      next_body := jsonb_set(next_body,'{allocations}',jsonb_build_array(jsonb_build_object(
        'id',gen_random_uuid(),'caseId',first_case,'itemId',null,'category','other',
        'description','Leverantörsfaktura från Fortnox','amountOre',invoice.body->'netAmountOre')));
    else
      next_body := public.fortnox_review_distribution(p_org_id,first_case,
        jsonb_set(next_body,'{reviewParts}',p_parts));
    end if;
    if inbox.reviewed_at is null then
      perform public.review_fortnox_supplier_invoice(p_org_id,p_user_id,p_tenant_id,p_connection_version,
        inbox.id,inbox.revision,true);
    end if;
  elsif p_draft is not null then
    if jsonb_typeof(p_draft)<>'array' or jsonb_array_length(p_draft) not between 2 and 100 then raise exception 'INVOICE_INVALID'; end if;
    for part in select value from jsonb_array_elements(p_draft) loop
      if jsonb_typeof(part)<>'object' or part - 'project' - 'amount'<>'{}'::jsonb
        or jsonb_typeof(part->'amount') is distinct from 'string' or (part->>'amount') !~ '^[+0-9.,[:space:]−-]{0,24}$'
        or jsonb_typeof(part->'project') is distinct from 'string' then raise exception 'INVOICE_INVALID'; end if;
      if part->>'project' not in ('','outside') and not exists(
        select from public.action_cases where id::text=part->>'project' and org_id=p_org_id and status not in ('completed','cancelled')
      ) then raise exception 'FORTNOX_PROJECT_UNAVAILABLE'; end if;
    end loop;
    if inbox.review_draft is not distinct from p_draft then return to_jsonb(inbox); end if;
  end if;

  if next_body is distinct from invoice.body then
    update public.supplier_invoices set body=next_body, revision=revision+1, updated_by=p_user_id, updated_at=clock_timestamp()
      where id=invoice.id and org_id=p_org_id returning * into invoice;
    insert into public.supplier_invoice_events(org_id,invoice_id,event_type,revision,snapshot,performed_by)
      values(p_org_id,invoice.id,'updated',invoice.revision,invoice.body,p_user_id);
  end if;
  update public.fortnox_supplier_invoice_inbox set
    status=case when first_case is null then 'review' else 'project' end,
    project_case_id=first_case, supplier_invoice_revision=invoice.revision, review_draft=p_draft,
    reviewed_at=case when p_reviewed or first_case is not null then clock_timestamp() end,
    reviewed_by=case when p_reviewed or first_case is not null then p_user_id end,
    reason=case when first_case is null then 'detached' end, manually_routed=true, revision=revision+1, updated_at=clock_timestamp()
    where id=inbox.id returning * into inbox;
  if previous_project is not null or first_case is not null then
    insert into public.fortnox_supplier_invoice_routing_events(
      inbox_id,revision,previous_project_case_id,project_case_id,previous_allocations,performed_by
    ) values(inbox.id,inbox.revision,previous_project,first_case,previous_allocations,p_user_id);
  end if;
  return to_jsonb(inbox);
end;
$$;
revoke all on function public.revise_fortnox_project_choice(uuid,uuid,text,bigint,uuid,integer,integer,jsonb,jsonb,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.revise_fortnox_project_choice(uuid,uuid,text,bigint,uuid,integer,integer,jsonb,jsonb,boolean) to service_role;

create or replace function public.review_fortnox_invoice_batch(
  p_org_id uuid, p_user_id uuid, p_tenant_id text, p_connection_version bigint,
  p_entries jsonb, p_reviewed boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item jsonb;
  inbox public.fortnox_supplier_invoice_inbox%rowtype;
  moved jsonb;
  results jsonb := '[]';
begin
  perform public.lock_fortnox_supplier_invoice_routing(p_org_id,p_user_id,p_tenant_id,p_connection_version);
  if p_reviewed is null or jsonb_typeof(p_entries) is distinct from 'array'
    or jsonb_array_length(p_entries) not between 1 and 100 then raise exception 'INVOICE_INVALID'; end if;

  for item in select value from jsonb_array_elements(p_entries) order by value->>'id' loop
    select * into inbox from public.fortnox_supplier_invoice_inbox
      where id=(item->>'id')::uuid and org_id=p_org_id and tenant_id=p_tenant_id for update;
    if not found or inbox.revision is distinct from (item->>'revision')::int
      or inbox.project_case_id is distinct from (item->>'projectCaseId')::uuid
      or (inbox.supplier_invoice_id is null) is distinct from (item->>'invoiceRevision' is null)
      or inbox.review_draft is not null or inbox.snapshot->>'cancelled'='true'
      or inbox.import_detail->>'cancelled'='true'
      or inbox.reason in ('possible_duplicate','source_changed','project_mapping_changed','details_unavailable')
    then raise exception 'FORTNOX_INBOX_STALE'; end if;

    if inbox.supplier_invoice_id is not null then
      if inbox.status='review' and (inbox.reviewed_at is not null)=p_reviewed then raise exception 'FORTNOX_INBOX_STALE'; end if;
      results := results || jsonb_build_array(public.revise_fortnox_project_choice(
        p_org_id,p_user_id,p_tenant_id,p_connection_version,inbox.id,inbox.revision,
        (item->>'invoiceRevision')::int,null,null,p_reviewed));
      continue;
    end if;
    if inbox.status='project' and inbox.project_case_id is not null then
      perform 1 from public.action_cases where id=inbox.project_case_id and org_id=p_org_id
        and status not in ('completed','cancelled') for share;
      if not found then raise exception 'FORTNOX_PROJECT_UNAVAILABLE'; end if;
      -- The project was chosen but no project cost has been registered yet.
      moved := public.move_fortnox_supplier_invoice(p_org_id,p_user_id,p_tenant_id,p_connection_version,
        inbox.id,inbox.revision,null,null,null);
      inbox.revision := (moved->>'revision')::int;
    elsif inbox.status <> 'review' or inbox.project_case_id is not null
      or (inbox.reviewed_at is not null)=p_reviewed then
      raise exception 'FORTNOX_INBOX_STALE';
    end if;
    results := results || jsonb_build_array(public.review_fortnox_supplier_invoice(
      p_org_id,p_user_id,p_tenant_id,p_connection_version,inbox.id,inbox.revision,p_reviewed));
  end loop;
  return results;
end;
$$;
revoke all on function public.review_fortnox_invoice_batch(uuid,uuid,text,bigint,jsonb,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.review_fortnox_invoice_batch(uuid,uuid,text,bigint,jsonb,boolean) to service_role;
notify pgrst, 'reload schema';
commit;
