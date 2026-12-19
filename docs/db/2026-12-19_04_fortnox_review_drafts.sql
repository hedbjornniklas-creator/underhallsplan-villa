-- Review drafts are never allocations. Clear them when a new source revision or a decision supersedes them.
begin;

alter table public.fortnox_supplier_invoice_inbox add column if not exists review_draft jsonb;

create or replace function public.clear_fortnox_review_draft()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status <> 'review' or new.reviewed_at is not null or
     (new.revision <> old.revision and new.review_draft is not distinct from old.review_draft) then
    new.review_draft := null;
  end if;
  return new;
end;
$$;
revoke all on function public.clear_fortnox_review_draft() from public, anon, authenticated, service_role;
drop trigger if exists clear_fortnox_review_draft on public.fortnox_supplier_invoice_inbox;
create trigger clear_fortnox_review_draft before update on public.fortnox_supplier_invoice_inbox
  for each row when (old.review_draft is not null) execute function public.clear_fortnox_review_draft();

create or replace function public.save_fortnox_review_draft(
  p_org_id uuid, p_user_id uuid, p_tenant_id text, p_connection_version bigint,
  p_inbox_id uuid, p_expected_revision integer, p_draft jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  invoice public.fortnox_supplier_invoice_inbox%rowtype;
  part jsonb;
begin
  perform public.lock_fortnox_supplier_invoice_routing(p_org_id,p_user_id,p_tenant_id,p_connection_version);
  select * into invoice from public.fortnox_supplier_invoice_inbox
    where id=p_inbox_id and org_id=p_org_id and tenant_id=p_tenant_id for update;
  if not found then raise exception 'FORTNOX_INBOX_NOT_FOUND'; end if;
  if invoice.revision is distinct from p_expected_revision or invoice.status <> 'review'
      or invoice.project_case_id is not null then raise exception 'FORTNOX_INBOX_STALE'; end if;

  if p_draft is not null then
    if invoice.supplier_invoice_id is not null or jsonb_typeof(p_draft) <> 'array'
        or jsonb_array_length(p_draft) not between 2 and 100 then raise exception 'INVOICE_INVALID'; end if;
    for part in select value from jsonb_array_elements(p_draft) loop
      if jsonb_typeof(part) <> 'object' or part - 'project' - 'amount' <> '{}'::jsonb
         or jsonb_typeof(part->'amount') is distinct from 'string' or (part->>'amount') !~ '^[0-9.,[:space:]]{0,24}$'
         or jsonb_typeof(part->'project') is distinct from 'string' then raise exception 'INVOICE_INVALID'; end if;
      if part->>'project' not in ('','outside') and not exists (
        select 1 from public.action_cases a where a.org_id=p_org_id and a.id::text=part->>'project'
          and a.status not in ('completed','cancelled')
      ) then raise exception 'FORTNOX_PROJECT_UNAVAILABLE'; end if;
    end loop;
  end if;

  if invoice.reviewed_at is null and invoice.review_draft is not distinct from p_draft then return to_jsonb(invoice); end if;
  update public.fortnox_supplier_invoice_inbox set review_draft=p_draft,
    reviewed_at=null, reviewed_by=null, revision=revision+1, updated_at=clock_timestamp()
    where id=invoice.id returning * into invoice;
  return to_jsonb(invoice);
end;
$$;
revoke all on function public.save_fortnox_review_draft(uuid,uuid,text,bigint,uuid,integer,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.save_fortnox_review_draft(uuid,uuid,text,bigint,uuid,integer,jsonb) to service_role;
-- The batch is atomic: a stale choice must never discard someone's allocation or draft.
create or replace function public.exclude_fortnox_review_batch(
  p_org_id uuid,p_user_id uuid,p_tenant_id text,p_connection_version bigint,p_entries jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item jsonb;
  invoice public.fortnox_supplier_invoice_inbox%rowtype;
  results jsonb := '[]';
begin
  perform public.lock_fortnox_supplier_invoice_routing(p_org_id,p_user_id,p_tenant_id,p_connection_version);
  if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries) not between 1 and 100 then
    raise exception 'INVOICE_INVALID';
  end if;
  for item in select value from jsonb_array_elements(p_entries) order by value->>'id' loop
    select * into invoice from public.fortnox_supplier_invoice_inbox
      where id=(item->>'id')::uuid and org_id=p_org_id and tenant_id=p_tenant_id for update;
    if not found or invoice.status<>'review' or invoice.revision is distinct from (item->>'revision')::int
       or invoice.reviewed_at is not null or invoice.review_draft is not null or invoice.supplier_invoice_id is not null
       or invoice.project_case_id is not null or invoice.snapshot->>'cancelled'='true'
       or invoice.reason in ('possible_duplicate','source_changed','project_mapping_changed','details_unavailable')
    then raise exception 'FORTNOX_INBOX_STALE'; end if;
    results := results || jsonb_build_array(public.review_fortnox_supplier_invoice(
      p_org_id,p_user_id,p_tenant_id,p_connection_version,invoice.id,invoice.revision,true));
  end loop;
  return results;
end;
$$;
revoke all on function public.exclude_fortnox_review_batch(uuid,uuid,text,bigint,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.exclude_fortnox_review_batch(uuid,uuid,text,bigint,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
