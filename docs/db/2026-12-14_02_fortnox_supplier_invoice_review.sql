-- An invoice can be reviewed while its project distribution is still pending.
begin;
set local lock_timeout = '10s';

alter table public.fortnox_supplier_invoice_inbox
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid references public.profiles(id) on delete restrict;

create or replace function public.reopen_changed_fortnox_supplier_invoice()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.company_intake and old.reviewed_at is null and new.manually_routed and new.project_case_id is not null
    and new.project_case_id is distinct from old.project_case_id then
    raise exception 'FORTNOX_INBOX_REVIEW_REQUIRED';
  end if;
  if old.reviewed_at is not null and exists (
    select 1
    from jsonb_each(new.snapshot) as field(key, value)
    where key in ('supplierName','invoiceNumber','invoiceDate','dueDate','currency','totalAmountOre','vatAmountOre','cancelled','credit')
      and value <> 'null'::jsonb and value <> '""'::jsonb
      and value is distinct from old.snapshot->key
  ) then
    new.reviewed_at := null;
    new.reviewed_by := null;
  end if;
  return new;
end;
$$;

drop trigger if exists reopen_changed_fortnox_supplier_invoice on public.fortnox_supplier_invoice_inbox;
create trigger reopen_changed_fortnox_supplier_invoice
  before update of snapshot, project_case_id on public.fortnox_supplier_invoice_inbox
  for each row when (old.snapshot is distinct from new.snapshot or old.project_case_id is distinct from new.project_case_id)
  execute function public.reopen_changed_fortnox_supplier_invoice();

create or replace function public.review_fortnox_supplier_invoice(
  p_org_id uuid, p_user_id uuid, p_tenant_id text, p_connection_version bigint,
  p_inbox_id uuid, p_expected_revision integer, p_reviewed boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  invoice public.fortnox_supplier_invoice_inbox%rowtype;
begin
  perform public.lock_fortnox_supplier_invoice_routing(p_org_id,p_user_id,p_tenant_id,p_connection_version);
  if p_inbox_id is null or p_expected_revision is null or p_expected_revision < 1 or p_reviewed is null then
    raise exception 'INVOICE_INVALID';
  end if;

  select * into invoice from public.fortnox_supplier_invoice_inbox
    where id=p_inbox_id and org_id=p_org_id and tenant_id=p_tenant_id for update;
  if not found then raise exception 'FORTNOX_INBOX_NOT_FOUND'; end if;
  if invoice.revision <> p_expected_revision then raise exception 'FORTNOX_INBOX_STALE'; end if;
  if (invoice.reviewed_at is not null) = p_reviewed then return to_jsonb(invoice); end if;

  update public.fortnox_supplier_invoice_inbox set
    reviewed_at=case when p_reviewed then clock_timestamp() end,
    reviewed_by=case when p_reviewed then p_user_id end,
    revision=revision+1, updated_at=clock_timestamp()
  where id=invoice.id returning * into invoice;
  return to_jsonb(invoice);
end;
$$;

revoke all on function public.review_fortnox_supplier_invoice(uuid,uuid,text,bigint,uuid,integer,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.review_fortnox_supplier_invoice(uuid,uuid,text,bigint,uuid,integer,boolean) to service_role;
revoke all on function public.reopen_changed_fortnox_supplier_invoice() from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
