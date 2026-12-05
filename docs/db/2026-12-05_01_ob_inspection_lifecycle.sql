-- OB/STATUS inspection lifecycle. Install before the matching application.
-- No existing rows, snapshots, report links or storage objects are rewritten.
begin;
set local lock_timeout = '5s';

do $$ begin
  if to_regprocedure('public.ob_inspection_visibility_access(uuid,uuid,uuid,boolean)') is null
    or to_regprocedure('public.guard_locked_inspections_write()') is null then
    raise exception 'OB_LIFECYCLE_PREREQUISITES_REQUIRED';
  end if;
end $$;

create table if not exists public.ob_inspection_lifecycle (
  inspection_id uuid primary key references public.ob_organization_bindings(inspection_id) on delete cascade,
  org_id uuid not null references public.organizations(id),
  previous_status text,
  archived_at timestamptz,
  revision integer not null check (revision > 0),
  operation text not null check (operation in ('archive','restore','delete_draft')),
  from_status text,
  to_status text,
  operation_txid bigint not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);

-- No inspection FK: a deletion receipt survives deletion of a draft or property.
create table if not exists public.ob_inspection_lifecycle_events (
  id uuid primary key default gen_random_uuid(),
  inspection_id uuid not null,
  org_id uuid not null references public.organizations(id),
  property_id uuid not null,
  revision integer not null,
  operation text not null check (operation in ('archive','restore','delete_draft')),
  from_status text,
  to_status text,
  performed_at timestamptz not null default now(),
  performed_by uuid references public.profiles(id) on delete set null,
  unique(inspection_id,revision)
);
alter table public.ob_inspection_lifecycle enable row level security;
alter table public.ob_inspection_lifecycle_events enable row level security;
revoke all on public.ob_inspection_lifecycle,public.ob_inspection_lifecycle_events from public,anon,authenticated,service_role;
grant select on public.ob_inspection_lifecycle,public.ob_inspection_lifecycle_events to service_role;

-- This private transaction receipt cannot be fabricated through a client UPDATE
-- or set_config. Only the server-only command below can write it.
create or replace function public.ob_lifecycle_transition_authorized(p_id uuid,p_from text,p_to text,p_operation text default null)
returns boolean language sql stable security definer set search_path = pg_catalog,public as $$
  select coalesce(auth.role()='service_role' and exists(
    select 1 from public.ob_inspection_lifecycle l where l.inspection_id=p_id
      and l.operation_txid=txid_current() and l.from_status is not distinct from p_from
      and l.to_status is not distinct from p_to
      and (p_operation is null or l.operation=p_operation)),false);
$$;

create or replace function public.ob_inspection_draft_delete_block(p_id uuid)
returns text language plpgsql stable security definer set search_path = pg_catalog,public as $$
declare i public.inspections; t record; has_history boolean;
begin
  select * into i from public.inspections where id=p_id;
  if not found or coalesce(lower(btrim(i.status)),'') not in ('draft','utkast') or i.locked_at is not null then
    return 'NOT_DRAFT';
  end if;
  if exists(select 1 from public.assignments where inspection_id=p_id)
    or exists(select 1 from public.ob_assignment_workflows where inspection_id=p_id) then
    return 'HAS_ASSIGNMENT';
  end if;
  -- Include revoked, failed and superseded publications, not just the latest PDF.
  -- New report subsystems with an inspection_id column are protected by default.
  for t in select n.nspname,c.relname,a.attname from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    join pg_attribute a on a.attrelid=c.oid and a.attname='inspection_id'
      and a.atttypid='uuid'::regtype and not a.attisdropped
    where n.nspname='public' and c.relkind in ('r','p')
      and (c.relname like '%report%' or c.relname like '%publication%'
        or c.relname in ('inspection_lock_events','ob_inspection_billing','ob_inspection_billing_events')) loop
    execute format('select exists(select 1 from %I.%I where %I=$1)',t.nspname,t.relname,t.attname)
      into has_history using p_id;
    if has_history then return 'HAS_HISTORY'; end if;
  end loop;
  return null;
end $$;

create or replace function public.ob_inspection_lifecycle_state(p_org_id uuid,p_inspection_id uuid,p_actor uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog,public as $$
declare i public.inspections; l public.ob_inspection_lifecycle; s text; blocked text;
begin
  if not coalesce(public.ob_inspection_visibility_access(p_inspection_id,p_org_id,p_actor,true),false) then
    raise exception 'OB_LIFECYCLE_FORBIDDEN' using errcode='42501';
  end if;
  select * into strict i from public.inspections where id=p_inspection_id;
  select * into l from public.ob_inspection_lifecycle where inspection_id=p_inspection_id and org_id=p_org_id;
  s:=lower(btrim(coalesce(i.status,'')));
  blocked:=public.ob_inspection_draft_delete_block(p_inspection_id);
  return jsonb_build_object('status',i.status,'lockedAt',i.locked_at,'revision',coalesce(l.revision,0),
    'canDeleteDraft',blocked is null,'deleteBlockedReason',blocked,
    'canArchive',s in ('ongoing','in_progress','pågående','pågår','completed','done','klar'),
    'canRestore',coalesce(s in ('archived','arkiverad') and l.archived_at is not null
      and lower(btrim(l.previous_status)) in ('ongoing','in_progress','pågående','pågår','completed','done','klar'),false),
    'restoreBlockedReason',case when s in ('archived','arkiverad') and (l.archived_at is null or l.previous_status is null)
      then 'PREVIOUS_STATUS_UNKNOWN' else null end);
end $$;

create or replace function public.ob_inspection_lifecycle_command(
  p_org_id uuid,p_inspection_id uuid,p_actor uuid,p_operation text,
  p_expected_revision integer,p_expected_status text,p_expected_locked_at timestamptz
) returns jsonb language plpgsql security definer set search_path = pg_catalog,public as $$
declare i public.inspections; l public.ob_inspection_lifecycle; state jsonb; target_status text; next_revision integer;
begin
  if p_operation is null or p_operation not in ('archive','restore','delete_draft')
    or p_expected_revision is null or p_expected_revision<0 or p_expected_revision>=2147483646 then
    raise exception 'OB_LIFECYCLE_INPUT_INVALID' using errcode='22023';
  end if;
  if not coalesce(public.ob_inspection_visibility_access(p_inspection_id,p_org_id,p_actor,true),false) then
    raise exception 'OB_LIFECYCLE_FORBIDDEN' using errcode='42501';
  end if;
  -- Parent/owner locks also serialize against child FK inserts and publication.
  select ins.* into i from public.inspections ins
    join public.ob_organization_bindings b on b.inspection_id=ins.id
    join public.properties p on p.id=ins.property_id
    where ins.id=p_inspection_id and b.org_id=p_org_id and p.owner=p_actor
    for update of ins,b,p;
  if not found or not coalesce(public.ob_inspection_visibility_access(p_inspection_id,p_org_id,p_actor,true),false) then
    raise exception 'OB_LIFECYCLE_FORBIDDEN' using errcode='42501';
  end if;
  select * into l from public.ob_inspection_lifecycle where inspection_id=p_inspection_id for update;
  if (found and l.org_id<>p_org_id) then raise exception 'OB_LIFECYCLE_FORBIDDEN'; end if;
  if coalesce(l.revision,0)<>p_expected_revision or i.status is distinct from p_expected_status
    or i.locked_at is distinct from p_expected_locked_at then
    raise exception 'OB_LIFECYCLE_CONFLICT' using errcode='40001';
  end if;
  state:=public.ob_inspection_lifecycle_state(p_org_id,p_inspection_id,p_actor);
  if p_operation='delete_draft' and not (state->>'canDeleteDraft')::boolean then
    raise exception 'OB_LIFECYCLE_DELETE_BLOCKED' using errcode='55000';
  elsif p_operation='archive' and not (state->>'canArchive')::boolean then
    raise exception 'OB_LIFECYCLE_ARCHIVE_BLOCKED' using errcode='55000';
  elsif p_operation='restore' and not (state->>'canRestore')::boolean then
    raise exception 'OB_LIFECYCLE_RESTORE_BLOCKED' using errcode='55000';
  end if;
  target_status:=case p_operation when 'archive' then 'archived' when 'restore' then l.previous_status else i.status end;
  next_revision:=coalesce(l.revision,0)+1;
  insert into public.ob_inspection_lifecycle as current
    (inspection_id,org_id,previous_status,archived_at,revision,operation,from_status,to_status,operation_txid,updated_by)
  values(p_inspection_id,p_org_id,case when p_operation='archive' then i.status else l.previous_status end,
    case when p_operation='archive' then clock_timestamp() else null end,next_revision,p_operation,
    i.status,target_status,txid_current(),p_actor)
  on conflict(inspection_id) do update set previous_status=excluded.previous_status,archived_at=excluded.archived_at,
    revision=excluded.revision,operation=excluded.operation,from_status=excluded.from_status,to_status=excluded.to_status,
    operation_txid=excluded.operation_txid,updated_at=clock_timestamp(),updated_by=excluded.updated_by;
  insert into public.ob_inspection_lifecycle_events(inspection_id,org_id,property_id,revision,operation,from_status,to_status,performed_by)
    values(p_inspection_id,p_org_id,i.property_id,next_revision,p_operation,i.status,target_status,p_actor);
  if p_operation='delete_draft' then
    delete from public.inspections where id=p_inspection_id;
    return jsonb_build_object('deleted',true);
  end if;
  -- Deliberately never unlock, rewrite report content, revoke links or touch files.
  update public.inspections set status=target_status where id=p_inspection_id;
  if not exists(select 1 from public.inspections where id=p_inspection_id and status=target_status
    and locked_at is not distinct from i.locked_at and locked_by is not distinct from i.locked_by) then
    raise exception 'OB_LIFECYCLE_CONFLICT';
  end if;
  return jsonb_build_object('deleted',false,'lifecycle',public.ob_inspection_lifecycle_state(p_org_id,p_inspection_id,p_actor));
end $$;

create or replace function public.ob_guard_inspection_lifecycle()
returns trigger language plpgsql security definer set search_path = pg_catalog,public as $$
begin
  if not coalesce(old.inspection_family='OB' or (old.inspection_family is null and old.type in ('OB','STATUS')),false) then
    return case when tg_op='DELETE' then old else new end;
  end if;
  if tg_op='DELETE' then
    if not public.ob_lifecycle_transition_authorized(old.id,old.status,old.status,'delete_draft')
      or public.ob_inspection_draft_delete_block(old.id) is not null then
      raise exception 'OB_LIFECYCLE_DELETE_BLOCKED' using errcode='55000';
    end if;
    return old;
  end if;
  if old.status is distinct from new.status and
    (lower(btrim(coalesce(old.status,''))) in ('archived','arkiverad') or lower(btrim(coalesce(new.status,''))) in ('archived','arkiverad')) then
    if not public.ob_lifecycle_transition_authorized(old.id,old.status,new.status)
      or (to_jsonb(new)-array['status','updated_at'])<>(to_jsonb(old)-array['status','updated_at']) then
      raise exception 'OB_LIFECYCLE_COMMAND_REQUIRED' using errcode='55000';
    end if;
  elsif lower(btrim(coalesce(old.status,''))) in ('archived','arkiverad') and to_jsonb(new)<>to_jsonb(old) then
    raise exception 'OB_LIFECYCLE_COMMAND_REQUIRED' using errcode='55000';
  end if;
  return new;
end $$;
drop trigger if exists ob_guard_inspection_lifecycle on public.inspections;
create trigger ob_guard_inspection_lifecycle before update or delete on public.inspections
  for each row execute function public.ob_guard_inspection_lifecycle();

-- Stale/offline editor writes must not change an archived main or extra building.
-- Delivery, billing and immutable report archives keep their existing behavior.
create or replace function public.ob_guard_archived_inspection_content()
returns trigger language plpgsql security definer set search_path = pg_catalog,public as $$
begin
  if tg_op<>'INSERT' then
    if exists(select 1 from public.inspections i where i.id=old.inspection_id
      and (i.inspection_family='OB' or (i.inspection_family is null and i.type in ('OB','STATUS')))
      and lower(btrim(i.status)) in ('archived','arkiverad')) then
      raise exception 'OB_LIFECYCLE_ARCHIVED_READ_ONLY' using errcode='55000';
    end if;
  end if;
  if tg_op<>'DELETE' then
    if exists(select 1 from public.inspections i where i.id=new.inspection_id
      and (i.inspection_family='OB' or (i.inspection_family is null and i.type in ('OB','STATUS')))
      and lower(btrim(i.status)) in ('archived','arkiverad')) then
      raise exception 'OB_LIFECYCLE_ARCHIVED_READ_ONLY' using errcode='55000';
    end if;
  end if;
  return case when tg_op='DELETE' then old else new end;
end $$;
do $$ declare t record; begin
  for t in select n.nspname,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    join pg_attribute a on a.attrelid=c.oid and a.attname='inspection_id' and a.atttypid='uuid'::regtype and not a.attisdropped
    where n.nspname='public' and c.relkind in ('r','p')
      and (c.relname like 'inspection\_%' escape '\' or c.relname like 'ob\_%' escape '\')
      and c.relname not like '%report%' and c.relname not like '%publication%'
      and c.relname not like '%billing%' and c.relname not like '%lock%'
      and c.relname not like 'ob\_organization\_%' escape '\'
      and c.relname not in ('ob_inspection_lifecycle','ob_inspection_lifecycle_events','ob_assignment_workflows') loop
    execute format('drop trigger if exists ob_guard_archived_inspection_content on %I.%I',t.nspname,t.relname);
    execute format('create trigger ob_guard_archived_inspection_content before insert or update or delete on %I.%I
      for each row execute function public.ob_guard_archived_inspection_content()',t.nspname,t.relname);
  end loop;
end $$;

-- Preserve the installed lock guard, adding only a receipt-authorized,
-- status-only exception. Never permit archive commands to alter lock metadata.
do $migration$
declare f record; source text; addition constant text := $addition$
  -- ob-inspection-lifecycle-v1
  if tg_op='UPDATE' and public.ob_lifecycle_transition_authorized(old.id,old.status,new.status)
    and (to_jsonb(new)-array['status','updated_at'])=(to_jsonb(old)-array['status','updated_at']) then
    return new;
  end if;
$addition$;
begin
  select oid,prosrc into strict f from pg_proc where oid='public.guard_locked_inspections_write()'::regprocedure;
  source:=replace(replace(f.prosrc,chr(13),''),addition,'');
  if md5(source) not in ('c2566f68c4cd70240669fcc8b5c02142','dfe385a1fd51f8c6da60679a41fee803') then
    raise exception 'OB_LIFECYCLE_LOCK_GUARD_REVIEW_REQUIRED';
  end if;
  execute replace(pg_get_functiondef(f.oid),f.prosrc,replace(source,E'begin\n',E'begin\n'||addition));
end $migration$;

revoke all on function public.ob_lifecycle_transition_authorized(uuid,text,text,text),
  public.ob_inspection_draft_delete_block(uuid),public.ob_guard_inspection_lifecycle(),public.ob_guard_archived_inspection_content(),
  public.ob_inspection_lifecycle_state(uuid,uuid,uuid),
  public.ob_inspection_lifecycle_command(uuid,uuid,uuid,text,integer,text,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.ob_inspection_lifecycle_state(uuid,uuid,uuid),
  public.ob_inspection_lifecycle_command(uuid,uuid,uuid,text,integer,text,timestamptz) to service_role;
-- The existing lock trigger is SECURITY INVOKER. Its predicate is callable but
-- always false for clients, exposes no state and never creates a receipt.
grant execute on function public.ob_lifecycle_transition_authorized(uuid,text,text,text) to authenticated,service_role;

do $$ begin
  if has_table_privilege('authenticated','public.ob_inspection_lifecycle','SELECT,INSERT,UPDATE,DELETE')
    or has_table_privilege('anon','public.ob_inspection_lifecycle','SELECT,INSERT,UPDATE,DELETE')
    or has_table_privilege('authenticated','public.ob_inspection_lifecycle_events','SELECT,INSERT,UPDATE,DELETE')
    or has_table_privilege('anon','public.ob_inspection_lifecycle_events','SELECT,INSERT,UPDATE,DELETE')
    or has_table_privilege('service_role','public.ob_inspection_lifecycle','INSERT,UPDATE,DELETE')
    or has_table_privilege('service_role','public.ob_inspection_lifecycle_events','INSERT,UPDATE,DELETE')
    or has_function_privilege('authenticated','public.ob_inspection_lifecycle_command(uuid,uuid,uuid,text,integer,text,timestamptz)','EXECUTE')
    or has_function_privilege('anon','public.ob_inspection_lifecycle_command(uuid,uuid,uuid,text,integer,text,timestamptz)','EXECUTE')
    or has_function_privilege('authenticated','public.ob_inspection_lifecycle_state(uuid,uuid,uuid)','EXECUTE')
    or has_function_privilege('anon','public.ob_inspection_lifecycle_state(uuid,uuid,uuid)','EXECUTE') then
    raise exception 'OB_LIFECYCLE_INHERITED_ACCESS_REVIEW_REQUIRED';
  end if;
end $$;
notify pgrst,'reload schema';
commit;
