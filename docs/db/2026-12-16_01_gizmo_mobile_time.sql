-- Gizmo owns its time records. Only the server may call these functions, after
-- checking dashboard/tasks access. This migration neither grants module access
-- nor changes attendance, diaries, payroll, project or organization records.
begin;
set local lock_timeout = '10s';

-- One lock and one clock per person/company. References to existing entities
-- are validated under share locks, never cascade-deleted with those entities.
create table public.gizmo_mobile_ledgers (
  org_id uuid not null,
  profile_id uuid not null,
  revision integer not null default 0,
  preferred jsonb,
  timer jsonb,
  primary key (org_id, profile_id)
);

create table public.gizmo_mobile_time_entries (
  org_id uuid not null,
  profile_id uuid not null,
  id uuid not null,
  work_day date not null,
  project_id uuid not null,
  task text not null,
  start_min integer not null check (start_min >= 0),
  end_min integer not null check (end_min <= 1440),
  pause_min integer not null check (pause_min >= 0 and pause_min < end_min - start_min),
  source text not null check (source in ('manual','timer')),
  primary key (org_id, profile_id, id),
  foreign key (org_id, profile_id) references public.gizmo_mobile_ledgers
);
create index gizmo_mobile_entries_by_day on public.gizmo_mobile_time_entries
  (org_id, profile_id, work_day, start_min);

-- Submission freezes the day, including project names at submission. There
-- is no approval, reopening, notification or export operation in this version.
create table public.gizmo_mobile_time_submissions (
  org_id uuid not null,
  profile_id uuid not null,
  work_day date not null,
  submitted_at timestamptz not null default clock_timestamp(),
  snapshot jsonb not null,
  primary key (org_id, profile_id, work_day),
  foreign key (org_id, profile_id) references public.gizmo_mobile_ledgers
);

alter table public.gizmo_mobile_ledgers enable row level security;
alter table public.gizmo_mobile_ledgers force row level security;
alter table public.gizmo_mobile_time_entries enable row level security;
alter table public.gizmo_mobile_time_entries force row level security;
alter table public.gizmo_mobile_time_submissions enable row level security;
alter table public.gizmo_mobile_time_submissions force row level security;
revoke all on public.gizmo_mobile_ledgers, public.gizmo_mobile_time_entries,
  public.gizmo_mobile_time_submissions from public, anon, authenticated, service_role;

create function public.read_gizmo_mobile_time(p_org_id uuid, p_profile_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
begin
  if not exists (select from public.org_members where org_id = p_org_id and profile_id = p_profile_id
    and is_active and role in ('admin','inspector')) then
    raise exception 'GIZMO_TIME_FORBIDDEN';
  end if;

  select jsonb_build_object(
    'revision', l.revision, 'timer', l.timer,
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'day', work_day, 'projectId', project_id, 'task', task,
        'start', start_min, 'end', end_min, 'pause', pause_min, 'source', source
      ) order by work_day, start_min)
      from public.gizmo_mobile_time_entries where org_id = p_org_id and profile_id = p_profile_id
    ), '[]'::jsonb),
    'submitted', coalesce((
      select jsonb_agg(work_day order by work_day)
      from public.gizmo_mobile_time_submissions where org_id = p_org_id and profile_id = p_profile_id
    ), '[]'::jsonb)
  ) || case when l.preferred is null then '{}'::jsonb else jsonb_build_object('preferred', l.preferred) end
  into result from public.gizmo_mobile_ledgers l where l.org_id = p_org_id and l.profile_id = p_profile_id;
  return coalesce(result, '{"revision":0,"timer":null,"entries":[],"submitted":[]}'::jsonb);
end; $$;

create function public.write_gizmo_mobile_time(
  p_org_id uuid, p_profile_id uuid, p_revision integer, p_kind text, p_delta jsonb
) returns jsonb language plpgsql security definer set search_path = ''
  set timezone = 'Europe/Stockholm' set datestyle = 'ISO, YMD' as $$
declare
  state public.gizmo_mobile_ledgers%rowtype;
  old_entry public.gizmo_mobile_time_entries%rowtype;
  item jsonb := p_delta->'entry';
  work jsonb;
  project_ids uuid[] := '{}';
  project uuid;
  task_name text;
  day_key date;
  entry_id uuid;
  start_at integer;
  end_at integer;
  rest integer;
  origin text;
  timer_day date;
  stop_time timestamp;
  next_timer jsonb;
  event_ms bigint;
  current_local timestamp := clock_timestamp();
  covered boolean;
begin
  perform 1 from public.org_members where org_id = p_org_id and profile_id = p_profile_id
    and is_active and role in ('admin','inspector') for share;
  if not found then raise exception 'GIZMO_TIME_FORBIDDEN'; end if;

  -- ON CONFLICT plus FOR UPDATE serializes concurrent first writes as well
  -- as later edits. Every mutation, including submit, checks the same revision.
  insert into public.gizmo_mobile_ledgers (org_id, profile_id) values (p_org_id, p_profile_id)
    on conflict do nothing;
  select * into state from public.gizmo_mobile_ledgers where org_id = p_org_id and profile_id = p_profile_id for update;
  if state.revision is distinct from p_revision then raise exception 'GIZMO_TIME_CONFLICT'; end if;
  if jsonb_typeof(p_delta) is distinct from 'object' then raise exception 'GIZMO_TIME_INVALID'; end if;

  next_timer := state.timer;
  timer_day := (state.timer->>'day')::date;
  stop_time := to_timestamp((state.timer->>'stoppedAt')::bigint / 1000.0);

  if p_kind in ('save','remove') then
    entry_id := (case when p_kind = 'save' then item else p_delta end ->> 'id')::uuid;
    select * into old_entry from public.gizmo_mobile_time_entries
      where org_id = p_org_id and profile_id = p_profile_id and id = entry_id;
    if entry_id is null or (p_kind = 'remove' and not found) then raise exception 'GIZMO_TIME_INVALID'; end if;
  end if;

  -- Check both the old and requested dates before accepting any edit.
  day_key := case p_kind
    when 'submit' then (p_delta->>'day')::date
    when 'save' then (item->>'day')::date
    when 'remove' then old_entry.work_day
    when 'start' then (p_delta->'timer'->>'day')::date
    else timer_day end;
  if p_kind in ('start','save','remove','submit') and
     (day_key is null or day_key < date '0001-01-01' or day_key > current_local::date) then
    raise exception 'GIZMO_TIME_INVALID';
  end if;
  if exists (select from public.gizmo_mobile_time_submissions where org_id = p_org_id
    and profile_id = p_profile_id and work_day in (day_key,old_entry.work_day)) then
    raise exception 'GIZMO_TIME_LOCKED';
  end if;
  covered := timer_day is not null and day_key >= timer_day and (stop_time is null or day_key <= stop_time::date);

  if p_kind in ('choose','start','save') then
    work := case p_kind when 'choose' then p_delta->'preferred' when 'start' then p_delta->'timer' else item end;
    project := (work->>'projectId')::uuid;
    task_name := work->>'task';
    if task_name is null or task_name not in ('Montering','Rivning','Snickeri','Målning','Förberedelser','Städning','Övrigt') then
      raise exception 'GIZMO_TIME_INVALID';
    end if;
    work := jsonb_build_object('projectId', project, 'task', task_name);
    project_ids := array[project];
  elsif p_kind = 'submit' then
    select array_agg(distinct project_id) into project_ids from public.gizmo_mobile_time_entries
      where org_id = p_org_id and profile_id = p_profile_id and work_day = day_key;
    if covered or project_ids is null or p_delta is distinct from jsonb_build_object('day', day_key) then
      raise exception 'GIZMO_TIME_INVALID';
    end if;
  end if;
  foreach project in array project_ids loop
    perform 1 from public.action_cases where id = project and org_id = p_org_id
      and question_workspace_owner_id is null and status not in ('completed','cancelled') for share;
    if not found then raise exception 'GIZMO_TIME_PROJECT'; end if;
  end loop;

  case p_kind
    when 'choose' then
      if state.timer is not null or p_delta is distinct from jsonb_build_object('preferred',work) then
        raise exception 'GIZMO_TIME_INVALID';
      end if;
      state.preferred := work;

    when 'start' then
      event_ms := (p_delta->'timer'->>'startedAt')::bigint;
      start_at := (p_delta->'timer'->>'start')::integer;
      if state.timer is not null or event_ms is null or start_at is null or start_at not between 0 and 1439
         or date_trunc('minute', to_timestamp(event_ms / 1000.0)::timestamp) <> day_key + start_at * interval '1 minute'
         or to_timestamp(event_ms / 1000.0)::timestamp > current_local + interval '1 minute' then
        raise exception 'GIZMO_TIME_INVALID';
      end if;
      next_timer := work || jsonb_build_object('day',day_key,'start',start_at,'startedAt',event_ms);

    when 'stop' then
      event_ms := (p_delta->'timer'->>'stoppedAt')::bigint;
      if state.timer is null or stop_time is not null or event_ms is null
         or event_ms < (state.timer->>'startedAt')::bigint
         or to_timestamp(event_ms / 1000.0)::timestamp > current_local + interval '1 minute' then
        raise exception 'GIZMO_TIME_INVALID';
      end if;
      next_timer := state.timer || jsonb_build_object('stoppedAt',event_ms);

    when 'resume' then
      if stop_time is null or timer_day <> to_timestamp((state.timer->>'startedAt')::bigint / 1000.0)::date then
        raise exception 'GIZMO_TIME_INVALID';
      end if;
      next_timer := state.timer - 'stoppedAt';
      start_at := (next_timer->>'start')::integer;

    when 'discard' then
      if stop_time is null then raise exception 'GIZMO_TIME_INVALID'; end if;
      next_timer := null;

    when 'save' then
      start_at := (item->>'start')::integer;
      end_at := (item->>'end')::integer;
      rest := (item->>'pause')::integer;
      origin := item->>'source';
      if old_entry.id is not null then
        if old_entry.work_day <> day_key or old_entry.source is distinct from origin then
          raise exception 'GIZMO_TIME_INVALID';
        end if;
      elsif origin = 'timer' then
        if stop_time is null or timer_day <> day_key then raise exception 'GIZMO_TIME_INVALID'; end if;
        -- Preserve the stopped timer until every day of an overnight shift is reviewed.
        next_timer := case when date_trunc('minute',stop_time) > day_key + 1
          then state.timer || jsonb_build_object('day',day_key + 1,'start',0) end;
        covered := false;
      end if;
      if start_at is null or end_at is null or rest is null or origin is null
         or start_at < 0 or end_at > 1440 or rest < 0 or rest >= end_at - start_at
         or day_key + end_at * interval '1 minute' > current_local
         or (covered and (day_key > timer_day or end_at > (state.timer->>'start')::integer))
         or exists (select from public.gizmo_mobile_time_entries where org_id = p_org_id and profile_id = p_profile_id
           and work_day = day_key and id <> entry_id and start_min < end_at and end_min > start_at)
         or item is distinct from (work || jsonb_build_object('id',entry_id,'day',day_key,'source',origin,
           'start',start_at,'end',end_at,'pause',rest)) then
        raise exception 'GIZMO_TIME_INVALID';
      end if;
      insert into public.gizmo_mobile_time_entries (org_id,profile_id,id,work_day,project_id,task,start_min,end_min,pause_min,source)
        values (p_org_id,p_profile_id,entry_id,day_key,project,task_name,start_at,end_at,rest,origin)
        on conflict (org_id,profile_id,id) do update set project_id = excluded.project_id, task = excluded.task,
          start_min = excluded.start_min, end_min = excluded.end_min, pause_min = excluded.pause_min;

    when 'remove' then
      delete from public.gizmo_mobile_time_entries where org_id = p_org_id and profile_id = p_profile_id and id = entry_id;

    when 'submit' then
      insert into public.gizmo_mobile_time_submissions (org_id,profile_id,work_day,snapshot)
        select p_org_id, p_profile_id, day_key, jsonb_agg(jsonb_build_object(
          'id',e.id,'projectId',e.project_id,'projectTitle',p.title,'task',e.task,
          'start',e.start_min,'end',e.end_min,'pause',e.pause_min,'source',e.source
        ) order by e.start_min)
        from public.gizmo_mobile_time_entries e join public.action_cases p on p.id = e.project_id and p.org_id = e.org_id
        where e.org_id = p_org_id and e.profile_id = p_profile_id and e.work_day = day_key;
    else raise exception 'GIZMO_TIME_INVALID';
  end case;

  if p_kind in ('start','resume') then
    if exists (select from public.gizmo_mobile_time_submissions where org_id = p_org_id
      and profile_id = p_profile_id and work_day >= day_key) then raise exception 'GIZMO_TIME_LOCKED'; end if;
    if exists (select from public.gizmo_mobile_time_entries where org_id = p_org_id and profile_id = p_profile_id
      and (work_day > day_key or (work_day = day_key and end_min > start_at))) then raise exception 'GIZMO_TIME_INVALID'; end if;
  end if;
  -- The server sends the expected post-transition clock. Never let a manual
  -- save silently erase it or a client manufacture a timer-sourced entry.
  if p_kind in ('start','stop','resume','discard','save')
    and p_delta->'timer' is distinct from coalesce(next_timer,'null'::jsonb) then
    raise exception 'GIZMO_TIME_INVALID';
  end if;

  update public.gizmo_mobile_ledgers set revision = revision + 1, timer = next_timer, preferred = state.preferred
    where org_id = p_org_id and profile_id = p_profile_id;
  return public.read_gizmo_mobile_time(p_org_id, p_profile_id);
exception when data_exception or integrity_constraint_violation then
  raise exception 'GIZMO_TIME_INVALID';
end; $$;

revoke all on function public.read_gizmo_mobile_time(uuid,uuid),
  public.write_gizmo_mobile_time(uuid,uuid,integer,text,jsonb) from public, anon, authenticated;
grant execute on function public.read_gizmo_mobile_time(uuid,uuid),
  public.write_gizmo_mobile_time(uuid,uuid,integer,text,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
