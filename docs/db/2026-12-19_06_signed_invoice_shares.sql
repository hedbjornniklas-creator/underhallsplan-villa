-- Signed project shares at the API boundary, document-relative amounts in the existing ledger.
-- No rewrites of original invoices, inbox snapshots, billing claims or history.
begin;
create or replace function public.assert_fortnox_project_edit(
  p_org uuid, p_actor uuid, p_invoice uuid, p_old jsonb, p_new jsonb
) returns void language plpgsql set search_path='' as $$
declare
  diff record;
  changed int := 0;
begin
  if not exists(select from public.org_members where org_id=p_org and profile_id=p_actor and is_active and role='admin')
    or not exists(select from public.fortnox_supplier_invoice_inbox i
      join public.fortnox_invoice_archive a on a.inbox_id=i.id
      where i.org_id=p_org and i.supplier_invoice_id=p_invoice and i.status='project'
        and i.import_detail ? 'givenNumber' and i.import_detail->>'cancelled'='false'
        and i.import_detail->>'booked'='true' and i.reason is null)
    or (p_old-array['allocations','approvalStatus']) is distinct from (p_new-array['allocations','approvalStatus'])
    or p_old->>'approvalStatus' not in ('registered','approved') or p_new->>'approvalStatus' not in ('registered','approved')
    then raise exception 'INVOICE_EXTERNAL_READ_ONLY'; end if;
  -- Review is invoice-wide. A change to a project's lines must not change any project share.
  for diff in
    with old_rows as (
      select (r->>'caseId')::uuid cid, sum((r->>'amountOre')::numeric) amount, jsonb_agg(r order by r->>'id') detail
      from jsonb_array_elements(p_old->'allocations') r group by 1
    ), new_rows as (
      select (r->>'caseId')::uuid cid, sum((r->>'amountOre')::numeric) amount, jsonb_agg(r order by r->>'id') detail
      from jsonb_array_elements(p_new->'allocations') r group by 1
    )
    select cid,o.amount old_amount,n.amount new_amount,n.detail is distinct from o.detail modified
    from old_rows o full join new_rows n using(cid)
  loop
    if diff.old_amount is null or diff.new_amount is distinct from diff.old_amount then
      raise exception 'INVOICE_ALLOCATION_INVALID'; end if;
    if diff.modified then changed:=changed+1; end if;
    if diff.modified or p_old->'approvalStatus' is distinct from p_new->'approvalStatus' then
      perform 1 from public.action_cases where id=diff.cid and org_id=p_org and status not in ('completed','cancelled') for share;
      if not found then raise exception 'FORTNOX_PROJECT_UNAVAILABLE'; end if;
    end if;
  end loop;
  if changed>1 or jsonb_array_length(p_new->'allocations')=0
    or exists(select from jsonb_array_elements(p_new->'allocations') r where not (r ? 'id')) then
    raise exception 'INVOICE_ALLOCATION_INVALID'; end if;
end $$;
revoke all on function public.assert_fortnox_project_edit(uuid,uuid,uuid,jsonb,jsonb) from public,anon,authenticated,service_role;

-- Apply only to known function versions. Abort the entire migration on schema drift.
create or replace function pg_temp.signed_share_patch(fn regprocedure, old_text text, new_text text)
returns void language plpgsql as $$
declare definition text:=replace(pg_get_functiondef(fn),chr(13),'');
begin
  old_text:=replace(old_text,chr(13),'');
  new_text:=replace(new_text,chr(13),'');
  if position(new_text in definition)>0 then return; end if;
  if position(old_text in definition)=0 or array_length(string_to_array(definition,old_text),1)<>2 then
    raise exception 'Unexpected invoice schema: %, %',fn,old_text;
  end if;
  execute replace(definition,old_text,new_text);
end $$;

do $$
declare
  split regprocedure := 'public.fortnox_review_distribution(uuid,uuid,jsonb)';
  route regprocedure := 'public.move_fortnox_supplier_invoice(uuid,uuid,text,bigint,uuid,integer,uuid,jsonb,text)';
  assign regprocedure := 'public.assign_reviewed_fortnox_invoice(uuid,uuid,text,bigint,uuid,integer,uuid,jsonb,text,jsonb)';
  writer regprocedure := 'public.write_supplier_invoice(uuid,uuid,uuid,integer,jsonb)';
  base regprocedure := 'public.write_supplier_invoice_v1(uuid,uuid,uuid,integer,jsonb)';
  exclusions regprocedure := 'public.assert_supplier_project_exclusions(uuid,jsonb,jsonb)';
begin
  perform pg_temp.signed_share_patch('public.save_fortnox_review_draft(uuid,uuid,text,bigint,uuid,integer,jsonb)',
    '^[0-9.,[:space:]]{0,24}$','^[+0-9.,[:space:]−-]{0,24}$');
  perform pg_temp.signed_share_patch(split,'^[1-9][0-9]{0,10}$','^-?[1-9][0-9]{0,10}$');
  perform pg_temp.signed_share_patch(split,$a$amount := (part->>'amountOre')::bigint;$a$,
    $a$amount := (part->>'amountOre')::bigint * (case when p_body->>'documentKind'='credit' then -1 else 1 end);$a$);
  perform pg_temp.signed_share_patch(split,'if outside > 0 then','if outside != 0 then');
  perform pg_temp.signed_share_patch('public.write_reviewed_fortnox_supplier_invoice(uuid,uuid,text,text,uuid,jsonb)',
    $a$p_body->>'documentKind' is distinct from 'invoice'$a$,$a$coalesce(p_body->>'documentKind','') not in ('invoice','credit')$a$);
  perform pg_temp.signed_share_patch(assign,
    $a$reviewed#>'{snapshot,vatAmountOre}' is distinct from p_body->'vatAmountOre'$a$,
    $a$abs((reviewed#>>'{snapshot,vatAmountOre}')::numeric) is distinct from (p_body->>'vatAmountOre')::numeric$a$);
  perform pg_temp.signed_share_patch(route,
    $a$inbox.import_detail->'vatAmountOre' is distinct from p_body->'vatAmountOre'$a$,
    $a$abs((inbox.import_detail->>'vatAmountOre')::numeric) is distinct from (p_body->>'vatAmountOre')::numeric
         or (inbox.import_detail->>'totalAmountOre')::numeric is distinct from (inbox.snapshot->>'totalAmountOre')::numeric
         or ((inbox.import_detail->>'totalAmountOre')::numeric>0 and (inbox.import_detail->>'vatAmountOre')::numeric<0)$a$);
  perform pg_temp.signed_share_patch(route,
    $a$inbox.import_detail->'credit' is distinct from 'false'::jsonb$a$,
    $a$(inbox.import_detail->>'credit' is not null and inbox.import_detail->'credit' is distinct from to_jsonb(p_body->>'documentKind'='credit'))$a$);
  perform pg_temp.signed_share_patch(route,
    $a$then (inbox.snapshot->>'totalAmountOre')::numeric is distinct from
               (p_body->>'netAmountOre')::numeric + (p_body->>'vatAmountOre')::numeric$a$,
    $a$then (p_body->>'documentKind'='credit' and inbox.import_detail is null)
               or ((inbox.snapshot->>'totalAmountOre')::numeric<0) is distinct from (p_body->>'documentKind'='credit')
               or (inbox.snapshot->>'totalAmountOre')::numeric=0
               or (inbox.snapshot->>'totalAmountOre')::numeric is distinct from
               (case when p_body->>'documentKind'='credit' then -1 else 1 end) *
               ((p_body->>'netAmountOre')::numeric + (p_body->>'vatAmountOre')::numeric)$a$);

  perform pg_temp.signed_share_patch(exclusions,$a$(e->>'amountOre')!~'^\d+$'$a$,$a$(e->>'amountOre')!~'^-?\d+$'$a$);
  perform pg_temp.signed_share_patch(exclusions,$a$(e->>'amountOre')::numeric not between$a$,$a$abs((e->>'amountOre')::numeric) not between$a$);
  perform pg_temp.signed_share_patch(exclusions,$a$if not p_body?'projectExclusions' then return; end if;$a$,
    $a$-- Validate signed allocations even without an excluded amount.$a$);
  perform pg_temp.signed_share_patch(exclusions,$a$if jsonb_typeof(p_body->'projectExclusions')$a$,
    $a$if p_body?'projectExclusions' and jsonb_typeof(p_body->'projectExclusions')$a$);
  perform pg_temp.signed_share_patch(exclusions,$a$if total+allocated>(p_body->>'netAmountOre')::numeric then$a$,
    $a$if total+allocated>(p_body->>'netAmountOre')::numeric or
      (total+allocated<>(p_body->>'netAmountOre')::numeric and exists(
        select from jsonb_array_elements((p_body->'allocations') || coalesce(p_body->'projectExclusions','[]')) x
        where (x->>'amountOre')::numeric<0)) then$a$);

  -- The outer writer checks the complete body, including excluded amounts and protected billing sources.
  perform pg_temp.signed_share_patch(writer,'perform public.assert_supplier_project_exclusions(p_org_id,p_body,previous.body);',
    $a$if previous.source='fortnox' then
    perform public.assert_fortnox_project_edit(p_org_id,p_user_id,p_invoice_id,previous.body,p_body);
  end if;
  perform public.assert_supplier_project_exclusions(p_org_id,p_body,previous.body);$a$);
  perform pg_temp.signed_share_patch(base,$a$(allocation->>'amountOre') !~ '^\d+$'$a$,$a$(allocation->>'amountOre') !~ '^-?\d+$'$a$);
  perform pg_temp.signed_share_patch(base,$a$(allocation->>'amountOre')::bigint not between 1 and net_amount$a$,
    $a$abs((allocation->>'amountOre')::numeric) not between 1 and 99999999999$a$);
  -- The stripped v1 body omits exclusions; a negative exclusion can make the allocation sum exceed net.
  -- Authorization and full reconciliation are mandatory in the sole callable outer writer.
  if has_function_privilege('service_role',base,'execute') or has_function_privilege('authenticated',base,'execute')
    or has_function_privilege('anon',base,'execute') then raise exception 'Unexpected invoice writer privileges'; end if;
  perform pg_temp.signed_share_patch(base,'if allocated_amount > net_amount then raise exception ''INVOICE_ALLOCATION_INVALID''; end if;',
    '-- Full balance including signed exclusions checked by assert_supplier_project_exclusions.');
  perform pg_temp.signed_share_patch(base,$a$if current_row.source <> 'manual' then$a$,
    $a$if current_row.source not in ('manual','fortnox') then$a$);
  perform pg_temp.signed_share_patch('public.project_supplier_invoice_context(uuid,uuid,uuid)',
    $a$'userId',p_actor$a$,
    $a$'userId',p_actor,'invoiceImports',coalesce((
      select jsonb_object_agg(i.id::text, jsonb_build_object('id',fi.id,'givenNumber',fi.given_number,
        'grossOre',(fi.import_detail->>'totalAmountOre')::bigint,'original',fa.completed_at is not null))
      from public.supplier_invoices i
        join public.fortnox_supplier_invoice_inbox fi on fi.supplier_invoice_id=i.id and fi.org_id=i.org_id
        join public.fortnox_invoice_archive fa on fa.inbox_id=fi.id
      where i.org_id=p_org and i.source='fortnox' and fi.status='project' and fi.reason is null
        and fi.import_detail ? 'givenNumber' and fi.import_detail->>'cancelled'='false' and fi.import_detail->>'booked'='true'
        and exists(select from public.org_members where org_id=p_org and profile_id=p_actor and is_active and role='admin')
        and exists(select from jsonb_array_elements(i.body->'allocations') a where a->>'caseId'=p_case::text)
    ),'{}'::jsonb)$a$);
  perform pg_temp.signed_share_patch('public.project_billing_source_context(uuid,uuid,uuid)',
    $a$'hasOriginal',exists(select 1 from public.supplier_invoice_attachments a where a.org_id=p_org and a.invoice_id=i.id)$a$,
    $a$'hasOriginal',exists(select 1 from public.supplier_invoice_attachments a where a.org_id=p_org and a.invoice_id=i.id)
      or exists(select from public.fortnox_supplier_invoice_inbox fi join public.fortnox_invoice_archive fa on fa.inbox_id=fi.id
        where fi.org_id=p_org and fi.supplier_invoice_id=i.id and fa.completed_at is not null)$a$);
end $$;
notify pgrst,'reload schema';
commit;
