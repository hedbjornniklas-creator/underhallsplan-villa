-- Separate statutory section 59 inspections from contractual guarantees (GB).
-- No existing inspection, decision, report or letter designation is rewritten.
begin;

set local lock_timeout = '5s';

alter table public.eb_inspection_details
  drop constraint if exists eb_inspection_details_variant_check;
alter table public.eb_inspection_details
  add constraint eb_inspection_details_variant_check
  check (inspection_variant in ('SLB', 'FB', 'EB', 'GB', 'P59', 'KSB', 'SAB'));

insert into public.settings_eb_inspection_types
  (key, label, description, sort_order, is_active, is_default)
values (
  'P59',
  'Tvåårsbesiktning (§ 59)',
  'Besiktning av fel som framträtt enligt 59 § konsumenttjänstlagen vid småhusentreprenad. Separat från garantibesiktning och efterbesiktning.',
  450,
  true,
  false
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  sort_order = excluded.sort_order;

commit;
