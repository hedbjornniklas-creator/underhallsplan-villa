-- Gizmo / Att göra. Only service-side, authenticated module handlers may access these.
begin;
create table if not exists public.task_inbox_notes (
  id uuid primary key,
  org_id uuid not null,
  task_id uuid not null references public.operational_tasks(id),
  author_id uuid not null references public.profiles(id),
  message text not null check(length(btrim(message)) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists task_inbox_notes_owner on public.task_inbox_notes(org_id,author_id,task_id,created_at);
create table if not exists public.question_inbox_reads (
  profile_id uuid not null references public.profiles(id),
  question_id uuid not null references public.action_case_questions(id),
  message_id uuid not null references public.action_case_question_messages(id),
  primary key(profile_id,question_id,message_id)
);
alter table public.task_inbox_notes enable row level security;
alter table public.question_inbox_reads enable row level security;
revoke all on public.task_inbox_notes, public.question_inbox_reads from public,anon,authenticated,service_role;
grant select,insert on public.task_inbox_notes, public.question_inbox_reads to service_role;

-- The entire selection is one transaction. Never waive a requirement or silently
-- complete a newer assignment. Always close a linked task and question together.
create or replace function public.complete_gizmo_inbox(p_org uuid,p_actor uuid,p_items jsonb,p_notify boolean)
returns integer language plpgsql security definer set search_path=public,pg_catalog as $$
declare
  item jsonb; tid uuid; qid uuid; cid uuid; t public.operational_tasks%rowtype;
  done integer := 0;
begin
  if auth.role() is distinct from 'service_role' or not exists(
    select 1 from public.org_members where org_id=p_org and profile_id=p_actor and is_active
  ) then raise exception 'INBOX_DENIED'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 100
    then raise exception 'INBOX_INVALID'; end if;
  for item in select value from jsonb_array_elements(p_items) order by value->>'caseId',value->>'id' loop
    qid:=null; cid:=null; tid:=null;
    if item->>'caseId' is not null then
      qid:=(item->>'id')::uuid; cid:=(item->>'caseId')::uuid;
      perform 1 from public.action_cases where id=cid and org_id=p_org for update;
      if not found or not public.project_question_internal_participant(p_org,cid,qid,p_actor)
        then raise exception 'INBOX_DENIED'; end if;
      select o.id into tid from public.action_case_question_events e join public.operational_tasks o on o.id=e.task_id
        where e.org_id=p_org and o.org_id=p_org and e.question_id=qid and e.action_case_id=cid
          and o.archived_at is null and o.status not in ('approved','cancelled');
      if tid is distinct from (item->>'taskId')::uuid then raise exception 'INBOX_STALE'; end if;
    else
      tid:=(item->>'id')::uuid;
      if tid is null or exists(select 1 from public.action_case_question_events where org_id=p_org and task_id=tid)
        then raise exception 'INBOX_DENIED'; end if;
    end if;
    if tid is not null then
      select * into t from public.operational_tasks where id=tid and org_id=p_org and archived_at is null for update;
      if not found or t.issuer_profile_id is distinct from p_actor or t.created_source='system'
        or t.status not in ('assigned','in_progress','waiting','returned','ready_for_review')
        or t.version is distinct from (item->>'taskVersion')::integer
        or (t.assignee_profile_id is distinct from p_actor and p_notify is not true)
        or exists(select 1 from public.task_recurrence_rules where task_id=tid and is_active)
        or exists(select 1 from public.task_followup_rules where task_id=tid and initial_dispatch_pending)
        or exists(select 1 from public.task_deadline_change_requests where task_id=tid and status='pending')
        then raise exception 'INBOX_STALE'; end if;
      perform public.complete_operational_task_manually(p_org,tid,p_actor,t.version,
        'Klarmarkerad i Att göra.', '{"requirementIds":[],"evidenceTypes":[]}'::jsonb);
    end if;
    if qid is not null then
      perform public.mutate_project_question(p_org,cid,p_actor,jsonb_build_object(
        'operation','close','questionId',qid,'revision',(item->>'revision')::integer,'requestId',gen_random_uuid(),
        'text','Klarmarkerad i Att göra.','reportedBy','','fileIds','[]'::jsonb));
    end if;
    done:=done+1;
  end loop;
  return done;
end $$;
revoke all on function public.complete_gizmo_inbox(uuid,uuid,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.complete_gizmo_inbox(uuid,uuid,jsonb,boolean) to service_role;
-- Ordinary tasks use the same event/outbox as their full dialogue. An internal
-- note is NEVER a task event. Pin the version and other party until commit.
create or replace function public.reply_gizmo_task(p_org uuid,p_actor uuid,p_task uuid,p_version integer,
  p_recipient uuid,p_request uuid,p_text text)
returns uuid language plpgsql security definer set search_path=public,pg_catalog as $$
declare t public.operational_tasks%rowtype; other_id uuid; actor text;
begin
  if auth.role() is distinct from 'service_role' or p_request is null or p_recipient is null
    or coalesce(length(btrim(p_text)),0) not between 1 and 4000 then raise exception 'INBOX_INVALID'; end if;
  select coalesce(nullif(btrim(p.full_name),''),p.email,'Intern användare') into actor
    from public.org_members m join public.profiles p on p.id=m.profile_id
    where m.org_id=p_org and m.profile_id=p_actor and m.is_active;
  if not found then raise exception 'INBOX_DENIED'; end if;
  select * into t from public.operational_tasks where org_id=p_org and id=p_task and archived_at is null for update;
  if not found then raise exception 'INBOX_DENIED'; end if;
  other_id:=case when t.issuer_profile_id=p_actor then coalesce(t.assignee_profile_id,t.assignee_contact_id)
                 when t.assignee_profile_id=p_actor then t.issuer_profile_id end;
  if other_id is distinct from p_recipient or other_id=p_actor or t.status in ('draft','approved','cancelled')
    or exists(select 1 from public.task_followup_rules where task_id=p_task and initial_dispatch_pending)
    or exists(select 1 from public.action_case_question_events where org_id=p_org and task_id=p_task)
    then raise exception 'INBOX_STALE'; end if;
  if exists(select 1 from public.task_events where id=p_request and task_id=p_task and org_id=p_org
    and actor_profile_id=p_actor and event_type='comment' and message=p_text and metadata->>'quickRecipient'=p_recipient::text)
    then return p_request; end if;
  if t.version is distinct from p_version then raise exception 'INBOX_STALE'; end if;
  insert into public.task_events(id,org_id,task_id,event_type,actor_type,actor_profile_id,actor_name,message,metadata)
    values(p_request,p_org,p_task,'comment','profile',p_actor,actor,p_text,jsonb_build_object('quickRecipient',p_recipient));
  return p_request;
end $$;
revoke all on function public.reply_gizmo_task(uuid,uuid,uuid,integer,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.reply_gizmo_task(uuid,uuid,uuid,integer,uuid,uuid,text) to service_role;
commit;
