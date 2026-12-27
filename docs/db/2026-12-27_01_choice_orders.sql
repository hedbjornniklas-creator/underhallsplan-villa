-- Independent of contract_signing_documents: these must never replace a base contract.
begin;
create table if not exists public.action_case_choice_orders (
  org_id uuid not null references public.organizations(id),
  action_case_id uuid not null references public.action_cases(id) on delete cascade,
  order_id uuid not null, -- stable category id, including when the customer changes option
  version integer not null check(version > 0),
  revision integer not null default 1,
  status text not null check(status in ('draft','locked','approved','withdrawn','replaced')),
  snapshot jsonb not null,
  document_path text,
  signed_path text,
  approved_on date,
  approved_by text,
  registered_at timestamptz,
  registered_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid not null,
  primary key (org_id,action_case_id,order_id,version),
  check (status not in ('approved','replaced') or
    (document_path is not null and signed_path is not null and approved_on is not null and approved_by is not null and registered_by is not null))
);
create unique index if not exists one_active_choice_order on public.action_case_choice_orders
  (org_id,action_case_id,order_id) where status='approved';
create unique index if not exists one_approved_order_per_choice on public.action_case_choice_orders
  (org_id,action_case_id,(snapshot->>'optionId')) where status='approved';
alter table public.action_case_choice_orders enable row level security;
revoke all on public.action_case_choice_orders from public, anon, authenticated, service_role;
grant select on public.action_case_choice_orders to service_role;

-- Do not strand an active order if an older planning editor removes or moves its option.
create or replace function public.guard_active_choice_orders()
returns trigger language plpgsql security definer set search_path=public,pg_catalog as $$
begin
  if exists(select from public.action_case_choice_orders o
    where o.org_id=old.org_id and o.action_case_id=old.action_case_id and o.status in ('draft','locked','approved')
      and not exists(select from jsonb_array_elements(new.categories) c
        where c->>'id'=o.order_id::text and c->'optionIds' ? (o.snapshot->>'optionId'))) then
    raise exception 'CUSTOMER_CHOICE_ORDER_ACTIVE';
  end if;
  return new;
end $$;
revoke all on function public.guard_active_choice_orders() from public,anon,authenticated;
drop trigger if exists keep_choice_order_source on public.action_case_customer_planning;
create trigger keep_choice_order_source before update of categories on public.action_case_customer_planning
  for each row when (old.categories is distinct from new.categories)
  execute function public.guard_active_choice_orders();

-- Serialize changes with billing. Only unused internal dates may carry over to a replacement.
create or replace function public.write_choice_order(p_org uuid,p_case uuid,p_actor uuid,p_order uuid,
  p_version integer,p_revision integer,p_action text,p_data jsonb)
returns void language plpgsql security definer set search_path=public,pg_catalog as $$
declare
  current_row public.action_case_choice_orders%rowtype;
  ledger jsonb;
  ledger_revision integer;
  revised_payments jsonb;
  prior jsonb;
  project public.action_cases%rowtype;
  snap jsonb:=p_data->'snapshot';
  prefix text;
  src jsonb;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.org_members where
      org_id=p_org and profile_id=p_actor and is_active) then raise exception 'ORDER_FORBIDDEN'; end if;
  perform pg_advisory_xact_lock(hashtextextended('supplier-invoice-org:'||p_org::text,0));
  select * into project from public.action_cases where id=p_case and org_id=p_org for update;
  if not found or project.manager_profile_id is distinct from p_actor or project.status='cancelled' then
    raise exception 'ORDER_FORBIDDEN'; end if;
  select body,revision into ledger,ledger_revision from public.action_case_billing_flows where org_id=p_org and action_case_id=p_case;
  if ledger->>'economyClosed'='true' then raise exception 'ORDER_CLOSED'; end if;
  select * into current_row from public.action_case_choice_orders where org_id=p_org and action_case_id=p_case
    and order_id=p_order order by version desc limit 1 for update;
  if (coalesce(current_row.version,0),coalesce(current_row.revision,0)) is distinct from
     (p_version,p_revision) then raise exception 'ORDER_STALE'; end if;

  if p_action in ('save','lock') then
    if current_row.status='locked' then raise exception 'ORDER_STALE'; end if;
    if not exists(select 1 from public.action_case_customer_planning where org_id=p_org and action_case_id=p_case
       and revision=(snap->>'planningRevision')::int and exists(select from jsonb_array_elements(categories) c
         where c->>'id'=p_order::text and c->'optionIds' ? (snap->>'optionId')) for share) then raise exception 'ORDER_STALE'; end if;
    if current_row.status is distinct from 'draft' then
      insert into public.action_case_choice_orders(org_id,action_case_id,order_id,version,status,snapshot,updated_by)
        values(p_org,p_case,p_order,p_version+1,'draft',snap,p_actor) returning * into current_row;
    end if;
    if p_action='lock' then
      prefix:=p_org||'/'||p_case||'/additions/'||p_order||'/'||current_row.version||'/';
      if not coalesce(starts_with(p_data->>'path',prefix||'document/'),false)
        or coalesce((snap->>'totalOre')::bigint,0)<=0 or (snap->>'totalOre')::bigint is distinct from
          (select sum((p->>'amountOre')::bigint) from jsonb_array_elements(snap->'plan'->'installments') p)
        then raise exception 'ORDER_INVALID'; end if;
    end if;
    update public.action_case_choice_orders set snapshot=snap, status=case when p_action='lock' then 'locked' else 'draft' end,
      document_path=case when p_action='lock' then p_data->>'path' end,
      revision=revision+1,updated_by=p_actor,updated_at=now()
      where org_id=p_org and action_case_id=p_case and order_id=p_order and version=current_row.version;
    return;
  end if;
  if p_action='withdraw' and current_row.status in ('locked','draft') then
    update public.action_case_choice_orders set status='withdrawn',revision=revision+1,updated_at=now(),updated_by=p_actor
      where org_id=p_org and action_case_id=p_case and order_id=p_order and version=p_version;
    return;
  end if;
  if p_action is distinct from 'approve' or current_row.status is distinct from 'locked' then raise exception 'ORDER_STALE'; end if;
  snap:=current_row.snapshot;
  prefix:=p_org||'/'||p_case||'/additions/'||p_order||'/'||p_version||'/signed/';
  if not coalesce(starts_with(p_data->>'path',prefix),false) or nullif(trim(p_data->>'name'),'') is null
    or p_data->>'date' is null or (p_data->>'date')::date > (now() at time zone 'Europe/Stockholm')::date then raise exception 'ORDER_INVALID'; end if;

  -- Never replace a used plan, even when a new version uses different installment ids.
  if exists(select from jsonb_array_elements(coalesce(ledger->'agreements','[]')) a
    where starts_with(a->>'key','addition:'||p_order||':')) then raise exception 'ORDER_USED'; end if;
  src:=public.project_billing_source_context(p_org,p_case,p_actor);
  if snap->>'customerId' is distinct from src#>>'{customer,id}' or project.customer_name is distinct from snap->>'customer'
    then raise exception 'ORDER_CUSTOMER'; end if;
  if exists(select from jsonb_array_elements(ledger->'entries') e
      join jsonb_array_elements(ledger->'agreements') a on a->>'id'=e->>'agreementId'
      left join jsonb_array_elements(ledger->'costs') c on c->>'id'=e->>'costId'
      where coalesce(e->>'superseded','false')<>'true' and (e->>'netOre')::bigint>coalesce((e->>'waivedOre')::bigint,0)
        and (starts_with(a->>'key','change:'||(snap->>'optionId')||':') or
          c#>>'{supplier,targetKey}'='change:'||(snap->>'optionId')))
    then raise exception 'ORDER_OVERLAP'; end if;

  -- Replace only unused dates for this order, preserving unrelated payments and their order.
  -- Keep the internal date and id if the corresponding signed installment has not changed.
  prefix:='addition:'||p_order||':';
  if exists(select from jsonb_array_elements(ledger->'plannedPayments') p where starts_with(p->>'key',prefix)) then
    select snapshot into prior from public.action_case_choice_orders
      where org_id=p_org and action_case_id=p_case and order_id=p_order and status='approved';
    if prior is null or jsonb_typeof(p_data->'parts') is distinct from 'object' then raise exception 'ORDER_STALE'; end if;
    select coalesce(jsonb_agg(case when starts_with(p->>'key',prefix)
      then p||jsonb_build_object('fingerprint', p_data->'parts'->>(p->>'key')) else p end order by idx),'[]')
    into revised_payments
    from jsonb_array_elements(ledger->'plannedPayments') with ordinality as dates(p,idx)
    where not starts_with(p->>'key',prefix) or (
      prior->>'optionId'=snap->>'optionId' and prior->>'vat'=snap->>'vat' and
      prior->>'customerId' is not distinct from snap->>'customerId' and
      length(p_data->'parts'->>(p->>'key'))=64 and exists(
        select from jsonb_array_elements(prior#>'{plan,installments}') oldpart
        join jsonb_array_elements(snap#>'{plan,installments}') newpart on oldpart=newpart
        where prefix||(newpart->>'id')=p->>'key'));
    perform public.write_project_billing_flow(p_org,p_case,p_actor,ledger_revision,gen_random_uuid(),md5(src::text),
      jsonb_build_object('operation','replace_unused_addition','orderId',p_order,'version',p_version),
      jsonb_set(ledger,'{plannedPayments}',revised_payments));
  end if;
  update public.action_case_choice_orders set status='replaced',revision=revision+1,updated_at=now(),updated_by=p_actor
    where org_id=p_org and action_case_id=p_case and order_id=p_order and status='approved';
  update public.action_case_choice_orders set status='approved',signed_path=p_data->>'path',approved_on=(p_data->>'date')::date,
    approved_by=trim(p_data->>'name'),registered_at=now(),registered_by=p_actor,updated_by=p_actor,updated_at=now(),revision=revision+1
    where org_id=p_org and action_case_id=p_case and order_id=p_order and version=p_version;
end $$;
revoke all on function public.write_choice_order(uuid,uuid,uuid,uuid,integer,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.write_choice_order(uuid,uuid,uuid,uuid,integer,integer,text,jsonb) to service_role;

-- Preserve earlier source extensions and the original context hash for projects without orders.
do $$
declare fn text:=pg_get_functiondef('public.project_billing_source_context(uuid,uuid,uuid)'::regprocedure);
begin
  if position('action_case_choice_orders' in fn)>0 then return; end if;
  if position('return result;' in fn)=0 then raise exception 'Unexpected billing source version'; end if;
  execute replace(fn,'return result;', $patch$
    if exists(select from public.action_case_choice_orders where org_id=p_org and action_case_id=p_case and status='approved') then
      result:=result||jsonb_build_object('additions',(select jsonb_agg(jsonb_build_object(
        'orderId',o.order_id,'version',o.version,'snapshot',o.snapshot-'fileIds') order by o.order_id)
        from public.action_case_choice_orders o where o.org_id=p_org and o.action_case_id=p_case and o.status='approved'));
    end if;
    return result;
  $patch$);
end $$;
commit;
