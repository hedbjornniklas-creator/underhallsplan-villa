-- Attach selected project/question files to an individual task comment, not group dialogue.
-- Preserve the existing text-only function during a rolling release.
begin;
do $$begin
  if not exists(select 1 from pg_trigger where tgrelid='public.task_events'::regclass and tgname='trg_enqueue_task_event_notification' and tgenabled<>'D') then
    raise exception 'PROJECT_QUESTION_NOTIFICATION_SCHEMA';
  end if;
end $$;

create or replace function public.reply_project_question_task_with_files(
  p_org_id uuid,p_case_id uuid,p_question_id uuid,p_task_id uuid,p_actor_id uuid,
  p_request_id uuid,p_recipient jsonb,p_message text,p_file_ids uuid[]
) returns uuid language plpgsql security definer set search_path=public,pg_catalog as $$
declare q public.action_case_questions%rowtype; t public.operational_tasks%rowtype;
  prior public.task_events%rowtype; target jsonb; target_email text; actor_name text;
  f public.action_case_attachments%rowtype; source_id uuid; linked_id uuid; linked_ids uuid[]:=array[]::uuid[];
begin
  if auth.role() is distinct from 'service_role' then raise exception 'PROJECT_QUESTION_FORBIDDEN'; end if;
  if p_request_id is null or p_message is null or btrim(p_message)='' or length(p_message)>12000 then raise exception 'PROJECT_QUESTION_INVALID'; end if;
  if p_file_ids is null or cardinality(p_file_ids) not between 1 and 20 or
    (select count(distinct x) from unnest(p_file_ids) x)<>cardinality(p_file_ids) then raise exception 'PROJECT_QUESTION_FILES'; end if;
  select * into q from public.action_case_questions where org_id=p_org_id and action_case_id=p_case_id and id=p_question_id for update;
  if not found then raise exception 'PROJECT_QUESTION_NOT_FOUND'; end if;
  perform 1 from public.action_case_question_participants p join public.org_members m on m.org_id=p.org_id and m.profile_id=p.person_id and m.is_active
    where p.org_id=p_org_id and p.action_case_id=p_case_id and p.question_id=q.id and p.person_kind='profile' and p.person_id=p_actor_id and p.active for share of p,m;
  if not found then raise exception 'PROJECT_QUESTION_NOT_FOUND'; end if;
  if not exists(select 1 from public.action_case_question_events e where e.org_id=p_org_id and e.action_case_id=p_case_id and e.question_id=q.id and e.task_id=p_task_id and e.operation='send') then raise exception 'PROJECT_QUESTION_NOT_FOUND'; end if;
  select * into t from public.operational_tasks where org_id=p_org_id and id=p_task_id for update;
  if not found or t.archived_at is not null then raise exception 'PROJECT_QUESTION_NOT_FOUND'; end if;
  if p_actor_id is distinct from t.issuer_profile_id and p_actor_id is distinct from t.assignee_profile_id then raise exception 'PROJECT_QUESTION_FORBIDDEN'; end if;
  select * into prior from public.task_events where id=p_request_id;
  if found then
    if prior.org_id<>p_org_id or prior.task_id<>t.id or prior.actor_profile_id is distinct from p_actor_id or prior.event_type<>'comment' or prior.message is distinct from btrim(p_message)
      or prior.metadata-'taskMessageAttachmentIds' is distinct from jsonb_build_object('projectQuestionId',q.id,'recipient',p_recipient,'projectMessageSourceFileIds',to_jsonb(p_file_ids)) then raise exception 'PROJECT_QUESTION_STALE'; end if;
    return prior.id;
  end if;
  if q.body->>'status'='closed' then raise exception 'PROJECT_QUESTION_CLOSED'; end if;
  if t.assignee_profile_id=p_actor_id then target:=jsonb_build_object('kind','profile','id',t.issuer_profile_id);
  elsif t.assignee_profile_id is not null then target:=jsonb_build_object('kind','profile','id',t.assignee_profile_id);
  elsif t.assignee_contact_id is not null then target:=jsonb_build_object('kind','contact','id',t.assignee_contact_id);
  else raise exception 'PROJECT_QUESTION_ASSIGNEE'; end if;
  if target->>'kind'='contact' then
    select email into target_email from public.organization_contacts where org_id=p_org_id and id=(target->>'id')::uuid and is_active for share;
  else
    select p.email into target_email from public.org_members m join public.profiles p on p.id=m.profile_id where m.org_id=p_org_id and m.profile_id=(target->>'id')::uuid and m.is_active for share of m,p;
  end if;
  if not found then raise exception 'PROJECT_QUESTION_TASK_RECIPIENT_CHANGED'; end if;
  if nullif(btrim(target_email),'') is null then raise exception 'PROJECT_QUESTION_TASK_RECIPIENT_CHANGED'; end if;
  target:=target||jsonb_build_object('email',nullif(lower(btrim(target_email)),''));
  if target is distinct from p_recipient then raise exception 'PROJECT_QUESTION_TASK_RECIPIENT_CHANGED'; end if;
  if t.status in ('approved','cancelled') or exists(select 1 from public.task_followup_rules where task_id=t.id and initial_dispatch_pending) then
    raise exception 'PROJECT_QUESTION_TASK_RECIPIENT_CHANGED'; end if;
  if exists(select 1 from public.action_case_work_quotes where org_id=p_org_id and action_case_id=p_case_id and document_id=any(p_file_ids)) or
     exists(select 1 from public.action_case_quote_requests where org_id=p_org_id and action_case_id=p_case_id and response_document_id=any(p_file_ids)) or
     exists(select 1 from public.action_case_question_files ref join public.action_case_question_events e on e.id=ref.event_id
       where e.org_id=p_org_id and e.action_case_id=p_case_id and e.operation='note' and ref.attachment_id=any(p_file_ids)) then
    raise exception 'PROJECT_QUESTION_FILES'; end if;
  foreach source_id in array p_file_ids loop
    select * into f from public.action_case_attachments where org_id=p_org_id and action_case_id=p_case_id and id=source_id
      and (question_id is null or question_id=q.id) for share;
    if not found or f.file_path is null or f.storage_bucket is null then raise exception 'PROJECT_QUESTION_FILES'; end if;
    insert into public.task_attachments(org_id,task_id,attachment_type,file_name,storage_bucket,file_path,content_type,file_size_bytes,is_completion_evidence,uploaded_by_profile_id)
      values(p_org_id,t.id,case when f.attachment_type='image' then 'photo' else 'document' end,f.file_name,f.storage_bucket,f.file_path,f.content_type,f.file_size_bytes,false,p_actor_id)
      returning id into linked_id;
    linked_ids:=array_append(linked_ids,linked_id);
  end loop;
  select coalesce(nullif(btrim(full_name),''),email,'Internal user') into actor_name from public.profiles where id=p_actor_id;
  -- The existing notification trigger queues exactly one recipient-scoped job
  -- in this transaction. A failed queue insert rolls back the message too.
  insert into public.task_events(id,org_id,task_id,event_type,actor_type,actor_profile_id,actor_name,message,metadata)
    values(p_request_id,p_org_id,t.id,'comment','profile',p_actor_id,actor_name,btrim(p_message),jsonb_build_object('projectQuestionId',q.id,'recipient',target,'projectMessageSourceFileIds',to_jsonb(p_file_ids),'taskMessageAttachmentIds',to_jsonb(linked_ids)));
  update public.action_case_questions set updated_at=now() where id=q.id;
  return p_request_id;
end $$;
revoke all on function public.reply_project_question_task_with_files(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,text,uuid[]) from public,anon,authenticated;
grant execute on function public.reply_project_question_task_with_files(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,text,uuid[]) to service_role;

commit;
