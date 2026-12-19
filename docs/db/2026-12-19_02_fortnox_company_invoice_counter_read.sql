-- Match the existing column-level access to last_completed_at, not the in-progress sweep.
grant select (last_new_count) on public.gizmo_fortnox_company_invoice_sync to service_role;
