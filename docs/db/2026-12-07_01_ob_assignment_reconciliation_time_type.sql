-- OB reconciliation: assignments.preferred_time is time, inspections.inspection_time is text.
-- Repair only that expression in the installed function, preserving all newer guards and ACLs.
-- Installation does not update inspection data, approvals, report snapshots or archived PDFs.
begin;
set local lock_timeout = '5s';

do $$
declare
  target regprocedure := to_regprocedure('public.ob_reconcile_assignment_workflow(uuid,uuid,uuid,text,text,text[])');
  source text;
  definition text;
  old_expression constant text := 'inspection_time = case when ''preferred_time'' = any(selected_fields) then a.preferred_time else i.inspection_time end';
  fixed_expression constant text := 'inspection_time = case when ''preferred_time'' = any(selected_fields) then a.preferred_time::text else i.inspection_time end';
begin
  if target is null then raise exception 'OB_RECONCILIATION_PREREQUISITE_REQUIRED'; end if;
  if not exists (select 1 from pg_attribute where attrelid = 'public.inspections'::regclass
    and attname = 'inspection_time' and atttypid = 'text'::regtype and not attisdropped)
    or not exists (select 1 from pg_attribute where attrelid = 'public.assignments'::regclass
      and attname = 'preferred_time' and atttypid = 'time'::regtype and not attisdropped) then
    raise exception 'OB_RECONCILIATION_TIME_SCHEMA_REVIEW_REQUIRED';
  end if;
  select p.prosrc, pg_get_functiondef(p.oid) into source, definition from pg_proc p where p.oid = target;
  if position(fixed_expression in source) > 0 and position(old_expression in source) = 0 then return; end if;
  if (length(source) - length(replace(source, old_expression, ''))) / length(old_expression) <> 1
    or position(fixed_expression in source) > 0 then
    raise exception 'OB_RECONCILIATION_TIME_FUNCTION_REVIEW_REQUIRED';
  end if;
  execute replace(definition, source, replace(source, old_expression, fixed_expression));
end $$;

commit;
