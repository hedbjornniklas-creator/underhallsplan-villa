-- Shared instruction history for project work and optional work. Existing item IDs
-- stay stable. An option's ID is only unique within its own project.
begin;
create table if not exists public.action_case_instruction_targets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id),
  action_case_id uuid not null references public.action_cases(id) on delete cascade,
  work_id uuid unique references public.action_case_items(id) on delete cascade,
  choice_id uuid,
  unique (action_case_id,choice_id),
  check ((work_id is not null and id=work_id and choice_id is null)
      or (work_id is null and choice_id is not null))
);
alter table public.action_case_instruction_targets enable row level security;
revoke all on public.action_case_instruction_targets from public,anon,authenticated,service_role;
grant select on public.action_case_instruction_targets to service_role;

lock table public.action_case_instruction_versions in access exclusive mode;
insert into public.action_case_instruction_targets(id,org_id,action_case_id,work_id)
select distinct v.item_id,v.org_id,v.action_case_id,v.item_id
from public.action_case_instruction_versions v
join public.action_case_items i on i.id=v.item_id and i.action_case_id=v.action_case_id and i.org_id=v.org_id
on conflict(id) do nothing;
alter table public.action_case_instruction_versions
  drop constraint if exists action_case_instruction_versions_item_id_fkey,
  add constraint action_case_instruction_versions_item_id_fkey foreign key(item_id)
    references public.action_case_instruction_targets(id) on delete cascade;

create or replace function public.guard_work_instruction_history() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if tg_op='DELETE' and not exists(
    select 1 from public.action_case_instruction_targets t
      join public.action_cases p on p.id=t.action_case_id where t.id=old.item_id
  ) then return old; end if;
  raise exception 'WORK_INSTRUCTIONS_IMMUTABLE';
end $$;

create or replace function public.write_work_instructions(p_org_id uuid,p_case_id uuid,p_item_id uuid,p_actor_id uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare prior public.action_case_instruction_versions%rowtype; current_revision integer; next_revision integer;
  save_id uuid; request_body jsonb; file jsonb; source text; file_id uuid; position integer:=0;
  file_name text; mime text; bytes bigint; actor_name text; state text; created timestamptz;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.org_members where org_id=p_org_id and profile_id=p_actor_id and is_active) then raise exception 'WORK_INSTRUCTIONS_FORBIDDEN'; end if;
  if p_data->'choice' = 'true'::jsonb then
    select p.status into state from public.action_cases p
      join public.action_case_customer_planning c on c.action_case_id=p.id and c.org_id=p.org_id
      where p.id=p_case_id and p.org_id=p_org_id and exists (
        select 1 from jsonb_array_elements(c.items) opt where opt->>'id'=p_item_id::text
      ) for share of p,c;
    if not found then raise exception 'WORK_INSTRUCTIONS_NOT_FOUND'; end if;
    insert into public.action_case_instruction_targets(org_id,action_case_id,choice_id)
      values(p_org_id,p_case_id,p_item_id) on conflict(action_case_id,choice_id) do nothing;
    select id into strict p_item_id from public.action_case_instruction_targets
      where org_id=p_org_id and action_case_id=p_case_id and choice_id=p_item_id;
    p_data:=p_data-'choice';
  else
    select p.status into state from public.action_cases p join public.action_case_items i on i.action_case_id=p.id and i.org_id=p.org_id
      where p.id=p_case_id and p.org_id=p_org_id and i.id=p_item_id for share of p,i;
    if not found then raise exception 'WORK_INSTRUCTIONS_NOT_FOUND'; end if;
    insert into public.action_case_instruction_targets(id,org_id,action_case_id,work_id)
      values(p_item_id,p_org_id,p_case_id,p_item_id) on conflict(id) do nothing;
    if not exists(select 1 from public.action_case_instruction_targets
      where id=p_item_id and work_id=p_item_id and org_id=p_org_id and action_case_id=p_case_id)
      then raise exception 'WORK_INSTRUCTIONS_NOT_FOUND'; end if;
  end if;
  if jsonb_typeof(p_data) is distinct from 'object' or (p_data-array['requestId','revision','body'])<>'{}'::jsonb
    or coalesce(p_data->>'requestId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or jsonb_typeof(p_data->'revision') is distinct from 'number' or (p_data->>'revision')::numeric<>trunc((p_data->>'revision')::numeric)
    or (p_data->>'revision')::numeric not between 0 and 2147483646 then raise exception 'WORK_INSTRUCTIONS_INVALID'; end if;
  save_id:=(p_data->>'requestId')::uuid; request_body:=p_data->'body';
  if jsonb_typeof(request_body) is distinct from 'object' or (request_body-array['text','files'])<>'{}'::jsonb
    or jsonb_typeof(request_body->'text') is distinct from 'string' or length(request_body->>'text')>12000
    or jsonb_typeof(request_body->'files') is distinct from 'array' then raise exception 'WORK_INSTRUCTIONS_INVALID'; end if;
  if jsonb_array_length(request_body->'files')>50 then raise exception 'WORK_INSTRUCTIONS_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_item_id::text,34143));
  select * into prior from public.action_case_instruction_versions where request_id=save_id;
  if found then
    if prior.org_id<>p_org_id or prior.action_case_id<>p_case_id or prior.item_id<>p_item_id or prior.actor_profile_id<>p_actor_id or prior.request_payload<>p_data then raise exception 'WORK_INSTRUCTIONS_REQUEST_CONFLICT'; end if;
    return jsonb_build_object('targetId',p_item_id,'requestId',prior.request_id,'revision',prior.revision,'createdAt',prior.created_at,'actorName',prior.actor_name);
  end if;
  if state in ('completed','cancelled') then raise exception 'WORK_INSTRUCTIONS_CLOSED'; end if;
  select coalesce(max(revision),0) into current_revision from public.action_case_instruction_versions where item_id=p_item_id;
  if current_revision<>(p_data->>'revision')::integer then raise exception 'WORK_INSTRUCTIONS_STALE'; end if;
  next_revision:=current_revision+1;
  select coalesce(nullif(full_name,''),email,'Medarbetare') into actor_name from public.profiles where id=p_actor_id;
  if actor_name is null then raise exception 'WORK_INSTRUCTIONS_FORBIDDEN'; end if;
  created:=clock_timestamp();
  insert into public.action_case_instruction_versions(item_id,org_id,action_case_id,revision,request_id,request_payload,body,actor_profile_id,actor_name,created_at)
    values(p_item_id,p_org_id,p_case_id,next_revision,save_id,p_data,request_body,p_actor_id,actor_name,created);
  for file in select value from jsonb_array_elements(request_body->'files') loop
    if jsonb_typeof(file) is distinct from 'object' or (file-array['source','id'])<>'{}'::jsonb or coalesce(file->>'source','') not in ('project','diary')
      or coalesce(file->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then raise exception 'WORK_INSTRUCTIONS_FILES'; end if;
    source:=file->>'source'; file_id:=(file->>'id')::uuid;
    if source='project' then
      select a.file_name,a.content_type,a.file_size_bytes into file_name,mime,bytes from public.action_case_attachments a
        where a.id=file_id and a.org_id=p_org_id and a.action_case_id=p_case_id and a.question_id is null for key share;
    else
      select p.name,p.content_type,p.size_bytes into file_name,mime,bytes from public.action_case_diary_photos p
        join public.action_case_diary_entries e on e.id=p.entry_id where p.id=file_id and e.org_id=p_org_id and e.action_case_id=p_case_id for key share of p;
    end if;
    if not found then raise exception 'WORK_INSTRUCTIONS_FILES'; end if;
    position:=position+1;
    insert into public.action_case_instruction_files(item_id,revision,position,attachment_id,diary_photo_id,file_name,content_type,file_size_bytes)
      values(p_item_id,next_revision,position,case when source='project' then file_id end,case when source='diary' then file_id end,file_name,mime,bytes);
  end loop;
  return jsonb_build_object('targetId',p_item_id,'requestId',save_id,'revision',next_revision,'createdAt',created,'actorName',actor_name);
exception when invalid_text_representation or numeric_value_out_of_range then raise exception 'WORK_INSTRUCTIONS_INVALID';
  when unique_violation then raise exception 'WORK_INSTRUCTIONS_FILES';
end $$;
revoke all on function public.guard_work_instruction_history(),public.write_work_instructions(uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.write_work_instructions(uuid,uuid,uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
