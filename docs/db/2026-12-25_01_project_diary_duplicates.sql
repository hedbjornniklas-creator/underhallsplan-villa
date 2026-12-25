-- Manually confirmed QR retries only. Keep the original receipts and images.
begin;
set local lock_timeout = '4s';
create table if not exists public.action_case_diary_duplicates (
  entry_id uuid primary key references public.action_case_diary_entries(id),
  retained_id uuid not null references public.action_case_diary_entries(id),
  marked_at timestamptz not null default now(),
  marked_by text not null default current_user,
  check (entry_id <> retained_id)
);
alter table public.action_case_diary_duplicates enable row level security;
revoke all on public.action_case_diary_duplicates from public, anon, authenticated, service_role;
grant select on public.action_case_diary_duplicates to service_role;
drop policy if exists diary_duplicates_read on public.action_case_diary_duplicates;
create policy diary_duplicates_read on public.action_case_diary_duplicates for select to service_role using (true);

-- Only an administrator can mark a duplicate. Never hide a unique photo, a
-- different worker's report, a correction, or the target of an earlier merge.
create or replace function public.check_diary_duplicate()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (
    select 1 from public.action_case_diary_entries d
    join public.action_case_diary_entries k on k.id = new.retained_id
    where d.id = new.entry_id and d.org_id = k.org_id and d.action_case_id = k.action_case_id
      and d.actor_method = 'qr_selection' and k.actor_method = 'qr_selection'
      and d.person_id = k.person_id and d.work_date = k.work_date and d.body = k.body
      and d.source_item_id is not distinct from k.source_item_id
      and d.item_title is not distinct from k.item_title and d.received_at < k.received_at
      and not exists (select from public.action_case_diary_duplicates where entry_id = k.id or retained_id = d.id)
      and not exists (select from public.action_case_diary_revisions where entry_id in (d.id, k.id))
      and not exists (select from public.action_case_diary_corrections where entry_id in (d.id, k.id))
      and not exists (
        select sha256 from public.action_case_diary_photos where entry_id = d.id
        except select sha256 from public.action_case_diary_photos where entry_id = k.id
      )
  ) then raise exception 'DIARY_DUPLICATE_MISMATCH'; end if;
  return new;
end $$;
revoke all on function public.check_diary_duplicate() from public, anon, authenticated, service_role;
drop trigger if exists check_diary_duplicate on public.action_case_diary_duplicates;
create trigger check_diary_duplicate before insert or update on public.action_case_diary_duplicates
  for each row execute function public.check_diary_duplicate();

create or replace view public.action_case_diary_current with (security_invoker=true) as
select e.id,e.org_id,e.action_case_id,e.owner_key,e.request_hash,e.body,e.source_item_id,e.item_title,
  e.actor_profile_id,e.actor_name,e.author_email,e.actor_method,e.email_verified_at,e.minutes,e.work_date,e.received_at,e.person_id,
  coalesce(r.revision,0) revision, coalesce(r.body,e.body) current_body,
  coalesce(r.item_title,e.item_title) current_item_title, case when r.entry_id is null then e.minutes else r.minutes end current_minutes,
  case when r.entry_id is null then e.work_date else (r.body->>'workDate')::date end current_work_date,
  case when r.entry_id is null then e.source_item_id else (r.body->>'itemId')::uuid end current_source_item_id,
  coalesce(r.photo_ids,(select coalesce(array_agg(p.id order by p.position,p.id),'{}'::uuid[]) from public.action_case_diary_photos p where p.entry_id=e.id)) current_photo_ids,
  case when r.revision>0 then r.created_at end edited_at,
  case when r.revision>0 then r.actor_name end edited_by
from public.action_case_diary_entries e
left join lateral (select v.* from public.action_case_diary_revisions v where v.entry_id=e.id order by v.revision desc limit 1) r on true
where not exists (select 1 from public.action_case_diary_duplicates d where d.entry_id=e.id);
revoke all on public.action_case_diary_current from public,anon,authenticated;
grant select on public.action_case_diary_current to service_role;
notify pgrst,'reload schema';
commit;
