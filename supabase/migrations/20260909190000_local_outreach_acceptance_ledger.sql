-- Phase 1: durable, operator-only local acceptance ledger.
-- No runtime role can configure, create, reserve, or settle this boundary.
-- A later reviewed migration must add a narrowly composed worker grant before
-- any provider adapter can consume it.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260909190000','20260908022000',null);

create table app.local_outreach_acceptance_database_identity(
  singleton boolean primary key default true check(singleton),
  database_identity text not null unique check(database_identity ~ '^sha256:[0-9a-f]{64}$'),
  configured_at timestamptz not null default pg_catalog.transaction_timestamp()
);

create table app.local_outreach_acceptance_runs(
  id uuid primary key,
  database_identity text not null references app.local_outreach_acceptance_database_identity(database_identity) on delete restrict,
  actor_member_id uuid not null references app.members(id) on delete restrict,
  company_id uuid not null references app.companies(id) on delete restrict,
  role_id uuid not null references app.roles(id) on delete restrict,
  campaign_id uuid not null references app.campaigns(id) on delete restrict,
  campaign_version_id uuid references app.campaign_versions(id) on delete restrict,
  campaign_mutation_bounds jsonb,
  sending_inbox_id uuid references app.sending_inboxes(id) on delete restrict,
  permit_schema_version integer not null default 1 check(permit_schema_version=1),
  permit_audience text not null default 'provena-live-local-outreach' check(permit_audience='provena-live-local-outreach'),
  phase text not null check(phase in('sending_setup','contact_enrichment','outreach_execution')),
  sending_plan_digest text check(sending_plan_digest ~ '^sha256:[0-9a-f]{64}$'),
  capabilities text[] not null check(
    pg_catalog.cardinality(capabilities) between 1 and 5
    and capabilities <@ array['campaign_mutation','contact_enrichment','email_send','instantly_order','recipient_release']::text[]
  ),
  max_orders integer not null check(max_orders between 0 and 1),
  max_contact_enrichment_calls integer not null check(max_contact_enrichment_calls between 0 and 3),
  max_contact_enrichment_credited_liability bigint not null check(max_contact_enrichment_credited_liability between 0 and 6),
  max_campaign_mutations integer not null check(max_campaign_mutations between 0 and 5),
  max_recipients integer not null check(max_recipients between 0 and 3),
  max_sends integer not null check(max_sends between 0 and 9),
  reserved_orders integer not null default 0,
  reserved_contact_enrichment_calls integer not null default 0,
  reserved_contact_enrichment_credited_liability bigint not null default 0,
  reserved_campaign_mutations integer not null default 0,
  reserved_recipients integer not null default 0,
  reserved_sends integer not null default 0,
  request_hash text not null check(request_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'active' check(status in('active','halted')),
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  halted_at timestamptz,
  halt_code text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint local_outreach_acceptance_runs_capability_bounds_check check(
    ('instantly_order'=any(capabilities))=(max_orders>0)
    and ('contact_enrichment'=any(capabilities))=(max_contact_enrichment_calls>0)
    and ('contact_enrichment'=any(capabilities))=(max_contact_enrichment_credited_liability>0)
    and max_contact_enrichment_credited_liability>=max_contact_enrichment_calls
    and ('campaign_mutation'=any(capabilities))=(max_campaign_mutations>0)
    and ('email_send'=any(capabilities))=(max_sends>0)
    and ('recipient_release'=any(capabilities))=(max_recipients>0)
    and max_sends<=max_recipients*3
    and ((phase='sending_setup' and capabilities=array['instantly_order']::text[]
      and max_orders=1 and max_contact_enrichment_calls=0
      and max_contact_enrichment_credited_liability=0 and max_campaign_mutations=0
      and max_recipients=0 and max_sends=0 and sending_inbox_id is null and campaign_version_id is null
      and sending_plan_digest is not null)
      or (phase='contact_enrichment' and capabilities=array['contact_enrichment']::text[]
        and max_orders=0 and max_contact_enrichment_calls between 1 and 3
        and max_contact_enrichment_credited_liability between max_contact_enrichment_calls and 6
        and max_campaign_mutations=0 and max_recipients=0 and max_sends=0
        and sending_inbox_id is null and campaign_version_id is null and sending_plan_digest is null)
      or (phase='outreach_execution' and not (capabilities && array['instantly_order','contact_enrichment']::text[])
        and max_orders=0 and max_contact_enrichment_calls=0
        and max_contact_enrichment_credited_liability=0 and sending_inbox_id is not null
        and campaign_version_id is not null and sending_plan_digest is null))
  ),
  constraint local_outreach_acceptance_runs_counter_bounds_check check(
    reserved_orders between 0 and max_orders
    and reserved_contact_enrichment_calls between 0 and max_contact_enrichment_calls
    and reserved_contact_enrichment_credited_liability between 0 and max_contact_enrichment_credited_liability
    and reserved_campaign_mutations between 0 and max_campaign_mutations
    and reserved_recipients between 0 and max_recipients
    and reserved_sends between 0 and max_sends
  ),
  constraint local_outreach_acceptance_runs_campaign_mutation_bounds_check check(
    (campaign_mutation_bounds is null and not ('campaign_mutation'=any(capabilities))
      and max_campaign_mutations=0)
    or (
      campaign_mutation_bounds is not null
      and 'campaign_mutation'=any(capabilities)
      and case when pg_catalog.jsonb_typeof(campaign_mutation_bounds)='object' then (
        campaign_mutation_bounds ?& array['activate','configureDay','create','pause','update']
        and campaign_mutation_bounds-array['activate','configureDay','create','pause','update']='{}'::jsonb
        and pg_catalog.jsonb_typeof(campaign_mutation_bounds->'activate')='number'
        and pg_catalog.jsonb_typeof(campaign_mutation_bounds->'configureDay')='number'
        and pg_catalog.jsonb_typeof(campaign_mutation_bounds->'create')='number'
        and pg_catalog.jsonb_typeof(campaign_mutation_bounds->'pause')='number'
        and pg_catalog.jsonb_typeof(campaign_mutation_bounds->'update')='number'
        and campaign_mutation_bounds->>'activate' in('0','1')
        and campaign_mutation_bounds->>'configureDay' in('0','1')
        and campaign_mutation_bounds->>'create' in('0','1')
        and campaign_mutation_bounds->>'pause' in('0','1')
        and campaign_mutation_bounds->>'update' in('0','1')
        and max_campaign_mutations=
          (campaign_mutation_bounds->>'activate')::integer+
          (campaign_mutation_bounds->>'configureDay')::integer+
          (campaign_mutation_bounds->>'create')::integer+
          (campaign_mutation_bounds->>'pause')::integer+
          (campaign_mutation_bounds->>'update')::integer
      ) else false end
    )
  ),
  constraint local_outreach_acceptance_runs_lifecycle_check check(
    issued_at<=created_at+interval '1 minute' and expires_at>issued_at
    and expires_at<=issued_at+interval '15 minutes'
    and ((status='active' and halted_at is null and halt_code is null)
      or (status='halted' and halted_at is not null and halt_code ~ '^[a-z][a-z0-9_]{2,63}$'))
  )
);

create table app.local_outreach_acceptance_recipients(
  run_id uuid not null references app.local_outreach_acceptance_runs(id) on delete restrict,
  ordinal smallint not null check(ordinal between 1 and 3),
  candidacy_id uuid not null,
  person_id uuid not null,
  test_recipient_hash text not null check(test_recipient_hash ~ '^hmac-sha256:[0-9a-f]{64}$'),
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  primary key(run_id,ordinal),
  foreign key(candidacy_id,person_id) references app.candidacies(id,person_id) on delete restrict,
  unique(run_id,candidacy_id),
  unique(run_id,person_id),
  unique(run_id,test_recipient_hash),
  unique(run_id,candidacy_id,person_id,test_recipient_hash)
);

create table app.local_outreach_acceptance_effects(
  id uuid primary key default pg_catalog.gen_random_uuid(),
  run_id uuid not null references app.local_outreach_acceptance_runs(id) on delete restrict,
  capability text not null check(capability in('campaign_mutation','contact_enrichment','email_send','instantly_order','recipient_release')),
  idempotency_key text not null check(idempotency_key ~ '^v1\|[a-z][a-z0-9_]{2,63}\|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  request_hash text not null check(request_hash ~ '^[0-9a-f]{64}$'),
  candidacy_id uuid,
  person_id uuid,
  test_recipient_hash text,
  reserved_credited_liability bigint not null default 0 check(reserved_credited_liability between 0 and 6),
  reserved_send_liability integer not null default 0 check(reserved_send_liability between 0 and 3),
  actual_credited_liability bigint,
  state text not null default 'reserved' check(state in('reserved','calling','succeeded','failed','ambiguous')),
  claim_token uuid not null,
  resolution_code text,
  reserved_at timestamptz not null default pg_catalog.clock_timestamp(),
  possible_effect_at timestamptz,
  settled_at timestamptz,
  unique(run_id,capability,idempotency_key),
  foreign key(run_id,candidacy_id,person_id,test_recipient_hash)
    references app.local_outreach_acceptance_recipients(run_id,candidacy_id,person_id,test_recipient_hash) on delete restrict,
  constraint local_outreach_acceptance_effects_recipient_check check(
    (capability in('contact_enrichment','email_send','recipient_release') and candidacy_id is not null and person_id is not null and test_recipient_hash is not null)
    or (capability in('campaign_mutation','instantly_order') and candidacy_id is null and person_id is null and test_recipient_hash is null)
  ),
  constraint local_outreach_acceptance_effects_credit_check check(
    (capability='contact_enrichment' or reserved_credited_liability=0)
    and (actual_credited_liability is null or actual_credited_liability between 0 and 1000000000)
  ),
  constraint local_outreach_acceptance_effects_lifecycle_check check(
    (state='reserved' and possible_effect_at is null and settled_at is null and resolution_code is null and actual_credited_liability is null)
    or (state='calling' and possible_effect_at is not null and settled_at is null and resolution_code is null and actual_credited_liability is null)
    or (state in('succeeded','failed','ambiguous') and settled_at is not null
      and resolution_code ~ '^[a-z][a-z0-9_]{2,63}$'
      and (state<>'succeeded' or actual_credited_liability is not null)
      and (state<>'failed' or actual_credited_liability=0))
  )
);

alter table app.local_outreach_acceptance_database_identity enable row level security;
alter table app.local_outreach_acceptance_runs enable row level security;
alter table app.local_outreach_acceptance_recipients enable row level security;
alter table app.local_outreach_acceptance_effects enable row level security;

create function private.configure_local_outreach_acceptance_database(text,text)
returns text language plpgsql volatile security definer set search_path='' as $function$
declare existing text;
begin
  if $2 is distinct from 'CONFIGURE_DISPOSABLE_LOCAL_ACCEPTANCE_DATABASE'
    or $1 is null or $1 !~ '^sha256:[0-9a-f]{64}$' then return 'refused'; end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('local_outreach_acceptance_database_identity',0)
  );
  select database_identity into existing from app.local_outreach_acceptance_database_identity where singleton for update;
  if existing is not null then return case when existing=$1 then 'replayed' else 'refused' end; end if;
  insert into app.local_outreach_acceptance_database_identity(database_identity) values($1);
  return 'configured';
end $function$;

create function private.create_local_outreach_acceptance_run(
  text,uuid,uuid,uuid,uuid,uuid,jsonb,text[],integer,integer,bigint,integer,integer,integer,timestamptz,
  uuid,text,text,timestamptz,uuid,jsonb
) returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare now_value timestamptz:=pg_catalog.clock_timestamp(); existing app.local_outreach_acceptance_runs%rowtype;
  canonical_capabilities text[]; canonical_recipients jsonb; canonical_campaign_mutation_bounds jsonb;
  request_hash_value text;
  campaign_record app.campaigns%rowtype;
begin
  canonical_capabilities:=array(select distinct capability from pg_catalog.unnest($8) capability order by capability);
  if $2 is null or not exists(select 1 from app.local_outreach_acceptance_database_identity where database_identity=$1)
    or $19>now_value or $15<=now_value or $15>$19+interval '15 minutes'
    or pg_catalog.jsonb_typeof($7)<>'array' or pg_catalog.jsonb_array_length($7)<>3
    or canonical_capabilities is null or pg_catalog.cardinality(canonical_capabilities)<>pg_catalog.cardinality($8)
    or not canonical_capabilities <@ array['campaign_mutation','contact_enrichment','email_send','instantly_order','recipient_release']::text[]
    or exists(select 1 from pg_catalog.jsonb_array_elements($7) recipient where
      (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(recipient))<>4
      or not (recipient ?& array['ordinal','candidacyId','personId','testRecipientHash'])
      or pg_catalog.jsonb_typeof(recipient->'ordinal')<>'number'
      or (recipient->>'ordinal')::numeric not in(1,2,3)
      or recipient->>'testRecipientHash' !~ '^hmac-sha256:[0-9a-f]{64}$')
    or (select pg_catalog.count(distinct (recipient->>'ordinal')::numeric) from pg_catalog.jsonb_array_elements($7) recipient)<>3
    or (select pg_catalog.count(distinct (recipient->>'candidacyId')::uuid) from pg_catalog.jsonb_array_elements($7) recipient)<>3
    or (select pg_catalog.count(distinct (recipient->>'personId')::uuid) from pg_catalog.jsonb_array_elements($7) recipient)<>3
    or (select pg_catalog.count(distinct recipient->>'testRecipientHash') from pg_catalog.jsonb_array_elements($7) recipient)<>3
    or $9 not between 0 and 1 or $10 not between 0 and 3 or $11 not between 0 and 6
    or $12 not between 0 and 5 or $13 not between 0 and 3 or $14 not between 0 and 9
    or $16 is null or $17 not in('sending_setup','contact_enrichment','outreach_execution')
    or ($17='outreach_execution')<>($20 is not null)
    or ($17<>'outreach_execution' and $21 is not null)
    or ('campaign_mutation'=any(canonical_capabilities))<>($21 is not null)
    or ($21 is not null and case when pg_catalog.jsonb_typeof($21)='object' then (
      not ($21 ?& array['activate','configureDay','create','pause','update'])
      or $21-array['activate','configureDay','create','pause','update']<>'{}'::jsonb
      or pg_catalog.jsonb_typeof($21->'activate')<>'number'
      or pg_catalog.jsonb_typeof($21->'configureDay')<>'number'
      or pg_catalog.jsonb_typeof($21->'create')<>'number'
      or pg_catalog.jsonb_typeof($21->'pause')<>'number'
      or pg_catalog.jsonb_typeof($21->'update')<>'number'
      or $21->>'activate' not in('0','1') or $21->>'configureDay' not in('0','1')
      or $21->>'create' not in('0','1') or $21->>'pause' not in('0','1')
      or $21->>'update' not in('0','1')
      or $12<>(($21->>'activate')::integer+($21->>'configureDay')::integer+
        ($21->>'create')::integer+($21->>'pause')::integer+($21->>'update')::integer)
    ) else true end)
    or ($17='sending_setup' and ($6 is not null or $18 !~ '^sha256:[0-9a-f]{64}$'))
    or ($17='sending_setup' and (canonical_capabilities<>array['instantly_order']::text[]
      or $9<>1 or $10<>0 or $11<>0 or $12<>0 or $13<>0 or $14<>0))
    or ($17='contact_enrichment' and ($6 is not null or $18 is not null
      or canonical_capabilities<>array['contact_enrichment']::text[] or $9<>0
      or $10 not between 1 and 3 or $11<$10 or $11>6 or $12<>0 or $13<>0 or $14<>0))
    or ($17='outreach_execution' and ($6 is null or $18 is not null
      or canonical_capabilities && array['instantly_order','contact_enrichment']::text[]
      or $9<>0 or $10<>0 or $11<>0 or $14>$13*3)) then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
  end if;
  canonical_campaign_mutation_bounds:=case when $21 is null then null else pg_catalog.jsonb_build_object(
    'activate',($21->>'activate')::integer,'configureDay',($21->>'configureDay')::integer,
    'create',($21->>'create')::integer,'pause',($21->>'pause')::integer,
    'update',($21->>'update')::integer) end;
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'ordinal',(recipient->>'ordinal')::numeric::smallint,
    'candidacyId',(recipient->>'candidacyId')::uuid,
    'personId',(recipient->>'personId')::uuid,
    'testRecipientHash',recipient->>'testRecipientHash'
  ) order by (recipient->>'ordinal')::numeric)
    into canonical_recipients from pg_catalog.jsonb_array_elements($7) recipient;
  request_hash_value:=pg_catalog.encode(extensions.digest(pg_catalog.jsonb_build_object(
    'databaseIdentity',$1,'runId',$2,'companyId',$3,'roleId',$4,'campaignId',$5,'sendingInboxId',$6,
    'campaignVersionId',$20,'campaignMutationBounds',canonical_campaign_mutation_bounds,
    'recipients',canonical_recipients,'capabilities',canonical_capabilities,'maxOrders',$9,'maxContactEnrichmentCalls',$10,
    'maxContactEnrichmentCreditedLiability',$11,'maxCampaignMutations',$12,'maxRecipients',$13,
    'maxSends',$14,'expiresAt',$15,'actorMemberId',$16,'phase',$17,'sendingPlanDigest',$18,'issuedAt',$19
  )::text,'sha256'),'hex');
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('local_outreach_acceptance_run:'||$2::text,0)
  );
  select * into existing from app.local_outreach_acceptance_runs where id=$2 for update;
  if existing.id is not null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome',
    case when existing.request_hash=request_hash_value then 'replayed' else 'conflict' end,'runId',existing.id); end if;
  now_value:=pg_catalog.clock_timestamp();
  if $19>now_value or $15<=now_value or $15>$19+interval '15 minutes' then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
  end if;
  -- Campaign copy and review are mutable. Hold the same row lock used by their
  -- writers, validate this one snapshot, and persist its exact version below;
  -- a second READ COMMITTED select could otherwise pin a newer unreviewed row.
  select * into campaign_record from app.campaigns where id=$5 for update;
  if not exists(select 1 from app.members where id=$16 and status='active')
    or not exists(select 1 from app.companies where id=$3 and status='active')
    or not exists(select 1 from app.roles where id=$4 and company_id=$3 and status='active')
    or not exists(select 1 from app.role_brains where role_id=$4 and current_version_id is not null and latest_approved_version_id=current_version_id)
    or campaign_record.id is null or campaign_record.role_id<>$4 or campaign_record.company_id<>$3
    or ($17='outreach_execution' and (
      campaign_record.status not in('draft','ready','launched','paused')
      or campaign_record.current_version_id is null or campaign_record.current_version_id is distinct from $20
      or campaign_record.client_reviewed_version_id is distinct from campaign_record.current_version_id
      or (campaign_record.status in('launched','paused')
        and campaign_record.launched_version_id is distinct from campaign_record.current_version_id)
      or not private.campaign_sequence_is_sendable(campaign_record.current_version_id)
      or not exists(
      select 1 from app.sending_inboxes inbox
      join app.sending_domains domain_row on domain_row.id=inbox.sending_domain_id
      join app.provider_connections connection on connection.id=inbox.provider_connection_id
      join app.provider_object_mappings mapping on mapping.id=inbox.provider_mapping_id
        and mapping.provider_connection_id=connection.id
      cross join app.sending_policy policy_row
      where inbox.id=$6 and domain_row.role_id=$4 and domain_row.company_id=$3 and domain_row.retired_at is null
        and inbox.company_id=$3 and inbox.retired_at is null and inbox.halted_at is null
        and inbox.warmup_enabled and inbox.warmup_status='ready' and inbox.health_status='healthy'
        and connection.provider='instantly' and connection.scope_type='global'
        and connection.scope_key='global' and connection.company_id is null
        and connection.status='connected' and connection.connected_at is not null
        and connection.last_health_check_at is not null and connection.last_error_code is null
        and connection.last_health_check_at between now_value-interval '30 minutes' and now_value+interval '1 minute'
        and connection.revoked_at is null
        and mapping.object_type='email_account' and mapping.internal_type='sending_inbox'
        and mapping.internal_id=inbox.id and mapping.deleted_at is null
        and inbox.last_health_sync_at between now_value-interval '30 minutes' and now_value+interval '1 minute'
        and private.inbox_warmup_is_ready(inbox.warmup_started_at,inbox.warmup_health_score,
          policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_value))))
    or exists(select 1 from pg_catalog.jsonb_array_elements($7) recipient where
      not exists(select 1 from app.candidacies where id=(recipient->>'candidacyId')::uuid
        and person_id=(recipient->>'personId')::uuid and role_id=$4
        and (($17='sending_setup' and current_pipeline_state in('cpl_approved','published'))
          or ($17 in('contact_enrichment','outreach_execution') and current_pipeline_state='published')))
      or ($17='contact_enrichment' and not exists(select 1 from app.campaign_memberships membership
        where membership.campaign_id=$5 and membership.candidacy_id=(recipient->>'candidacyId')::uuid
          and membership.person_id=(recipient->>'personId')::uuid and membership.status='pending_enrichment'))
      or ($17='outreach_execution' and not exists(select 1 from app.campaign_memberships membership
        where membership.campaign_id=$5 and membership.candidacy_id=(recipient->>'candidacyId')::uuid
          and membership.person_id=(recipient->>'personId')::uuid
          and membership.status in('email_eligible','enrolled','completed')))
      or private.find_person_suppression($3,(recipient->>'personId')::uuid) is not null
      or not exists(select 1 from app.person_identifiers where person_id=(recipient->>'personId')::uuid
        and kind='linkedin_url' and is_primary and private.normalize_linkedin_url(raw_value) is not null)) then
    return '{"schemaVersion":1,"outcome":"scope_not_ready"}'::jsonb;
  end if;
  -- The run lock, Campaign lock, and readiness reads can all wait. Refresh the
  -- database clock at the final admission edge so an already-expired permit or
  -- stale provider observation can never be inserted using the earlier time.
  now_value:=pg_catalog.clock_timestamp();
  if $19>now_value or $15<=now_value or $15>$19+interval '15 minutes' then
    return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
  end if;
  if $17='outreach_execution' and not exists(
    select 1 from app.sending_inboxes inbox
    join app.sending_domains domain_row on domain_row.id=inbox.sending_domain_id
    join app.provider_connections connection on connection.id=inbox.provider_connection_id
    join app.provider_object_mappings mapping on mapping.id=inbox.provider_mapping_id
      and mapping.provider_connection_id=connection.id
    cross join app.sending_policy policy_row
    where inbox.id=$6 and domain_row.role_id=$4 and domain_row.company_id=$3 and domain_row.retired_at is null
      and inbox.company_id=$3 and inbox.retired_at is null and inbox.halted_at is null
      and inbox.warmup_enabled and inbox.warmup_status='ready' and inbox.health_status='healthy'
      and connection.provider='instantly' and connection.scope_type='global'
      and connection.scope_key='global' and connection.company_id is null
      and connection.status='connected' and connection.connected_at is not null
      and connection.last_health_check_at is not null and connection.last_error_code is null
      and connection.last_health_check_at between now_value-interval '30 minutes' and now_value+interval '1 minute'
      and connection.revoked_at is null
      and mapping.object_type='email_account' and mapping.internal_type='sending_inbox'
      and mapping.internal_id=inbox.id and mapping.deleted_at is null
      and inbox.last_health_sync_at between now_value-interval '30 minutes' and now_value+interval '1 minute'
      and private.inbox_warmup_is_ready(inbox.warmup_started_at,inbox.warmup_health_score,
        policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_value)
  ) then
    return '{"schemaVersion":1,"outcome":"scope_not_ready"}'::jsonb;
  end if;
  insert into app.local_outreach_acceptance_runs(id,database_identity,actor_member_id,company_id,role_id,campaign_id,campaign_version_id,campaign_mutation_bounds,sending_inbox_id,
    phase,sending_plan_digest,capabilities,max_orders,max_contact_enrichment_calls,max_contact_enrichment_credited_liability,
    max_campaign_mutations,max_recipients,max_sends,request_hash,issued_at,expires_at)
  values($2,$1,$16,$3,$4,$5,$20,canonical_campaign_mutation_bounds,$6,$17,$18,canonical_capabilities,$9,$10,$11,$12,
    $13,$14,request_hash_value,$19,$15);
  insert into app.local_outreach_acceptance_recipients(run_id,ordinal,candidacy_id,person_id,test_recipient_hash)
  select $2,(recipient->>'ordinal')::smallint,(recipient->>'candidacyId')::uuid,(recipient->>'personId')::uuid,
    recipient->>'testRecipientHash' from pg_catalog.jsonb_array_elements(canonical_recipients) recipient;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','created','runId',$2);
exception when data_exception or check_violation or unique_violation or foreign_key_violation then
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
end $function$;

create function private.bind_local_outreach_acceptance_inbox(text,uuid,uuid)
returns text language plpgsql volatile security definer set search_path='' as $function$
begin
  -- A signed setup permit cannot be extended after ordering. The operator must
  -- issue a fresh outreach_execution permit bound to the resulting inbox.
  return 'refused';
end $function$;

create function private.reserve_local_outreach_acceptance_effect(text,uuid,text,text,text,uuid,uuid,text,bigint,uuid,integer)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
begin
  -- Phase 1 persists the reviewed shape but intentionally grants no effect
  -- authority. A later migration must replace this refusal while adding the
  -- first exact runtime grant and end-to-end effect-boundary tests together.
  return '{"schemaVersion":1,"outcome":"refused"}'::jsonb;
end $function$;

create function private.mark_local_outreach_acceptance_effect_calling(text,uuid,uuid,uuid)
returns text language plpgsql volatile security definer set search_path='' as $function$
begin
  return 'refused';
end $function$;

create function private.settle_local_outreach_acceptance_effect(text,uuid,uuid,uuid,text,text,bigint)
returns text language plpgsql volatile security definer set search_path='' as $function$
begin
  return 'refused';
end $function$;

create function private.halt_local_outreach_acceptance_run(text,uuid,text)
returns text language plpgsql volatile security definer set search_path='' as $function$
declare run_record app.local_outreach_acceptance_runs%rowtype;
begin
  select * into run_record from app.local_outreach_acceptance_runs where id=$2 for update;
  if run_record.id is null or run_record.database_identity<>$1 or $3 !~ '^[a-z][a-z0-9_]{2,63}$' then return 'refused'; end if;
  if run_record.status='halted' then return 'replayed'; end if;
  update app.local_outreach_acceptance_runs set status='halted',halted_at=pg_catalog.clock_timestamp(),halt_code=$3 where id=$2;
  return 'halted';
end $function$;

revoke all on table app.local_outreach_acceptance_database_identity,app.local_outreach_acceptance_runs,
  app.local_outreach_acceptance_recipients,app.local_outreach_acceptance_effects
from public,anon,authenticated,service_role,provena_web,provena_worker;
grant select on table app.local_outreach_acceptance_database_identity,app.local_outreach_acceptance_runs,
  app.local_outreach_acceptance_recipients,app.local_outreach_acceptance_effects to provena_backup;
create policy local_outreach_acceptance_database_identity_backup_read
  on app.local_outreach_acceptance_database_identity for select to provena_backup using(true);
create policy local_outreach_acceptance_runs_backup_read
  on app.local_outreach_acceptance_runs for select to provena_backup using(true);
create policy local_outreach_acceptance_recipients_backup_read
  on app.local_outreach_acceptance_recipients for select to provena_backup using(true);
create policy local_outreach_acceptance_effects_backup_read
  on app.local_outreach_acceptance_effects for select to provena_backup using(true);
revoke all on function private.configure_local_outreach_acceptance_database(text,text),
  private.create_local_outreach_acceptance_run(text,uuid,uuid,uuid,uuid,uuid,jsonb,text[],integer,integer,bigint,integer,integer,integer,timestamptz,uuid,text,text,timestamptz,uuid,jsonb),
  private.bind_local_outreach_acceptance_inbox(text,uuid,uuid),
  private.reserve_local_outreach_acceptance_effect(text,uuid,text,text,text,uuid,uuid,text,bigint,uuid,integer),
  private.mark_local_outreach_acceptance_effect_calling(text,uuid,uuid,uuid),
  private.settle_local_outreach_acceptance_effect(text,uuid,uuid,uuid,text,text,bigint),
  private.halt_local_outreach_acceptance_run(text,uuid,text)
from public,anon,authenticated,service_role,provena_web,provena_worker;

comment on table app.local_outreach_acceptance_database_identity is
  'Exported operator pin for one disposable local database. Empty and inert in hosted environments.';
comment on table app.local_outreach_acceptance_runs is
  'Phase-1 operator-only exact-scope, short-lived phase ledger. Provisioning, enrichment and sending reissue separate runs; no runtime role can create or consume one.';
comment on table app.local_outreach_acceptance_effects is
  'Operator-only phase-1 shape for future reserve-before-effect evidence; every effect door currently refuses.';
comment on column app.local_outreach_acceptance_runs.max_contact_enrichment_credited_liability is
  'Whole provider credits, never milli-credits or currency. Actual overage is retained and halts the run.';
comment on column app.local_outreach_acceptance_runs.max_sends is
  'Maximum physical messages: up to three steps for each of exactly three recipients (hard ceiling nine).';
comment on column app.local_outreach_acceptance_runs.campaign_mutation_bounds is
  'Exact signed one-shot ceilings for create, update, configureDay, activate and pause; present iff campaign_mutation is authorized.';
comment on column app.local_outreach_acceptance_effects.reserved_send_liability is
  'One recipient effect may reserve one to three physical sequence messages before provider work.';
comment on column app.local_outreach_acceptance_recipients.test_recipient_hash is
  'Keyed HMAC-SHA-256 of the canonical private test address; raw email and an unkeyed address digest are never stored.';

reset search_path;
reset role;
commit;
