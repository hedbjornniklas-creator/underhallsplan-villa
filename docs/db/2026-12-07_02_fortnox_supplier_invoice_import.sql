-- Manual, one-way Fortnox supplier invoice import. No backfill or client grants.
-- Runtime requires the supplier scope migration, project mappings and the current
-- supplier invoice writer. The existing writer validates and journals the draft.
begin;
set local lock_timeout = '10s';

create or replace function public.import_fortnox_supplier_invoice(
  p_org_id uuid,
  p_user_id uuid,
  p_tenant_id text,
  p_connection_version bigint,
  p_given_number text,
  p_fortnox_project_number text,
  p_body jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  source_key text;
  project_id uuid;
  allocation jsonb;
  current_invoice public.supplier_invoices%rowtype;
  new_invoice_id uuid;
  saved jsonb;
  supplier_name_key text;
  supplier_org_key text;
  number_key text;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'INVOICE_FORBIDDEN'; end if;
  if p_org_id is null or p_user_id is null
    or p_tenant_id is null or p_tenant_id !~ '^[1-9][0-9]{0,31}$'
    or p_given_number is null or p_given_number !~ '^[1-9][0-9]{0,9}$'
    or p_connection_version is null or p_connection_version<1 then
    raise exception 'INVOICE_INVALID';
  end if;
  if p_given_number::bigint>2147483647 then raise exception 'INVOICE_INVALID'; end if;

  -- The manual writer takes this lock before the organization foreign key
  -- lock. Use the same order here and in the project mapping writer.
  perform pg_advisory_xact_lock(hashtextextended('supplier-invoice-org:' || p_org_id::text,0));
  perform public.organization_assert_admin(p_user_id,p_org_id);
  -- Hold the membership row so a direct concurrent revocation waits too.
  perform 1 from public.org_members
    where org_id=p_org_id and profile_id=p_user_id and is_active and role='admin' for share;
  if not found then raise exception 'INVOICE_FORBIDDEN'; end if;

  perform 1 from public.fortnox_connections c
    where c.org_id=p_org_id and c.tenant_id=p_tenant_id and c.connection_version=p_connection_version
      and c.status='connected' and c.last_verified_at is not null
      and c.granted_scopes @> array['supplierinvoice']::text[] for share;
  if not found then raise exception 'FORTNOX_IMPORT_CONNECTION_STALE'; end if;

  source_key:=p_tenant_id || ':' || p_given_number;
  if jsonb_typeof(p_body) is distinct from 'object'
    or p_body->>'documentKind' is distinct from 'invoice'
    or p_body->>'approvalStatus' is distinct from 'registered'
    or p_body->>'paymentStatus' is distinct from 'unpaid'
    or p_body->'paidOn' is distinct from 'null'::jsonb
    or p_body->'creditReferenceInvoiceId' is distinct from 'null'::jsonb
    or p_body->>'currency' is distinct from 'SEK'
    or p_body ? 'projectExclusions'
    or jsonb_typeof(p_body->'allocations') is distinct from 'array' then
    raise exception 'INVOICE_INVALID';
  end if;

  if jsonb_array_length(p_body->'allocations')<>1 then raise exception 'INVOICE_ALLOCATION_INVALID'; end if;
  allocation:=p_body#>'{allocations,0}';
  if jsonb_typeof(allocation) is distinct from 'object'
    or jsonb_typeof(allocation->'id') is distinct from 'string'
    or jsonb_typeof(allocation->'caseId') is distinct from 'string'
    or allocation->'itemId' is distinct from 'null'::jsonb
    or (allocation ? 'changeId' and allocation->'changeId' is distinct from 'null'::jsonb)
    or allocation ? 'customerBilling'
    or allocation->>'category' is distinct from 'other'
    or allocation->'amountOre' is distinct from p_body->'netAmountOre' then
    raise exception 'INVOICE_ALLOCATION_INVALID';
  end if;

  select l.case_id into project_id from public.gizmo_fortnox_project_links l
    join public.action_cases c on c.id=l.case_id and c.org_id=l.org_id
    where l.org_id=p_org_id and l.tenant_id=p_tenant_id and l.project_number=p_fortnox_project_number
      and c.status not in ('completed','cancelled')
    for share of l,c;
  if not found or project_id::text is distinct from allocation->>'caseId' then
    return jsonb_build_object('status','review','reason','project_mapping_changed');
  end if;

  select * into current_invoice from public.supplier_invoices
    where org_id=p_org_id and source='fortnox' and external_id=source_key for update;
  if found then
    -- A retry generates a new allocation UUID. Compare only provider facts and
    -- the matched project, preserving the stored row and its revisions.
    if jsonb_build_array(current_invoice.body->'supplierName', current_invoice.body->'supplierOrgNumber',
      current_invoice.body->'invoiceNumber', current_invoice.body->'invoiceDate', current_invoice.body->'dueDate',
      current_invoice.body->'currency', current_invoice.body->'netAmountOre', current_invoice.body->'vatAmountOre',
      current_invoice.body#>'{allocations,0,caseId}') is distinct from
      jsonb_build_array(p_body->'supplierName', p_body->'supplierOrgNumber', p_body->'invoiceNumber',
      p_body->'invoiceDate', p_body->'dueDate', p_body->'currency', p_body->'netAmountOre', p_body->'vatAmountOre',
      allocation->'caseId') then
      return jsonb_build_object('status','review','reason','source_changed');
    end if;
    return jsonb_build_object('status','existing','id',current_invoice.id,'revision',current_invoice.revision);
  end if;

  supplier_name_key:=lower(regexp_replace(p_body->>'supplierName','\s+','','g'));
  supplier_org_key:=lower(regexp_replace(p_body->>'supplierOrgNumber','[^[:alnum:]]','','g'));
  number_key:=lower(btrim(p_body->>'invoiceNumber'));
  -- Unlinked/manual matches are never merged, even if they look exact. Use
  -- broader review conditions than the ledger's unique supplier-number key.
  if exists(select 1 from public.supplier_invoices i where i.org_id=p_org_id and (
    (i.source='fortnox' and i.external_id=p_given_number)
    or (i.source='manual' and i.body->>'notes' like 'Källa: Fortnox,%'
      and i.body->>'notes' ~ ('(^|[[:space:]])Löpnummer ' || p_given_number || '[.]'))
    or (i.invoice_number_key=number_key and (
      (supplier_org_key<>'' and i.supplier_key=supplier_org_key)
      or lower(regexp_replace(i.body->>'supplierName','\s+','','g'))=supplier_name_key
      or i.body->>'invoiceDate'=p_body->>'invoiceDate'
      or (i.body->'currency'=p_body->'currency' and i.body->'netAmountOre'=p_body->'netAmountOre'
        and i.body->'vatAmountOre'=p_body->'vatAmountOre')
    ))
  )) then
    return jsonb_build_object('status','review','reason','possible_duplicate');
  end if;

  new_invoice_id:=gen_random_uuid();
  -- Existing validation, allocation guards and creation event remain in use.
  -- Uncommitted intermediate state is invisible to readers and rolls back if
  -- the source update or any deferred guard fails.
  saved:=public.write_supplier_invoice(p_org_id,p_user_id,new_invoice_id,0,p_body);
  if saved->>'id' is distinct from new_invoice_id::text or saved->>'revision' is distinct from '1' then
    raise exception 'FORTNOX_IMPORT_WRITE_FAILED';
  end if;
  update public.supplier_invoices set source='fortnox', external_id=source_key
    where org_id=p_org_id and id=new_invoice_id and revision=1 and source='manual' and external_id is null;
  if not found then raise exception 'FORTNOX_IMPORT_WRITE_FAILED'; end if;
  return jsonb_build_object('status','imported','id',new_invoice_id,'revision',1);
exception
  when unique_violation then return jsonb_build_object('status','review','reason','possible_duplicate');
  when raise_exception then
    if sqlerrm='INVOICE_DUPLICATE' then
      return jsonb_build_object('status','review','reason','possible_duplicate');
    end if;
    raise;
end;
$$;

revoke all on function public.import_fortnox_supplier_invoice(uuid,uuid,text,bigint,text,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.import_fortnox_supplier_invoice(uuid,uuid,text,bigint,text,text,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
