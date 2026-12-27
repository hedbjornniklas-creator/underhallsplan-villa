-- One independent entry per spreadsheet row. A day can contain any number of rows.
begin;
create table if not exists public.action_case_time_entries (
  id uuid primary key,
  org_id uuid not null,
  action_case_id uuid not null references public.action_cases(id) on delete cascade,
  created_by uuid not null,
  updated_by uuid not null,
  revision integer not null check (revision > 0),
  work_date date not null,
  target text not null default '' check (length(target) <= 100),
  target_title text not null default '',
  note text not null default '' check (length(note) <= 1000),
  hundredths integer not null check (hundredths between 1 and 9999999),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  removed boolean not null default false
);
create index if not exists action_case_time_entries_report
  on public.action_case_time_entries(org_id, action_case_id, work_date, created_at, id) where not removed;
alter table public.action_case_time_entries enable row level security;
revoke all on public.action_case_time_entries from public, anon, authenticated;
grant select on public.action_case_time_entries to service_role;

create or replace function public.write_action_case_time_entry(
  p_org uuid, p_case uuid, p_actor uuid, p_id uuid, p_revision integer, p_remove boolean,
  p_date date, p_target text, p_note text, p_hundredths integer
) returns integer language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  project public.action_cases;
  saved public.action_case_time_entries;
  title_snapshot text := '';
begin
  if auth.role() is distinct from 'service_role' or not exists (
    select 1 from public.org_members where org_id=p_org and profile_id=p_actor and is_active
  ) then raise exception 'TIME_FORBIDDEN'; end if;
  select * into project from public.action_cases where id=p_case and org_id=p_org for update;
  if not found then raise exception 'TIME_FORBIDDEN'; end if;
  if project.status in ('completed','cancelled') then raise exception 'TIME_CLOSED'; end if;
  if p_id is null or p_remove is null or p_revision is null or p_revision < 0 then raise exception 'TIME_INVALID'; end if;
  select * into saved from public.action_case_time_entries
    where id=p_id and org_id=p_org and action_case_id=p_case for update;
  if found then
    if saved.created_by <> p_actor and project.manager_profile_id is distinct from p_actor then
      raise exception 'TIME_FORBIDDEN';
    end if;
    -- Retrying a request after losing its response must not add another row.
    if saved.revision=p_revision+1 and saved.updated_by=p_actor and saved.removed=p_remove and
       (p_remove or (saved.work_date,saved.target,saved.note,saved.hundredths)=(p_date,p_target,p_note,p_hundredths))
    then return saved.revision; end if;
    if saved.removed or saved.revision<>p_revision then raise exception 'TIME_STALE'; end if;
  elsif p_revision<>0 or p_remove then raise exception 'TIME_STALE'; end if;

  if p_remove then
    update public.action_case_time_entries set removed=true, revision=revision+1, updated_by=p_actor, updated_at=now()
      where id=saved.id;
    return p_revision+1;
  end if;
  if p_target is null or p_note is null or length(p_note)>1000 or p_date is null or
     p_hundredths is null or p_hundredths not between 1 and 9999999 then raise exception 'TIME_INVALID'; end if;
  if saved.target=p_target then
    title_snapshot := saved.target_title;
  elsif p_target like 'item:%' then
    select title into title_snapshot from public.action_case_items
      where org_id=p_org and action_case_id=p_case and 'item:'||id::text=p_target;
  elsif p_target like 'order:%' then
    select snapshot->>'title' into title_snapshot from public.action_case_choice_orders
      where org_id=p_org and action_case_id=p_case and status='approved' and 'order:'||order_id::text=p_target;
  elsif p_target<>'' then raise exception 'TIME_INVALID'; end if;
  if title_snapshot is null then raise exception 'TIME_INVALID'; end if;
  if p_revision=0 then
    insert into public.action_case_time_entries
      (id,org_id,action_case_id,created_by,updated_by,revision,work_date,target,target_title,note,hundredths)
      values (p_id,p_org,p_case,p_actor,p_actor,1,p_date,p_target,title_snapshot,p_note,p_hundredths);
  else
    update public.action_case_time_entries set revision=revision+1,updated_by=p_actor,updated_at=now(),
      work_date=p_date,target=p_target,target_title=title_snapshot,note=p_note,hundredths=p_hundredths
      where id=saved.id;
  end if;
  return p_revision+1;
end;
$$;
revoke all on function public.write_action_case_time_entry(uuid,uuid,uuid,uuid,integer,boolean,date,text,text,integer)
  from public,anon,authenticated;
grant execute on function public.write_action_case_time_entry(uuid,uuid,uuid,uuid,integer,boolean,date,text,text,integer)
  to service_role;
commit;
