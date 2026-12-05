-- READ ONLY. Run before 2026-12-04_01_gizmo_organization_invitations.sql.
-- Installing the migration must not enable Gizmo, grant access or send mail.
-- A missing organization marker means Gizmo is not yet managed here. Existing
-- grants stay untouched until an administrator explicitly adopts this module.
begin read only;

select 'Organization administration' as check_name,
  to_regprocedure('public.organization_invitation_create(uuid,uuid,jsonb)') is not null as ok
union all select 'Central organization administration',
  to_regprocedure('public.platform_organization_member_save(uuid,uuid,uuid,jsonb,jsonb)') is not null
union all select 'OB managed activation guard',
  to_regprocedure('public.organization_assert_ob_activation_reviewed(uuid)') is not null
union all select 'Gizmo catalog entry exists',
  exists(select 1 from public.platform_modules m join public.platform_products p on p.id=m.product_id
    where p.key='dashboard' and m.key='tasks')
union all select 'Invitation profile identity fix remains installed',
  position('profiles.full_name' in pg_get_functiondef('public.organization_invitation_accept(uuid,text)'::regprocedure))>0
union all select 'Current entitlement values are supported',
  not exists(select 1 from public.organization_enabled_modules
    where module_key not in ('inspections','technical_investigations','tasks'))
union all select 'Current invitation values are supported',
  not exists(select 1 from public.organization_invitations where
    not modules<@array['inspections','technical_investigations','tasks']::text[]
    or array_position(modules,null) is not null or cardinality(modules)>3);

-- Informational only: enabled is not inferred from existing personal grants.
-- For an invitation, tasks must be explicitly enabled for THIS organization.
-- A central administrator enables it; organization admins can then select it
-- for a member/invitation. A Gizmo-only ordinary member gets no admin/OB/TU grant.
select o.id as organization_id,o.name as organization_name,
  e.module_key is not null as gizmo_managed,
  coalesce(e.is_active,false) as gizmo_enabled_for_invitations,
  (select count(*) from public.platform_access_assignments a
    join public.platform_products p on p.id=a.product_id and p.key='dashboard'
    join public.platform_modules m on m.id=a.module_id and m.key='tasks'
    where a.scope_type='organization' and a.scope_id=o.id::text and a.is_active
      and (a.expires_at is null or a.expires_at>now())) as active_exact_org_gizmo_grants
from public.organizations o
left join public.organization_enabled_modules e on e.org_id=o.id and e.module_key='tasks'
order by o.name,o.id;

commit;
