-- Allow explicit company identity in a sender profile hosted by the project owner.
-- Applies to future selections. Installation neither rewrites documents nor changes project ownership.
begin;
set local lock_timeout='10s';

do $$ begin
  if to_regprocedure('public.organization_sender_profile_save(uuid,uuid,uuid,bigint,jsonb)') is null
    or to_regprocedure('public.select_action_case_project_sender(uuid,uuid,uuid,jsonb,text)') is null
    or to_regprocedure('public.select_action_case_contract_sender(uuid,uuid,uuid,jsonb,text)') is null
    or to_regprocedure('public.is_valid_swedish_organization_number(text)') is null then
    raise exception 'GIZMO_SENDER_COMPANY_PREREQUISITES_REQUIRED';
  end if;
end $$;

alter table public.organization_sender_profiles
  add column if not exists legal_name text,
  add column if not exists organization_number text;

do $$ begin
  if not exists(select 1 from pg_constraint where conrelid='public.organization_sender_profiles'::regclass
    and conname='organization_sender_profiles_company_identity_check') then
    alter table public.organization_sender_profiles add constraint organization_sender_profiles_company_identity_check check(
      (legal_name is null and organization_number is null)
      or (legal_name is not null and length(btrim(legal_name)) between 1 and 240 and legal_name !~ '[\x00-\x1F\x7F]'
        and organization_number is not null and public.is_valid_swedish_organization_number(organization_number))
    );
  end if;
end $$;

create or replace function public.organization_sender_profile_save(p_actor uuid,p_org uuid,p_id uuid,p_expected_version bigint,p_values jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='10s' as $$
declare current_profile public.organization_sender_profiles%rowtype; v_found boolean;
  v_name text; v_address text; v_postal text; v_city text; v_email text; v_phone text; v_site text; v_logo text; v_footer text; v_active boolean;
  v_values jsonb; v_current jsonb; v_action text; v_key text;
  v_legal_name text; v_organization_number text; v_set_identity boolean;
begin
  perform public.organization_sender_assert_admin(p_actor,p_org);
  if p_id is null or p_expected_version is null or p_expected_version<0 then raise exception 'ORG_INPUT_INVALID'; end if;
  perform public.organization_validate_values(p_values,array[
    'name','address','postalCode','city','email','phone','website','logoPath','reportFooterText','isActive','legalName','organizationNumber'
  ]);
  v_set_identity:=p_values ? 'legalName';
  if v_set_identity<>(p_values ? 'organizationNumber')
    or not p_values ?& array['name','address','postalCode','city','email','phone','website','logoPath','reportFooterText','isActive']
    or jsonb_typeof(p_values->'isActive') is distinct from 'boolean' then raise exception 'ORG_INPUT_INVALID'; end if;
  if v_set_identity and (p_values->'legalName' is distinct from 'null'::jsonb or p_values->'organizationNumber' is distinct from 'null'::jsonb) then
    if jsonb_typeof(p_values->'legalName') is distinct from 'string' or jsonb_typeof(p_values->'organizationNumber') is distinct from 'string'
      then raise exception 'ORG_INPUT_INVALID'; end if;
    v_legal_name:=public.organization_text_value(p_values,'legalName',240,true);
    v_organization_number:=btrim(p_values->>'organizationNumber');
    if v_organization_number !~ '^[0-9]{6}-?[0-9]{4}$' then raise exception 'ORG_INPUT_INVALID'; end if;
    v_organization_number:=replace(v_organization_number,'-','');
    v_organization_number:=substring(v_organization_number from 1 for 6)||'-'||substring(v_organization_number from 7 for 4);
    if not public.is_valid_swedish_organization_number(v_organization_number) then raise exception 'ORG_INPUT_INVALID'; end if;
  end if;
  -- Single-line fields cannot smuggle header controls or line breaks. Footer allows
  -- line breaks, but follows the shared bounded-text validator for other controls.
  foreach v_key in array array['name','address','postalCode','city','email','phone','website','logoPath','legalName','organizationNumber'] loop
    if p_values->>v_key ~ '[\x00-\x1F\x7F]' then raise exception 'ORG_INPUT_INVALID'; end if;
  end loop;
  if p_values->>'reportFooterText' ~ '[\x7F]' then raise exception 'ORG_INPUT_INVALID'; end if;
  v_name:=public.organization_text_value(p_values,'name',240,true);
  v_address:=public.organization_text_value(p_values,'address',300);
  v_postal:=public.organization_text_value(p_values,'postalCode',40);
  v_city:=public.organization_text_value(p_values,'city',160);
  v_email:=lower(public.organization_text_value(p_values,'email',320));
  v_phone:=public.organization_text_value(p_values,'phone',80);
  v_site:=public.organization_text_value(p_values,'website',500);
  v_logo:=public.organization_text_value(p_values,'logoPath',2048);
  v_footer:=public.organization_text_value(p_values,'reportFooterText',2000);
  v_active:=(p_values->>'isActive')::boolean;
  if v_email is not null and v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then raise exception 'ORG_INPUT_INVALID'; end if;
  if v_site is not null and (v_site !~* '^https?://[^/@[:space:]]+\.[^/@[:space:]]+([/:?#][^[:space:]]*)?$' or v_site ~ '[\\]') then raise exception 'ORG_INPUT_INVALID'; end if;
  if v_logo is not null and (v_logo !~ ('^organizations/'||p_org::text||'/logo-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg|webp)$')
      or not exists(select 1 from storage.objects where bucket_id='property-media' and name=v_logo)) then raise exception 'ORG_SENDER_MEDIA_INVALID'; end if;

  select * into current_profile from public.organization_sender_profiles where id=p_id for update;
  v_found:=found;
  -- Never disclose or claim a profile belonging to another organization.
  if v_found and current_profile.org_id<>p_org then raise exception 'ORG_CONFLICT'; end if;
  -- A version-matching legacy caller may update existing fields without clearing the identity.
  if v_found and not v_set_identity then
    v_legal_name:=current_profile.legal_name;
    v_organization_number:=current_profile.organization_number;
  end if;
  v_values:=jsonb_build_array(v_name,v_address,v_postal,v_city,v_email,v_phone,v_site,v_logo,v_footer,v_active,v_legal_name,v_organization_number);
  if v_found then
    v_current:=jsonb_build_array(current_profile.name,current_profile.address,current_profile.postal_code,current_profile.city,
      current_profile.email,current_profile.phone,current_profile.website,current_profile.logo_path,current_profile.report_footer_text,current_profile.is_active,
      current_profile.legal_name,current_profile.organization_number);
    -- Creation retry only. No historical payload can overwrite a later edit/archive.
    if p_expected_version=0 and current_profile.version=1 and v_values=v_current then return jsonb_build_object('saved',true); end if;
    if p_expected_version is distinct from current_profile.version then raise exception 'ORG_CONFLICT'; end if;
    if v_values=v_current then return jsonb_build_object('saved',true); end if;
  elsif p_expected_version<>0 or not v_active then raise exception 'ORG_CONFLICT';
  elsif (select count(*) from public.organization_sender_profiles where org_id=p_org)>=20 then raise exception 'ORG_SENDER_LIMIT';
  end if;
  if exists(select 1 from public.organization_sender_profiles where org_id=p_org and id<>p_id and lower(btrim(name))=lower(v_name)) then raise exception 'ORG_SENDER_NAME_EXISTS'; end if;
  if not v_found then
    insert into public.organization_sender_profiles(id,org_id,name,address,postal_code,city,email,phone,website,logo_path,
      report_footer_text,is_active,legal_name,organization_number,updated_by_profile_id)
      values(p_id,p_org,v_name,v_address,v_postal,v_city,v_email,v_phone,v_site,v_logo,v_footer,v_active,v_legal_name,v_organization_number,p_actor);
    v_action:='sender_profile_created';
  else
    update public.organization_sender_profiles set name=v_name,address=v_address,postal_code=v_postal,city=v_city,email=v_email,phone=v_phone,
      website=v_site,logo_path=v_logo,report_footer_text=v_footer,is_active=v_active,legal_name=v_legal_name,
      organization_number=v_organization_number,version=version+1,updated_at=now(),updated_by_profile_id=p_actor where id=p_id;
    v_action:=case when current_profile.is_active and not v_active then 'sender_profile_archived'
      when not current_profile.is_active and v_active then 'sender_profile_restored' else 'sender_profile_updated' end;
  end if;
  insert into public.organization_sender_profile_audit(org_id,actor_profile_id,sender_profile_id,action,version)
    values(p_org,p_actor,p_id,v_action,case when v_found then current_profile.version+1 else 1 end);
  return jsonb_build_object('saved',true);
end $$;

create or replace function public.select_action_case_project_sender(p_org_id uuid,p_case_id uuid,p_user_id uuid,p_data jsonb,p_logo_data_url text default null)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='10s' as $$
declare c public.action_cases%rowtype; d public.action_case_customer_contract_drafts%rowtype;
  o public.action_case_customer_offer_drafts%rowtype; sender public.organization_sender_profiles%rowtype;
  org public.organizations%rowtype; previous public.action_case_contract_sender_requests%rowtype;
  v_request uuid; profile_id uuid; requested_revision integer; profile_version bigint; legal_version bigint; frozen jsonb;
  resolved_legal_name text; resolved_organization_number text; expected_legal_version bigint; snapshot_legal_version bigint;
begin
  perform public.assert_contract_sender_actor(p_org_id,p_user_id);
  if jsonb_typeof(p_data) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_data))<>7
    or not p_data ?& array['requestId','revision','profileId','profileVersion','legalNameVersion','organizationNumber','confirmed']
    or p_data->'confirmed' is distinct from 'true'::jsonb
    or jsonb_typeof(p_data->'requestId') is distinct from 'string' or jsonb_typeof(p_data->'profileId') is distinct from 'string'
    or jsonb_typeof(p_data->'revision') is distinct from 'number' or p_data->>'revision' !~ '^(0|[1-9][0-9]*)$'
    or jsonb_typeof(p_data->'profileVersion') is distinct from 'number' or p_data->>'profileVersion' !~ '^[1-9][0-9]*$'
    or jsonb_typeof(p_data->'legalNameVersion') is distinct from 'number' or p_data->>'legalNameVersion' !~ '^(0|[1-9][0-9]*)$'
    or jsonb_typeof(p_data->'organizationNumber') is distinct from 'string' or p_data->>'organizationNumber' !~ '^[0-9]{6}-?[0-9]{4}$' then raise exception 'CUSTOMER_SENDER_INVALID'; end if;
  begin
    v_request:=(p_data->>'requestId')::uuid; profile_id:=(p_data->>'profileId')::uuid;
    requested_revision:=(p_data->>'revision')::integer; profile_version:=(p_data->>'profileVersion')::bigint; legal_version:=(p_data->>'legalNameVersion')::bigint;
  exception when invalid_text_representation or numeric_value_out_of_range then raise exception 'CUSTOMER_SENDER_INVALID'; end;
  select * into c from public.action_cases where id=p_case_id and org_id=p_org_id for update;
  if not found then raise exception 'CUSTOMER_OFFER_NOT_FOUND'; end if;
  select * into previous from public.action_case_contract_sender_requests where request_id=v_request;
  if found then
    if previous.action_case_id<>p_case_id or previous.org_id<>p_org_id or previous.actor_profile_id<>p_user_id or previous.request_values is distinct from p_data then raise exception 'CUSTOMER_SENDER_STALE'; end if;
    return jsonb_build_object('saved',true,'revision',previous.draft_revision);
  end if;
  if exists(select 1 from public.action_case_customer_offers where action_case_id=p_case_id and status='accepted') then raise exception 'CUSTOMER_OFFER_ACCEPTED'; end if;
  if exists(select 1 from public.action_case_contract_signing_documents where action_case_id=p_case_id and released_at is null)
    or exists(select 1 from public.action_case_contract_signing_delivery where action_case_id=p_case_id and signed_copy is not null and signed_copy<>'null'::jsonb)
    then raise exception 'CUSTOMER_OFFER_LOCKED'; end if;
  if exists(select 1 from public.action_case_customer_offers where action_case_id=p_case_id and status='published') then raise exception 'CUSTOMER_SENDER_WITHDRAW_FIRST'; end if;
  select * into d from public.action_case_customer_contract_drafts where action_case_id=p_case_id and org_id=p_org_id for update;
  if coalesce(d.revision,0)<>requested_revision then raise exception 'CUSTOMER_OFFER_STALE'; end if;
  select * into o from public.action_case_customer_offer_drafts where action_case_id=p_case_id and org_id=p_org_id for update;
  select * into org from public.organizations where id=p_org_id for share;
  select * into sender from public.organization_sender_profiles where id=profile_id and org_id=p_org_id for share;
  if not found or not sender.is_active then raise exception 'CUSTOMER_SENDER_PROFILE'; end if;
  if sender.legal_name is null then
    if org.legal_name is null or org.legal_name_version<1 or org.organization_number is null
      or not public.is_valid_swedish_organization_number(org.organization_number) then raise exception 'CUSTOMER_SENDER_IDENTITY_REQUIRED'; end if;
    resolved_legal_name:=org.legal_name;
    resolved_organization_number:=org.organization_number;
    expected_legal_version:=org.legal_name_version;
    snapshot_legal_version:=org.legal_name_version;
  else
    resolved_legal_name:=sender.legal_name;
    resolved_organization_number:=sender.organization_number;
    -- Explicit identity is versioned by the profile. A positive organization
    -- version from a legacy picker cannot confirm an identity it did not display.
    expected_legal_version:=0;
    snapshot_legal_version:=sender.version;
  end if;
  if sender.version<>profile_version or expected_legal_version<>legal_version
    or resolved_organization_number is distinct from p_data->>'organizationNumber' then raise exception 'CUSTOMER_SENDER_STALE'; end if;
  if sender.logo_path is null and p_logo_data_url is not null then raise exception 'CUSTOMER_SENDER_MEDIA'; end if;
  if sender.logo_path is not null and (p_logo_data_url is null or length(p_logo_data_url)>200000
    or p_logo_data_url !~ '^data:image/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$') then raise exception 'CUSTOMER_SENDER_MEDIA'; end if;
  frozen:=jsonb_build_object('version',1,'organizationId',p_org_id,'profileId',sender.id,'profileVersion',sender.version,
    'legalNameVersion',snapshot_legal_version,'legalName',resolved_legal_name,'organizationNumber',resolved_organization_number,
    'name',sender.name,'address',sender.address,'postalCode',sender.postal_code,'city',sender.city,'email',sender.email,'phone',sender.phone,
    'website',sender.website,'logoPath',sender.logo_path,'logoDataUrl',p_logo_data_url,'reportFooterText',sender.report_footer_text);
  insert into public.action_case_contract_senders(action_case_id,org_id,sender_profile_id,snapshot,selected_by)
    values(p_case_id,p_org_id,sender.id,frozen,p_user_id)
    on conflict(action_case_id) do update set sender_profile_id=excluded.sender_profile_id,snapshot=excluded.snapshot,selected_by=excluded.selected_by,selected_at=now();
  insert into public.action_case_customer_contract_drafts(action_case_id,org_id,revision,body,updated_by)
    values(p_case_id,p_org_id,1,public.project_sender_body(d.body,frozen,c.title,c.customer_name,c.customer_email,c.customer_phone),p_user_id)
    on conflict(action_case_id) do update set body=excluded.body,revision=action_case_customer_contract_drafts.revision+1,updated_by=p_user_id,updated_at=clock_timestamp();
  insert into public.action_case_customer_offer_drafts(action_case_id,org_id,revision,body,updated_by)
    values(p_case_id,p_org_id,1,public.project_sender_body(o.body,frozen,c.title,c.customer_name,c.customer_email,c.customer_phone),p_user_id)
    on conflict(action_case_id) do update set body=excluded.body,revision=action_case_customer_offer_drafts.revision+1,updated_by=p_user_id,updated_at=clock_timestamp();
  insert into public.action_case_contract_sender_requests(request_id,action_case_id,org_id,actor_profile_id,request_values,draft_revision)
    values(v_request,p_case_id,p_org_id,p_user_id,p_data,coalesce(d.revision,0)+1);
  insert into public.action_case_events(org_id,action_case_id,event_type,message,performed_by)
    values(p_org_id,p_case_id,'project_sender_selected','Avsändarprofil vald för projektets offert- och avtalsutkast',p_user_id);
  return jsonb_build_object('saved',true,'revision',coalesce(d.revision,0)+1);
end $$;

create or replace function public.select_action_case_contract_sender(p_org_id uuid,p_case_id uuid,p_user_id uuid,p_data jsonb,p_logo_data_url text default null)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='10s' as $$
declare d public.action_case_customer_contract_drafts%rowtype; sender public.organization_sender_profiles%rowtype;
  org public.organizations%rowtype; previous public.action_case_contract_sender_requests%rowtype;
  v_request_id uuid; profile_id uuid; requested_revision integer; profile_version bigint; legal_version bigint;
  frozen jsonb; next_body jsonb; buyers text;
begin
  perform public.assert_contract_sender_actor(p_org_id,p_user_id);
  if jsonb_typeof(p_data) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_data))<>7
    or not p_data ?& array['requestId','revision','profileId','profileVersion','legalNameVersion','organizationNumber','confirmed']
    or p_data->'confirmed' is distinct from 'true'::jsonb then raise exception 'CUSTOMER_SENDER_INVALID'; end if;
  if jsonb_typeof(p_data->'requestId') is distinct from 'string' or jsonb_typeof(p_data->'profileId') is distinct from 'string'
    or jsonb_typeof(p_data->'revision') is distinct from 'number' or jsonb_typeof(p_data->'profileVersion') is distinct from 'number'
    or jsonb_typeof(p_data->'legalNameVersion') is distinct from 'number'
    or p_data->>'revision' !~ '^[1-9][0-9]*$' or p_data->>'profileVersion' !~ '^[1-9][0-9]*$'
    or p_data->>'legalNameVersion' !~ '^[1-9][0-9]*$'
    or jsonb_typeof(p_data->'organizationNumber') is distinct from 'string' or p_data->>'organizationNumber' !~ '^[0-9]{6}-?[0-9]{4}$' then raise exception 'CUSTOMER_SENDER_INVALID'; end if;
  begin
    v_request_id:=(p_data->>'requestId')::uuid; profile_id:=(p_data->>'profileId')::uuid;
    requested_revision:=(p_data->>'revision')::integer; profile_version:=(p_data->>'profileVersion')::bigint; legal_version:=(p_data->>'legalNameVersion')::bigint;
  exception when invalid_text_representation or numeric_value_out_of_range then raise exception 'CUSTOMER_SENDER_INVALID'; end;
  perform 1 from public.action_cases where id=p_case_id and org_id=p_org_id for update;
  if not found then raise exception 'CUSTOMER_OFFER_NOT_FOUND'; end if;
  select * into previous from public.action_case_contract_sender_requests where request_id=v_request_id;
  if found then
    if previous.action_case_id<>p_case_id or previous.org_id<>p_org_id or previous.actor_profile_id<>p_user_id or previous.request_values is distinct from p_data then raise exception 'CUSTOMER_SENDER_STALE'; end if;
    return jsonb_build_object('saved',true,'revision',previous.draft_revision);
  end if;
  if exists(select 1 from public.action_case_customer_offers where action_case_id=p_case_id and status='accepted') then raise exception 'CUSTOMER_OFFER_ACCEPTED'; end if;
  if exists(select 1 from public.action_case_customer_offers where action_case_id=p_case_id and status='published') then raise exception 'CUSTOMER_SENDER_WITHDRAW_FIRST'; end if;
  if exists(select 1 from public.action_case_contract_signing_documents where action_case_id=p_case_id and released_at is null) then raise exception 'CUSTOMER_OFFER_LOCKED'; end if;
  select * into d from public.action_case_customer_contract_drafts where action_case_id=p_case_id and org_id=p_org_id for update;
  if not found or d.revision<>requested_revision then raise exception 'CUSTOMER_OFFER_STALE'; end if;
  if jsonb_typeof(d.body->'contractParties') is distinct from 'object' or jsonb_typeof(d.body#>'{contractParties,contractor}') is distinct from 'object' then raise exception 'CUSTOMER_SENDER_INVALID'; end if;
  select * into org from public.organizations where id=p_org_id for share;
  if org.legal_name is null or org.organization_number is null or not public.is_valid_swedish_organization_number(org.organization_number) then raise exception 'CUSTOMER_SENDER_IDENTITY_REQUIRED'; end if;
  select * into sender from public.organization_sender_profiles where id=profile_id and org_id=p_org_id for share;
  if not found or not sender.is_active then raise exception 'CUSTOMER_SENDER_PROFILE'; end if;
  -- The old contract-only picker cannot confirm an explicit company identity.
  if sender.legal_name is not null then raise exception 'CUSTOMER_SENDER_STALE'; end if;
  if sender.version<>profile_version or org.legal_name_version<>legal_version or org.organization_number is distinct from p_data->>'organizationNumber' then raise exception 'CUSTOMER_SENDER_STALE'; end if;
  if sender.logo_path is null and p_logo_data_url is not null then raise exception 'CUSTOMER_SENDER_MEDIA'; end if;
  if sender.logo_path is not null and (p_logo_data_url is null or length(p_logo_data_url)>200000
    or p_logo_data_url !~ '^data:image/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$') then raise exception 'CUSTOMER_SENDER_MEDIA'; end if;
  frozen:=jsonb_build_object('version',1,'organizationId',p_org_id,'profileId',sender.id,'profileVersion',sender.version,
    'legalNameVersion',org.legal_name_version,'legalName',org.legal_name,'organizationNumber',org.organization_number,
    'name',sender.name,'address',sender.address,'postalCode',sender.postal_code,'city',sender.city,'email',sender.email,'phone',sender.phone,
    'website',sender.website,'logoPath',sender.logo_path,'logoDataUrl',p_logo_data_url,'reportFooterText',sender.report_footer_text);
  next_body:=jsonb_set(d.body,'{senderProfile}',frozen);
  next_body:=jsonb_set(next_body,'{contractParties,contractor}',(d.body#>'{contractParties,contractor}')||public.contract_sender_protected_fields(frozen));
  -- Match normalizeCustomerOffer/contractPartiesSummary byte-for-byte. Otherwise
  -- a later PDF/publication would normalize a different snapshot than raw SQL.
  if jsonb_typeof(next_body->'contractDetails')='object' then
    select coalesce(string_agg(btrim(buyer->>'name'),', ' order by ordinal) filter(where coalesce(btrim(buyer->>'name'),'')<>''),'') into buyers
      from jsonb_array_elements(next_body#>'{contractParties,customers}') with ordinality as customer(buyer,ordinal);
    next_body:=jsonb_set(next_body,'{contractDetails,fields,parties}',jsonb_build_object('status','specified','text','Beställare: '||buyers||'. Entreprenör: '||sender.name||'.'));
  end if;
  insert into public.action_case_contract_senders(action_case_id,org_id,sender_profile_id,snapshot,selected_by)
    values(p_case_id,p_org_id,sender.id,frozen,p_user_id)
    on conflict(action_case_id) do update set sender_profile_id=excluded.sender_profile_id,snapshot=excluded.snapshot,selected_by=excluded.selected_by,selected_at=now();
  update public.action_case_customer_contract_drafts set body=next_body,revision=revision+1,updated_by=p_user_id,updated_at=clock_timestamp()
    where action_case_id=p_case_id and org_id=p_org_id;
  insert into public.action_case_contract_sender_requests(request_id,action_case_id,org_id,actor_profile_id,request_values,draft_revision)
    values(v_request_id,p_case_id,p_org_id,p_user_id,p_data,d.revision+1);
  insert into public.action_case_events(org_id,action_case_id,event_type,message,performed_by)
    values(p_org_id,p_case_id,'contract_sender_selected','Avsändarprofil vald för avtalsutkastet',p_user_id);
  return jsonb_build_object('saved',true,'revision',d.revision+1);
end $$;

revoke all on function
  public.organization_sender_profile_save(uuid,uuid,uuid,bigint,jsonb),
  public.select_action_case_project_sender(uuid,uuid,uuid,jsonb,text),
  public.select_action_case_contract_sender(uuid,uuid,uuid,jsonb,text)
  from public,anon,authenticated;
grant execute on function
  public.organization_sender_profile_save(uuid,uuid,uuid,bigint,jsonb),
  public.select_action_case_project_sender(uuid,uuid,uuid,jsonb,text),
  public.select_action_case_contract_sender(uuid,uuid,uuid,jsonb,text)
  to service_role;

do $$ declare routine regprocedure;
begin
  foreach routine in array array[
    'public.organization_sender_profile_save(uuid,uuid,uuid,bigint,jsonb)'::regprocedure,
    'public.select_action_case_project_sender(uuid,uuid,uuid,jsonb,text)'::regprocedure,
    'public.select_action_case_contract_sender(uuid,uuid,uuid,jsonb,text)'::regprocedure
  ] loop
    if has_function_privilege('anon',routine,'EXECUTE')
      or has_function_privilege('authenticated',routine,'EXECUTE')
      or not has_function_privilege('service_role',routine,'EXECUTE') then raise exception 'ORG_SENDER_ACL_INVALID'; end if;
  end loop;
end $$;

notify pgrst,'reload schema';
commit;
