-- Exact project-number mapping for importing Fortnox supplier invoices.
begin;
set local lock_timeout = '10s';

create table if not exists public.gizmo_fortnox_project_links (
  org_id uuid not null,
  tenant_id text not null check (tenant_id ~ '^[1-9][0-9]{0,31}$'),
  case_id uuid not null,
  project_number text not null check (project_number ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,49}$'),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (org_id, tenant_id, case_id),
  unique (org_id, tenant_id, project_number),
  foreign key (case_id, org_id) references public.action_cases(id, org_id) on delete cascade
);

alter table public.gizmo_fortnox_project_links enable row level security;
alter table public.gizmo_fortnox_project_links force row level security;
revoke all on public.gizmo_fortnox_project_links from public, anon, authenticated, service_role;
grant select on public.gizmo_fortnox_project_links to service_role;

create or replace function public.save_gizmo_fortnox_project_link(
  p_org_id uuid, p_actor uuid, p_case_id uuid, p_project_number text, p_expected_number text, p_connection_version bigint
) returns void language plpgsql security definer set search_path = '' as $$
declare
  existing_number text;
  verified_tenant_id text;
begin
  if p_project_number is null or p_project_number !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,49}$' then
    raise exception 'FORTNOX_PROJECT_NUMBER_INVALID';
  end if;
  -- The manual invoice writer holds this lock before taking foreign-key locks.
  perform pg_advisory_xact_lock(hashtextextended('supplier-invoice-org:' || p_org_id::text,0));
  perform public.organization_assert_admin(p_actor, p_org_id);
  perform 1 from public.org_members where org_id = p_org_id and profile_id = p_actor
    and is_active and role = 'admin' for share;
  if not found then raise exception 'ORG_ADMIN_REQUIRED' using errcode = '42501'; end if;
  select tenant_id into verified_tenant_id from public.fortnox_connections
    where org_id = p_org_id and status = 'connected' and last_verified_at is not null
      and connection_version = p_connection_version for share;
  if not found then raise exception 'FORTNOX_IMPORT_CONNECTION_STALE'; end if;

  perform 1 from public.action_cases where id = p_case_id and org_id = p_org_id
    and status not in ('completed','cancelled') for share;
  if not found then raise exception 'FORTNOX_PROJECT_UNAVAILABLE'; end if;

  select project_number into existing_number from public.gizmo_fortnox_project_links
    where org_id = p_org_id and tenant_id = verified_tenant_id and case_id = p_case_id for update;
  if existing_number = p_project_number then return; end if;
  if existing_number is distinct from p_expected_number then
    raise exception 'FORTNOX_PROJECT_LINK_STALE';
  end if;
  if exists (select 1 from public.gizmo_fortnox_project_links
    where org_id = p_org_id and tenant_id = verified_tenant_id and project_number = p_project_number and case_id <> p_case_id) then
    raise exception 'FORTNOX_PROJECT_NUMBER_IN_USE';
  end if;

  insert into public.gizmo_fortnox_project_links(org_id, tenant_id, case_id, project_number, updated_by)
    values(p_org_id, verified_tenant_id, p_case_id, p_project_number, p_actor)
    on conflict (org_id, tenant_id, case_id) do update set project_number = excluded.project_number,
      updated_by = excluded.updated_by, updated_at = pg_catalog.now();
end; $$;

revoke all on function public.save_gizmo_fortnox_project_link(uuid,uuid,uuid,text,text,bigint)
  from public, anon, authenticated;
grant execute on function public.save_gizmo_fortnox_project_link(uuid,uuid,uuid,text,text,bigint) to service_role;
notify pgrst, 'reload schema';
commit;
