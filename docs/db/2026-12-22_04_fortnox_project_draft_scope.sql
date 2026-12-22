-- Opt in one existing project and customer pair, never the entire organization.
begin;
set local lock_timeout = '5s';
alter table public.fortnox_draft_projects
  add column if not exists allow_project_bases boolean not null default false;
commit;
