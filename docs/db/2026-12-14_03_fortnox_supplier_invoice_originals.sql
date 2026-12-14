-- Allow a separate opt-in to retrieving registered supplier invoice originals.
begin;
set local lock_timeout = '10s';

alter table public.fortnox_connections
  drop constraint if exists fortnox_connections_scopes_check,
  add constraint fortnox_connections_scopes_check
  check (
    array_ndims(granted_scopes) = 1
    and array_position(granted_scopes, null) is null
    and (
      (
        status = 'needs_reauthorization'
        and cardinality(granted_scopes) = 1
        and granted_scopes @> array['companyinformation']::text[]
      ) or (
        cardinality(granted_scopes) = 3
        and granted_scopes @> array['companyinformation', 'customer', 'invoice']::text[]
      ) or (
        cardinality(granted_scopes) = 4
        and granted_scopes @> array['companyinformation', 'customer', 'invoice', 'supplierinvoice']::text[]
      ) or (
        cardinality(granted_scopes) = 6
        and granted_scopes @> array['companyinformation', 'customer', 'invoice', 'supplierinvoice', 'connectfile', 'archive']::text[]
      )
    )
  );

alter table public.fortnox_oauth_states
  drop constraint if exists fortnox_oauth_states_scopes_check,
  add constraint fortnox_oauth_states_scopes_check
  check (
    array_ndims(requested_scopes) = 1
    and array_position(requested_scopes, null) is null
    and (
      (
        cardinality(requested_scopes) = 1
        and requested_scopes @> array['companyinformation']::text[]
      ) or (
        cardinality(requested_scopes) = 3
        and requested_scopes @> array['companyinformation', 'customer', 'invoice']::text[]
      ) or (
        cardinality(requested_scopes) = 4
        and requested_scopes @> array['companyinformation', 'customer', 'invoice', 'supplierinvoice']::text[]
      ) or (
        cardinality(requested_scopes) = 6
        and requested_scopes @> array['companyinformation', 'customer', 'invoice', 'supplierinvoice', 'connectfile', 'archive']::text[]
      )
    )
  );

commit;
