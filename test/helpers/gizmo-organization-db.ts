// @ts-expect-error Node strip-types requires the TypeScript extension.
import { platformOrganizationDb, sql } from './platform-organization-db.ts'

/** Existing production boundaries, then the additive Gizmo migration under test. */
export async function gizmoOrganizationDb() {
  const db = await platformOrganizationDb()
  try {
    await db.exec(sql('2026-10-02_01_platform_organization_administration.sql'))
    const runtime = sql('2026-10-02_05_ob_organization_runtime.sql')
    await db.exec(runtime.slice(runtime.indexOf('create or replace function public.ob_actor_has_organization_access('),
      runtime.indexOf('create or replace function public.ob_assert_organization_inspection(')))
    await db.exec(sql('2026-10-08_03_ob_organization_invitations.sql'))
    await db.exec(sql('2026-10-14_01_organization_invitation_profile_identity.sql'))
    await db.exec(`insert into platform_modules(product_id,key,label)
      select id,'tasks','Gizmo' from platform_products where key='dashboard' on conflict(product_id,key) do nothing;
      alter table auth.users add column raw_user_meta_data jsonb not null default '{}'::jsonb;
      create table task_recipient_identities(id uuid primary key,auth_user_id uuid,email text);
      create table task_recipient_portal_grants(id uuid primary key,recipient_identity_id uuid,task_id uuid);`)
    return db
  } catch (error) {
    await db.close()
    throw error
  }
}
