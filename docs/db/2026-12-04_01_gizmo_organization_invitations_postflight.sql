-- READ ONLY. Every check must return ok=true. This does not enable Gizmo,
-- invite anyone, change membership or grant Nail/any other user access.
begin read only;
with entry_points(signature) as (values
  ('public.platform_organization_create(uuid,uuid,jsonb)'),
  ('public.platform_organization_member_save(uuid,uuid,uuid,jsonb,jsonb)'),
  ('public.platform_organization_modules_save(uuid,uuid,text[],text[])'),
  ('public.platform_organization_modules_save_v3(uuid,uuid,text[],text[],integer)'),
  ('public.organization_invitation_create(uuid,uuid,jsonb)'),
  ('public.organization_invitation_change(uuid,uuid,uuid,bigint,text,text,timestamptz)'),
  ('public.organization_invitation_accept(uuid,text)'),
  ('public.organization_member_update(uuid,uuid,uuid,jsonb)')
), helpers(signature) as (values
  ('public.platform_organization_validate_modules(text[])'),
  ('public.organization_validate_modules(uuid,jsonb)'),
  ('public.organization_assert_ob_activation_reviewed(uuid)'),
  ('public.organization_apply_member_grants(uuid,uuid,uuid,text,boolean,text[])')
), versioned(signature) as (values
  ('public.platform_organization_create(uuid,uuid,jsonb)'),
  ('public.platform_organization_member_save(uuid,uuid,uuid,jsonb,jsonb)'),
  ('public.organization_invitation_create(uuid,uuid,jsonb)'),
  ('public.organization_member_update(uuid,uuid,uuid,jsonb)')
), checks as (
  select '01 Entry points retain service-only execution and fixed search paths' as check_name,
    coalesce(bool_and(p.oid is not null and p.prosecdef and p.proconfig @> array['search_path=""']::text[]
      and has_function_privilege('service_role',p.oid,'EXECUTE')
      and not has_function_privilege('anon',p.oid,'EXECUTE')
      and not has_function_privilege('authenticated',p.oid,'EXECUTE')),false) as ok
    from entry_points e left join pg_proc p on p.oid=to_regprocedure(e.signature)
  union all select '02 Internal helpers remain inaccessible to clients and service role',
    coalesce(bool_and(p.oid is not null and not has_function_privilege('service_role',p.oid,'EXECUTE')
      and not has_function_privilege('anon',p.oid,'EXECUTE')
      and not has_function_privilege('authenticated',p.oid,'EXECUTE')),false)
    from helpers h left join pg_proc p on p.oid=to_regprocedure(h.signature)
  union all select '03 Module validation accepts and sorts OB, TU and Gizmo',
    public.platform_organization_validate_modules(array['technical_investigations','tasks','inspections'])
      =array['inspections','tasks','technical_investigations']::text[]
  union all select '04 Entitlement and invitation constraints include Gizmo',
    (select count(*)=2 and bool_and(convalidated and pg_get_constraintdef(oid) like '%tasks%')
      from pg_constraint where (conrelid='public.organization_enabled_modules'::regclass
        and conname='organization_enabled_modules_module_key_check')
      or (conrelid='public.organization_invitations'::regclass and conname='organization_invitations_modules_check'))
  union all select '05 JSON module-selection writes require moduleSetVersion',
    coalesce(bool_and(position('moduleSetVersion' in pg_get_functiondef(to_regprocedure(v.signature)))>0
      and position('ORG_MODULE_SELECTION_REFRESH_REQUIRED' in pg_get_functiondef(to_regprocedure(v.signature)))>0),false)
    from versioned v
  union all select '06 Legacy central module write fails closed',
    position('ORG_MODULE_SELECTION_REFRESH_REQUIRED' in
      pg_get_functiondef('public.platform_organization_modules_save(uuid,uuid,text[],text[])'::regprocedure))>0
  union all select '07 Versioned central module write requires its version argument',
    position('P_MODULE_SET_VERSION IS DISTINCT FROM 3' in
      upper(pg_get_functiondef('public.platform_organization_modules_save_v3(uuid,uuid,text[],text[],integer)'::regprocedure)))>0
  union all select '08 Gizmo has explicit managed opt-in',
    position('tasks_managed' in pg_get_functiondef('public.organization_apply_member_grants(uuid,uuid,uuid,text,boolean,text[])'::regprocedure))>0
  union all select '09 Existing invitation identity preservation remains installed',
    position('profiles.full_name' in pg_get_functiondef('public.organization_invitation_accept(uuid,text)'::regprocedure))>0
  union all select '10 Invitation and entitlement tables remain RLS protected',
    (select count(*)=2 and bool_and(relrowsecurity) from pg_class
      where oid in ('public.organization_enabled_modules'::regclass,'public.organization_invitations'::regclass))
  union all select '11 First OB activation retains its existing access review',
    position('organization_assert_ob_activation_reviewed' in
      pg_get_functiondef('public.platform_organization_modules_save_v3(uuid,uuid,text[],text[],integer)'::regprocedure))>0
)
select check_name,ok from checks order by check_name;
commit;
