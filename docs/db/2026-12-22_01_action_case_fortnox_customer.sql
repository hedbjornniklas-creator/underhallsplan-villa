-- Link an existing Fortnox customer to a Gizmo customer and the project's invoice recipient.
-- Requires 2026-09-10_06_fortnox_customer_binding and 2026-10-07_01_action_case_billing.
begin;
set local lock_timeout = '10s';

create or replace function public.link_action_case_fortnox_customer(
  p_org_id uuid, p_case_id uuid, p_user_id uuid, p_tenant_id text, p_number text, p_data jsonb
) returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  target public.organization_customers%rowtype;
  binding text;
  mode text := case when p_data ? 'customerId' then 'existing' else 'create' end;
begin
  -- Same ordering as the binding RPC and Fortnox reconnects.
  perform 1 from public.organizations where id = p_org_id for update;
  perform 1 from public.org_members where org_id = p_org_id and profile_id = p_user_id
    and role = 'admin' and is_active for share;
  if not found then raise exception 'CUSTOMER_REGISTRY_FORBIDDEN'; end if;

  -- Include the remote target in the billing request fingerprint for safe retries.
  perform public.write_action_case_billing(p_org_id, p_case_id, p_user_id, mode,
    p_data || jsonb_build_object('tenant', p_tenant_id, 'number', p_number));

  select c.* into strict target from public.organization_customers c
  join public.action_case_billing b on b.org_id = c.org_id and b.customer_id = c.id
  where b.action_case_id = p_case_id and b.org_id = p_org_id for update of c;

  select result_code into binding from public.bind_organization_customer_to_fortnox(
    p_org_id, target.id, target.version, p_user_id, p_tenant_id, p_number);
  if binding = 'CONNECTION_NOT_CURRENT' then raise exception 'FORTNOX_DIRECTORY_CHANGED'; end if;
  if binding is null or binding not in ('BOUND', 'ALREADY_BOUND') then
    raise exception 'FORTNOX_DIRECTORY_CONFLICT';
  end if;
end $$;

revoke all on function public.link_action_case_fortnox_customer(uuid,uuid,uuid,text,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.link_action_case_fortnox_customer(uuid,uuid,uuid,text,text,jsonb)
  to service_role;
notify pgrst, 'reload schema';
commit;
