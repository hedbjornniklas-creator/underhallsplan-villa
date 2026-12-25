-- Explicit Other allocation, separate from a missing target. No backfill.
-- The old validator understands only itemId. Validate the marker in the outer
-- writer, which also protects snapshots and retains the complete allocation.
begin;
do $$
declare
  definition text := pg_get_functiondef('public.write_supplier_invoice(uuid,uuid,uuid,integer,jsonb)'::regprocedure);
  old_strip text := $s$rows:=rows||jsonb_build_array(a-array['id','changeId','customerBilling']);$s$;
  new_strip text := $s$if a?'otherTarget' and (
      a->'otherTarget' is distinct from 'true'::jsonb or a->>'id' is null
      or a->>'itemId' is not null or a->>'changeId' is not null
      or a#>'{customerBilling,version}' is distinct from '2'::jsonb
    ) then raise exception 'INVOICE_ALLOCATION_INVALID'; end if;
    rows:=rows||jsonb_build_array(a-array['id','changeId','customerBilling','otherTarget']);$s$;
begin
  if position(new_strip in definition) = 0 then
    if position(old_strip in definition) = 0 then raise exception 'SUPPLIER_OTHER_WRITER_UNEXPECTED'; end if;
    execute replace(definition,old_strip,new_strip);
  end if;
end $$;
commit;
