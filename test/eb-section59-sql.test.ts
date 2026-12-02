import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'

const sql = readFileSync(new URL('../docs/db/2026-12-02_01_eb_section_59_inspection.sql', import.meta.url), 'utf8')

test('§ 59 migration accepts the new type and all existing types without rewriting history, and can run twice', async () => {
  const db = new PGlite()
  try {
    await db.exec(`create table public.eb_inspection_details (
      inspection_id text primary key, inspection_variant text not null,
      report_text text, approval_status text,
      constraint eb_inspection_details_variant_check check (inspection_variant in ('SLB','FB','EB','GB','KSB','SAB'))
    );
    create table public.settings_eb_inspection_types (
      key text primary key, label text not null, description text, sort_order integer,
      is_active boolean not null, is_default boolean not null
    );
    insert into public.eb_inspection_details values
      ('old-slb','SLB','Fryst slutbesiktning','approved'),
      ('old-gb','GB','Fryst garantibesiktning',null);
    insert into public.settings_eb_inspection_types values
      ('GB','Garantibesiktning','Behåll befintlig konfiguration',400,true,false);`)
    const history = (await db.query('select * from eb_inspection_details order by inspection_id')).rows
    await db.exec(sql)
    await db.exec(sql)
    assert.deepEqual((await db.query('select * from eb_inspection_details order by inspection_id')).rows, history)
    for (const variant of ['SLB', 'FB', 'EB', 'GB', 'P59', 'KSB', 'SAB']) {
      await db.query('insert into eb_inspection_details (inspection_id,inspection_variant) values ($1,$2)', [`new-${variant}`, variant])
    }
    await assert.rejects(db.exec(`insert into eb_inspection_details values ('invalid','GB59',null,null)`), /check constraint/)
    const added = (await db.query<{ label: string; is_active: boolean; is_default: boolean }>(
      `select label,is_active,is_default from settings_eb_inspection_types where key='P59'`)).rows[0]
    assert.deepEqual(added, { label: 'Tvåårsbesiktning (§ 59)', is_active: true, is_default: false })
    const gb = (await db.query<{ label: string; description: string }>(
      `select label,description from settings_eb_inspection_types where key='GB'`)).rows[0]
    assert.deepEqual(gb, { label: 'Garantibesiktning', description: 'Behåll befintlig konfiguration' })
    await db.exec(`update settings_eb_inspection_types set is_active=false,is_default=true where key='P59'`)
    await db.exec(sql)
    assert.deepEqual((await db.query(`select is_active,is_default from settings_eb_inspection_types where key='P59'`)).rows[0],
      { is_active: false, is_default: true }, 'Reapplying the seed does not silently undo an administrator choice')
  } finally { await db.close() }
})
