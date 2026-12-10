-- File and dialogue scopes keep the original workspace. The link only changes
-- where the same question can be found internally.
begin;

create table if not exists public.action_case_question_project_links (
  question_id uuid primary key,
  org_id uuid not null,
  workspace_id uuid not null,
  project_id uuid not null references public.action_cases(id),
  linked_by_name text not null,
  linked_at timestamptz not null default now(),
  foreign key(org_id,workspace_id,question_id)
    references public.action_case_questions(org_id,action_case_id,id),
  check (workspace_id <> project_id)
);
create index if not exists action_case_question_project_links_project
  on public.action_case_question_project_links(org_id,project_id,question_id);
alter table public.action_case_question_project_links enable row level security;
revoke all on public.action_case_question_project_links from public,anon,authenticated,service_role;
grant select on public.action_case_question_project_links to service_role;

create or replace function public.link_gizmo_question_to_project(
  p_org_id uuid,p_actor_id uuid,p_workspace_id uuid,p_question_id uuid,p_project_id uuid
) returns jsonb
language plpgsql security definer set search_path=public,pg_catalog as $$
declare existing public.action_case_question_project_links%rowtype; actor_name text;
begin
  if auth.role() is distinct from 'service_role' or not exists(
    select 1 from public.action_cases where id=p_workspace_id and org_id=p_org_id and question_workspace_owner_id=p_actor_id
  ) or not public.project_question_internal_participant(p_org_id,p_workspace_id,p_question_id,p_actor_id)
    then raise exception 'PROJECT_QUESTION_FORBIDDEN'; end if;

  perform 1 from public.action_case_questions
    where id=p_question_id and org_id=p_org_id and action_case_id=p_workspace_id for update;
  if not found then raise exception 'PROJECT_QUESTION_NOT_FOUND'; end if;

  select * into existing from public.action_case_question_project_links where question_id=p_question_id;
  if found then
    if existing.project_id is distinct from p_project_id then raise exception 'PROJECT_QUESTION_ALREADY_LINKED'; end if;
  else
    perform 1 from public.action_cases
      where id=p_project_id and org_id=p_org_id and question_workspace_owner_id is null and status not in ('completed','cancelled') for share;
    if not found then raise exception 'PROJECT_QUESTION_LINK_PROJECT_INVALID'; end if;

    select coalesce(nullif(btrim(full_name),''),email,'Internal user')
      into actor_name from public.profiles where id=p_actor_id;
    insert into public.action_case_question_project_links(question_id,org_id,workspace_id,project_id,linked_by_name)
      values(p_question_id,p_org_id,p_workspace_id,p_project_id,actor_name) returning * into existing;
  end if;
  return jsonb_build_object('question_id',existing.question_id,'project_id',existing.project_id,
    'linked_at',existing.linked_at,'actor_name',existing.linked_by_name);
end $$;
revoke all on function public.link_gizmo_question_to_project(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.link_gizmo_question_to_project(uuid,uuid,uuid,uuid,uuid) to service_role;

commit;
