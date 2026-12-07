-- Gizmo project routing and review for manually fetched Fortnox supplier invoices.
-- Requires the exact project mapping, supplier invoice importer and project billing flow.
begin;
set local lock_timeout = '10s';

do $$
begin
  if to_regclass('public.action_case_billing_supplier_claims') is null
    or to_regclass('public.supplier_invoice_basis_sources') is null
    or to_regprocedure('public.import_fortnox_supplier_invoice(uuid,uuid,text,bigint,text,text,jsonb)') is null then
    raise exception 'FORTNOX_ROUTING_SCHEMA_REQUIRED';
  end if;
end;
$$;

create table if not exists public.fortnox_supplier_invoice_inbox (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete restrict,
  tenant_id text not null check (tenant_id ~ '^[1-9][0-9]{0,31}$'),
  given_number text not null check (given_number ~ '^[1-9][0-9]{0,9}$' and given_number::bigint <= 2147483647),
  status text not null check (status in ('review','project')),
  project_case_id uuid,
  supplier_invoice_id uuid unique references public.supplier_invoices(id) on delete restrict,
  supplier_invoice_revision integer check (supplier_invoice_revision > 0),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  reason text check (length(reason) <= 300),
  manually_routed boolean not null default false,
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  unique (org_id, tenant_id, given_number),
  foreign key (project_case_id, org_id) references public.action_cases(id, org_id) on delete restrict,
  check ((status = 'project') = (project_case_id is not null)),
  check ((supplier_invoice_id is null) = (supplier_invoice_revision is null))
);
create index if not exists fortnox_supplier_invoice_inbox_status_idx
  on public.fortnox_supplier_invoice_inbox(org_id, tenant_id, status, updated_at desc);
create index if not exists fortnox_supplier_invoice_inbox_project_idx
  on public.fortnox_supplier_invoice_inbox(org_id, tenant_id, project_case_id)
  where project_case_id is not null;

create table if not exists public.fortnox_supplier_invoice_routing_events (
  inbox_id uuid not null references public.fortnox_supplier_invoice_inbox(id) on delete restrict,
  revision integer not null check (revision > 1),
  previous_project_case_id uuid,
  project_case_id uuid,
  previous_allocations jsonb,
  performed_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key (inbox_id, revision)
);

alter table public.fortnox_supplier_invoice_inbox enable row level security;
alter table public.fortnox_supplier_invoice_inbox force row level security;
alter table public.fortnox_supplier_invoice_routing_events enable row level security;
alter table public.fortnox_supplier_invoice_routing_events force row level security;
revoke all on public.fortnox_supplier_invoice_inbox, public.fortnox_supplier_invoice_routing_events
  from public, anon, authenticated, service_role;
grant select on public.fortnox_supplier_invoice_inbox to service_role;

create or replace function public.lock_fortnox_supplier_invoice_routing(
  p_org_id uuid, p_user_id uuid, p_tenant_id text, p_connection_version bigint
) returns void language plpgsql set search_path = '' as $$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'INVOICE_FORBIDDEN'; end if;
  if p_org_id is null or p_user_id is null or p_tenant_id is null or p_tenant_id !~ '^[1-9][0-9]{0,31}$'
    or p_connection_version is null or p_connection_version < 1 then raise exception 'INVOICE_INVALID'; end if;

  -- Same ordering as import, project mapping, and customer billing writers.
  perform pg_advisory_xact_lock(hashtextextended('supplier-invoice-org:' || p_org_id::text,0));
  perform public.organization_assert_admin(p_user_id,p_org_id);
  perform 1 from public.org_members where org_id=p_org_id and profile_id=p_user_id and is_active and role='admin' for share;
  if not found then raise exception 'INVOICE_FORBIDDEN'; end if;
  perform 1 from public.fortnox_connections
    where org_id=p_org_id and tenant_id=p_tenant_id and connection_version=p_connection_version
      and status='connected' and last_verified_at is not null
      and granted_scopes @> array['supplierinvoice']::text[] for share;
  if not found then raise exception 'FORTNOX_IMPORT_CONNECTION_STALE'; end if;
end;
$$;

create or replace function public.fortnox_supplier_invoice_routing_snapshot(p_snapshot jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'supplierName', left(coalesce(p_snapshot->>'supplierName',''),200),
    'invoiceNumber', left(coalesce(p_snapshot->>'invoiceNumber',''),100),
    'invoiceDate', case when p_snapshot->>'invoiceDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then p_snapshot->>'invoiceDate' else '' end,
    'projectNumber', case when p_snapshot->>'projectNumber' ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,49}$' then p_snapshot->>'projectNumber' end,
    'currency', case when p_snapshot->>'currency' ~ '^[A-Z]{3}$' then p_snapshot->>'currency' else '' end,
    'totalAmountOre', case when jsonb_typeof(p_snapshot->'totalAmountOre') = 'number'
      and p_snapshot->>'totalAmountOre' ~ '^-?[0-9]{1,11}$' then p_snapshot->'totalAmountOre' end
  )
$$;

-- For metadata-only records there may be no valid ledger draft to check. Keep
-- familiar invoices out of a second project list when verified data is sparse.
create or replace function public.fortnox_supplier_invoice_metadata_duplicate(
  p_org_id uuid, p_tenant_id text, p_given_number text, p_snapshot jsonb
) returns boolean language sql set search_path = '' as $$
  select exists(
    select 1 from public.supplier_invoices i where i.org_id=p_org_id and (
      (i.source='fortnox' and i.external_id in (p_given_number,p_tenant_id || ':' || p_given_number))
      or (i.source='manual' and i.body->>'notes' like 'Källa: Fortnox,%'
        and i.body->>'notes' ~ ('(^|[[:space:]])Löpnummer ' || p_given_number || '[.]'))
      or (i.invoice_number_key=nullif(lower(btrim(p_snapshot->>'invoiceNumber')),'') and (
        lower(regexp_replace(i.body->>'supplierName','\s+','','g'))=nullif(lower(regexp_replace(p_snapshot->>'supplierName','\s+','','g')),'')
        or i.body->>'invoiceDate'=nullif(p_snapshot->>'invoiceDate','')
      ))
    )
  )
$$;

-- Register project allocations created by the original importer without rewriting their invoices.
insert into public.fortnox_supplier_invoice_inbox (
  org_id, tenant_id, given_number, status, project_case_id, supplier_invoice_id, supplier_invoice_revision, snapshot, updated_at
)
select i.org_id, split_part(i.external_id,':',1), split_part(i.external_id,':',2), 'project', c.id, i.id, i.revision,
  public.fortnox_supplier_invoice_routing_snapshot(i.body || jsonb_build_object(
    'projectNumber', l.project_number,
    'totalAmountOre', (i.body->>'netAmountOre')::bigint + (i.body->>'vatAmountOre')::bigint
  )), i.updated_at
from public.supplier_invoices i
join public.action_cases c on c.id::text=i.body#>>'{allocations,0,caseId}' and c.org_id=i.org_id
left join public.gizmo_fortnox_project_links l on l.org_id=c.org_id and l.case_id=c.id and l.tenant_id=split_part(i.external_id,':',1)
where i.source='fortnox' and i.external_id ~ '^[1-9][0-9]{0,31}:[1-9][0-9]{0,9}$'
  and case when i.external_id ~ '^[1-9][0-9]{0,31}:[1-9][0-9]{0,9}$' then split_part(i.external_id,':',2)::bigint <= 2147483647 end
  and case when jsonb_typeof(i.body->'allocations')='array' then jsonb_array_length(i.body->'allocations')=1 end
  and i.body#>'{allocations,0,itemId}'='null'::jsonb
  and i.body#>>'{allocations,0,changeId}' is null and not (i.body#>'{allocations,0}' ? 'customerBilling')
  and i.body#>>'{allocations,0,category}'='other'
  and i.body#>'{allocations,0,amountOre}'=i.body->'netAmountOre'
  and jsonb_typeof(i.body->'netAmountOre')='number' and jsonb_typeof(i.body->'vatAmountOre')='number'
on conflict (org_id, tenant_id, given_number) do nothing;

create or replace function public.route_fortnox_supplier_invoice(
  p_org_id uuid, p_user_id uuid, p_tenant_id text, p_connection_version bigint,
  p_given_number text, p_fortnox_project_number text, p_snapshot jsonb, p_reason text,
  p_expected_project_case_id uuid, p_body jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  inbox public.fortnox_supplier_invoice_inbox%rowtype;
  invoice public.supplier_invoices%rowtype;
  linked_project uuid;
  cleaned_snapshot jsonb;
  route_reason text := p_reason;
  route_outcome text;
  saved jsonb;
begin
  perform public.lock_fortnox_supplier_invoice_routing(p_org_id,p_user_id,p_tenant_id,p_connection_version);
  if p_given_number is null or p_given_number !~ '^[1-9][0-9]{0,9}$'
    or jsonb_typeof(p_snapshot) is distinct from 'object' or length(p_reason)>300 then
    raise exception 'INVOICE_INVALID';
  end if;
  if p_given_number::bigint > 2147483647 then raise exception 'INVOICE_INVALID'; end if;
  cleaned_snapshot:=public.fortnox_supplier_invoice_routing_snapshot(p_snapshot);

  select * into inbox from public.fortnox_supplier_invoice_inbox
    where org_id=p_org_id and tenant_id=p_tenant_id and given_number=p_given_number for update;
  if inbox.manually_routed or inbox.supplier_invoice_id is not null then
    route_outcome:=case when inbox.status='review' then 'needs_review'
      when inbox.supplier_invoice_id is not null then 'already_imported' else 'project_metadata' end;
    return to_jsonb(inbox) || jsonb_build_object('outcome',route_outcome);
  end if;

  select * into invoice from public.supplier_invoices
    where org_id=p_org_id and source='fortnox' and external_id=p_tenant_id || ':' || p_given_number for update;
  if found then
    -- This also picks up rows written by an older deployment during rollout.
    select id into linked_project from public.action_cases
      where org_id=p_org_id and id::text=invoice.body#>>'{allocations,0,caseId}'
        and case when jsonb_typeof(invoice.body->'allocations')='array'
          then jsonb_array_length(invoice.body->'allocations')=1 end
        and invoice.body#>'{allocations,0,itemId}'='null'::jsonb
        and invoice.body#>>'{allocations,0,changeId}' is null and not (invoice.body#>'{allocations,0}' ? 'customerBilling')
        and invoice.body#>>'{allocations,0,category}'='other'
        and invoice.body#>'{allocations,0,amountOre}'=invoice.body->'netAmountOre' for share;
    if linked_project is null then
      invoice.id:=null;
      invoice.revision:=null;
      route_reason:='possible_duplicate';
    else
      route_reason:=null;
    end if;
    route_outcome:=case when linked_project is null then 'needs_review' else 'already_imported' end;
  else
    select l.case_id into linked_project from public.gizmo_fortnox_project_links l
      join public.action_cases c on c.id=l.case_id and c.org_id=l.org_id
      where l.org_id=p_org_id and l.tenant_id=p_tenant_id and l.project_number=p_fortnox_project_number
        and l.case_id=p_expected_project_case_id and c.status not in ('completed','cancelled') for share of l,c;
    if p_expected_project_case_id is not null and linked_project is null then route_reason:='project_mapping_changed'; end if;
    if p_body is null and public.fortnox_supplier_invoice_metadata_duplicate(p_org_id,p_tenant_id,p_given_number,cleaned_snapshot)
      then route_reason:='possible_duplicate'; end if;
    if route_reason='possible_duplicate' then linked_project:=null; end if;
    if inbox.project_case_id is not null and inbox.project_case_id is distinct from linked_project then
      return to_jsonb(inbox) || jsonb_build_object('outcome','project_metadata');
    end if;
    if linked_project is not null and p_body is not null then
      saved:=public.import_fortnox_supplier_invoice(p_org_id,p_user_id,p_tenant_id,p_connection_version,
        p_given_number,p_fortnox_project_number,p_body);
      if saved->>'status' in ('imported','existing') then
        invoice.id:=(saved->>'id')::uuid;
        invoice.revision:=(saved->>'revision')::integer;
        route_reason:=null;
        route_outcome:=case when saved->>'status'='imported' then 'created' else 'already_imported' end;
      else
        linked_project:=null;
        route_reason:=coalesce(saved->>'reason','project_mapping_changed');
      end if;
    end if;
    if linked_project is null then
      route_reason:=coalesce(route_reason,case when p_fortnox_project_number is null then 'missing_project' else 'unmapped_project' end);
    end if;
    route_outcome:=coalesce(route_outcome,case when linked_project is null then 'needs_review' else 'project_metadata' end);
  end if;

  insert into public.fortnox_supplier_invoice_inbox (
    org_id,tenant_id,given_number,status,project_case_id,supplier_invoice_id,supplier_invoice_revision,snapshot,reason
  ) values (p_org_id,p_tenant_id,p_given_number,case when linked_project is null then 'review' else 'project' end,
    linked_project,invoice.id,invoice.revision,cleaned_snapshot,route_reason)
  on conflict (org_id,tenant_id,given_number) do update set
    status=excluded.status, project_case_id=excluded.project_case_id, supplier_invoice_id=excluded.supplier_invoice_id,
    supplier_invoice_revision=excluded.supplier_invoice_revision, snapshot=excluded.snapshot, reason=excluded.reason,
    revision=fortnox_supplier_invoice_inbox.revision+1, updated_at=clock_timestamp()
  where (fortnox_supplier_invoice_inbox.status,fortnox_supplier_invoice_inbox.project_case_id,
    fortnox_supplier_invoice_inbox.supplier_invoice_id,fortnox_supplier_invoice_inbox.snapshot,fortnox_supplier_invoice_inbox.reason)
    is distinct from (excluded.status,excluded.project_case_id,excluded.supplier_invoice_id,excluded.snapshot,excluded.reason)
  returning * into inbox;
  if not found then
    select * into inbox from public.fortnox_supplier_invoice_inbox where org_id=p_org_id and tenant_id=p_tenant_id and given_number=p_given_number;
  end if;
  return to_jsonb(inbox) || jsonb_build_object('outcome',route_outcome);
end;
$$;

-- A manual project choice is independent of the Fortnox project number. Use the
-- same invoice writer and duplicate checks as the automatic mapped import.
create or replace function public.write_reviewed_fortnox_supplier_invoice(
  p_org_id uuid, p_user_id uuid, p_tenant_id text, p_given_number text, p_case_id uuid, p_body jsonb
) returns jsonb language plpgsql set search_path = '' as $$
declare
  invoice_id uuid := gen_random_uuid();
  saved jsonb;
  supplier_name_key text := lower(regexp_replace(p_body->>'supplierName','\s+','','g'));
  supplier_org_key text := lower(regexp_replace(p_body->>'supplierOrgNumber','[^[:alnum:]]','','g'));
  number_key text := lower(btrim(p_body->>'invoiceNumber'));
begin
  if jsonb_typeof(p_body) is distinct from 'object'
    or p_body->>'documentKind' is distinct from 'invoice'
    or p_body->>'approvalStatus' is distinct from 'registered'
    or p_body->>'paymentStatus' is distinct from 'unpaid'
    or p_body->'paidOn' is distinct from 'null'::jsonb
    or p_body->'creditReferenceInvoiceId' is distinct from 'null'::jsonb
    or p_body->>'currency' is distinct from 'SEK'
    or p_body ? 'projectExclusions'
    or jsonb_typeof(p_body->'netAmountOre') is distinct from 'number' then
    raise exception 'INVOICE_INVALID';
  end if;

  if exists(select 1 from public.supplier_invoices i where i.org_id=p_org_id and (
    (i.source='fortnox' and i.external_id in (p_given_number,p_tenant_id || ':' || p_given_number))
    or (i.source='manual' and i.body->>'notes' like 'Källa: Fortnox,%'
      and i.body->>'notes' ~ ('(^|[[:space:]])Löpnummer ' || p_given_number || '[.]'))
    or (i.invoice_number_key=number_key and (
      (supplier_org_key<>'' and i.supplier_key=supplier_org_key)
      or lower(regexp_replace(i.body->>'supplierName','\s+','','g'))=supplier_name_key
      or i.body->'invoiceDate'=p_body->'invoiceDate'
      or (i.body->'currency'=p_body->'currency' and i.body->'netAmountOre'=p_body->'netAmountOre'
        and i.body->'vatAmountOre'=p_body->'vatAmountOre')
    ))
  )) then raise exception 'FORTNOX_INBOX_POSSIBLE_DUPLICATE'; end if;

  p_body:=jsonb_set(p_body,'{allocations}',jsonb_build_array(jsonb_build_object(
    'id',gen_random_uuid(),'caseId',p_case_id,'itemId',null,'category','other',
    'description','Leverantörsfaktura från Fortnox','amountOre',p_body->'netAmountOre'
  )));
  saved:=public.write_supplier_invoice(p_org_id,p_user_id,invoice_id,0,p_body);
  if saved->>'id' is distinct from invoice_id::text or saved->>'revision' is distinct from '1' then
    raise exception 'FORTNOX_IMPORT_WRITE_FAILED';
  end if;
  update public.supplier_invoices set source='fortnox', external_id=p_tenant_id || ':' || p_given_number
    where org_id=p_org_id and id=invoice_id and revision=1 and source='manual' and external_id is null;
  if not found then raise exception 'FORTNOX_IMPORT_WRITE_FAILED'; end if;
  return saved;
exception
  when unique_violation then raise exception 'FORTNOX_INBOX_POSSIBLE_DUPLICATE';
  when raise_exception then
    if sqlerrm='INVOICE_DUPLICATE' then raise exception 'FORTNOX_INBOX_POSSIBLE_DUPLICATE'; end if;
    raise;
end;
$$;

create or replace function public.move_fortnox_supplier_invoice(
  p_org_id uuid, p_user_id uuid, p_tenant_id text, p_connection_version bigint,
  p_inbox_id uuid, p_expected_revision integer, p_project_case_id uuid, p_body jsonb, p_reason text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  inbox public.fortnox_supplier_invoice_inbox%rowtype;
  invoice public.supplier_invoices%rowtype;
  previous_project uuid;
  previous_allocations jsonb;
  next_allocations jsonb := '[]'::jsonb;
  next_reason text;
  saved jsonb;
begin
  perform public.lock_fortnox_supplier_invoice_routing(p_org_id,p_user_id,p_tenant_id,p_connection_version);
  select * into inbox from public.fortnox_supplier_invoice_inbox
    where id=p_inbox_id and org_id=p_org_id and tenant_id=p_tenant_id for update;
  if not found then raise exception 'FORTNOX_INBOX_NOT_FOUND'; end if;
  if inbox.revision is distinct from p_expected_revision then raise exception 'FORTNOX_INBOX_STALE'; end if;
  if length(p_reason)>300 then raise exception 'INVOICE_INVALID'; end if;
  previous_project:=inbox.project_case_id;
  if p_project_case_id is not null then
    perform 1 from public.action_cases where id=p_project_case_id and org_id=p_org_id
      and status not in ('completed','cancelled') for share;
    if not found then raise exception 'FORTNOX_PROJECT_UNAVAILABLE'; end if;
  end if;
  if previous_project is not distinct from p_project_case_id then return to_jsonb(inbox); end if;

  if inbox.supplier_invoice_id is not null then
    select * into invoice from public.supplier_invoices
      where id=inbox.supplier_invoice_id and org_id=p_org_id and source='fortnox'
        and external_id=p_tenant_id || ':' || inbox.given_number for update;
    if not found or invoice.revision is distinct from inbox.supplier_invoice_revision then
      raise exception 'FORTNOX_INBOX_SOURCE_MISMATCH';
    end if;
    previous_allocations:=invoice.body->'allocations';
    if (previous_project is null and previous_allocations is distinct from '[]'::jsonb)
      or (previous_project is not null and (
        (case when jsonb_typeof(previous_allocations)='array' then jsonb_array_length(previous_allocations)=1 end) is distinct from true
        or previous_allocations#>>'{0,caseId}' is distinct from previous_project::text
        or previous_allocations#>'{0,itemId}' is distinct from 'null'::jsonb
        or previous_allocations#>>'{0,changeId}' is not null or previous_allocations#>'{0}' ? 'customerBilling'
        or previous_allocations#>>'{0,category}' is distinct from 'other'
        or previous_allocations#>'{0,amountOre}' is distinct from invoice.body->'netAmountOre'
      )) then raise exception 'FORTNOX_INBOX_SOURCE_MISMATCH'; end if;

    -- Both billing paths take the same organization lock before claiming sources.
    if exists(select 1 from public.supplier_invoice_basis_sources where org_id=p_org_id and invoice_id=invoice.id)
      or exists(select 1 from public.action_case_billing_supplier_claims where org_id=p_org_id and invoice_id=invoice.id)
      then raise exception 'INVOICE_SOURCE_IN_USE'; end if;

    if p_project_case_id is not null then
      next_allocations:=jsonb_build_array(jsonb_build_object(
        'id',gen_random_uuid(),'caseId',p_project_case_id,'itemId',null,'category','other',
        'description','Leverantörsfaktura från Fortnox','amountOre',invoice.body->'netAmountOre'
      ));
    end if;
    update public.supplier_invoices set body=jsonb_set(body,'{allocations}',next_allocations), revision=revision+1,
      updated_by=p_user_id,updated_at=clock_timestamp()
      where id=invoice.id and org_id=p_org_id returning * into invoice;
    insert into public.supplier_invoice_events(org_id,invoice_id,event_type,revision,snapshot,performed_by)
      values(p_org_id,invoice.id,'updated',invoice.revision,invoice.body,p_user_id);
  elsif p_project_case_id is not null then
    if p_body is not null then
      if inbox.snapshot->>'supplierName' is distinct from p_body->>'supplierName'
        or inbox.snapshot->>'invoiceNumber' is distinct from p_body->>'invoiceNumber'
        or inbox.snapshot->>'invoiceDate' is distinct from p_body->>'invoiceDate'
        or inbox.snapshot->>'currency' is distinct from p_body->>'currency'
        or (case when jsonb_typeof(p_body->'netAmountOre')='number' and jsonb_typeof(p_body->'vatAmountOre')='number'
             then (inbox.snapshot->>'totalAmountOre')::numeric is distinct from
               (p_body->>'netAmountOre')::numeric + (p_body->>'vatAmountOre')::numeric
             else true end) then raise exception 'FORTNOX_INBOX_SOURCE_MISMATCH'; end if;
      saved:=public.write_reviewed_fortnox_supplier_invoice(p_org_id,p_user_id,p_tenant_id,inbox.given_number,p_project_case_id,p_body);
      invoice.id:=(saved->>'id')::uuid;
      invoice.revision:=(saved->>'revision')::integer;
    elsif p_reason='possible_duplicate' or inbox.reason='possible_duplicate'
      or public.fortnox_supplier_invoice_metadata_duplicate(p_org_id,p_tenant_id,inbox.given_number,inbox.snapshot) then
      raise exception 'FORTNOX_INBOX_POSSIBLE_DUPLICATE';
    else
      next_reason:=coalesce(p_reason,'details_unavailable');
    end if;
  end if;
  if p_project_case_id is null then next_reason:='detached'; end if;

  update public.fortnox_supplier_invoice_inbox set
    status=case when p_project_case_id is null then 'review' else 'project' end,
    project_case_id=p_project_case_id, supplier_invoice_id=invoice.id, supplier_invoice_revision=invoice.revision,
    reason=next_reason, manually_routed=true, revision=revision+1, updated_at=clock_timestamp()
    where id=inbox.id returning * into inbox;
  insert into public.fortnox_supplier_invoice_routing_events(
    inbox_id,revision,previous_project_case_id,project_case_id,previous_allocations,performed_by
  ) values (inbox.id,inbox.revision,previous_project,p_project_case_id,previous_allocations,p_user_id);
  return to_jsonb(inbox);
end;
$$;

revoke all on function public.lock_fortnox_supplier_invoice_routing(uuid,uuid,text,bigint),
  public.fortnox_supplier_invoice_routing_snapshot(jsonb),
  public.fortnox_supplier_invoice_metadata_duplicate(uuid,text,text,jsonb),
  public.write_reviewed_fortnox_supplier_invoice(uuid,uuid,text,text,uuid,jsonb),
  public.route_fortnox_supplier_invoice(uuid,uuid,text,bigint,text,text,jsonb,text,uuid,jsonb),
  public.move_fortnox_supplier_invoice(uuid,uuid,text,bigint,uuid,integer,uuid,jsonb,text)
  from public, anon, authenticated, service_role;
grant execute on function public.route_fortnox_supplier_invoice(uuid,uuid,text,bigint,text,text,jsonb,text,uuid,jsonb),
  public.move_fortnox_supplier_invoice(uuid,uuid,text,bigint,uuid,integer,uuid,jsonb,text) to service_role;
notify pgrst, 'reload schema';
commit;
