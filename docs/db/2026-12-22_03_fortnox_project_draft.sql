-- Enable an explicitly provisioned customer draft alongside supplier originals.
begin;
set local lock_timeout='5s';
create table if not exists public.fortnox_draft_projects (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  case_id uuid not null,
  basis_id uuid not null,
  tenant_id text not null,
  customer_id uuid not null,
  customer_number text not null
);
alter table public.fortnox_draft_projects enable row level security;
revoke all on public.fortnox_draft_projects from public,anon,authenticated,service_role;
grant select on public.fortnox_draft_projects to service_role;

alter table public.fortnox_connections
  drop constraint fortnox_connections_scopes_check,
  add constraint fortnox_connections_scopes_check check (
    array_ndims(granted_scopes)=1 and array_position(granted_scopes,null) is null and (
      (status='needs_reauthorization' and cardinality(granted_scopes)=1 and granted_scopes @> array['companyinformation']) or
      (cardinality(granted_scopes)=3 and granted_scopes @> array['companyinformation','customer','invoice']) or
      (cardinality(granted_scopes)=4 and granted_scopes @> array['companyinformation','customer','invoice','supplierinvoice']) or
      (cardinality(granted_scopes)=4 and granted_scopes @> array['companyinformation','customer','invoice','inbox']) or
      (cardinality(granted_scopes)=6 and granted_scopes @> array['companyinformation','customer','invoice','supplierinvoice','connectfile','archive']) or
      (cardinality(granted_scopes)=7 and granted_scopes @> array['companyinformation','customer','invoice','supplierinvoice','connectfile','archive','inbox'])
    )
  );
alter table public.fortnox_oauth_states
  drop constraint fortnox_oauth_states_scopes_check,
  add constraint fortnox_oauth_states_scopes_check check (
    array_ndims(requested_scopes)=1 and array_position(requested_scopes,null) is null and (
      (cardinality(requested_scopes)=1 and requested_scopes @> array['companyinformation']) or
      (cardinality(requested_scopes)=3 and requested_scopes @> array['companyinformation','customer','invoice']) or
      (cardinality(requested_scopes)=4 and requested_scopes @> array['companyinformation','customer','invoice','supplierinvoice']) or
      (cardinality(requested_scopes)=4 and requested_scopes @> array['companyinformation','customer','invoice','inbox']) or
      (cardinality(requested_scopes)=6 and requested_scopes @> array['companyinformation','customer','invoice','supplierinvoice','connectfile','archive']) or
      (cardinality(requested_scopes)=7 and requested_scopes @> array['companyinformation','customer','invoice','supplierinvoice','connectfile','archive','inbox'])
    )
  );
commit;
