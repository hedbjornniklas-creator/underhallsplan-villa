-- Gizmo project register: permanent organization-local numbers and optional building fields.
-- Standalone question workspaces retain their existing private identity without a project number.
begin;
set local lock_timeout = '10s';

alter table public.action_cases
  add column if not exists project_number integer,
  add column if not exists is_building_project boolean not null default true,
  alter column customer_name drop not null,
  alter column property_address drop not null;

-- Only server creation paths may insert projects. The previous authenticated
-- table grant would also allow an INSERT that skips the row after a conflict.
revoke insert on public.action_cases from public, anon, authenticated;
grant insert on public.action_cases to service_role;

-- Keep existing modified dates and list order during the number backfill.
alter table public.action_cases disable trigger trg_action_cases_updated_at;

-- Use a linked Fortnox number only if every link for the project agrees and
-- no other project in the organization uses that external number.
with agreed_links as (
  select org_id, case_id, min(project_number) as external_number
  from public.gizmo_fortnox_project_links
  group by org_id, case_id
  having count(distinct project_number) = 1
), unique_links as (
  select org_id, project_number
  from public.gizmo_fortnox_project_links
  group by org_id, project_number
  having count(distinct case_id) = 1
), candidates as (
  select link.org_id, link.case_id,
    case when link.external_number ~ '^[1-9][0-9]{0,9}$'
      then link.external_number::bigint
    end as number
  from agreed_links link
  join unique_links unique_link
    on unique_link.org_id = link.org_id and unique_link.project_number = link.external_number
)
update public.action_cases project
set project_number = candidate.number::integer
from candidates candidate
where project.id = candidate.case_id and project.org_id = candidate.org_id
  and project.question_workspace_owner_id is null and project.project_number is null
  and candidate.number <= 2147483647
  and not exists (
    select 1 from public.action_cases assigned
    where assigned.org_id = project.org_id and assigned.project_number = candidate.number
  );

-- Fill around the reserved numbers in creation order. The number of
-- visible projects in the organization bounds the range needed here.
with unnumbered as (
  select id, org_id, row_number() over (partition by org_id order by created_at, id) as position
  from public.action_cases
  where org_id is not null and question_workspace_owner_id is null and project_number is null
), project_counts as (
  select org_id, count(*)::integer as total
  from public.action_cases
  where org_id in (select org_id from unnumbered) and question_workspace_owner_id is null
  group by org_id
), available as (
  select population.org_id, candidate.number,
    row_number() over (partition by population.org_id order by candidate.number) as position
  from project_counts population
  cross join lateral generate_series(1, population.total) as candidate(number)
  where not exists (
    select 1 from public.action_cases assigned
    where assigned.org_id = population.org_id and assigned.project_number = candidate.number
  )
)
update public.action_cases project
set project_number = available.number
from unnumbered
join available using (org_id, position)
where project.id = unnumbered.id and project.org_id = unnumbered.org_id;

alter table public.action_cases enable trigger trg_action_cases_updated_at;

create unique index if not exists action_cases_org_project_number_unique
  on public.action_cases (org_id, project_number) where project_number is not null;

alter table public.action_cases
  drop constraint if exists action_cases_project_number_check,
  drop constraint if exists action_cases_building_project_fields;
alter table public.action_cases
  add constraint action_cases_project_number_check check (
    case when org_id is not null and question_workspace_owner_id is null
      then project_number is not null and project_number > 0
      else project_number is null
    end
  ),
  add constraint action_cases_building_project_fields check (
    not is_building_project or (customer_name is not null and property_address is not null)
  );

create table if not exists public.gizmo_project_number_series (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  next_number bigint not null check (next_number between 1 and 2147483648)
);
alter table public.gizmo_project_number_series enable row level security;
revoke all on public.gizmo_project_number_series from public, anon, authenticated, service_role;

insert into public.gizmo_project_number_series (org_id, next_number)
select org_id, max(project_number)::bigint + 1
from public.action_cases
where project_number is not null
group by org_id
on conflict (org_id) do update
set next_number = greatest(public.gizmo_project_number_series.next_number, excluded.next_number);

create or replace function public.assign_gizmo_project_number()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  assigned_number bigint;
begin
  if tg_op = 'UPDATE' then
    if new.project_number is distinct from old.project_number
      or (old.project_number is not null and (
        new.org_id is distinct from old.org_id
        or new.question_workspace_owner_id is distinct from old.question_workspace_owner_id
      )) then
      raise exception 'ACTION_CASE_PROJECT_NUMBER_IMMUTABLE';
    end if;
    if new.is_building_project is distinct from old.is_building_project and (
      old.is_building_project or new.is_building_project is not true
      or current_setting('role', true) in ('anon', 'authenticated')
      or auth.role() is distinct from 'service_role'
      or current_setting('hushub.gizmo_project_conversion', true) is distinct from new.id::text
    ) then
      raise exception 'ACTION_CASE_PROJECT_CONVERSION_FORBIDDEN' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.project_number is not null then
    raise exception 'ACTION_CASE_PROJECT_NUMBER_IMMUTABLE';
  end if;
  if new.org_id is null or new.question_workspace_owner_id is not null then
    return new;
  end if;

  perform 1 from public.organizations where id = new.org_id for key share;
  -- The upsert takes a row lock per organization and rolls back with project creation.
  insert into public.gizmo_project_number_series (org_id, next_number)
  values (new.org_id, 2)
  on conflict (org_id) do update
    set next_number = public.gizmo_project_number_series.next_number + 1
    where public.gizmo_project_number_series.next_number <= 2147483647
  returning next_number - 1 into assigned_number;
  if not found then
    raise exception 'ACTION_CASE_PROJECT_NUMBER_EXHAUSTED';
  end if;

  new.project_number := assigned_number::integer;
  return new;
end $$;
revoke all on function public.assign_gizmo_project_number() from public, anon, authenticated, service_role;

drop trigger if exists action_cases_project_number_guard on public.action_cases;
create trigger action_cases_project_number_guard
before insert or update of project_number, org_id, question_workspace_owner_id, is_building_project on public.action_cases
for each row execute function public.assign_gizmo_project_number();

-- Create a project and all its initial records in the same transaction so
-- a failed create does not leave a project, its audit event, or a gap.
create or replace function public.create_gizmo_project(
  p_org_id uuid, p_actor_id uuid, p_project jsonb, p_item_titles text[]
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  project_id uuid;
  request_id uuid;
  building_project boolean;
  project_title text;
  project_customer text;
  project_email text;
  project_phone text;
  project_address text;
  item_count integer := coalesce(cardinality(p_item_titles), 0);
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'ORG_MEMBERSHIP_REQUIRED' using errcode = '42501';
  end if;
  perform 1 from public.organizations where id = p_org_id for key share;
  perform 1 from public.org_members
    where org_id = p_org_id and profile_id = p_actor_id and is_active for share;
  if not found then
    raise exception 'ORG_MEMBERSHIP_REQUIRED' using errcode = '42501';
  end if;

  if jsonb_typeof(p_project) is distinct from 'object'
    or (p_project - array[
      'title', 'customer_name', 'customer_email', 'customer_phone', 'property_address',
      'source_reference', 'description', 'site_visit_at', 'is_building_project', 'request_id'
    ]) <> '{}'::jsonb
    or (p_project ? 'is_building_project' and jsonb_typeof(p_project->'is_building_project') <> 'boolean')
  then
    raise exception 'ACTION_CASE_REQUIRED_FIELDS';
  end if;

  if p_project ? 'request_id' then
    if jsonb_typeof(p_project->'request_id') is distinct from 'string'
      or p_project->>'request_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    then
      raise exception 'ACTION_CASE_PROJECT_REQUEST_INVALID';
    end if;
    request_id := (p_project->>'request_id')::uuid;
    perform pg_advisory_xact_lock(hashtextextended('gizmo-project-create:' || request_id::text, 0));
    select id into project_id
    from public.action_cases
    where id = request_id and org_id = p_org_id and created_by = p_actor_id and question_workspace_owner_id is null;
    if found then
      return project_id;
    end if;
    if exists (select 1 from public.action_cases where id = request_id) then
      raise exception 'ACTION_CASE_PROJECT_REQUEST_CONFLICT';
    end if;
  end if;

  building_project := coalesce((p_project->>'is_building_project')::boolean, true);
  project_title := nullif(btrim(p_project->>'title'), '');
  project_customer := nullif(btrim(p_project->>'customer_name'), '');
  project_email := nullif(btrim(p_project->>'customer_email'), '');
  project_phone := nullif(btrim(p_project->>'customer_phone'), '');
  project_address := nullif(btrim(p_project->>'property_address'), '');

  if project_title is null
    or (building_project and (project_customer is null or project_address is null))
    or (project_customer is null and (project_email is not null or project_phone is not null))
  then
    raise exception 'ACTION_CASE_REQUIRED_FIELDS';
  end if;
  if (building_project and item_count = 0) or item_count > 25
    or exists (select 1 from unnest(p_item_titles) as item(title) where nullif(btrim(item.title), '') is null)
  then
    raise exception 'ACTION_CASE_ITEM_REQUIRED';
  end if;

  insert into public.action_cases (
    id, org_id, title, customer_name, customer_email, customer_phone, property_address,
    source_kind, source_reference, description, site_visit_at, is_building_project,
    status, created_by, updated_by
  ) values (
    coalesce(request_id, gen_random_uuid()), p_org_id, project_title, project_customer, project_email, project_phone, project_address,
    'manual', nullif(btrim(p_project->>'source_reference'), ''),
    nullif(btrim(p_project->>'description'), ''),
    nullif(btrim(p_project->>'site_visit_at'), '')::timestamptz, building_project,
    case when building_project then 'preparing' else 'in_progress' end, p_actor_id, p_actor_id
  )
  returning id into project_id;

  insert into public.action_case_items (org_id, action_case_id, title, sort_order, created_by, updated_by)
  select p_org_id, project_id, btrim(item.title), item.position::integer * 100, p_actor_id, p_actor_id
  from unnest(p_item_titles) with ordinality as item(title, position);

  if project_email is not null or project_phone is not null then
    insert into public.action_case_participants (org_id, action_case_id, role, name, email, phone, created_by)
    values (p_org_id, project_id, 'customer', project_customer, project_email, project_phone, p_actor_id);
  end if;

  insert into public.action_case_events (org_id, action_case_id, event_type, message, performed_by)
  values (p_org_id, project_id, 'case_created', item_count || ' åtgärder skapades.', p_actor_id);
  return project_id;
end $$;
revoke all on function public.create_gizmo_project(uuid, uuid, jsonb, text[]) from public, anon, authenticated;
grant execute on function public.create_gizmo_project(uuid, uuid, jsonb, text[]) to service_role;

create or replace function public.convert_gizmo_project_to_building(
  p_org_id uuid, p_actor_id uuid, p_case_id uuid, p_customer_name text,
  p_property_address text, p_first_item_title text
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  project public.action_cases%rowtype;
  member_role text;
  customer text := nullif(btrim(p_customer_name), '');
  address text := nullif(btrim(p_property_address), '');
  item_title text := nullif(btrim(p_first_item_title), '');
  item_sort_order integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'ACTION_CASE_PROJECT_CONVERSION_FORBIDDEN' using errcode = '42501';
  end if;
  perform 1 from public.organizations where id = p_org_id for key share;
  select role into member_role from public.org_members
    where org_id = p_org_id and profile_id = p_actor_id and is_active for share;
  if not found then
    raise exception 'ACTION_CASE_PROJECT_CONVERSION_FORBIDDEN' using errcode = '42501';
  end if;

  select * into project from public.action_cases
    where id = p_case_id and org_id = p_org_id and question_workspace_owner_id is null for update;
  if not found then
    raise exception 'ACTION_CASE_PROJECT_CONVERSION_UNAVAILABLE';
  end if;
  if member_role is distinct from 'admin'
    and p_actor_id is distinct from project.created_by and p_actor_id is distinct from project.manager_profile_id
  then
    raise exception 'ACTION_CASE_PROJECT_CONVERSION_FORBIDDEN' using errcode = '42501';
  end if;
  if project.status in ('completed', 'cancelled') then
    raise exception 'ACTION_CASE_PROJECT_CONVERSION_UNAVAILABLE';
  end if;
  if project.is_building_project then
    return project.id;
  end if;
  if customer is null or address is null then
    raise exception 'ACTION_CASE_REQUIRED_FIELDS';
  end if;
  if item_title is null then
    raise exception 'ACTION_CASE_ITEM_REQUIRED';
  end if;

  select coalesce(max(sort_order), 0) + 100 into item_sort_order
    from public.action_case_items where org_id = p_org_id and action_case_id = p_case_id;
  perform set_config('hushub.gizmo_project_conversion', p_case_id::text, true);
  update public.action_cases
  set is_building_project = true, customer_name = customer, property_address = address,
    status = 'preparing', updated_by = p_actor_id
  where id = p_case_id and org_id = p_org_id;
  perform set_config('hushub.gizmo_project_conversion', '', true);

  insert into public.action_case_items (org_id, action_case_id, title, sort_order, created_by, updated_by)
  values (p_org_id, p_case_id, item_title, item_sort_order, p_actor_id, p_actor_id);
  insert into public.action_case_events (org_id, action_case_id, event_type, message, performed_by)
  values (p_org_id, p_case_id, 'case_converted_to_building', 'Projektet ändrades till byggprojekt.', p_actor_id);
  return p_case_id;
end $$;
revoke all on function public.convert_gizmo_project_to_building(uuid, uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.convert_gizmo_project_to_building(uuid, uuid, uuid, text, text, text) to service_role;

create or replace function public.get_gizmo_next_project_number(p_org_id uuid, p_actor_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  next_project_number bigint;
begin
  if auth.role() is distinct from 'service_role' or not exists (
    select 1 from public.org_members where org_id = p_org_id and profile_id = p_actor_id and is_active and role = 'admin'
  ) then
    raise exception 'ORG_ADMIN_REQUIRED' using errcode = '42501';
  end if;
  select next_number into next_project_number from public.gizmo_project_number_series where org_id = p_org_id;
  if next_project_number > 2147483647 then
    return null;
  end if;
  return coalesce(next_project_number, 1)::integer;
end $$;
revoke all on function public.get_gizmo_next_project_number(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_gizmo_next_project_number(uuid, uuid) to service_role;

create or replace function public.set_gizmo_next_project_number(p_org_id uuid, p_actor_id uuid, p_next_number integer)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'ORG_ADMIN_REQUIRED' using errcode = '42501';
  end if;
  perform 1 from public.organizations where id = p_org_id for key share;
  perform 1 from public.org_members
    where org_id = p_org_id and profile_id = p_actor_id and is_active and role = 'admin' for share;
  if not found then
    raise exception 'ORG_ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if p_next_number is null or p_next_number < 1 then
    raise exception 'ACTION_CASE_PROJECT_NEXT_NUMBER_INVALID';
  end if;

  insert into public.gizmo_project_number_series (org_id, next_number)
  values (p_org_id, p_next_number)
  on conflict (org_id) do update set next_number = excluded.next_number
    where public.gizmo_project_number_series.next_number <= excluded.next_number;
  if not found then
    raise exception 'ACTION_CASE_PROJECT_NEXT_NUMBER_BELOW_CURRENT';
  end if;
  return p_next_number;
end $$;
revoke all on function public.set_gizmo_next_project_number(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.set_gizmo_next_project_number(uuid, uuid, integer) to service_role;

commit;
