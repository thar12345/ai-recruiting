begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set role provena_migrator;
set search_path='';

create function private.linkedin_delivery_capabilities_valid(p_value text[]) returns boolean
language sql immutable security definer set search_path='' as $function$
  select coalesce(pg_catalog.cardinality(p_value) between 1 and 8 and pg_catalog.array_ndims(p_value)=1
    and p_value<@array['already_connected_readback','acceptance_timestamp','calendar_readback','dispatch_point_of_no_return','p10','rate_limits','restart_after_resume','sequence_end_behaviour']::text[]
    and p_value=(select pg_catalog.array_agg(distinct item order by item) from pg_catalog.unnest(p_value) item),false);
$function$;
comment on function private.linkedin_delivery_capabilities_valid(text[]) is 'Proven PRO-609 provider facts: a sorted, distinct, nonempty subset of the eight named capabilities. A capability absent from evidence is unproven.';

create function private.linkedin_delivery_effect_kinds_valid(p_value text[]) returns boolean
language sql immutable security definer set search_path='' as $function$
  select coalesce(pg_catalog.cardinality(p_value) between 1 and 6 and pg_catalog.array_ndims(p_value)=1
    and p_value<@array['campaign_restart','invite_import','invite_start','manual_reply','message_import','message_start']::text[]
    and p_value=(select pg_catalog.array_agg(distinct item order by item) from pg_catalog.unnest(p_value) item),false);
$function$;
comment on function private.linkedin_delivery_effect_kinds_valid(text[]) is 'Granted positive effect kinds: sorted, distinct, nonempty. Automated delivery and manual replies are separate kinds.';

create function private.linkedin_delivery_required_capabilities(p_kind text) returns text[]
language sql immutable security definer set search_path='' as $function$
  select case p_kind
    when 'manual_reply' then array['rate_limits']
    when 'invite_import' then array['calendar_readback','dispatch_point_of_no_return','p10','rate_limits','sequence_end_behaviour']
    when 'invite_start' then array['calendar_readback','dispatch_point_of_no_return','p10','rate_limits','sequence_end_behaviour']
    when 'message_import' then array['acceptance_timestamp','calendar_readback','dispatch_point_of_no_return','p10','rate_limits','sequence_end_behaviour']
    when 'message_start' then array['acceptance_timestamp','calendar_readback','dispatch_point_of_no_return','p10','rate_limits','sequence_end_behaviour']
    when 'campaign_restart' then array['calendar_readback','dispatch_point_of_no_return','p10','rate_limits','restart_after_resume','sequence_end_behaviour']
  end::text[];
$function$;
comment on function private.linkedin_delivery_required_capabilities(text) is 'Provider facts each effect kind depends on. Null for an unknown kind, which no evidence can satisfy.';

create table app.linkedin_delivery_capability_evidence (
  id uuid not null default pg_catalog.gen_random_uuid(),
  provider_connection_id uuid not null,
  provider_workspace_id text not null,
  credential_sha256 text not null,
  capabilities text[] not null,
  evidence_sha256 text not null,
  observed_at timestamptz not null,
  valid_until timestamptz not null,
  recorded_by_member_id uuid not null,
  idempotency_key uuid not null,
  correlation_id uuid not null,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_delivery_capability_evidence_pkey primary key(id),
  constraint linkedin_delivery_capability_evidence_scope_key unique(id,provider_connection_id,provider_workspace_id),
  constraint linkedin_delivery_capability_evidence_idempotency_key unique(recorded_by_member_id,idempotency_key),
  constraint linkedin_delivery_capability_evidence_workspace_fkey foreign key(provider_connection_id,provider_workspace_id) references app.linkedin_company_workspaces(provider_connection_id,provider_workspace_id) on delete restrict,
  constraint linkedin_delivery_capability_evidence_member_fkey foreign key(recorded_by_member_id) references app.members(id) on delete restrict,
  constraint linkedin_delivery_capability_evidence_hash_check check(credential_sha256 ~ '^[a-f0-9]{64}$' and evidence_sha256 ~ '^[a-f0-9]{64}$'),
  constraint linkedin_delivery_capability_evidence_capabilities_check check(private.linkedin_delivery_capabilities_valid(capabilities)),
  constraint linkedin_delivery_capability_evidence_window_check check(valid_until>observed_at and valid_until<=observed_at+interval '90 days')
);
comment on table app.linkedin_delivery_capability_evidence is 'Append-only operator record that one HeyReach workspace, under the API key whose SHA256 is bound here, demonstrated the listed provider facts. Evidence alone permits nothing; rotating the key lapses every grant built on it.';
comment on column app.linkedin_delivery_capability_evidence.observed_at is 'Database time the operator recorded the evidence.';
create index linkedin_delivery_capability_evidence_current_idx on app.linkedin_delivery_capability_evidence(provider_connection_id,provider_workspace_id,recorded_at desc,id);

create table app.linkedin_delivery_authorizations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  provider_connection_id uuid not null,
  provider_workspace_id text not null,
  capability_evidence_id uuid not null,
  company_id uuid not null,
  physical_sender_id uuid not null,
  generation bigint not null,
  role_ids uuid[],
  effect_kinds text[] not null,
  member_ids uuid[] not null default '{}'::uuid[],
  valid_from timestamptz not null,
  valid_until timestamptz not null,
  consent_sha256 text not null,
  authorized_by_member_id uuid not null,
  idempotency_key uuid not null,
  correlation_id uuid not null,
  authorized_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_delivery_authorizations_pkey primary key(id),
  constraint linkedin_delivery_authorizations_generation_key unique(provider_connection_id,provider_workspace_id,generation),
  constraint linkedin_delivery_authorizations_idempotency_key unique(authorized_by_member_id,idempotency_key),
  constraint linkedin_delivery_authorizations_evidence_fkey foreign key(capability_evidence_id,provider_connection_id,provider_workspace_id) references app.linkedin_delivery_capability_evidence(id,provider_connection_id,provider_workspace_id) on delete restrict,
  constraint linkedin_delivery_authorizations_sender_fkey foreign key(company_id,physical_sender_id) references app.linkedin_sender_accounts(company_id,physical_sender_id) on delete restrict,
  constraint linkedin_delivery_authorizations_member_fkey foreign key(authorized_by_member_id) references app.members(id) on delete restrict,
  constraint linkedin_delivery_authorizations_generation_check check(generation>0),
  constraint linkedin_delivery_authorizations_kinds_check check(private.linkedin_delivery_effect_kinds_valid(effect_kinds)),
  constraint linkedin_delivery_authorizations_roles_check check(role_ids is null or (pg_catalog.cardinality(role_ids) between 1 and 100 and pg_catalog.array_ndims(role_ids)=1 and pg_catalog.array_position(role_ids,null) is null)),
  constraint linkedin_delivery_authorizations_members_check check(pg_catalog.cardinality(member_ids)<=50 and pg_catalog.array_position(member_ids,null) is null
    and (pg_catalog.cardinality(member_ids)>0)=('manual_reply'=any(effect_kinds))),
  constraint linkedin_delivery_authorizations_window_check check(valid_until>valid_from and valid_until<=valid_from+interval '90 days' and valid_from<=authorized_at+interval '1 minute'),
  constraint linkedin_delivery_authorizations_consent_check check(consent_sha256 ~ '^[a-f0-9]{64}$')
);
comment on table app.linkedin_delivery_authorizations is 'Append-only, expiring operator grant of positive LinkedIn delivery for one physical sender within one Company, pinned to capability evidence and the hiring manager''s written consent digest. Generations count per workspace; the current grant for a Company and sender is its highest generation, so an older grant never resurrects.';
comment on column app.linkedin_delivery_authorizations.role_ids is 'Null grants every Role of the Company; otherwise only the listed Roles.';
comment on column app.linkedin_delivery_authorizations.member_ids is 'Members who may write manual replies as the hiring manager. Nonempty exactly when manual_reply is granted.';
create index linkedin_delivery_authorizations_scope_idx on app.linkedin_delivery_authorizations(company_id,physical_sender_id,generation desc);

create table app.linkedin_delivery_authorization_revocations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  authorization_id uuid not null,
  reason_code text not null,
  revoked_by_member_id uuid not null,
  idempotency_key uuid not null,
  correlation_id uuid not null,
  revoked_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_delivery_authorization_revocations_pkey primary key(id),
  constraint linkedin_delivery_authorization_revocations_authorization_key unique(authorization_id),
  constraint linkedin_delivery_authorization_revocations_idempotency_key unique(revoked_by_member_id,idempotency_key),
  constraint linkedin_delivery_authorization_revocations_authorization_fkey foreign key(authorization_id) references app.linkedin_delivery_authorizations(id) on delete restrict,
  constraint linkedin_delivery_authorization_revocations_member_fkey foreign key(revoked_by_member_id) references app.members(id) on delete restrict,
  constraint linkedin_delivery_authorization_revocations_reason_check check(reason_code ~ '^[a-z][a-z0-9_]{0,59}$')
);
comment on table app.linkedin_delivery_authorization_revocations is 'Append-only revocation of one LinkedIn delivery grant, immediately terminal for every later admission and mark.';

create table app.linkedin_delivery_policy (
  policy_key text not null,
  time_zone text not null,
  window_start_minute integer not null,
  window_end_minute integer not null,
  invite_daily_cap integer not null,
  invite_weekly_cap integer not null,
  message_daily_cap integer not null,
  manual_reply_reserve integer not null,
  provider_spacing_seconds integer not null,
  provider_cooldown_seconds integer not null,
  constraint linkedin_delivery_policy_pkey primary key(policy_key),
  constraint linkedin_delivery_policy_key_check check(policy_key='default'),
  constraint linkedin_delivery_policy_zone_check check(time_zone='America/Toronto'),
  constraint linkedin_delivery_policy_window_check check(window_start_minute between 0 and 1439 and window_end_minute between window_start_minute+1 and 1440),
  constraint linkedin_delivery_policy_caps_check check(invite_daily_cap between 0 and 100 and invite_weekly_cap between invite_daily_cap and 500
    and message_daily_cap between 0 and 200 and manual_reply_reserve between 0 and message_daily_cap),
  constraint linkedin_delivery_policy_gate_check check(provider_spacing_seconds between 0 and 300 and provider_cooldown_seconds between 60 and 3600)
);
comment on table app.linkedin_delivery_policy is 'Per-sender LinkedIn capacity as data, seeded by migration. Budget days are America/Toronto calendar days; the send window is [start,end) local minutes. The message cap counts automated and manual messages; the reserve is kept for manual replies.';
insert into app.linkedin_delivery_policy(policy_key,time_zone,window_start_minute,window_end_minute,invite_daily_cap,invite_weekly_cap,message_daily_cap,manual_reply_reserve,provider_spacing_seconds,provider_cooldown_seconds)
values('default','America/Toronto',540,1200,20,100,50,15,0,900);

create table app.linkedin_sender_action_budgets (
  physical_sender_id uuid not null,
  budget_day date not null,
  action_kind text not null,
  cap integer not null,
  manual_reserve integer not null,
  consumed integer not null default 0,
  refunded integer not null default 0,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_sender_action_budgets_pkey primary key(physical_sender_id,budget_day,action_kind),
  constraint linkedin_sender_action_budgets_sender_fkey foreign key(physical_sender_id) references app.linkedin_physical_senders(id) on delete restrict,
  constraint linkedin_sender_action_budgets_kind_check check(action_kind in ('invite','message')),
  constraint linkedin_sender_action_budgets_counts_check check(cap>=0 and manual_reserve between 0 and cap and consumed>=0 and refunded between 0 and consumed
    and consumed-refunded<=cap and (action_kind='message' or manual_reserve=0))
);
comment on table app.linkedin_sender_action_budgets is 'One physical sender''s LinkedIn actions per Toronto budget day. Cap and reserve are copied from policy when the day opens. Both counters only grow; the day''s spend is consumed less refunded.';
comment on column app.linkedin_sender_action_budgets.refunded is 'Reservations returned because the provider definitely did not apply the effect (nothing sent before the mark, a 429, or a definite retryable rejection). Never after an acknowledgement, an unknown result or a lapsed mark.';

create table app.linkedin_action_admissions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  physical_sender_id uuid not null,
  budget_day date not null,
  action_kind text not null,
  source text not null,
  dispatch_id uuid,
  triage_reply_id uuid,
  reservation_number integer not null default 1,
  admitted_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_action_admissions_pkey primary key(id),
  constraint linkedin_action_admissions_dispatch_key unique(dispatch_id,reservation_number),
  constraint linkedin_action_admissions_triage_reply_key unique(triage_reply_id),
  constraint linkedin_action_admissions_budget_fkey foreign key(physical_sender_id,budget_day,action_kind) references app.linkedin_sender_action_budgets(physical_sender_id,budget_day,action_kind) on delete restrict,
  constraint linkedin_action_admissions_triage_reply_fkey foreign key(triage_reply_id) references app.linkedin_triage_replies(id) on delete restrict,
  constraint linkedin_action_admissions_source_check check((source='automated' and dispatch_id is not null and triage_reply_id is null)
    or (source='manual_reply' and action_kind='message' and triage_reply_id is not null and dispatch_id is null)),
  constraint linkedin_action_admissions_reservation_check check(reservation_number>0 and (triage_reply_id is null or reservation_number=1))
);
comment on table app.linkedin_action_admissions is 'Append-only budget reservations. A reservation is spent when admitted, even when the worker crashes before the provider request; only a recorded definite provider rejection refunds it, and a requeued dispatch then reserves again.';

create table app.linkedin_action_refunds (
  admission_id uuid not null,
  reason text not null,
  refunded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_action_refunds_pkey primary key(admission_id),
  constraint linkedin_action_refunds_admission_fkey foreign key(admission_id) references app.linkedin_action_admissions(id) on delete restrict,
  constraint linkedin_action_refunds_reason_check check(reason in ('not_dispatched','rate_limited','retryable','refused','operator_required','deferred','carried_over'))
);
comment on table app.linkedin_action_refunds is 'Append-only refund of one automated reservation that provably reached no provider: a definite provider non-application, a refusal or operator review recorded before the mark, a requeued import held back while its stage takes no import, or a reservation carried over from an earlier budget day and replaced by one on the current day. Manual replies, unknown results, acknowledgements and lapsed marks are never refunded.';

create table app.linkedin_delivery_effect_admissions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  authorization_id uuid not null,
  authorization_generation bigint not null,
  capability_evidence_id uuid not null,
  company_id uuid not null,
  physical_sender_id uuid not null,
  role_id uuid not null,
  effect_kind text not null,
  dispatch_id uuid,
  triage_reply_id uuid,
  claim_generation bigint not null,
  correlation_id uuid,
  admitted_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_delivery_effect_admissions_pkey primary key(id),
  constraint linkedin_delivery_effect_admissions_dispatch_key unique(dispatch_id,claim_generation),
  constraint linkedin_delivery_effect_admissions_triage_reply_key unique(triage_reply_id,claim_generation),
  constraint linkedin_delivery_effect_admissions_authorization_fkey foreign key(authorization_id) references app.linkedin_delivery_authorizations(id) on delete restrict,
  constraint linkedin_delivery_effect_admissions_evidence_fkey foreign key(capability_evidence_id) references app.linkedin_delivery_capability_evidence(id) on delete restrict,
  constraint linkedin_delivery_effect_admissions_triage_reply_fkey foreign key(triage_reply_id) references app.linkedin_triage_replies(id) on delete restrict,
  constraint linkedin_delivery_effect_admissions_kind_check check(effect_kind in ('campaign_restart','invite_import','invite_start','manual_reply','message_import','message_start')),
  constraint linkedin_delivery_effect_admissions_subject_check check(((dispatch_id is null)<>(triage_reply_id is null)) and (effect_kind='manual_reply')=(triage_reply_id is not null) and claim_generation>0)
);
comment on table app.linkedin_delivery_effect_admissions is 'Append-only record of the exact grant generation and evidence that admitted one positive effect claim. Admission is necessary, never sufficient: the possible-dispatch mark reruns every fence.';

create table app.linkedin_provider_gates (
  provider_connection_id uuid not null,
  provider_workspace_id text not null,
  next_allowed_at timestamptz not null default pg_catalog.transaction_timestamp(),
  cooldown_until timestamptz,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_provider_gates_pkey primary key(provider_connection_id,provider_workspace_id),
  constraint linkedin_provider_gates_workspace_fkey foreign key(provider_connection_id,provider_workspace_id) references app.linkedin_company_workspaces(provider_connection_id,provider_workspace_id) on delete restrict
);
comment on table app.linkedin_provider_gates is 'Per-workspace pacing for positive HeyReach mutations: minimum spacing and a 429 cooldown capped by policy. Negative controls and reply settlement never consult it.';

create table app.linkedin_role_delivery_cursors (
  physical_sender_id uuid not null,
  role_id uuid not null,
  company_id uuid not null,
  last_served_at timestamptz not null,
  constraint linkedin_role_delivery_cursors_pkey primary key(physical_sender_id,role_id),
  constraint linkedin_role_delivery_cursors_sender_fkey foreign key(physical_sender_id) references app.linkedin_physical_senders(id) on delete restrict,
  constraint linkedin_role_delivery_cursors_role_fkey foreign key(company_id,role_id) references app.roles(company_id,id) on delete restrict
);
comment on table app.linkedin_role_delivery_cursors is 'Round-robin position of each Role on a physical sender. One cursor per Role, so several versions or stages never multiply a Role''s share.';

do $tables$
declare table_name text;
begin
  foreach table_name in array array['linkedin_delivery_capability_evidence','linkedin_delivery_authorizations','linkedin_delivery_authorization_revocations',
    'linkedin_delivery_policy','linkedin_sender_action_budgets','linkedin_action_admissions','linkedin_action_refunds','linkedin_delivery_effect_admissions','linkedin_provider_gates','linkedin_role_delivery_cursors'] loop
    execute pg_catalog.format('alter table app.%I enable row level security',table_name);
    execute pg_catalog.format('revoke all on app.%I from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',table_name);
    execute pg_catalog.format('grant select on app.%I to provena_backup',table_name);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using(true)',table_name);
  end loop;
end
$tables$;

create function private.guard_linkedin_delivery_authority_history() returns trigger
language plpgsql security definer set search_path='' as $function$
begin
  raise exception using errcode='55000',message='LinkedIn delivery authority and admission history is append-only';
end
$function$;
comment on function private.guard_linkedin_delivery_authority_history() is 'Evidence, grants, revocations and admissions cannot be rewritten or erased.';
create trigger linkedin_delivery_capability_evidence_immutable before update or delete on app.linkedin_delivery_capability_evidence for each row execute function private.guard_linkedin_delivery_authority_history();
create trigger linkedin_delivery_authorizations_immutable before update or delete on app.linkedin_delivery_authorizations for each row execute function private.guard_linkedin_delivery_authority_history();
create trigger linkedin_delivery_authorization_revocations_immutable before update or delete on app.linkedin_delivery_authorization_revocations for each row execute function private.guard_linkedin_delivery_authority_history();
create trigger linkedin_action_admissions_immutable before update or delete on app.linkedin_action_admissions for each row execute function private.guard_linkedin_delivery_authority_history();
create trigger linkedin_action_refunds_immutable before update or delete on app.linkedin_action_refunds for each row execute function private.guard_linkedin_delivery_authority_history();
create trigger linkedin_delivery_effect_admissions_immutable before update or delete on app.linkedin_delivery_effect_admissions for each row execute function private.guard_linkedin_delivery_authority_history();

create function private.guard_linkedin_sender_action_budget() returns trigger
language plpgsql security definer set search_path='' as $function$
begin
  if tg_op='DELETE' or (new.physical_sender_id,new.budget_day,new.action_kind,new.cap,new.manual_reserve) is distinct from (old.physical_sender_id,old.budget_day,old.action_kind,old.cap,old.manual_reserve)
    or new.consumed<old.consumed or new.refunded<old.refunded then
    raise exception using errcode='55000',message='LinkedIn sender budget counters only grow';
  end if;
  return new;
end
$function$;
comment on function private.guard_linkedin_sender_action_budget() is 'A budget day keeps its cap and reserve; consumption and refunds only grow, so a refund is a new fact, never an erased reservation.';
create trigger linkedin_sender_action_budgets_guard before update or delete on app.linkedin_sender_action_budgets for each row execute function private.guard_linkedin_sender_action_budget();

create function private.linkedin_delivery_policy_row() returns app.linkedin_delivery_policy
language sql stable security definer set search_path='' as $function$
  select policy.* from app.linkedin_delivery_policy policy where policy.policy_key='default';
$function$;
comment on function private.linkedin_delivery_policy_row() is 'The seeded LinkedIn capacity policy.';

create function private.linkedin_budget_day(p_at timestamptz) returns date
language sql stable security definer set search_path='' as $function$
  select (p_at at time zone policy.time_zone)::date from app.linkedin_delivery_policy policy where policy.policy_key='default';
$function$;
comment on function private.linkedin_budget_day(timestamptz) is 'The America/Toronto calendar day an instant falls on.';

create function private.linkedin_next_budget_day_start(p_at timestamptz) returns timestamptz
language sql stable security definer set search_path='' as $function$
  select private.sending_wall_time(private.linkedin_budget_day(p_at)+1,0,policy.time_zone) from app.linkedin_delivery_policy policy where policy.policy_key='default';
$function$;
comment on function private.linkedin_next_budget_day_start(timestamptz) is 'Local midnight that opens the next Toronto budget day. Toronto transitions happen at 02:00, so midnight is never skipped or repeated.';

create function private.linkedin_next_window_slot(p_at timestamptz) returns timestamptz
language plpgsql stable security definer set search_path='' as $function$
declare policy_row app.linkedin_delivery_policy%rowtype; local_value timestamp; minute_value integer;
begin
  if p_at is null then return null; end if;
  policy_row:=private.linkedin_delivery_policy_row();
  local_value:=p_at at time zone policy_row.time_zone;
  minute_value:=extract(hour from local_value)::integer*60+extract(minute from local_value)::integer;
  if minute_value>=policy_row.window_start_minute and minute_value<policy_row.window_end_minute then return p_at; end if;
  if minute_value<policy_row.window_start_minute then return private.sending_wall_time(local_value::date,policy_row.window_start_minute,policy_row.time_zone); end if;
  return private.sending_wall_time(local_value::date+1,policy_row.window_start_minute,policy_row.time_zone);
end
$function$;
comment on function private.linkedin_next_window_slot(timestamptz) is 'The instant itself when it falls inside the Toronto send window [09:00,20:00), otherwise the next 09:00 local. Absolute intervals added before calling it (24 hours, never 1 day) keep DST arithmetic exact.';

create function private.linkedin_delivery_current_authorization(p_physical_sender_id uuid,p_company_id uuid) returns app.linkedin_delivery_authorizations
language sql stable security definer set search_path='' as $function$
  select grant_row.* from app.linkedin_delivery_authorizations grant_row
  where grant_row.physical_sender_id=p_physical_sender_id and grant_row.company_id=p_company_id
  order by grant_row.generation desc,grant_row.authorized_at desc limit 1;
$function$;
comment on function private.linkedin_delivery_current_authorization(uuid,uuid) is 'The highest-generation grant for one Company and physical sender, revoked or not. A revoked or expired newest grant never falls back to an older one.';

create function private.linkedin_delivery_authority_refusal(p_physical_sender_id uuid,p_company_id uuid,p_role_id uuid,p_kind text,p_member_id uuid) returns text
language plpgsql stable security definer set search_path='' as $function$
declare
  grant_row app.linkedin_delivery_authorizations%rowtype;
  evidence_row app.linkedin_delivery_capability_evidence%rowtype;
  now_value timestamptz:=pg_catalog.clock_timestamp();
begin
  if p_physical_sender_id is null or p_company_id is null or p_role_id is null or p_kind is null then return 'authority_missing'; end if;
  grant_row:=private.linkedin_delivery_current_authorization(p_physical_sender_id,p_company_id);
  if grant_row.id is null then return 'authority_missing'; end if;
  if exists(select 1 from app.linkedin_delivery_authorization_revocations revocation where revocation.authorization_id=grant_row.id) then return 'authority_revoked'; end if;
  select * into evidence_row from app.linkedin_delivery_capability_evidence where id=grant_row.capability_evidence_id;
  if grant_row.valid_from>now_value or grant_row.valid_until<=now_value or evidence_row.valid_until<=now_value then return 'authority_expired'; end if;
  if not (p_kind=any(grant_row.effect_kinds)) or (grant_row.role_ids is not null and not (p_role_id=any(grant_row.role_ids)))
    or (p_kind='manual_reply' and (p_member_id is null or not (p_member_id=any(grant_row.member_ids))))
    or not exists(select 1 from app.roles role where role.id=p_role_id and role.company_id=p_company_id)
    or not exists(select 1 from app.linkedin_company_workspaces workspace where workspace.company_id=p_company_id
      and workspace.provider_connection_id=grant_row.provider_connection_id and workspace.provider_workspace_id=grant_row.provider_workspace_id)
  then return 'scope_mismatch'; end if;
  if private.linkedin_delivery_required_capabilities(p_kind) is null or not (private.linkedin_delivery_required_capabilities(p_kind)<@evidence_row.capabilities) then return 'capability_unproven'; end if;
  return null;
end
$function$;
comment on function private.linkedin_delivery_authority_refusal(uuid,uuid,uuid,text,uuid) is 'Null when the newest grant for this Company and sender is unrevoked, inside its window and its evidence''s window, covers the Role, kind (and named Member for manual replies), and the evidence proves every fact the kind needs. Never checks the credential binding; the dispatch marks do.';

create function private.linkedin_delivery_authority_is_current(p_physical_sender_id uuid,p_company_id uuid,p_role_id uuid,p_kind text) returns boolean
language sql stable security definer set search_path='' as $function$
  select p_kind<>'manual_reply' and private.linkedin_delivery_authority_refusal(p_physical_sender_id,p_company_id,p_role_id,p_kind,null) is null;
$function$;
comment on function private.linkedin_delivery_authority_is_current(uuid,uuid,uuid,text) is 'Whether a current grant covers one automated effect kind. Manual replies need a named Member and use linkedin_manual_reply_authority_is_current. No runtime grant.';

create function private.linkedin_delivery_credential_matches(p_physical_sender_id uuid,p_company_id uuid,p_credential_sha256 text) returns boolean
language sql stable security definer set search_path='' as $function$
  select coalesce((select evidence.credential_sha256=p_credential_sha256
    from app.linkedin_delivery_capability_evidence evidence
    where evidence.id=(private.linkedin_delivery_current_authorization(p_physical_sender_id,p_company_id)).capability_evidence_id),false)
    and coalesce(p_credential_sha256 ~ '^[a-f0-9]{64}$',false);
$function$;
comment on function private.linkedin_delivery_credential_matches(uuid,uuid,text) is 'The worker''s HeyReach key hash equals the hash bound to the current grant''s evidence. Rotating the key lapses authority.';

create function private.reserve_linkedin_action_budget(p_physical_sender_id uuid,p_action_kind text,p_source text,p_dispatch_id uuid,p_triage_reply_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare
  policy_row app.linkedin_delivery_policy%rowtype:=private.linkedin_delivery_policy_row();
  now_value timestamptz:=pg_catalog.clock_timestamp();
  day_value date;
  budget_row app.linkedin_sender_action_budgets%rowtype;
  existing_id uuid;
  next_number integer;
  weekly integer;
  created_id uuid:=pg_catalog.gen_random_uuid();
begin
  select admission.id into existing_id from app.linkedin_action_admissions admission
  where ((p_dispatch_id is not null and admission.dispatch_id=p_dispatch_id) or (p_triage_reply_id is not null and admission.triage_reply_id=p_triage_reply_id))
    and not exists(select 1 from app.linkedin_action_refunds refund where refund.admission_id=admission.id)
  order by admission.reservation_number desc limit 1;
  if existing_id is not null then return pg_catalog.jsonb_build_object('outcome','reserved','admissionId',existing_id); end if;
  select coalesce(pg_catalog.max(admission.reservation_number),0)+1 into next_number from app.linkedin_action_admissions admission
  where (p_dispatch_id is not null and admission.dispatch_id=p_dispatch_id) or (p_triage_reply_id is not null and admission.triage_reply_id=p_triage_reply_id);
  if p_triage_reply_id is not null and next_number>1 then return pg_catalog.jsonb_build_object('outcome','exhausted','retryAt',private.linkedin_next_budget_day_start(now_value)); end if;
  day_value:=private.linkedin_budget_day(now_value);
  insert into app.linkedin_sender_action_budgets(physical_sender_id,budget_day,action_kind,cap,manual_reserve)
  values(p_physical_sender_id,day_value,p_action_kind,case when p_action_kind='invite' then policy_row.invite_daily_cap else policy_row.message_daily_cap end,
    case when p_action_kind='invite' then 0 else policy_row.manual_reply_reserve end)
  on conflict(physical_sender_id,budget_day,action_kind) do nothing;
  select * into budget_row from app.linkedin_sender_action_budgets where physical_sender_id=p_physical_sender_id and budget_day=day_value and action_kind=p_action_kind for update;
  if p_action_kind='invite' then
    select coalesce(pg_catalog.sum(budget.consumed-budget.refunded),0)::integer into weekly from app.linkedin_sender_action_budgets budget
    where budget.physical_sender_id=p_physical_sender_id and budget.action_kind='invite' and budget.budget_day between day_value-6 and day_value;
  end if;
  if (p_action_kind='invite' and (budget_row.consumed-budget_row.refunded>=budget_row.cap or weekly>=policy_row.invite_weekly_cap))
    or (p_action_kind='message' and p_source='automated' and budget_row.consumed-budget_row.refunded>=budget_row.cap-budget_row.manual_reserve)
    or (p_action_kind='message' and p_source='manual_reply' and budget_row.consumed-budget_row.refunded>=budget_row.cap) then
    return pg_catalog.jsonb_build_object('outcome','exhausted','retryAt',private.linkedin_next_budget_day_start(now_value));
  end if;
  update app.linkedin_sender_action_budgets set consumed=consumed+1,updated_at=now_value
  where physical_sender_id=p_physical_sender_id and budget_day=day_value and action_kind=p_action_kind;
  insert into app.linkedin_action_admissions(id,physical_sender_id,budget_day,action_kind,source,dispatch_id,triage_reply_id,reservation_number,admitted_at)
  values(created_id,p_physical_sender_id,day_value,p_action_kind,p_source,p_dispatch_id,p_triage_reply_id,next_number,now_value);
  return pg_catalog.jsonb_build_object('outcome','reserved','admissionId',created_id);
end
$function$;
comment on function private.reserve_linkedin_action_budget(uuid,text,text,uuid,uuid) is 'Spend one action of the sender''s Toronto budget day (consumed less refunded): invites within the daily and rolling seven-day caps, automated messages within the cap less the manual reserve, manual replies within the full cap. Exhaustion names the next budget day. Returns the live (unrefunded) reservation of a dispatch or reply when one exists; a refunded dispatch reserves again. Caller holds the sender authority lock.';

create function private.refund_linkedin_action_reservation(p_dispatch_id uuid,p_reason text) returns boolean
language plpgsql volatile security definer set search_path='' as $function$
declare admission_row app.linkedin_action_admissions%rowtype;
begin
  select admission.* into admission_row from app.linkedin_action_admissions admission
  where admission.dispatch_id=p_dispatch_id and not exists(select 1 from app.linkedin_action_refunds refund where refund.admission_id=admission.id)
  order by admission.reservation_number desc limit 1;
  if admission_row.id is null then return false; end if;
  insert into app.linkedin_action_refunds(admission_id,reason,refunded_at) values(admission_row.id,p_reason,pg_catalog.clock_timestamp());
  update app.linkedin_sender_action_budgets set refunded=refunded+1,updated_at=pg_catalog.clock_timestamp()
  where physical_sender_id=admission_row.physical_sender_id and budget_day=admission_row.budget_day and action_kind=admission_row.action_kind;
  return true;
end
$function$;
comment on function private.refund_linkedin_action_reservation(uuid,text) is 'Return a dispatch''s live reservation to the budget day it was spent from, only after the provider definitely did not apply the effect. Caller holds the dispatch.';

grant usage on schema private to provena_release_operator;

create function private.record_linkedin_delivery_capability_evidence(p_provider_connection_id uuid,p_workspace_id text,p_credential_sha256 text,p_evidence_sha256 text,
  p_capabilities text[],p_valid_until timestamptz,p_actor_member_id uuid,p_idempotency_key uuid,p_correlation_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare
  existing app.linkedin_delivery_capability_evidence%rowtype;
  sorted_value text[];
  created_id uuid:=pg_catalog.gen_random_uuid();
  now_value timestamptz:=pg_catalog.clock_timestamp();
begin
  if p_provider_connection_id is null or p_workspace_id is null or p_credential_sha256 is null or p_evidence_sha256 is null or p_capabilities is null
    or p_valid_until is null or p_actor_member_id is null or p_idempotency_key is null or p_correlation_id is null
    or pg_catalog.array_position(p_capabilities,null) is not null then return '{"outcome":"invalid_input"}'::jsonb; end if;
  select pg_catalog.array_agg(distinct item order by item) into sorted_value from pg_catalog.unnest(p_capabilities) item;
  if p_credential_sha256 !~ '^[a-f0-9]{64}$' or p_evidence_sha256 !~ '^[a-f0-9]{64}$' or pg_catalog.cardinality(sorted_value)<>pg_catalog.cardinality(p_capabilities)
    or not private.linkedin_delivery_capabilities_valid(sorted_value) or pg_catalog.length(p_workspace_id) not between 1 and 200 then return '{"outcome":"invalid_input"}'::jsonb; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('linkedin_delivery_evidence:'||p_actor_member_id::text||':'||p_idempotency_key::text,0));
  select * into existing from app.linkedin_delivery_capability_evidence where recorded_by_member_id=p_actor_member_id and idempotency_key=p_idempotency_key;
  if existing.id is not null then
    return pg_catalog.jsonb_build_object('outcome',case when existing.provider_connection_id=p_provider_connection_id and existing.provider_workspace_id=p_workspace_id
      and existing.credential_sha256=p_credential_sha256 and existing.evidence_sha256=p_evidence_sha256 and existing.capabilities=sorted_value and existing.valid_until=p_valid_until
      then 'replayed' else 'conflict' end,'evidenceId',existing.id);
  end if;
  if p_valid_until<=now_value or p_valid_until>now_value+interval '90 days'
    or not exists(select 1 from app.members member where member.id=p_actor_member_id and member.status='active')
    or not exists(select 1 from app.provider_connections connection join app.linkedin_company_workspaces workspace on workspace.provider_connection_id=connection.id
      where connection.id=p_provider_connection_id and connection.provider='heyreach' and connection.status='connected' and connection.revoked_at is null
        and workspace.provider_workspace_id=p_workspace_id) then
    return '{"outcome":"refused"}'::jsonb;
  end if;
  insert into app.linkedin_delivery_capability_evidence(id,provider_connection_id,provider_workspace_id,credential_sha256,capabilities,evidence_sha256,observed_at,valid_until,
    recorded_by_member_id,idempotency_key,correlation_id,recorded_at)
  values(created_id,p_provider_connection_id,p_workspace_id,p_credential_sha256,sorted_value,p_evidence_sha256,now_value,p_valid_until,p_actor_member_id,p_idempotency_key,p_correlation_id,now_value);
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
  values('linkedin.delivery_capability_recorded','linkedin_delivery_capability_evidence',created_id,'system',p_correlation_id,
    pg_catalog.jsonb_build_object('providerConnectionId',p_provider_connection_id,'recordedByMemberId',p_actor_member_id,'capabilities',sorted_value,'validUntil',p_valid_until),now_value);
  return pg_catalog.jsonb_build_object('outcome','recorded','evidenceId',created_id);
exception when check_violation or unique_violation or foreign_key_violation then
  return '{"outcome":"refused"}'::jsonb;
end
$function$;
comment on function private.record_linkedin_delivery_capability_evidence(uuid,text,text,text,text[],timestamptz,uuid,uuid,uuid) is 'Operator-only. Record which PRO-609 provider facts one HeyReach workspace demonstrated under one API key hash, for at most 90 days. Evidence grants nothing.';

create function private.authorize_linkedin_delivery(p_workspace_id text,p_physical_sender_id uuid,p_company_id uuid,p_role_ids uuid[],p_effect_kinds text[],p_member_ids uuid[],
  p_valid_from timestamptz,p_valid_until timestamptz,p_consent_sha256 text,p_actor_member_id uuid,p_idempotency_key uuid,p_correlation_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare
  existing app.linkedin_delivery_authorizations%rowtype;
  workspace_row app.linkedin_company_workspaces%rowtype;
  evidence_row app.linkedin_delivery_capability_evidence%rowtype;
  kinds_value text[];
  roles_value uuid[];
  members_value uuid[];
  kind_value text;
  generation_value bigint;
  created_id uuid:=pg_catalog.gen_random_uuid();
  now_value timestamptz;
begin
  if p_workspace_id is null or p_physical_sender_id is null or p_company_id is null or p_effect_kinds is null or p_member_ids is null or p_valid_from is null
    or p_valid_until is null or p_consent_sha256 is null or p_actor_member_id is null or p_idempotency_key is null or p_correlation_id is null
    or pg_catalog.array_position(p_effect_kinds,null) is not null or pg_catalog.array_position(p_member_ids,null) is not null
    or (p_role_ids is not null and (pg_catalog.cardinality(p_role_ids)=0 or pg_catalog.array_position(p_role_ids,null) is not null))
    or p_consent_sha256 !~ '^[a-f0-9]{64}$' then return '{"outcome":"invalid_input"}'::jsonb; end if;
  select pg_catalog.array_agg(distinct item order by item) into kinds_value from pg_catalog.unnest(p_effect_kinds) item;
  select coalesce(pg_catalog.array_agg(distinct item order by item),'{}'::uuid[]) into members_value from pg_catalog.unnest(p_member_ids) item;
  if p_role_ids is not null then select pg_catalog.array_agg(distinct item order by item) into roles_value from pg_catalog.unnest(p_role_ids) item; end if;
  if not private.linkedin_delivery_effect_kinds_valid(kinds_value) or pg_catalog.cardinality(kinds_value)<>pg_catalog.cardinality(p_effect_kinds)
    or pg_catalog.cardinality(members_value)<>pg_catalog.cardinality(p_member_ids) or pg_catalog.cardinality(roles_value) is distinct from pg_catalog.cardinality(p_role_ids)
    or (pg_catalog.cardinality(members_value)>0)<>('manual_reply'=any(kinds_value)) then return '{"outcome":"invalid_input"}'::jsonb; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('linkedin_delivery_authorization:'||p_actor_member_id::text||':'||p_idempotency_key::text,0));
  select * into existing from app.linkedin_delivery_authorizations where authorized_by_member_id=p_actor_member_id and idempotency_key=p_idempotency_key;
  if existing.id is not null then
    return pg_catalog.jsonb_build_object('outcome',case when existing.provider_workspace_id=p_workspace_id and existing.physical_sender_id=p_physical_sender_id
      and existing.company_id=p_company_id and existing.role_ids is not distinct from roles_value and existing.effect_kinds=kinds_value and existing.member_ids=members_value
      and existing.valid_from=p_valid_from and existing.valid_until=p_valid_until and existing.consent_sha256=p_consent_sha256
      then 'replayed' else 'conflict' end,'authorizationId',existing.id,'generation',existing.generation);
  end if;
  -- The sender authority lock serializes this grant with admission, marks and revocation.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('linkedin_delivery_authority:'||p_physical_sender_id::text,0));
  now_value:=pg_catalog.clock_timestamp();
  select * into workspace_row from app.linkedin_company_workspaces where company_id=p_company_id and provider_workspace_id=p_workspace_id;
  if workspace_row.company_id is null then return '{"outcome":"refused","code":"workspace_mismatch"}'::jsonb; end if;
  if not exists(select 1 from app.linkedin_sender_accounts account where account.company_id=p_company_id and account.physical_sender_id=p_physical_sender_id
    and account.provider_connection_id=workspace_row.provider_connection_id) then return '{"outcome":"refused","code":"sender_not_in_company"}'::jsonb; end if;
  if roles_value is not null and (select pg_catalog.count(*) from app.roles role where role.company_id=p_company_id and role.id=any(roles_value))<>pg_catalog.cardinality(roles_value) then
    return '{"outcome":"refused","code":"role_invalid"}'::jsonb;
  end if;
  if not exists(select 1 from app.members member where member.id=p_actor_member_id and member.status='active')
    or (select pg_catalog.count(*) from app.members member where member.id=any(members_value) and member.status='active')<>pg_catalog.cardinality(members_value) then
    return '{"outcome":"refused","code":"member_invalid"}'::jsonb;
  end if;
  select * into evidence_row from app.linkedin_delivery_capability_evidence evidence
  where evidence.provider_connection_id=workspace_row.provider_connection_id and evidence.provider_workspace_id=p_workspace_id and evidence.valid_until>now_value
  order by evidence.recorded_at desc,evidence.id limit 1;
  if evidence_row.id is null then return '{"outcome":"refused","code":"evidence_missing"}'::jsonb; end if;
  foreach kind_value in array kinds_value loop
    if not (private.linkedin_delivery_required_capabilities(kind_value)<@evidence_row.capabilities) then return '{"outcome":"refused","code":"capability_unproven"}'::jsonb; end if;
  end loop;
  if p_valid_from>now_value+interval '1 minute' or p_valid_until<=now_value or p_valid_until<=p_valid_from or p_valid_until>p_valid_from+interval '90 days'
    or p_valid_until>evidence_row.valid_until then return '{"outcome":"refused","code":"window_invalid"}'::jsonb; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('linkedin_delivery_generation:'||workspace_row.provider_connection_id::text||':'||p_workspace_id,0));
  select coalesce(pg_catalog.max(grant_row.generation),0)+1 into generation_value from app.linkedin_delivery_authorizations grant_row
  where grant_row.provider_connection_id=workspace_row.provider_connection_id and grant_row.provider_workspace_id=p_workspace_id;
  insert into app.linkedin_delivery_authorizations(id,provider_connection_id,provider_workspace_id,capability_evidence_id,company_id,physical_sender_id,generation,role_ids,
    effect_kinds,member_ids,valid_from,valid_until,consent_sha256,authorized_by_member_id,idempotency_key,correlation_id,authorized_at)
  values(created_id,workspace_row.provider_connection_id,p_workspace_id,evidence_row.id,p_company_id,p_physical_sender_id,generation_value,roles_value,
    kinds_value,members_value,p_valid_from,p_valid_until,p_consent_sha256,p_actor_member_id,p_idempotency_key,p_correlation_id,now_value);
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
  values('linkedin.delivery_authorized','linkedin_delivery_authorization',created_id,'system',p_correlation_id,
    pg_catalog.jsonb_build_object('companyId',p_company_id,'physicalSenderId',p_physical_sender_id,'generation',generation_value,'effectKinds',kinds_value,'roleIds',roles_value,
      'memberCount',pg_catalog.cardinality(members_value),'approvedByMemberId',p_actor_member_id,'validUntil',p_valid_until,'capabilityEvidenceId',evidence_row.id),now_value);
  return pg_catalog.jsonb_build_object('outcome','authorized','authorizationId',created_id,'generation',generation_value);
exception when check_violation or unique_violation or foreign_key_violation then
  return '{"outcome":"refused","code":"window_invalid"}'::jsonb;
end
$function$;
comment on function private.authorize_linkedin_delivery(text,uuid,uuid,uuid[],text[],uuid[],timestamptz,timestamptz,text,uuid,uuid,uuid) is 'Operator-only. Grant positive LinkedIn delivery for one physical sender within one Company (optionally named Roles; named Members for manual replies) for at most 90 days, bound to the newest unexpired capability evidence of the Company''s workspace and the hiring manager''s written consent digest.';

create function private.revoke_linkedin_delivery_authorization(p_authorization_id uuid,p_reason_code text,p_actor_member_id uuid,p_idempotency_key uuid,p_correlation_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare
  existing app.linkedin_delivery_authorization_revocations%rowtype;
  grant_row app.linkedin_delivery_authorizations%rowtype;
  created_id uuid:=pg_catalog.gen_random_uuid();
  now_value timestamptz;
begin
  if p_authorization_id is null or p_reason_code is null or p_actor_member_id is null or p_idempotency_key is null or p_correlation_id is null
    or p_reason_code !~ '^[a-z][a-z0-9_]{0,59}$' then return '{"outcome":"invalid_input"}'::jsonb; end if;
  select * into grant_row from app.linkedin_delivery_authorizations where id=p_authorization_id;
  if grant_row.id is null then return '{"outcome":"refused"}'::jsonb; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('linkedin_delivery_authority:'||grant_row.physical_sender_id::text,0));
  now_value:=pg_catalog.clock_timestamp();
  select * into existing from app.linkedin_delivery_authorization_revocations revocation
  where revocation.authorization_id=p_authorization_id or (revocation.revoked_by_member_id=p_actor_member_id and revocation.idempotency_key=p_idempotency_key)
  order by (revocation.authorization_id=p_authorization_id) desc limit 1;
  if existing.id is not null then
    return pg_catalog.jsonb_build_object('outcome',case when existing.authorization_id=p_authorization_id and existing.revoked_by_member_id=p_actor_member_id
      and existing.idempotency_key=p_idempotency_key and existing.reason_code=p_reason_code then 'replayed' else 'conflict' end,'revocationId',existing.id);
  end if;
  if not exists(select 1 from app.members member where member.id=p_actor_member_id and member.status='active') then return '{"outcome":"refused"}'::jsonb; end if;
  insert into app.linkedin_delivery_authorization_revocations(id,authorization_id,reason_code,revoked_by_member_id,idempotency_key,correlation_id,revoked_at)
  values(created_id,p_authorization_id,p_reason_code,p_actor_member_id,p_idempotency_key,p_correlation_id,now_value);
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
  values('linkedin.delivery_authorization_revoked','linkedin_delivery_authorization',p_authorization_id,'system',p_correlation_id,
    pg_catalog.jsonb_build_object('companyId',grant_row.company_id,'revocationId',created_id,'reasonCode',p_reason_code,'revokedByMemberId',p_actor_member_id),now_value);
  return pg_catalog.jsonb_build_object('outcome','revoked','revocationId',created_id);
exception when check_violation or unique_violation or foreign_key_violation then
  return '{"outcome":"refused"}'::jsonb;
end
$function$;
comment on function private.revoke_linkedin_delivery_authorization(uuid,text,uuid,uuid,uuid) is 'Operator-only. Revoke one grant under the same per-sender lock that admission and every positive mark take, so no admission or mark can straddle the revocation.';

create function private.load_linkedin_delivery_authority(p_company_id uuid,p_physical_sender_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $function$
declare grant_row app.linkedin_delivery_authorizations%rowtype; evidence_row app.linkedin_delivery_capability_evidence%rowtype;
begin
  if p_company_id is null or p_physical_sender_id is null then return '{"outcome":"invalid_input"}'::jsonb; end if;
  grant_row:=private.linkedin_delivery_current_authorization(p_physical_sender_id,p_company_id);
  if grant_row.id is null then return '{"outcome":"loaded","authorization":null}'::jsonb; end if;
  select * into evidence_row from app.linkedin_delivery_capability_evidence where id=grant_row.capability_evidence_id;
  return pg_catalog.jsonb_build_object('outcome','loaded','authorization',pg_catalog.jsonb_build_object('authorizationId',grant_row.id,'generation',grant_row.generation,
    'effectKinds',grant_row.effect_kinds,'roleIds',grant_row.role_ids,'memberIds',grant_row.member_ids,'validFrom',grant_row.valid_from,'validUntil',grant_row.valid_until,
    'revoked',exists(select 1 from app.linkedin_delivery_authorization_revocations revocation where revocation.authorization_id=grant_row.id),
    'evidenceId',evidence_row.id,'capabilities',(select pg_catalog.jsonb_object_agg(name,name=any(evidence_row.capabilities)) from pg_catalog.unnest(array['already_connected_readback','acceptance_timestamp',
      'calendar_readback','dispatch_point_of_no_return','p10','rate_limits','restart_after_resume','sequence_end_behaviour']) name)));
end
$function$;
comment on function private.load_linkedin_delivery_authority(uuid,uuid) is 'Operator-only read of the current grant for one Company and sender, with each provider capability as an explicit boolean. Credential hashes are never returned.';

do $positive_fence$
declare definition_value text; anchor_value text:=$anchor$    from app.linkedin_delivery_effect_subjects subject
    join app.linkedin_campaign_stages stage on stage.id=subject.stage_id$anchor$;
begin
  definition_value:=pg_catalog.pg_get_functiondef('private.linkedin_positive_effect_is_current(uuid)'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition_value)-pg_catalog.length(pg_catalog.replace(definition_value,anchor_value,'')))/pg_catalog.length(anchor_value)<>1
    or pg_catalog.strpos(definition_value,'private.linkedin_inbound_is_unsettled(participant.enrollment_id)')=0
  then raise exception 'LinkedIn positive effect fence anchor changed'; end if;
  execute pg_catalog.replace(definition_value,anchor_value,$guard$      and stage.status='prepared' and private.linkedin_campaign_stage_is_usable(stage.id)
      and not exists(select 1 from app.linkedin_sender_incidents incident where incident.sender_account_id=stage.sender_account_id and incident.resolved_at is null)
      and private.linkedin_delivery_authority_is_current(stage.physical_sender_id,stage.company_id,stage.role_id,stage.stage||'_'||subject.operation)
$guard$||anchor_value);
end
$positive_fence$;
comment on function private.linkedin_positive_effect_is_current(uuid) is 'Stale-positive fence for any positive dispatch: the subject must carry the current enabled activation generation, with no open stage pause execution and no stop execution, stop intent or unsettled inbound observation on any frozen recipient; the stage must be calendar-verified prepared on a healthy original sender with no open incident; and a current grant must cover the sender, Company, Role and effect kind. Missing facts are never current. No runtime grant.';

do $manual_reply_authority$
declare definition_value text; anchor_value text:='  select false;';
begin
  definition_value:=pg_catalog.pg_get_functiondef('private.linkedin_manual_reply_authority_is_current(uuid,uuid)'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition_value)-pg_catalog.length(pg_catalog.replace(definition_value,anchor_value,'')))/pg_catalog.length(anchor_value)<>1
  then raise exception 'LinkedIn manual reply authority anchor changed'; end if;
  execute pg_catalog.replace(definition_value,anchor_value,$new$  select coalesce((select private.linkedin_delivery_authority_refusal(poll.physical_sender_id,poll.company_id,poll.role_id,'manual_reply',p_author_member_id) is null
    from app.linkedin_inbox_polls poll where poll.id=p_poll_id),false);$new$);
end
$manual_reply_authority$;
comment on function private.linkedin_manual_reply_authority_is_current(uuid,uuid) is 'Whether a current grant for the poll''s original physical sender and Company covers its Role, the manual_reply kind and this author by name. The credential binding and budget are checked at the possible-dispatch mark.';

alter table app.linkedin_triage_replies add column deferred_until timestamptz;
comment on column app.linkedin_triage_replies.deferred_until is 'Set when the sender''s message budget was spent at the possible-dispatch mark: the send went back to queued, unsent, and is not claimed again before the next Toronto budget day.';

do $reply_deferral$
declare definition_value text; anchor_value text;
begin
  anchor_value:=$anchor$  update app.linkedin_triage_replies set state='claimed',claim_token=p_claim_token,$anchor$;
  definition_value:=pg_catalog.pg_get_functiondef('private.claim_linkedin_triage_reply(uuid,uuid,integer)'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition_value)-pg_catalog.length(pg_catalog.replace(definition_value,anchor_value,'')))/pg_catalog.length(anchor_value)<>1 then raise exception 'LinkedIn reply claim deferral anchor changed'; end if;
  execute pg_catalog.replace(definition_value,anchor_value,$guard$  if send_row.deferred_until>now_value then return pg_catalog.jsonb_build_object('outcome','busy','retryAt',send_row.deferred_until); end if;
$guard$||anchor_value);
  anchor_value:=$anchor$where send.state='queued' and send.created_at<=pg_catalog.clock_timestamp()-interval '2 minutes'$anchor$;
  definition_value:=pg_catalog.pg_get_functiondef('private.list_linkedin_triage_replies_due(integer)'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition_value)-pg_catalog.length(pg_catalog.replace(definition_value,anchor_value,'')))/pg_catalog.length(anchor_value)<>1 then raise exception 'LinkedIn reply due deferral anchor changed'; end if;
  execute pg_catalog.replace(definition_value,anchor_value,anchor_value||' and (send.deferred_until is null or send.deferred_until<=pg_catalog.clock_timestamp())');
end
$reply_deferral$;

create or replace function private.mark_linkedin_triage_reply_dispatching(p_send_id uuid,p_claim_token uuid,p_claim_generation bigint) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
begin
  -- Pre-450 workers cannot prove the credential binding or spend the message
  -- budget. Leave the claim untouched: the lease lapses, the sweep requeues
  -- the unsent reply and a current worker marks it through the new overload.
  if p_send_id is null or p_claim_token is null or p_claim_generation is null then return '{"outcome":"invalid_request"}'::jsonb; end if;
  return '{"outcome":"stale"}'::jsonb;
end
$function$;
comment on function private.mark_linkedin_triage_reply_dispatching(uuid,uuid,bigint) is 'Retired rolling-compatibility signature. Always stale without writing; possible dispatch requires the credential-bound overload.';

create function private.mark_linkedin_triage_reply_dispatching(p_send_id uuid,p_claim_token uuid,p_claim_generation bigint,p_credential_sha256 text) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare
  send_row app.linkedin_triage_replies%rowtype;
  poll_row app.linkedin_inbox_polls%rowtype;
  grant_row app.linkedin_delivery_authorizations%rowtype;
  refusal text;
  budget_value jsonb;
  now_value timestamptz;
begin
  if p_send_id is null or p_claim_token is null or p_claim_generation is null or p_credential_sha256 is null or p_credential_sha256 !~ '^[a-f0-9]{64}$' then return '{"outcome":"invalid_request"}'::jsonb; end if;
  select * into send_row from app.linkedin_triage_replies where id=p_send_id;
  if not found then return '{"outcome":"not_found"}'::jsonb; end if;
  select * into poll_row from app.linkedin_inbox_polls where id=send_row.poll_id;
  -- The sender authority lock is always taken before any row lock; revocation
  -- and every positive LinkedIn mark share it.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('linkedin_delivery_authority:'||send_row.physical_sender_id::text,0));
  perform 1 from app.candidacies where id=send_row.candidacy_id for key share;
  perform 1 from app.sequence_enrollments where id=poll_row.enrollment_id for share;
  perform 1 from app.linkedin_inbox_polls where id=send_row.poll_id for share;
  perform 1 from private.lock_triage_thread(send_row.conversation_id,'key_share');
  select * into send_row from app.linkedin_triage_replies where id=p_send_id for update;
  perform 1 from app.linkedin_sender_accounts where id=send_row.sender_account_id for share;
  now_value:=pg_catalog.clock_timestamp();
  if send_row.state<>'claimed' or send_row.claim_token is distinct from p_claim_token or send_row.claim_generation<>p_claim_generation
    or send_row.lease_expires_at<=now_value then return '{"outcome":"stale"}'::jsonb; end if;
  refusal:=private.linkedin_triage_reply_refusal(send_row.conversation_id,send_row.person_id,send_row.author_member_id);
  if refusal is null and (select poll.id from app.linkedin_inbox_polls poll where poll.id=private.linkedin_triage_reply_poll(send_row.conversation_id)) is distinct from send_row.poll_id then
    refusal:='thread_binding_unproven';
  end if;
  -- A queued reply answers what the Member saw. If the candidate wrote since,
  -- it is refused unsent rather than delivered out of context.
  if refusal is null and private.linkedin_triage_inbound_after(send_row.conversation_id,send_row.expected_latest_message_id) then
    refusal:='thread_changed';
  end if;
  if refusal is null and not private.linkedin_delivery_credential_matches(send_row.physical_sender_id,send_row.company_id,p_credential_sha256) then refusal:='authority_unavailable'; end if;
  if refusal is not null then
    update app.linkedin_triage_replies set state='refused',refusal_code=refusal,claim_token=null,lease_expires_at=null,completed_at=now_value,updated_at=now_value where id=p_send_id;
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    values('linkedin.triage_reply_refused','linkedin_triage_reply',p_send_id,'system',send_row.correlation_id,
      pg_catalog.jsonb_build_object('refusalCode',refusal,'decidedAt','dispatch'),pg_catalog.transaction_timestamp());
    return pg_catalog.jsonb_build_object('outcome','refused','code',refusal);
  end if;
  budget_value:=private.reserve_linkedin_action_budget(send_row.physical_sender_id,'message','manual_reply',null,send_row.id);
  if budget_value->>'outcome'<>'reserved' then
    update app.linkedin_triage_replies set state='queued',claim_token=null,lease_expires_at=null,deferred_until=(budget_value->>'retryAt')::timestamptz,updated_at=now_value where id=p_send_id;
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    values('linkedin.triage_reply_deferred','linkedin_triage_reply',p_send_id,'system',send_row.correlation_id,
      pg_catalog.jsonb_build_object('deferralCode','deferred_budget','retryAt',budget_value->'retryAt'),pg_catalog.transaction_timestamp());
    return pg_catalog.jsonb_build_object('outcome','deferred_budget','retryAt',budget_value->'retryAt');
  end if;
  grant_row:=private.linkedin_delivery_current_authorization(send_row.physical_sender_id,send_row.company_id);
  insert into app.linkedin_delivery_effect_admissions(authorization_id,authorization_generation,capability_evidence_id,company_id,physical_sender_id,role_id,effect_kind,
    triage_reply_id,claim_generation,correlation_id,admitted_at)
  values(grant_row.id,grant_row.generation,grant_row.capability_evidence_id,send_row.company_id,send_row.physical_sender_id,send_row.role_id,'manual_reply',
    send_row.id,send_row.claim_generation,send_row.correlation_id,now_value)
  on conflict(triage_reply_id,claim_generation) do nothing;
  update app.linkedin_triage_replies set state='dispatching',possible_dispatch_at=now_value,updated_at=now_value where id=p_send_id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
  values('linkedin.triage_reply_dispatching','linkedin_triage_reply',p_send_id,'system',send_row.correlation_id,
    pg_catalog.jsonb_build_object('claimGeneration',send_row.claim_generation,'authorizationGeneration',grant_row.generation),pg_catalog.transaction_timestamp());
  return '{"outcome":"dispatching"}'::jsonb;
end
$function$;
comment on function private.mark_linkedin_triage_reply_dispatching(uuid,uuid,bigint,text) is 'Worker door. Under the sender authority lock and the claim fence, rerun reply admission (including named-Member manual_reply authority), refuse as thread_changed when the candidate wrote after the message the reply answers, and check the credential binding; a refusal is terminal and provably unsent. Spend one message of the sender''s Toronto budget day (the manual reserve included, calendar ignored); when spent, return the send to queued unsent until the next budget day. Otherwise record the admission and durable possible dispatch. HTTP may start only after this commits.';

do $permissions$
declare signature text;
begin
  foreach signature in array array[
    'private.linkedin_delivery_capabilities_valid(text[])',
    'private.linkedin_delivery_effect_kinds_valid(text[])',
    'private.linkedin_delivery_required_capabilities(text)',
    'private.guard_linkedin_delivery_authority_history()',
    'private.guard_linkedin_sender_action_budget()',
    'private.linkedin_delivery_policy_row()',
    'private.linkedin_budget_day(timestamptz)',
    'private.linkedin_next_budget_day_start(timestamptz)',
    'private.linkedin_next_window_slot(timestamptz)',
    'private.linkedin_delivery_current_authorization(uuid,uuid)',
    'private.linkedin_delivery_authority_refusal(uuid,uuid,uuid,text,uuid)',
    'private.linkedin_delivery_authority_is_current(uuid,uuid,uuid,text)',
    'private.linkedin_delivery_credential_matches(uuid,uuid,text)',
    'private.reserve_linkedin_action_budget(uuid,text,text,uuid,uuid)',
    'private.refund_linkedin_action_reservation(uuid,text)',
    'private.record_linkedin_delivery_capability_evidence(uuid,text,text,text,text[],timestamptz,uuid,uuid,uuid)',
    'private.authorize_linkedin_delivery(text,uuid,uuid,uuid[],text[],uuid[],timestamptz,timestamptz,text,uuid,uuid,uuid)',
    'private.revoke_linkedin_delivery_authorization(uuid,text,uuid,uuid,uuid)',
    'private.load_linkedin_delivery_authority(uuid,uuid)',
    'private.linkedin_positive_effect_is_current(uuid)',
    'private.linkedin_manual_reply_authority_is_current(uuid,uuid)',
    'private.claim_linkedin_triage_reply(uuid,uuid,integer)',
    'private.list_linkedin_triage_replies_due(integer)',
    'private.mark_linkedin_triage_reply_dispatching(uuid,uuid,bigint)',
    'private.mark_linkedin_triage_reply_dispatching(uuid,uuid,bigint,text)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',signature);
  end loop;
end
$permissions$;
grant execute on function private.record_linkedin_delivery_capability_evidence(uuid,text,text,text,text[],timestamptz,uuid,uuid,uuid),
  private.authorize_linkedin_delivery(text,uuid,uuid,uuid[],text[],uuid[],timestamptz,timestamptz,text,uuid,uuid,uuid),
  private.revoke_linkedin_delivery_authorization(uuid,text,uuid,uuid,uuid),
  private.load_linkedin_delivery_authority(uuid,uuid) to provena_release_operator;
grant execute on function private.claim_linkedin_triage_reply(uuid,uuid,integer),private.list_linkedin_triage_replies_due(integer),
  private.mark_linkedin_triage_reply_dispatching(uuid,uuid,bigint),private.mark_linkedin_triage_reply_dispatching(uuid,uuid,bigint,text) to provena_worker;

do $check$
begin
  if pg_catalog.to_regprocedure('private.sending_wall_time(date,integer,text)') is null
    or pg_catalog.to_regprocedure('private.linkedin_campaign_stage_is_usable(uuid)') is null
    or pg_catalog.to_regprocedure('private.linkedin_triage_reply_refusal(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.linkedin_triage_inbound_after(uuid,uuid)') is null
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef('private.linkedin_positive_effect_is_current(uuid)'::pg_catalog.regprocedure),'private.linkedin_delivery_authority_is_current(stage.physical_sender_id')=0
    or private.linkedin_manual_reply_authority_is_current(null,null)
    or private.linkedin_delivery_authority_is_current(null,null,null,'invite_import')
    or private.linkedin_next_window_slot('2026-03-07 15:00:00+00'::timestamptz+interval '24 hours')<>'2026-03-08 15:00:00+00'::timestamptz
    or private.linkedin_next_window_slot('2026-03-08 00:30:00+00'::timestamptz+interval '24 hours')<>'2026-03-09 13:00:00+00'::timestamptz
    or private.linkedin_next_window_slot('2026-10-31 23:30:00+00'::timestamptz+interval '24 hours')<>'2026-11-01 23:30:00+00'::timestamptz
    or private.linkedin_delivery_capabilities_valid(array['rate_limits','calendar_readback'])
    or not private.linkedin_delivery_capabilities_valid(array['calendar_readback','rate_limits'])
    or not pg_catalog.has_function_privilege('provena_release_operator','private.authorize_linkedin_delivery(text,uuid,uuid,uuid[],text[],uuid[],timestamptz,timestamptz,text,uuid,uuid,uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker','private.authorize_linkedin_delivery(text,uuid,uuid,uuid[],text[],uuid[],timestamptz,timestamptz,text,uuid,uuid,uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker','private.linkedin_positive_effect_is_current(uuid)','EXECUTE')
    or not pg_catalog.has_function_privilege('provena_worker','private.mark_linkedin_triage_reply_dispatching(uuid,uuid,bigint,text)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_web','private.mark_linkedin_triage_reply_dispatching(uuid,uuid,bigint,text)','EXECUTE')
    or pg_catalog.has_table_privilege('provena_worker','app.linkedin_delivery_authorizations','SELECT')
  then raise exception 'LinkedIn delivery authority objects or grants invalid'; end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20261123064000','20261123064000',null);
reset search_path;
reset role;
commit;
