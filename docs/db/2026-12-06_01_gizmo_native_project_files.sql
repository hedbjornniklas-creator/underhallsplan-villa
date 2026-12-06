-- Organize existing Gizmo attachments without changing storage paths or sharing.
create table if not exists public.action_case_file_folders (
  id uuid primary key default gen_random_uuid(),
  action_case_id uuid not null references public.action_cases(id) on delete cascade,
  parent_id uuid,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  unique (action_case_id, id),
  foreign key (action_case_id, parent_id)
    references public.action_case_file_folders(action_case_id, id) on delete cascade
);

create unique index if not exists action_case_file_folders_name_idx
  on public.action_case_file_folders(action_case_id, parent_id, lower(name)) nulls not distinct;

create table if not exists public.action_case_file_organization (
  attachment_id uuid primary key references public.action_case_attachments(id) on delete cascade,
  action_case_id uuid not null references public.action_cases(id) on delete cascade,
  folder_id uuid,
  drawing_number text check (char_length(btrim(drawing_number)) between 1 and 80),
  revision text check (char_length(btrim(revision)) between 1 and 40),
  is_current boolean not null default false,
  check (drawing_number is not null or (revision is null and not is_current)),
  foreign key (action_case_id, folder_id)
    references public.action_case_file_folders(action_case_id, id) on delete no action
);

create index if not exists action_case_file_organization_case_idx
  on public.action_case_file_organization(action_case_id, folder_id);
create unique index if not exists action_case_file_current_drawing_idx
  on public.action_case_file_organization(action_case_id, lower(drawing_number)) where is_current;

alter table public.action_case_file_folders enable row level security;
alter table public.action_case_file_organization enable row level security;
revoke all on public.action_case_file_folders, public.action_case_file_organization from public, anon, authenticated;
grant select on public.action_case_file_folders, public.action_case_file_organization to service_role;

create or replace function public.write_action_case_file_organization(
  p_org_id uuid, p_case_id uuid, p_actor_id uuid, p_command jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_kind text := p_command->>'kind';
  v_folder uuid := nullif(p_command->>'folderId','')::uuid;
  v_file uuid := nullif(p_command->>'attachmentId','')::uuid;
  v_name text := nullif(btrim(p_command->>'name'),'');
  v_drawing text := nullif(btrim(p_command->>'drawingNumber'),'');
  v_revision text := nullif(btrim(p_command->>'revision'),'');
  v_current boolean := coalesce((p_command->>'isCurrent')::boolean,false);
  v_selected uuid;
  v_status text;
begin
  if not exists (select 1 from public.org_members where org_id=p_org_id and profile_id=p_actor_id and is_active) then
    raise exception 'NATIVE_FILES_FORBIDDEN';
  end if;
  -- Serialize edits per project, including changes to the current revision.
  select status into v_status from public.action_cases where id=p_case_id and org_id=p_org_id for no key update;
  if not found then raise exception 'NATIVE_FILES_NOT_FOUND'; end if;
  if v_status in ('completed','cancelled') then raise exception 'NATIVE_FILES_CLOSED'; end if;

  if v_folder is not null and not exists (
    select 1 from public.action_case_file_folders where id=v_folder and action_case_id=p_case_id
  ) then raise exception 'NATIVE_FILES_NOT_FOUND'; end if;

  if v_kind in ('create','rename') and (v_name is null or char_length(v_name)>100 or v_name in ('.','..') or v_name ~ '[[:cntrl:]/\\]') then
    raise exception 'NATIVE_FILES_INVALID';
  end if;
  if v_kind in ('rename','remove-empty') and v_folder is null then raise exception 'NATIVE_FILES_INVALID'; end if;

  if v_kind='create' then
    insert into public.action_case_file_folders(action_case_id,parent_id,name)
      values(p_case_id,v_folder,v_name) returning id into v_folder;
    return jsonb_build_object('folderId',v_folder);
  elsif v_kind='rename' then
    update public.action_case_file_folders set name=v_name where id=v_folder and action_case_id=p_case_id;
  elsif v_kind='remove-empty' then
    if exists (select 1 from public.action_case_file_folders where action_case_id=p_case_id and parent_id=v_folder)
        or exists (select 1 from public.action_case_file_organization where action_case_id=p_case_id and folder_id=v_folder) then
      raise exception 'NATIVE_FILES_FOLDER_NOT_EMPTY';
    end if;
    delete from public.action_case_file_folders where id=v_folder and action_case_id=p_case_id;
  elsif v_kind in ('move','drawing') then
    perform 1 from public.action_case_attachments where id=v_file and org_id=p_org_id
      and action_case_id=p_case_id and question_id is null for key share;
    if not found then raise exception 'NATIVE_FILES_NOT_FOUND'; end if;
    if v_kind='move' then
      insert into public.action_case_file_organization(attachment_id,action_case_id,folder_id)
        values(v_file,p_case_id,v_folder) on conflict (attachment_id) do update set folder_id=excluded.folder_id;
    else
      if char_length(v_drawing)>80 or char_length(v_revision)>40 or (v_drawing is null and (v_revision is not null or v_current)) then
        raise exception 'NATIVE_FILES_INVALID';
      end if;
      if v_current then
        select attachment_id into v_selected from public.action_case_file_organization
          where action_case_id=p_case_id and lower(drawing_number)=lower(v_drawing) and is_current;
        if v_selected is distinct from nullif(p_command->>'expectedCurrentId','')::uuid then
          raise exception 'NATIVE_FILES_STALE';
        end if;
        update public.action_case_file_organization set is_current=false
          where action_case_id=p_case_id and attachment_id=v_selected and attachment_id<>v_file;
      end if;
      insert into public.action_case_file_organization(attachment_id,action_case_id,drawing_number,revision,is_current)
        values(v_file,p_case_id,v_drawing,v_revision,v_current) on conflict (attachment_id) do update
          set drawing_number=excluded.drawing_number,revision=excluded.revision,is_current=excluded.is_current;
    end if;
  else
    raise exception 'NATIVE_FILES_INVALID';
  end if;
  return jsonb_build_object('ok',true);
exception
  when unique_violation then raise exception 'NATIVE_FILES_DUPLICATE';
  when invalid_text_representation then raise exception 'NATIVE_FILES_INVALID';
end;
$$;

revoke all on function public.write_action_case_file_organization(uuid,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.write_action_case_file_organization(uuid,uuid,uuid,jsonb) to service_role;
