-- Enable only for an explicitly selected organization + Fortnox tenant. Never backfill.
begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('fortnox-invoice-originals','fortnox-invoice-originals',false,20971520,
  array['application/pdf','image/jpeg','image/png','image/webp','application/octet-stream'])
on conflict (id) do nothing;
do $$ begin
  if not exists(select 1 from storage.buckets where id='fortnox-invoice-originals' and public=false
      and file_size_limit=20971520) then raise exception 'FORTNOX_ARCHIVE_BUCKET_INVALID'; end if;
end $$;

-- NULL is legacy import, {} awaits verification. A separate detail never changes the list snapshot.
alter table public.fortnox_supplier_invoice_inbox add column if not exists import_detail jsonb;
create table if not exists public.fortnox_invoice_archive_enabled (
  org_id uuid primary key references public.organizations(id),
  tenant_id text not null,
  enabled_at timestamptz not null default now()
);
create table if not exists public.fortnox_invoice_archive (
  inbox_id uuid primary key references public.fortnox_supplier_invoice_inbox(id) on delete restrict,
  files jsonb not null default '[]' check(jsonb_typeof(files)='array'),
  attempts integer not null default 0,
  next_attempt_at timestamptz default now(),
  lease_id uuid unique,
  lease_until timestamptz,
  completed_at timestamptz
);
create index if not exists fortnox_invoice_archive_due on public.fortnox_invoice_archive(next_attempt_at)
  where next_attempt_at is not null;
alter table public.fortnox_invoice_archive_enabled enable row level security;
alter table public.fortnox_invoice_archive enable row level security;
revoke all on public.fortnox_invoice_archive_enabled, public.fortnox_invoice_archive from public,anon,authenticated,service_role;
grant select on public.fortnox_invoice_archive to service_role;

-- Owner-only opt-in. The existing inbox is left untouched unless backfill is explicitly requested.
create or replace function public.enable_fortnox_invoice_archive(p_org uuid, p_tenant text, p_include_existing boolean)
returns integer language plpgsql set search_path = '' as $$
declare
  queued integer := 0;
begin
  if not exists(
    select from public.fortnox_connections c join public.org_members m
      on m.org_id=c.org_id and m.profile_id=c.connected_by_profile_id and m.is_active and m.role='admin'
    where c.org_id=p_org and c.tenant_id=p_tenant and c.status='connected' and c.last_verified_at is not null
      and c.granted_scopes @> array['supplierinvoice','connectfile','archive']::text[]
  ) then raise exception 'FORTNOX_IMPORT_CONNECTION_STALE'; end if;
  insert into public.fortnox_invoice_archive_enabled(org_id,tenant_id) values(p_org,p_tenant)
    on conflict do nothing;
  if not exists(select from public.fortnox_invoice_archive_enabled where org_id=p_org and tenant_id=p_tenant)
    then raise exception 'FORTNOX_IMPORT_CONNECTION_STALE'; end if;
  if p_include_existing then
    with jobs as (
      insert into public.fortnox_invoice_archive(inbox_id)
        select id from public.fortnox_supplier_invoice_inbox
        where org_id=p_org and tenant_id=p_tenant and company_intake
        on conflict do nothing returning inbox_id
    ) update public.fortnox_supplier_invoice_inbox set import_detail='{}' where id in (select inbox_id from jobs);
    get diagnostics queued = row_count;
  end if;
  return queued;
end;
$$;
revoke all on function public.enable_fortnox_invoice_archive(uuid,text,boolean) from public,anon,authenticated,service_role;

create or replace function public.queue_fortnox_invoice_archive()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists(select from public.fortnox_invoice_archive_enabled e
      where e.org_id=new.org_id and e.tenant_id=new.tenant_id) then
    update public.fortnox_supplier_invoice_inbox set import_detail='{}' where id=new.id;
    insert into public.fortnox_invoice_archive(inbox_id) values(new.id) on conflict(inbox_id) do update
      set next_attempt_at=now(),attempts=0,lease_id=null,lease_until=null;
  end if;
  return new;
end;
$$;
drop trigger if exists queue_fortnox_invoice_archive on public.fortnox_supplier_invoice_inbox;
create trigger queue_fortnox_invoice_archive after insert on public.fortnox_supplier_invoice_inbox
  for each row execute function public.queue_fortnox_invoice_archive();

drop trigger if exists refresh_fortnox_invoice_detail on public.fortnox_supplier_invoice_inbox;
create trigger refresh_fortnox_invoice_detail after update of snapshot on public.fortnox_supplier_invoice_inbox
  for each row when (new.snapshot is distinct from old.snapshot) execute function public.queue_fortnox_invoice_archive();

create or replace view public.fortnox_invoice_archive_ready as
select q.inbox_id, i.org_id, i.tenant_id, i.given_number, c.connection_version, (i.import_detail is null or i.import_detail = '{}') as needs_detail, q.completed_at is null as needs_files
from public.fortnox_invoice_archive q
join public.fortnox_supplier_invoice_inbox i on i.id=q.inbox_id
join public.fortnox_invoice_archive_enabled e on e.org_id=i.org_id and e.tenant_id=i.tenant_id
join public.fortnox_connections c on c.org_id=i.org_id and c.tenant_id=i.tenant_id
  and c.status='connected' and c.last_verified_at is not null
  and c.granted_scopes @> array['supplierinvoice','connectfile','archive']::text[]
join public.org_members m on m.org_id=i.org_id and m.profile_id=c.connected_by_profile_id and m.role='admin' and m.is_active
where q.next_attempt_at is not null;
revoke all on public.fortnox_invoice_archive_ready from public,anon,authenticated,service_role;

create or replace function public.claim_fortnox_invoice_archive()
returns table(inbox_id uuid, org_id uuid, tenant_id text, given_number text, connection_version bigint, lease_id uuid, files jsonb, needs_detail boolean, needs_files boolean)
language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'INVOICE_FORBIDDEN'; end if;
  return query
    with job as (
      select r.* from public.fortnox_invoice_archive_ready r
      join public.fortnox_invoice_archive a on a.inbox_id=r.inbox_id
      where a.next_attempt_at<=now() and (a.lease_until is null or a.lease_until<=now())
      order by a.next_attempt_at,a.inbox_id limit 1 for update of a skip locked
    )
    update public.fortnox_invoice_archive q set lease_id=gen_random_uuid(),lease_until=now()+interval '3 minutes'
    from job j where q.inbox_id=j.inbox_id
    returning q.inbox_id,j.org_id,j.tenant_id,j.given_number,j.connection_version,q.lease_id,q.files,j.needs_detail,j.needs_files;
end;
$$;

create or replace function public.store_fortnox_invoice_detail(
  p_lease_id uuid,p_connection_version bigint,p_detail jsonb
) returns void language plpgsql security definer set search_path = '' as $$
declare
  invoice public.fortnox_supplier_invoice_inbox%rowtype;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'INVOICE_FORBIDDEN'; end if;
  select i.* into invoice from public.fortnox_supplier_invoice_inbox i
    join public.fortnox_invoice_archive q on q.inbox_id=i.id
    join public.fortnox_invoice_archive_ready r on r.inbox_id=i.id
    where q.lease_id=p_lease_id and q.lease_until>now() and r.connection_version=p_connection_version
      and r.needs_detail for update of i,q;
  if not found then raise exception 'FORTNOX_ARCHIVE_STALE'; end if;
  if p_detail->>'givenNumber' is distinct from invoice.given_number or
    (p_detail - array['givenNumber','supplierName','supplierNumber','invoiceNumber','invoiceDate','dueDate','ocr','projectNumber',
      'invalidProjectData','mixedProjects','hasCreditReference','cancelled','credit','currency','totalAmountOre','vatAmountOre',
      'booked','roundingOre']) <> '{}'::jsonb or p_detail->'booked' is distinct from 'true'::jsonb
    or coalesce(p_detail->>'roundingOre','') !~ '^-?[0-9]{1,3}$' or abs((p_detail->>'roundingOre')::int)>100
    or exists(select from unnest(array['supplierName','invoiceNumber','invoiceDate','currency','totalAmountOre',
      'vatAmountOre','cancelled','credit']) k where nullif(invoice.snapshot->>k,'') is not null
      and invoice.snapshot->k is distinct from p_detail->k) then
    raise exception 'FORTNOX_INBOX_SOURCE_MISMATCH';
  end if;
  update public.fortnox_supplier_invoice_inbox set import_detail=p_detail where id=invoice.id;
end;
$$;
revoke all on function public.store_fortnox_invoice_detail(uuid,bigint,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.store_fortnox_invoice_detail(uuid,bigint,jsonb) to service_role;

create or replace function public.finish_fortnox_invoice_archive(
  p_lease_id uuid,p_connection_version bigint,p_new_files jsonb,p_complete boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare
  job public.fortnox_invoice_archive%rowtype;
  item jsonb;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'INVOICE_FORBIDDEN'; end if;
  select q.* into job from public.fortnox_invoice_archive q join public.fortnox_invoice_archive_ready r using (inbox_id)
    where q.lease_id=p_lease_id and q.lease_until>now() and r.connection_version=p_connection_version for update of q;
  if not found then raise exception 'FORTNOX_ARCHIVE_STALE'; end if;
  if jsonb_typeof(p_new_files) is distinct from 'array' or p_complete is null then raise exception 'INVOICE_INVALID'; end if;
  for item in select value from jsonb_array_elements(p_new_files) loop
    if coalesce(item->>'id','') !~ '^[a-zA-Z0-9_-]{1,128}$' or coalesce(item->>'digest','') !~ '^[0-9a-f]{64}$'
        or coalesce(length(item->>'name'),0) not between 1 and 180
        or coalesce((item->>'size')::integer,0) not between 1 and 20971520
        or coalesce(item->>'contentType','') not in ('application/pdf','image/jpeg','image/png','image/webp','application/octet-stream')
        or exists (select from jsonb_array_elements(job.files) f where f->>'id'=item->>'id') then
      raise exception 'INVOICE_INVALID';
    end if;
    job.files := job.files || jsonb_build_array(item);
  end loop;
  if p_complete and job.files='[]' then raise exception 'INVOICE_INVALID'; end if;
  update public.fortnox_invoice_archive set lease_id=null,lease_until=null,files=job.files,
    completed_at=coalesce(completed_at,case when p_complete then now() end),
    next_attempt_at=case when p_complete and not exists(select from public.fortnox_invoice_archive_ready r
      where r.inbox_id=job.inbox_id and r.needs_detail) then null when p_new_files <> '[]' then now() + interval '1 minute'
      when attempts<7 then now() + (array[5,15,60,180,360,720,1440])[attempts+1]*interval '1 minute' end,
    attempts=case when p_new_files <> '[]' then 0 else attempts+1 end
  where inbox_id=job.inbox_id;
end;
$$;

revoke all on function public.queue_fortnox_invoice_archive(),public.claim_fortnox_invoice_archive(),
  public.finish_fortnox_invoice_archive(uuid,bigint,jsonb,boolean) from public,anon,authenticated,service_role;
grant execute on function public.claim_fortnox_invoice_archive(),
  public.finish_fortnox_invoice_archive(uuid,bigint,jsonb,boolean) to service_role;

-- Keep original gross and VAT unchanged. Permit a difference only for a verified booking adjustment.
do $$
declare
  fn text := pg_get_functiondef('public.move_fortnox_supplier_invoice(uuid,uuid,text,bigint,uuid,integer,uuid,jsonb,text)'::regprocedure);
  old_check text := $check$(p_body->>'netAmountOre')::numeric + (p_body->>'vatAmountOre')::numeric$check$;
  old_return text := 'if previous_project is not distinct from p_project_case_id then return to_jsonb(inbox); end if;';
begin
  if position('inbox.import_detail' in fn)=0 then
    if position(old_check in fn)=0 or position(old_return in fn)=0 then raise exception 'Unexpected invoice routing version'; end if;
    fn := replace(fn,old_return,$new$
      if previous_project is not distinct from p_project_case_id and
        (inbox.supplier_invoice_id is not null or p_body is null) then return to_jsonb(inbox); end if;
      if p_body is not null and inbox.import_detail is not null and
        (inbox.import_detail->'vatAmountOre' is distinct from p_body->'vatAmountOre'
         or inbox.import_detail->'booked' is distinct from 'true'::jsonb
         or inbox.import_detail->'cancelled' is distinct from 'false'::jsonb
         or inbox.import_detail->'credit' is distinct from 'false'::jsonb) then
        raise exception 'FORTNOX_INBOX_SOURCE_MISMATCH';
      end if;
    $new$);
    execute replace(fn,old_check,old_check || $new$ + coalesce((inbox.import_detail->>'roundingOre')::int,0)$new$);
  end if;
end $$;

-- Reuse the protected polling endpoint even when the nightly invoice sync has already finished.
create or replace function public.invoke_gizmo_fortnox_project_invoice_cron()
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  request_id bigint;
  wake_time timestamptz := clock_timestamp();
  config record;
begin
  if not exists (select 1 from public.gizmo_fortnox_company_invoice_sync_ready
      where next_run_at<=wake_time and (lease_until is null or lease_until<=wake_time))
    and not exists (select 1 from public.fortnox_invoice_archive_ready r join public.fortnox_invoice_archive a using(inbox_id)
      where a.next_attempt_at<=wake_time and (a.lease_until is null or a.lease_until<=wake_time)) then return null; end if;
  select * into config from public.gizmo_fortnox_invoice_cron_config();
  select net.http_get(
    url:=config.endpoint,headers:=jsonb_build_object('Authorization','Bearer ' || config.secret,'Accept','application/json'),
    timeout_milliseconds:=115000
  ) into request_id;
  return request_id;
end;
$$;

notify pgrst, 'reload schema';
commit;
