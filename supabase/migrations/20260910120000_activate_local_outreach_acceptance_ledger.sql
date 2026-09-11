-- Provider-inert activation of the operator-only local Outreach acceptance ledger.
-- These functions persist fences and evidence only. They are deliberately not
-- granted to any runtime role and cannot contact a provider.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260910120000','20260908022000',null);

alter table app.local_outreach_acceptance_runs
  add column actual_contact_enrichment_credited_liability numeric(20,9) not null default 0
    check(actual_contact_enrichment_credited_liability between 0 and 3000000000);

alter table app.local_outreach_acceptance_recipients
  add column counted_toward_recipient_bound boolean not null default false,
  add column release_effect_id uuid,
  add column released_at timestamptz,
  add column reserved_send_liability integer not null default 0
    check(reserved_send_liability between 0 and 3),
  add constraint local_outreach_acceptance_recipients_release_shape_check check(
    (release_effect_id is null and released_at is null)
    or (release_effect_id is not null and released_at is not null)
  );

alter table app.local_outreach_acceptance_effects
  alter column actual_credited_liability type numeric(20,9)
    using actual_credited_liability::numeric(20,9),
  add column operation text,
  add column credit_overage text not null default 'none'
    check(credit_overage in('none','per_effect','cumulative','unknown')),
  add constraint local_outreach_acceptance_effects_operation_check check(
    (capability='instantly_order' and operation='instantly_domain_order')
    or (capability='contact_enrichment' and operation='enrich_personal_email')
    or (capability='recipient_release' and operation='instantly_leads_add')
    or (capability='email_send' and operation='email_send_liability')
    or (capability='campaign_mutation' and operation in(
      'instantly_campaign_activate','instantly_campaign_configure_day',
      'instantly_campaign_create','instantly_campaign_pause','instantly_campaign_update'))
  );
alter table app.local_outreach_acceptance_effects alter column operation set not null;
alter table app.local_outreach_acceptance_effects
  drop constraint local_outreach_acceptance_effects_credit_check,
  drop constraint local_outreach_acceptance_effects_lifecycle_check,
  add constraint local_outreach_acceptance_effects_credit_check check(
    (capability='contact_enrichment' or reserved_credited_liability=0)
    and (actual_credited_liability is null or actual_credited_liability between 0 and 1000000000)
    and (capability='contact_enrichment' or actual_credited_liability is null or actual_credited_liability=0)
  ),
  add constraint local_outreach_acceptance_effects_lifecycle_check check(
    (state='reserved' and possible_effect_at is null and settled_at is null
      and resolution_code is null and actual_credited_liability is null)
    or (state='calling' and possible_effect_at is not null and settled_at is null
      and resolution_code is null and actual_credited_liability is null)
    or (state in('succeeded','failed','ambiguous') and settled_at is not null
      and resolution_code ~ '^[a-z][a-z0-9_]{2,63}$'
      and (state<>'succeeded' or actual_credited_liability is not null))
  );

create unique index local_outreach_acceptance_effects_campaign_operation_key
  on app.local_outreach_acceptance_effects(run_id,operation)
  where capability='campaign_mutation';
create unique index local_outreach_acceptance_effects_subject_enrichment_key
  on app.local_outreach_acceptance_effects(run_id,candidacy_id)
  where capability='contact_enrichment';
create unique index local_outreach_acceptance_effects_subject_release_key
  on app.local_outreach_acceptance_effects(run_id,candidacy_id)
  where capability='recipient_release';
create unique index local_outreach_acceptance_effects_subject_send_key
  on app.local_outreach_acceptance_effects(run_id,candidacy_id)
  where capability='email_send';

alter table app.local_outreach_acceptance_recipients
  add constraint local_outreach_acceptance_recipients_release_effect_fkey
  foreign key(release_effect_id) references app.local_outreach_acceptance_effects(id) on delete restrict;

create table app.local_outreach_acceptance_reconciliations(
  id uuid primary key,
  run_id uuid not null references app.local_outreach_acceptance_runs(id) on delete restrict,
  effect_id uuid not null references app.local_outreach_acceptance_effects(id) on delete restrict,
  claim_token uuid not null,
  observed_state text not null check(observed_state in('failed','succeeded','unknown')),
  resolution_code text not null check(resolution_code ~ '^[a-z][a-z0-9_]{2,63}$'),
  actual_credited_liability numeric(20,9)
    check(actual_credited_liability is null or actual_credited_liability between 0 and 1000000000),
  request_hash text not null check(request_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  unique(run_id,effect_id,id)
);
alter table app.local_outreach_acceptance_reconciliations enable row level security;
revoke all on table app.local_outreach_acceptance_reconciliations
  from public,anon,authenticated,service_role,provena_web,provena_worker;
grant select on table app.local_outreach_acceptance_reconciliations to provena_backup;
create policy local_outreach_acceptance_reconciliations_backup_read
  on app.local_outreach_acceptance_reconciliations for select to provena_backup using(true);

drop function private.reserve_local_outreach_acceptance_effect(text,uuid,text,text,text,uuid,uuid,text,bigint,uuid,integer);
create function private.reserve_local_outreach_acceptance_effect(
  text,uuid,text,text,text,text,uuid,uuid,text,bigint,uuid,integer
) returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare r app.local_outreach_acceptance_runs%rowtype; e app.local_outreach_acceptance_effects%rowtype;
  recipient app.local_outreach_acceptance_recipients%rowtype; effect_id_value uuid:=pg_catalog.gen_random_uuid();
  expected_capability text; operation_bound integer; recipient_increment integer:=0;
begin
  if $3 not in('campaign_mutation','contact_enrichment','email_send','instantly_order','recipient_release')
    or $4 not in('instantly_campaign_activate','instantly_campaign_configure_day','instantly_campaign_create',
      'instantly_campaign_pause','instantly_campaign_update','instantly_domain_order','instantly_leads_add',
      'enrich_personal_email','email_send_liability')
    or $5 !~ '^v1\|[a-z][a-z0-9_]{2,63}\|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or pg_catalog.split_part($5,'|',2)<>$4
    or $6 !~ '^[0-9a-f]{64}$' or $11 is null
    or $10 not between 0 and 6 or $12 not between 0 and 3 then
    return '{"schemaVersion":1,"outcome":"refused","reason":"invalid_request"}'::jsonb;
  end if;
  expected_capability:=case
    when $4 like 'instantly_campaign_%' then 'campaign_mutation'
    when $4='instantly_domain_order' then 'instantly_order'
    when $4='instantly_leads_add' then 'recipient_release'
    when $4='enrich_personal_email' then 'contact_enrichment'
    when $4='email_send_liability' then 'email_send' end;
  if expected_capability is distinct from $3
    or ($3='contact_enrichment')<>($10>0) or ($3='contact_enrichment' and $10>2)
    or ($3='email_send')<>($12>0)
    or ($3<>'contact_enrichment' and $10<>0) or ($3<>'email_send' and $12<>0)
    or (($3 in('contact_enrichment','email_send','recipient_release'))<>
      ($7 is not null and $8 is not null and $9 is not null))
    or ($3 in('campaign_mutation','instantly_order') and ($7 is not null or $8 is not null or $9 is not null)) then
    return '{"schemaVersion":1,"outcome":"refused","reason":"invalid_request"}'::jsonb;
  end if;

  select * into r from app.local_outreach_acceptance_runs where id=$2 for update;
  if r.id is null or r.database_identity<>$1 then
    return '{"schemaVersion":1,"outcome":"refused","reason":"run_not_found"}'::jsonb;
  end if;
  select * into e from app.local_outreach_acceptance_effects
    where run_id=$2 and capability=$3 and idempotency_key=$5 for update;
  if e.id is not null then
    if e.operation=$4 and e.request_hash=$6 and e.candidacy_id is not distinct from $7
      and e.person_id is not distinct from $8 and e.test_recipient_hash is not distinct from $9
      and e.reserved_credited_liability=$10 and e.claim_token=$11 and e.reserved_send_liability=$12 then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','replayed','effectId',e.id,'state',e.state);
    end if;
    return '{"schemaVersion":1,"outcome":"refused","reason":"idempotency_conflict"}'::jsonb;
  end if;
  if r.status<>'active' or r.expires_at<=pg_catalog.clock_timestamp() then
    return '{"schemaVersion":1,"outcome":"refused","reason":"run_closed"}'::jsonb;
  end if;
  if not ($3=any(r.capabilities)) then
    return '{"schemaVersion":1,"outcome":"refused","reason":"capability_not_permitted"}'::jsonb;
  end if;
  if exists(select 1 from app.local_outreach_acceptance_effects where run_id=$2 and state in('calling','ambiguous')) then
    return '{"schemaVersion":1,"outcome":"refused","reason":"reconciliation_required"}'::jsonb;
  end if;
  if $7 is not null then
    select * into recipient from app.local_outreach_acceptance_recipients
      where run_id=$2 and candidacy_id=$7 and person_id=$8 and test_recipient_hash=$9 for update;
    if recipient.run_id is null then
      return '{"schemaVersion":1,"outcome":"refused","reason":"subject_not_permitted"}'::jsonb;
    end if;
    recipient_increment:=case when recipient.counted_toward_recipient_bound then 0 else 1 end;
  end if;
  operation_bound:=case $4
    when 'instantly_campaign_activate' then (r.campaign_mutation_bounds->>'activate')::integer
    when 'instantly_campaign_configure_day' then (r.campaign_mutation_bounds->>'configureDay')::integer
    when 'instantly_campaign_create' then (r.campaign_mutation_bounds->>'create')::integer
    when 'instantly_campaign_pause' then (r.campaign_mutation_bounds->>'pause')::integer
    when 'instantly_campaign_update' then (r.campaign_mutation_bounds->>'update')::integer else null end;
  if ($3='instantly_order' and r.reserved_orders+1>r.max_orders)
    or ($3='contact_enrichment' and (r.reserved_contact_enrichment_calls+1>r.max_contact_enrichment_calls
      or r.reserved_contact_enrichment_credited_liability+$10>r.max_contact_enrichment_credited_liability))
    or ($3='campaign_mutation' and (operation_bound<>1 or r.reserved_campaign_mutations+1>r.max_campaign_mutations))
    or ($3 in('recipient_release','email_send') and r.reserved_recipients+recipient_increment>r.max_recipients)
    or ($3='email_send' and (recipient.release_effect_id is null
      or recipient.reserved_send_liability+$12>3 or r.reserved_sends+$12>r.max_sends)) then
    return '{"schemaVersion":1,"outcome":"refused","reason":"bound_exhausted"}'::jsonb;
  end if;
  begin
    insert into app.local_outreach_acceptance_effects(id,run_id,capability,operation,idempotency_key,request_hash,
      candidacy_id,person_id,test_recipient_hash,reserved_credited_liability,reserved_send_liability,claim_token)
    values(effect_id_value,$2,$3,$4,$5,$6,$7,$8,$9,$10,$12,$11);
  exception when unique_violation then
    return '{"schemaVersion":1,"outcome":"refused","reason":"operation_already_reserved"}'::jsonb;
  end;
  update app.local_outreach_acceptance_runs set
    reserved_orders=reserved_orders+case when $3='instantly_order' then 1 else 0 end,
    reserved_contact_enrichment_calls=reserved_contact_enrichment_calls+case when $3='contact_enrichment' then 1 else 0 end,
    reserved_contact_enrichment_credited_liability=reserved_contact_enrichment_credited_liability+$10,
    reserved_campaign_mutations=reserved_campaign_mutations+case when $3='campaign_mutation' then 1 else 0 end,
    reserved_recipients=reserved_recipients+case when $3 in('recipient_release','email_send') then recipient_increment else 0 end,
    reserved_sends=reserved_sends+$12 where id=$2;
  if $3 in('recipient_release','email_send') then
    update app.local_outreach_acceptance_recipients set counted_toward_recipient_bound=true,
      reserved_send_liability=reserved_send_liability+$12
    where run_id=$2 and candidacy_id=$7;
  end if;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','reserved','effectId',effect_id_value);
end $function$;

drop function private.mark_local_outreach_acceptance_effect_calling(text,uuid,uuid,uuid);
create function private.mark_local_outreach_acceptance_effect_calling(text,uuid,uuid,uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare r app.local_outreach_acceptance_runs%rowtype; e app.local_outreach_acceptance_effects%rowtype;
  now_value timestamptz;
begin
  select * into r from app.local_outreach_acceptance_runs where id=$2 for update;
  select * into e from app.local_outreach_acceptance_effects where id=$3 and run_id=$2 for update;
  now_value:=pg_catalog.clock_timestamp();
  if r.id is null or e.id is null or r.database_identity<>$1 or e.claim_token<>$4 then
    return '{"schemaVersion":1,"outcome":"refused","reason":"fence_mismatch"}'::jsonb;
  end if;
  if e.state in('calling','ambiguous') then
    return '{"schemaVersion":1,"outcome":"refused","reason":"reconciliation_required"}'::jsonb;
  end if;
  if e.state<>'reserved' or r.status<>'active' then
    return '{"schemaVersion":1,"outcome":"refused","reason":"run_closed"}'::jsonb;
  end if;
  if r.issued_at>now_value or r.expires_at<=now_value then
    return '{"schemaVersion":1,"outcome":"refused","reason":"permit_expired"}'::jsonb;
  end if;
  -- No operation pins its canonical feature-owned work item, generation,
  -- attempt, provider-effect fence and shared call gate in this revision.
  return '{"schemaVersion":1,"outcome":"refused","reason":"operation_not_bound"}'::jsonb;
end $function$;
drop function private.settle_local_outreach_acceptance_effect(text,uuid,uuid,uuid,text,text,bigint);
create function private.settle_local_outreach_acceptance_effect(text,uuid,uuid,uuid,text,text,numeric)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare r app.local_outreach_acceptance_runs%rowtype; e app.local_outreach_acceptance_effects%rowtype;
  overage text:='none'; halt_code_value text; final_run_state text;
begin
  select * into r from app.local_outreach_acceptance_runs where id=$2 for update;
  select * into e from app.local_outreach_acceptance_effects where id=$3 and run_id=$2 for update;
  if r.id is null or e.id is null or r.database_identity<>$1 or e.claim_token<>$4
    or $5 not in('ambiguous','failed','succeeded') or $6 !~ '^[a-z][a-z0-9_]{2,63}$'
    or ($7 is not null and ($7 not between 0 and 1000000000 or $7<>pg_catalog.round($7,9)))
    or (e.capability<>'contact_enrichment' and $7 is distinct from 0)
    or ($5='succeeded' and $7 is null) then return '{"outcome":"refused"}'::jsonb; end if;
  if e.state in('succeeded','failed','ambiguous') then
    if e.state<>$5 or e.resolution_code<>$6
      or e.actual_credited_liability is distinct from $7 then return '{"outcome":"refused"}'::jsonb; end if;
    overage:=e.credit_overage;
    return pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('outcome','replayed','runState',r.status,
      'creditOverage',overage,'haltCode',r.halt_code)) || pg_catalog.jsonb_build_object(
        'actualCreditedLiability',case when e.actual_credited_liability is null then null
        when e.actual_credited_liability=pg_catalog.trunc(e.actual_credited_liability)
        then pg_catalog.trunc(e.actual_credited_liability)::text
        else pg_catalog.rtrim(e.actual_credited_liability::text,'0') end);
  end if;
  if e.state<>'calling' and not (e.state='reserved' and $5='failed' and $7 is not distinct from 0) then
    return '{"outcome":"refused"}'::jsonb;
  end if;
  update app.local_outreach_acceptance_effects set state=$5,resolution_code=$6,
    actual_credited_liability=$7,settled_at=pg_catalog.clock_timestamp() where id=e.id;
  if e.capability='contact_enrichment' then
    update app.local_outreach_acceptance_runs set actual_contact_enrichment_credited_liability=
      actual_contact_enrichment_credited_liability+coalesce($7,0) where id=r.id
      returning * into r;
    if $7 is null then overage:='unknown';
    elsif $7>e.reserved_credited_liability then overage:='per_effect';
    elsif r.actual_contact_enrichment_credited_liability>r.max_contact_enrichment_credited_liability then overage:='cumulative'; end if;
  end if;
  if e.capability='recipient_release' and $5='succeeded' then
    update app.local_outreach_acceptance_recipients set release_effect_id=e.id,released_at=pg_catalog.clock_timestamp()
      where run_id=r.id and candidacy_id=e.candidacy_id;
  end if;
  halt_code_value:=case when overage='unknown' then 'credit_evidence_unknown'
    when overage<>'none' then 'credit_overage'
    when $5='ambiguous' then 'provider_outcome_ambiguous'
    when $5='failed' then 'provider_effect_failed' else null end;
  update app.local_outreach_acceptance_effects set credit_overage=overage where id=e.id;
  if halt_code_value is not null and r.status='active' then
    update app.local_outreach_acceptance_runs set status='halted',halted_at=pg_catalog.clock_timestamp(),
      halt_code=halt_code_value where id=r.id returning status into final_run_state;
  else final_run_state:=r.status; end if;
  return pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('outcome','settled','runState',final_run_state,
    'creditOverage',overage,'haltCode',case when final_run_state='halted' then coalesce(r.halt_code,halt_code_value) end))
    || pg_catalog.jsonb_build_object('actualCreditedLiability',case when $7 is null then null
      when $7=pg_catalog.trunc($7) then pg_catalog.trunc($7)::text
      else pg_catalog.rtrim($7::text,'0') end);
end $function$;

create function private.reconcile_local_outreach_acceptance_effect(
  text,uuid,uuid,uuid,uuid,text,text,numeric
) returns text language plpgsql volatile security definer set search_path='' as $function$
declare r app.local_outreach_acceptance_runs%rowtype; e app.local_outreach_acceptance_effects%rowtype;
  existing app.local_outreach_acceptance_reconciliations%rowtype; request_hash_value text;
begin
  request_hash_value:=pg_catalog.encode(extensions.digest(pg_catalog.jsonb_build_object('runId',$2,'effectId',$3,
    'databaseIdentity',$1,'reconciliationId',$4,'claimToken',$5,'observedState',$6,'resolutionCode',$7,
    'actualCreditedLiability',case when $8 is null then null when $8=pg_catalog.trunc($8)
      then pg_catalog.trunc($8)::text else pg_catalog.rtrim($8::text,'0') end)::text,'sha256'),'hex');
  -- Reconciliation identity is global. Serialize it before any per-run row lock
  -- so cross-run UUID reuse deterministically replays/conflicts rather than
  -- racing the primary key, and so every reconciliation uses one lock order.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'local_outreach_acceptance_reconciliation:'||$4::text,0));
  select * into r from app.local_outreach_acceptance_runs where id=$2 for update;
  select * into e from app.local_outreach_acceptance_effects where id=$3 and run_id=$2 for update;
  if r.id is null or e.id is null or r.database_identity<>$1 or e.claim_token<>$5 then return 'refused'; end if;
  select * into existing from app.local_outreach_acceptance_reconciliations where id=$4 for update;
  if existing.id is not null then return case when existing.request_hash=request_hash_value then 'replayed' else 'conflict' end; end if;
  if r.status<>'halted'
    or e.state not in('calling','ambiguous') or $6 not in('failed','succeeded','unknown')
    or $7 !~ '^[a-z][a-z0-9_]{2,63}$'
    or ($8 is not null and ($8 not between 0 and 1000000000 or $8<>pg_catalog.round($8,9)))
    or (e.capability<>'contact_enrichment' and $8 is distinct from 0)
    or ($6='succeeded' and $8 is null) then return 'refused'; end if;
  insert into app.local_outreach_acceptance_reconciliations(id,run_id,effect_id,claim_token,observed_state,
    resolution_code,actual_credited_liability,request_hash)
  values($4,$2,$3,$5,$6,$7,$8,request_hash_value);
  return 'reconciled';
end $function$;

revoke all on function
  private.reserve_local_outreach_acceptance_effect(text,uuid,text,text,text,text,uuid,uuid,text,bigint,uuid,integer),
  private.mark_local_outreach_acceptance_effect_calling(text,uuid,uuid,uuid),
  private.settle_local_outreach_acceptance_effect(text,uuid,uuid,uuid,text,text,numeric),
  private.reconcile_local_outreach_acceptance_effect(text,uuid,uuid,uuid,uuid,text,text,numeric)
from public,anon,authenticated,service_role,provena_web,provena_worker;

comment on table app.local_outreach_acceptance_reconciliations is
  'Append-only operator evidence for a halted ambiguous/calling local acceptance effect. It never reopens a run or dispatches work.';
comment on column app.local_outreach_acceptance_effects.operation is
  'Closed provider-operation identity. It is distinct from the broader signed capability and cannot be caller-invented.';

reset search_path;
reset role;
commit;
