-- Reverse a manual completion on an independent personal task. Never rewrite its log.
begin;
create or replace function public.reopen_gizmo_personal_task(
  p_org uuid, p_actor uuid, p_task uuid, p_version integer
) returns uuid
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  t public.operational_tasks%rowtype;
  completion public.task_events%rowtype;
  actor_label text;
begin
  if auth.role() is distinct from 'service_role' or not exists (
    select 1 from public.org_members where org_id=p_org and profile_id=p_actor and is_active
  ) then raise exception 'TASK_REOPEN_FORBIDDEN'; end if;

  select * into t from public.operational_tasks
    where id=p_task and org_id=p_org and archived_at is null for update;
  if not found or t.issuer_profile_id is distinct from p_actor
    or t.assignee_profile_id is distinct from p_actor or t.created_source <> 'manual'
    or t.parent_task_id is not null
    or exists (select 1 from public.action_case_question_events where task_id=p_task and org_id=p_org)
    or exists (select 1 from public.action_case_contract_upload_tasks where task_id=p_task and org_id=p_org)
    or exists (select 1 from public.task_recurrence_rules where task_id=p_task and org_id=p_org)
  then raise exception 'TASK_REOPEN_FORBIDDEN'; end if;
  if t.version is distinct from p_version then raise exception 'TASK_VERSION_CONFLICT'; end if;
  if t.status <> 'approved' or t.completion_method is distinct from 'manual'
    or t.approved_by_profile_id is distinct from p_actor
  then raise exception 'TASK_TRANSITION_INVALID'; end if;

  select * into completion from public.task_events
    where task_id=p_task and org_id=p_org and event_type='status_changed' and to_status='approved'
    order by created_at desc, id desc limit 1;
  if not found or completion.actor_profile_id is distinct from p_actor
    or completion.metadata->>'completionMethod' is distinct from 'manual'
    or completion.from_status is null
    or completion.from_status not in ('assigned','in_progress','waiting','returned','ready_for_review')
  then raise exception 'TASK_TRANSITION_INVALID'; end if;

  update public.operational_tasks
    set status=completion.from_status, completion_method=null, approved_at=null,
        approved_by_profile_id=null, last_activity_at=clock_timestamp()
    where id=t.id;
  select coalesce(nullif(btrim(full_name),''),email) into actor_label from public.profiles where id=p_actor;
  insert into public.task_events(org_id,task_id,event_type,actor_type,actor_profile_id,actor_name,
    message,from_status,to_status,metadata)
  values(p_org,p_task,'status_changed','profile',p_actor,coalesce(actor_label,'Uppdragsansvarig'),
    'Återöppnad i Att göra.','approved',completion.from_status,
    jsonb_build_object('reopenedCompletionId',completion.id,'expectedVersion',p_version,'taskMutationApplied',true));
  return t.id;
end
$$;
revoke all on function public.reopen_gizmo_personal_task(uuid,uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.reopen_gizmo_personal_task(uuid,uuid,uuid,integer) to service_role;
notify pgrst, 'reload schema';
commit;
