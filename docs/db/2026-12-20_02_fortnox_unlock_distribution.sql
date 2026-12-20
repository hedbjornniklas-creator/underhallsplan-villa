-- Explicit, single-invoice restart. Batch review and ordinary project edits stay restricted.
begin;
set local lock_timeout = '10s';

create or replace function public.unlock_fortnox_invoice_distribution(
  p_org_id uuid, p_user_id uuid, p_tenant_id text, p_connection_version bigint,
  p_inbox_id uuid, p_expected_revision integer, p_invoice_revision integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  inbox public.fortnox_supplier_invoice_inbox%rowtype;
  invoice public.supplier_invoices%rowtype;
  previous_project uuid;
  previous_allocations jsonb;
  project uuid;
begin
  perform public.lock_fortnox_supplier_invoice_routing(p_org_id,p_user_id,p_tenant_id,p_connection_version);
  select * into inbox from public.fortnox_supplier_invoice_inbox
    where id=p_inbox_id and org_id=p_org_id and tenant_id=p_tenant_id for update;
  if not found or inbox.revision is distinct from p_expected_revision or inbox.status<>'project'
    or inbox.project_case_id is null or inbox.review_draft is not null or inbox.reason is not null
    then raise exception 'FORTNOX_INBOX_STALE'; end if;
  select * into invoice from public.supplier_invoices where id=inbox.supplier_invoice_id
    and org_id=p_org_id and source='fortnox' and external_id=p_tenant_id || ':' || inbox.given_number for update;
  if not found or invoice.revision is distinct from p_invoice_revision
    then raise exception 'FORTNOX_INBOX_STALE'; end if;
  previous_project := inbox.project_case_id;
  previous_allocations := invoice.body->'allocations';
  if (invoice.body->>'approvalStatus' in ('registered','approved')) is not true
    or inbox.snapshot->>'cancelled'='true' or inbox.snapshot->>'booked'='false'
    or inbox.import_detail->>'cancelled' is distinct from 'false'
    or inbox.import_detail->>'booked' is distinct from 'true'
    or inbox.import_detail->>'givenNumber' is distinct from inbox.given_number
    or not exists(select from jsonb_array_elements(previous_allocations) a where a->>'caseId'=previous_project::text)
    then raise exception 'FORTNOX_INBOX_SOURCE_MISMATCH'; end if;
  if exists(select from public.supplier_invoice_basis_sources where org_id=p_org_id and invoice_id=invoice.id)
    or exists(select from public.action_case_billing_supplier_claims where org_id=p_org_id and invoice_id=invoice.id)
    then raise exception 'INVOICE_SOURCE_IN_USE'; end if;
  for project in select distinct (a->>'caseId')::uuid from jsonb_array_elements(
      previous_allocations || coalesce(invoice.body->'projectExclusions','[]'::jsonb)) a order by 1 loop
    perform 1 from public.action_cases where id=project and org_id=p_org_id and status not in ('completed','cancelled') for share;
    if not found then raise exception 'FORTNOX_PROJECT_UNAVAILABLE'; end if;
  end loop;

  update public.supplier_invoices set body=(body-'projectExclusions') ||
      '{"approvalStatus":"registered","allocations":[]}'::jsonb,
    revision=revision+1, updated_by=p_user_id, updated_at=clock_timestamp()
    where id=invoice.id and org_id=p_org_id returning * into invoice;
  insert into public.supplier_invoice_events(org_id,invoice_id,event_type,revision,snapshot,performed_by)
    values(p_org_id,invoice.id,'updated',invoice.revision,invoice.body,p_user_id);
  update public.fortnox_supplier_invoice_inbox set status='review', project_case_id=null,
    supplier_invoice_revision=invoice.revision, reviewed_at=null, reviewed_by=null,
    reason='detached', manually_routed=true, revision=revision+1, updated_at=clock_timestamp()
    where id=inbox.id returning * into inbox;
  insert into public.fortnox_supplier_invoice_routing_events(
    inbox_id,revision,previous_project_case_id,project_case_id,previous_allocations,performed_by
  ) values(inbox.id,inbox.revision,previous_project,null,previous_allocations,p_user_id);
  return to_jsonb(inbox);
end;
$$;
revoke all on function public.unlock_fortnox_invoice_distribution(uuid,uuid,text,bigint,uuid,integer,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.unlock_fortnox_invoice_distribution(uuid,uuid,text,bigint,uuid,integer,integer) to service_role;
notify pgrst, 'reload schema';
commit;
