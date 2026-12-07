-- Standalone questions use the same question history, file scopes and delivery RPCs.
-- The internal workspace is not an ordinary project and is never user-editable as one.
begin;

alter table public.action_cases add column if not exists question_workspace_owner_id uuid;
create unique index if not exists action_cases_question_workspace_owner_unique
  on public.action_cases(org_id,question_workspace_owner_id) where question_workspace_owner_id is not null;

do $$begin
  if not exists(select 1 from pg_policies where schemaname='public' and tablename='action_cases' and policyname='action_cases_hide_question_workspaces') then
    create policy action_cases_hide_question_workspaces on public.action_cases
      as restrictive for all to authenticated
      using (question_workspace_owner_id is null) with check (question_workspace_owner_id is null);
  end if;
end $$;

create or replace function public.ensure_gizmo_question_workspace(p_org_id uuid,p_actor_id uuid)
returns uuid language plpgsql security definer set search_path=public,pg_catalog as $$
declare workspace_id uuid;
begin
  if auth.role() is distinct from 'service_role' or not exists(
    select 1 from public.org_members where org_id=p_org_id and profile_id=p_actor_id and is_active
  ) then raise exception 'PROJECT_QUESTION_FORBIDDEN'; end if;

  select id into workspace_id from public.action_cases where org_id=p_org_id and question_workspace_owner_id=p_actor_id;
  if found then return workspace_id; end if;

  insert into public.action_cases(org_id,title,customer_name,property_address,manager_profile_id,created_by,updated_by,question_workspace_owner_id)
    values(p_org_id,'Fristående frågor','-', '-',p_actor_id,p_actor_id,p_actor_id,p_actor_id)
    on conflict (org_id,question_workspace_owner_id) where question_workspace_owner_id is not null do nothing
    returning id into workspace_id;
  if workspace_id is null then
    select id into workspace_id from public.action_cases where org_id=p_org_id and question_workspace_owner_id=p_actor_id;
  end if;
  return workspace_id;
end $$;
revoke all on function public.ensure_gizmo_question_workspace(uuid,uuid) from public,anon,authenticated;
grant execute on function public.ensure_gizmo_question_workspace(uuid,uuid) to service_role;

create or replace function public.guard_gizmo_standalone_question_creation()
returns trigger language plpgsql security definer set search_path=public,pg_catalog as $$
begin
  if exists(select 1 from public.action_cases c
    where c.org_id=new.org_id and c.id=new.action_case_id
      and c.question_workspace_owner_id is not null and c.question_workspace_owner_id<>new.actor_id)
  then raise exception 'PROJECT_QUESTION_FORBIDDEN'; end if;
  return new;
end $$;
revoke all on function public.guard_gizmo_standalone_question_creation() from public,anon,authenticated;
do $$begin
  if not exists(select 1 from pg_trigger where tgrelid='public.action_case_question_events'::regclass and tgname='guard_gizmo_standalone_question_creation') then
    create trigger guard_gizmo_standalone_question_creation before insert on public.action_case_question_events
      for each row when(new.operation='create') execute function public.guard_gizmo_standalone_question_creation();
  end if;
end $$;

commit;
