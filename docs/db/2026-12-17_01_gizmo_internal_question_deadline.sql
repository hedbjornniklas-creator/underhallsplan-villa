-- Internal deadlines are versioned question events, not assignments or dispatches.
-- Read the latest internalDueAt after the last send; never rewrite a previous event.
begin;
create or replace function public.set_gizmo_question_deadline(
  p_org_id uuid, p_case_id uuid, p_actor_id uuid, p_request jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_catalog as $$
declare
  q public.action_case_questions%rowtype;
  prior public.action_case_question_events%rowtype;
  qid uuid := (p_request->>'questionId')::uuid;
  rid uuid := (p_request->>'requestId')::uuid;
  due_at timestamptz := (p_request->>'internalDueAt')::timestamptz;
  actor_name text;
begin
  if auth.role() is distinct from 'service_role'
    or public.task_profile_has_module_access(p_org_id,p_actor_id) is not true then
    raise exception 'PROJECT_QUESTION_FORBIDDEN';
  end if;
  if qid is null or rid is null or p_request->>'operation' is distinct from 'set_internal_due'
    or coalesce((p_request->>'revision')::integer,0)<1
    or p_request - array['questionId','requestId','revision','operation','internalDueAt'] <> '{}'::jsonb then
    raise exception 'PROJECT_QUESTION_INVALID';
  end if;
  if due_at is null or not isfinite(due_at) then raise exception 'PROJECT_QUESTION_DATES'; end if;

  perform 1 from public.action_cases where id=p_case_id and org_id=p_org_id
    and (manager_profile_id=p_actor_id or manager_profile_id is null) and status not in ('completed','cancelled') for update;
  if not found or public.project_question_internal_participant(p_org_id,p_case_id,qid,p_actor_id) is not true then
    raise exception 'PROJECT_QUESTION_FORBIDDEN';
  end if;
  select * into q from public.action_case_questions
    where id=qid and org_id=p_org_id and action_case_id=p_case_id for update;
  if not found then raise exception 'PROJECT_QUESTION_NOT_FOUND'; end if;
  select * into prior from public.action_case_question_events where id=rid;
  if found then
    if prior.org_id<>p_org_id or prior.action_case_id<>p_case_id or prior.question_id<>qid
      or prior.actor_id<>p_actor_id or prior.request is distinct from p_request then
      raise exception 'PROJECT_QUESTION_STALE';
    end if;
    return jsonb_build_object('questionId',qid,'revision',prior.revision,'updatedAt',prior.created_at);
  end if;
  if q.revision is distinct from (p_request->>'revision')::integer then raise exception 'PROJECT_QUESTION_STALE'; end if;
  if q.body->>'status'='closed' then raise exception 'PROJECT_QUESTION_CLOSED'; end if;
  -- An assigned question must use write_project_question_due_date and its reminder safeguards.
  if exists(select 1 from public.action_case_question_events e join public.operational_tasks t on t.id=e.task_id
    where e.org_id=p_org_id and e.question_id=qid and t.archived_at is null and t.status not in ('approved','cancelled')) then
    raise exception 'PROJECT_QUESTION_TASK_OPEN';
  end if;

  select coalesce(nullif(btrim(full_name),''),email,'Projektansvarig') into actor_name from public.profiles where id=p_actor_id;
  update public.action_case_questions set revision=revision+1,updated_at=now() where id=qid returning * into q;
  insert into public.action_case_question_events(id,org_id,action_case_id,question_id,revision,operation,actor_id,actor_name,body,message,request)
    values(rid,p_org_id,p_case_id,qid,q.revision,'update',p_actor_id,actor_name,q.body,
      'Intern slutdag satt till '||to_char(due_at at time zone 'Europe/Stockholm','YYYY-MM-DD HH24:MI')||'.',p_request);
  return jsonb_build_object('questionId',qid,'revision',q.revision,'updatedAt',q.updated_at);
end;
$$;
revoke all on function public.set_gizmo_question_deadline(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.set_gizmo_question_deadline(uuid,uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
