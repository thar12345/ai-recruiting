begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

alter table app.linkedin_company_workspaces
  add column inbox_read_admissions_at timestamptz[] not null default '{}'::timestamptz[],
  add constraint linkedin_company_workspaces_inbox_budget_check check (
    pg_catalog.cardinality(inbox_read_admissions_at) between 0 and 20
    and pg_catalog.array_position(inbox_read_admissions_at,null) is null
    and coalesce(pg_catalog.array_ndims(inbox_read_admissions_at),1)=1
  );
comment on column app.linkedin_company_workspaces.inbox_read_admissions_at is 'Internal protective rolling allowance: at most twenty inbox reads in sixty seconds across every company alias of a configured workspace. Not a provider allowance guarantee. Claims charge before HTTP and never refund.';

create table app.linkedin_inbox_polls (
  id uuid not null default pg_catalog.gen_random_uuid(),
  enrollment_id uuid not null,
  company_id uuid not null,
  role_id uuid not null,
  candidacy_id uuid not null,
  provider_connection_id uuid not null,
  sender_account_id uuid not null,
  physical_sender_id uuid not null,
  provider_account_id text not null,
  provider_workspace_id text not null,
  profile_url text not null,
  first_managed_action_id uuid not null,
  history_start_at timestamptz not null,
  mode text not null default 'discovery',
  external_thread_id text,
  conversation_id uuid,
  discovery_to timestamptz not null default pg_catalog.clock_timestamp(),
  discovery_cursor_json jsonb,
  discovery_threads text[] not null default '{}'::text[],
  discovery_cursor_hashes text[] not null default '{}'::text[],
  discovery_page_count integer not null default 0,
  discovery_reported_count bigint not null default 0,
  generation bigint not null default 0,
  claim_token uuid,
  lease_expires_at timestamptz,
  next_poll_at timestamptz not null default pg_catalog.transaction_timestamp(),
  last_started_at timestamptz,
  last_succeeded_at timestamptz,
  last_error_code text,
  consecutive_failures integer not null default 0,
  hold_reasons text[] not null default '{}'::text[],
  history_coverage text not null default 'unobserved',
  boundary_ambiguous boolean not null default false,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint linkedin_inbox_polls_pkey primary key(id),
  constraint linkedin_inbox_polls_enrollment_key unique(enrollment_id),
  constraint linkedin_inbox_polls_enrollment_fkey foreign key(enrollment_id) references app.sequence_enrollments(id) on delete restrict,
  constraint linkedin_inbox_polls_company_fkey foreign key(company_id) references app.companies(id) on delete restrict,
  constraint linkedin_inbox_polls_role_fkey foreign key(role_id,company_id) references app.roles(id,company_id) on delete restrict,
  constraint linkedin_inbox_polls_candidacy_fkey foreign key(candidacy_id) references app.candidacies(id) on delete restrict,
  constraint linkedin_inbox_polls_connection_fkey foreign key(provider_connection_id) references app.provider_connections(id) on delete restrict,
  constraint linkedin_inbox_polls_account_fkey foreign key(sender_account_id) references app.linkedin_sender_accounts(id) on delete restrict,
  constraint linkedin_inbox_polls_sender_fkey foreign key(physical_sender_id) references app.linkedin_physical_senders(id) on delete restrict,
  constraint linkedin_inbox_polls_action_fkey foreign key(first_managed_action_id) references app.linkedin_enrollment_actions(id) on delete restrict,
  constraint linkedin_inbox_polls_conversation_fkey foreign key(conversation_id,company_id,role_id,candidacy_id) references app.conversations(id,company_id,role_id,candidacy_id) on delete restrict,
  constraint linkedin_inbox_polls_account_check check(provider_account_id ~ '^[1-9][0-9]{0,18}$' and provider_workspace_id ~ '^[1-9][0-9]{0,18}$'),
  constraint linkedin_inbox_polls_profile_check check(profile_url ~ '^https://www[.]linkedin[.]com/in/[^/?#]+/$'),
  constraint linkedin_inbox_polls_mode_check check((mode='discovery' and external_thread_id is null and conversation_id is null) or (mode='thread' and external_thread_id is not null and conversation_id is not null)),
  constraint linkedin_inbox_polls_thread_check check(external_thread_id is null or pg_catalog.length(external_thread_id) between 1 and 4096),
  constraint linkedin_inbox_polls_discovery_check check(pg_catalog.cardinality(discovery_threads)<=2 and pg_catalog.cardinality(discovery_cursor_hashes)<=20 and discovery_page_count between 0 and 20),
  constraint linkedin_inbox_polls_generation_check check(generation>=0),
  constraint linkedin_inbox_polls_failures_check check(consecutive_failures between 0 and 10),
  constraint linkedin_inbox_polls_lease_check check((claim_token is null)=(lease_expires_at is null)),
  constraint linkedin_inbox_polls_coverage_check check(history_coverage in ('unobserved','reported_count_matches','reported_count_gap')),
  constraint linkedin_inbox_polls_holds_check check(hold_reasons <@ array['boundary_conflict','scope_unavailable','discovery_no_thread','discovery_ambiguous','pagination_inconsistent','discovery_limit','thread_conflict','boundary_ambiguous','direction_unproven','coverage_gap','unsupported_message','message_conflict','provider_unavailable']::text[])
);
comment on table app.linkedin_inbox_polls is 'Worker-only one-read leases and immutable managed history boundary. Discovery bounds stay frozen across cursor pages; original account/thread lineage survives role closure and campaign completion. No row grants send authority.';
create index linkedin_inbox_polls_due_idx on app.linkedin_inbox_polls(next_poll_at,last_started_at,id);

create table app.linkedin_message_observations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  poll_id uuid not null,
  provider_connection_id uuid not null,
  provider_account_id text not null,
  provider_message_id text not null,
  external_thread_id text not null,
  identity_sha256 text not null,
  payload_sha256 text not null,
  direction text not null,
  kind text not null,
  occurred_at timestamptz not null,
  payload_json jsonb not null,
  message_id uuid,
  first_received_at timestamptz not null default pg_catalog.transaction_timestamp(),
  retention_expires_at timestamptz not null default pg_catalog.transaction_timestamp()+interval '30 days',
  redacted_at timestamptz,
  constraint linkedin_message_observations_pkey primary key(id),
  constraint linkedin_message_observations_identity_key unique(provider_connection_id,identity_sha256),
  constraint linkedin_message_observations_poll_fkey foreign key(poll_id) references app.linkedin_inbox_polls(id) on delete restrict,
  constraint linkedin_message_observations_connection_fkey foreign key(provider_connection_id) references app.provider_connections(id) on delete restrict,
  constraint linkedin_message_observations_message_fkey foreign key(message_id) references app.messages(id) on delete restrict,
  constraint linkedin_message_observations_provider_ids_check check(pg_catalog.length(provider_message_id) between 1 and 4096 and pg_catalog.length(external_thread_id) between 1 and 4096),
  constraint linkedin_message_observations_hash_check check(identity_sha256 ~ '^[a-f0-9]{64}$' and payload_sha256 ~ '^[a-f0-9]{64}$'),
  constraint linkedin_message_observations_direction_check check(direction in ('outbound','unknown')),
  constraint linkedin_message_observations_kind_check check(kind in ('text','voice','unknown')),
  constraint linkedin_message_observations_payload_check check(pg_catalog.jsonb_typeof(payload_json)='object' and pg_catalog.octet_length(payload_json::text)<=262144),
  constraint linkedin_message_observations_retention_check check(retention_expires_at=first_received_at+interval '30 days' and ((redacted_at is null)=(payload_json <> '{"redacted":true}'::jsonb)))
);
comment on table app.linkedin_message_observations is 'Only strictly post-boundary managed-thread evidence. Message identity is connection/account/stable provider message ID, never body/time. Unknown directions and unsupported media remain protected facts, not canonical inbound replies. Raw normalized content expires thirty days from first receipt and replay never restores it.';
create index linkedin_message_observations_retention_idx on app.linkedin_message_observations(retention_expires_at,id) where redacted_at is null;

do $tables$
declare table_name text;
begin
  foreach table_name in array array['linkedin_inbox_polls','linkedin_message_observations'] loop
    execute pg_catalog.format('alter table app.%I enable row level security',table_name);
    execute pg_catalog.format('revoke all on app.%I from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',table_name);
    execute pg_catalog.format('grant select on app.%I to provena_backup',table_name);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using(true)',table_name);
  end loop;
end
$tables$;

create function private.protect_linkedin_inbox_poll() returns trigger
language plpgsql security definer set search_path='' as $function$
begin
  if tg_op='DELETE' then raise exception using errcode='55000',message='Managed inbox history identity cannot be deleted.'; end if;
  if (new.id,new.enrollment_id,new.company_id,new.role_id,new.candidacy_id,new.provider_connection_id,new.sender_account_id,new.physical_sender_id,new.provider_account_id,new.provider_workspace_id,new.profile_url,new.first_managed_action_id,new.history_start_at,new.created_at)
    is distinct from (old.id,old.enrollment_id,old.company_id,old.role_id,old.candidacy_id,old.provider_connection_id,old.sender_account_id,old.physical_sender_id,old.provider_account_id,old.provider_workspace_id,old.profile_url,old.first_managed_action_id,old.history_start_at,old.created_at)
    or (old.external_thread_id is not null and new.external_thread_id is distinct from old.external_thread_id)
    or (old.conversation_id is not null and new.conversation_id is distinct from old.conversation_id)
    or (old.boundary_ambiguous and not new.boundary_ambiguous)
  then raise exception using errcode='55000',message='Managed inbox scope and verified history boundary are immutable.'; end if;
  return new;
end
$function$;
comment on function private.protect_linkedin_inbox_poll() is 'Keep the original verified boundary/account/thread binding; completion, backfill, aliases and retries cannot widen private history scope.';
create trigger linkedin_inbox_polls_immutable before update or delete on app.linkedin_inbox_polls for each row execute function private.protect_linkedin_inbox_poll();

create function private.protect_linkedin_message_observation() returns trigger
language plpgsql security definer set search_path='' as $function$
begin
  if tg_op='DELETE' then raise exception using errcode='55000',message='Managed message evidence cannot be deleted.'; end if;
  if (new.id,new.poll_id,new.provider_connection_id,new.provider_account_id,new.provider_message_id,new.external_thread_id,new.identity_sha256,new.payload_sha256,new.direction,new.kind,new.occurred_at,new.first_received_at,new.retention_expires_at)
    is distinct from (old.id,old.poll_id,old.provider_connection_id,old.provider_account_id,old.provider_message_id,old.external_thread_id,old.identity_sha256,old.payload_sha256,old.direction,old.kind,old.occurred_at,old.first_received_at,old.retention_expires_at)
    or (old.message_id is not null and new.message_id is distinct from old.message_id)
    or ((new.payload_json,new.redacted_at) is distinct from (old.payload_json,old.redacted_at)
      and not (old.redacted_at is null and new.redacted_at is not null and new.payload_json='{"redacted":true}'::jsonb and pg_catalog.clock_timestamp()>=old.retention_expires_at))
  then raise exception using errcode='55000',message='Managed message identity is immutable; expired raw content can only be redacted.'; end if;
  return new;
end
$function$;
comment on function private.protect_linkedin_message_observation() is 'Preserve immutable identity/hash/facts and prohibit replay from restoring redacted content. A canonical outbound link may be attached once.';
create trigger linkedin_message_observations_immutable before update or delete on app.linkedin_message_observations for each row execute function private.protect_linkedin_message_observation();

create function private.linkedin_inbox_scope_is_usable(p_poll_id uuid,p_workspace_id text)
returns boolean language sql stable security definer set search_path='' as $function$
  select exists(
    select 1 from app.linkedin_inbox_polls poll
    join app.sequence_enrollments enrollment on enrollment.id=poll.enrollment_id and enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null
    join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id and membership.role_id=poll.role_id and membership.candidacy_id=poll.candidacy_id
    join app.roles role on role.id=membership.role_id and role.company_id=poll.company_id
    join app.companies company on company.id=role.company_id and company.status='active'
    join app.linkedin_sequence_sender_contexts context on context.id=enrollment.linkedin_sender_context_id and context.physical_sender_id=poll.physical_sender_id
    join app.linkedin_sender_accounts account on account.id=enrollment.linkedin_sender_account_id and account.id=poll.sender_account_id
      and account.company_id=poll.company_id and account.physical_sender_id=poll.physical_sender_id
      and account.provider_connection_id=poll.provider_connection_id and account.provider_account_id=poll.provider_account_id
    join app.linkedin_company_workspaces workspace on workspace.company_id=poll.company_id and workspace.provider_connection_id=poll.provider_connection_id
      and workspace.provider_workspace_id=poll.provider_workspace_id and workspace.status='ready'
    join app.provider_connections connection on connection.id=poll.provider_connection_id and connection.provider='heyreach' and connection.status='connected' and connection.revoked_at is null
    join app.linkedin_enrollment_actions action on action.id=poll.first_managed_action_id and action.sequence_enrollment_id=enrollment.id
      and action.kind in ('request','message') and action.state='confirmed' and action.actual_sent_at=poll.history_start_at
    where poll.id=p_poll_id and poll.provider_workspace_id=p_workspace_id
      and enrollment.provider_connection_id=poll.provider_connection_id and enrollment.company_id=poll.company_id
      and pg_catalog.rtrim(enrollment.linkedin_profile_url,'/')||'/'=poll.profile_url
      and not exists(select 1 from app.linkedin_enrollment_actions earlier where earlier.sequence_enrollment_id=poll.enrollment_id and earlier.kind in ('request','message') and earlier.state='confirmed' and earlier.actual_sent_at<poll.history_start_at)
  );
$function$;
comment on function private.linkedin_inbox_scope_is_usable(uuid,text) is 'Read authority follows the original managed identity and a current unrevoked configured workspace. Role/campaign completion and account disconnection do not migrate or erase history.';

create function private.claim_linkedin_inbox_poll(p_workspace_id text)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare
  poll_row app.linkedin_inbox_polls%rowtype;
  workspace_row record;
  retained timestamptz[];
  budget_company_id uuid;
  admission_count integer;
  now_value timestamptz:=pg_catalog.clock_timestamp();
  claim_id uuid:=pg_catalog.gen_random_uuid();
begin
  if p_workspace_id is null or p_workspace_id !~ '^[1-9][0-9]{0,18}$' then return '{"outcome":"unavailable"}'::jsonb; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('heyreach-inbox-workspace:'||p_workspace_id,0));
  now_value:=pg_catalog.clock_timestamp();
  -- No later Company/Role UPDATE row lock is acquired under the workspace lock.
  -- Existing connection/role control writers therefore retain their root order.
  insert into app.linkedin_inbox_polls(enrollment_id,company_id,role_id,candidacy_id,provider_connection_id,sender_account_id,physical_sender_id,provider_account_id,provider_workspace_id,profile_url,first_managed_action_id,history_start_at)
  select enrollment.id,enrollment.company_id,membership.role_id,enrollment.candidacy_id,enrollment.provider_connection_id,account.id,account.physical_sender_id,account.provider_account_id,workspace.provider_workspace_id,pg_catalog.rtrim(enrollment.linkedin_profile_url,'/')||'/',action.id,action.actual_sent_at
  from app.sequence_enrollments enrollment
  join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
  join app.roles role on role.id=membership.role_id and role.company_id=enrollment.company_id
  join app.companies company on company.id=role.company_id and company.status='active'
  join app.linkedin_sender_accounts account on account.id=enrollment.linkedin_sender_account_id and account.company_id=company.id and account.provider_connection_id=enrollment.provider_connection_id
  join app.linkedin_sequence_sender_contexts context on context.id=enrollment.linkedin_sender_context_id and context.physical_sender_id=account.physical_sender_id
  join app.linkedin_company_workspaces workspace on workspace.company_id=company.id and workspace.provider_connection_id=account.provider_connection_id and workspace.status='ready' and workspace.provider_workspace_id=p_workspace_id
  join app.provider_connections connection on connection.id=workspace.provider_connection_id and connection.provider='heyreach' and connection.status='connected' and connection.revoked_at is null
  cross join lateral (select id,actual_sent_at from app.linkedin_enrollment_actions candidate where candidate.sequence_enrollment_id=enrollment.id and candidate.kind in ('request','message') and candidate.state='confirmed' and candidate.actual_sent_at<=now_value order by candidate.actual_sent_at,candidate.id limit 1) action
  where enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null
    and not exists(select 1 from app.linkedin_inbox_polls existing where existing.enrollment_id=enrollment.id)
  order by action.actual_sent_at,enrollment.id limit 10 on conflict(enrollment_id) do nothing;

  update app.linkedin_inbox_polls poll set hold_reasons=array(select distinct reason from pg_catalog.unnest(poll.hold_reasons||array['boundary_conflict']) reason)
  where poll.provider_workspace_id=p_workspace_id and exists(select 1 from app.linkedin_enrollment_actions earlier where earlier.sequence_enrollment_id=poll.enrollment_id and earlier.kind in ('request','message') and earlier.state='confirmed' and earlier.actual_sent_at<poll.history_start_at);

  select * into poll_row from app.linkedin_inbox_polls poll
  where poll.next_poll_at<=now_value and (poll.lease_expires_at is null or poll.lease_expires_at<=now_value)
    and not (poll.hold_reasons && array['discovery_ambiguous','pagination_inconsistent','discovery_limit','thread_conflict','message_conflict','boundary_conflict']::text[])
    and private.linkedin_inbox_scope_is_usable(poll.id,p_workspace_id)
  order by (select pg_catalog.max(sender_poll.last_started_at) from app.linkedin_inbox_polls sender_poll where sender_poll.provider_workspace_id=poll.provider_workspace_id and sender_poll.provider_account_id=poll.provider_account_id) asc nulls first,
    poll.last_started_at asc nulls first,poll.next_poll_at,poll.id
  limit 1 for update skip locked;
  if not found then return '{"outcome":"unavailable"}'::jsonb; end if;

  for workspace_row in select company_id,inbox_read_admissions_at from app.linkedin_company_workspaces
    where provider_workspace_id=p_workspace_id order by company_id for update loop
    if budget_company_id is null then budget_company_id:=workspace_row.company_id; end if;
    select coalesce(pg_catalog.array_agg(stamp order by stamp),'{}'::timestamptz[]) into retained
    from pg_catalog.unnest(workspace_row.inbox_read_admissions_at) stamp where stamp>now_value-interval '60 seconds';
    update app.linkedin_company_workspaces set inbox_read_admissions_at=retained where company_id=workspace_row.company_id;
  end loop;
  select coalesce(pg_catalog.sum(pg_catalog.cardinality(inbox_read_admissions_at)),0)::integer into admission_count
  from app.linkedin_company_workspaces where provider_workspace_id=p_workspace_id;
  if budget_company_id is null or admission_count>=20 then return '{"outcome":"unavailable"}'::jsonb; end if;
  now_value:=pg_catalog.clock_timestamp();
  update app.linkedin_company_workspaces set inbox_read_admissions_at=pg_catalog.array_append(inbox_read_admissions_at,now_value) where company_id=budget_company_id;
  update app.linkedin_inbox_polls set claim_token=claim_id,generation=generation+1,lease_expires_at=now_value+interval '90 seconds',last_started_at=now_value
  where id=poll_row.id returning * into poll_row;
  return pg_catalog.jsonb_build_object('outcome','claimed','pollId',poll_row.id,'claimToken',claim_id,'generation',poll_row.generation,
    'enrollmentId',poll_row.enrollment_id,'companyId',poll_row.company_id,'roleId',poll_row.role_id,'candidacyId',poll_row.candidacy_id,
    'providerConnectionId',poll_row.provider_connection_id,'workspaceId',poll_row.provider_workspace_id,'senderAccountId',poll_row.sender_account_id,
    'physicalSenderId',poll_row.physical_sender_id,'providerAccountId',poll_row.provider_account_id,'profileUrl',poll_row.profile_url,
    'firstManagedActionId',poll_row.first_managed_action_id,'historyStartAt',private.linkedin_inbox_timestamp(poll_row.history_start_at),'leaseExpiresAt',private.linkedin_inbox_timestamp(poll_row.lease_expires_at),
    'mode',poll_row.mode,'externalThreadId',poll_row.external_thread_id,'discoveryTo',private.linkedin_inbox_timestamp(poll_row.discovery_to),'pageSize',100,'cursor',poll_row.discovery_cursor_json);
end
$function$;
comment on function private.claim_linkedin_inbox_poll(text) is 'Durably admit one bounded read after actual managed contact. A rolling twenty-per-minute workspace allowance spans all company aliases and is charged even if HTTP never returns. No provider limit guarantee or send authority.';

create function private.fail_linkedin_inbox_poll(p_poll_id uuid,p_claim_token uuid,p_generation bigint,p_error_code text)
returns text language plpgsql volatile security definer set search_path='' as $function$
begin
  if p_error_code is null or p_error_code not in ('configuration_unavailable','invalid_request','deadline_expired','unauthorized','rate_limited','not_found','http_rejected','response_invalid','response_too_large','scope_mismatch','pagination_inconsistent','read_failed') then return 'stale'; end if;
  update app.linkedin_inbox_polls set claim_token=null,lease_expires_at=null,last_error_code=p_error_code,
    consecutive_failures=least(consecutive_failures+1,10),next_poll_at=pg_catalog.clock_timestamp()+pg_catalog.make_interval(secs=>least(3600,60*(2^least(consecutive_failures,5))::integer)),
    hold_reasons=array(select distinct reason from pg_catalog.unnest(hold_reasons||array['provider_unavailable']) reason)
  where id=p_poll_id and claim_token=p_claim_token and generation=p_generation and lease_expires_at>pg_catalog.clock_timestamp();
  return case when found then 'settled' else 'stale' end;
end
$function$;
comment on function private.fail_linkedin_inbox_poll(uuid,uuid,bigint,text) is 'Record only closed opaque read failures, retain cursors/history and apply bounded backoff. Stale generations cannot change state and read allowance is never refunded.';

create function private.redact_linkedin_inbox_observations(p_limit integer)
returns integer language plpgsql volatile security definer set search_path='' as $function$
declare affected integer;
begin
  if p_limit is null or p_limit not between 1 and 250 then return 0; end if;
  with expired as (select id from app.linkedin_message_observations where redacted_at is null and retention_expires_at<=pg_catalog.clock_timestamp() order by retention_expires_at,id limit p_limit for update skip locked)
  update app.linkedin_message_observations observation set payload_json='{"redacted":true}'::jsonb,redacted_at=pg_catalog.clock_timestamp()
  from expired where observation.id=expired.id;
  get diagnostics affected=row_count;
  return affected;
end
$function$;
comment on function private.redact_linkedin_inbox_observations(integer) is 'Bounded thirty-day raw observation redaction. Keep identity, hashes, attribution and canonical message links; replay cannot resurrect protected content.';

create function private.linkedin_inbox_timestamp(p_value timestamptz)
returns text language sql immutable security definer set search_path='' as $function$
  select pg_catalog.to_char(p_value at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
$function$;
comment on function private.linkedin_inbox_timestamp(timestamptz) is 'Canonical millisecond UTC rendering keeps provider cursor fingerprints identical across runtime connections and database time zones.';

create function private.linkedin_inbox_json_keys(p_value jsonb,p_keys text[])
returns boolean language sql immutable security definer set search_path='' as $function$
  select coalesce(pg_catalog.jsonb_typeof(p_value)='object'
    and (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(case when pg_catalog.jsonb_typeof(p_value)='object' then p_value else '{}'::jsonb end))=pg_catalog.cardinality(p_keys)
    and p_value ?& p_keys,false);
$function$;
comment on function private.linkedin_inbox_json_keys(jsonb,text[]) is 'Closed transport objects refuse unrequested payload fields before content persistence.';

create function private.linkedin_inbox_discovery_hash(p_poll_id uuid)
returns text language sql stable security definer set search_path='' as $function$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    '['||pg_catalog.to_jsonb(provider_workspace_id)::text||','||pg_catalog.to_jsonb(provider_account_id)::text||','||pg_catalog.to_jsonb(profile_url)::text
    ||',null,'||pg_catalog.to_jsonb(private.linkedin_inbox_timestamp(discovery_to))::text||',100]','UTF8')),'hex')
  from app.linkedin_inbox_polls where id=p_poll_id;
$function$;
comment on function private.linkedin_inbox_discovery_hash(uuid) is 'Same ordered JSON scope as the adapter: workspace, sender, exact profile, null lower bound, frozen canonical upper bound, page size. Cursor reuse cannot silently widen discovery.';

create function private.settle_linkedin_inbox_discovery(p_poll_id uuid,p_claim_token uuid,p_generation bigint,p_result jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare
  poll_row app.linkedin_inbox_polls%rowtype;
  fact jsonb;
  thread_ids text[];
  next_cursor jsonb;
  cursor_digest text;
  hold text;
  conversation_row app.conversations%rowtype;
  mapping_row app.enrollment_conversations%rowtype;
  campaign_id_value uuid;
  scope_hash text;
  now_value timestamptz:=pg_catalog.clock_timestamp();
begin
  -- Match the canonical send/reply lock prefix before a mapping can create FKs.
  perform 1 from app.candidacies candidate join app.linkedin_inbox_polls poll on poll.candidacy_id=candidate.id where poll.id=p_poll_id for key share of candidate;
  perform 1 from app.campaign_memberships membership join app.sequence_enrollments enrollment on enrollment.campaign_membership_id=membership.id join app.linkedin_inbox_polls poll on poll.enrollment_id=enrollment.id where poll.id=p_poll_id for update of membership;
  perform 1 from app.sequence_enrollments enrollment join app.linkedin_inbox_polls poll on poll.enrollment_id=enrollment.id where poll.id=p_poll_id for update of enrollment;
  select * into poll_row from app.linkedin_inbox_polls where id=p_poll_id for update;
  now_value:=pg_catalog.clock_timestamp();
  if not found or poll_row.claim_token is distinct from p_claim_token or poll_row.generation is distinct from p_generation or poll_row.lease_expires_at is null or poll_row.lease_expires_at<=now_value or poll_row.mode<>'discovery' then
    return '{"outcome":"stale","observationsCreated":0,"messagesCreated":0}'::jsonb;
  end if;
  if exists(select 1 from app.linkedin_enrollment_actions earlier where earlier.sequence_enrollment_id=poll_row.enrollment_id
    and earlier.kind in ('request','message') and earlier.state='confirmed' and earlier.actual_sent_at<poll_row.history_start_at) then
    update app.linkedin_inbox_polls set claim_token=null,lease_expires_at=null,hold_reasons=array(select distinct reason from pg_catalog.unnest(hold_reasons||array['boundary_conflict']) reason) where id=poll_row.id;
    return '{"outcome":"held","observationsCreated":0,"messagesCreated":0}'::jsonb;
  end if;
  if not private.linkedin_inbox_scope_is_usable(poll_row.id,poll_row.provider_workspace_id) then
    perform private.fail_linkedin_inbox_poll(p_poll_id,p_claim_token,p_generation,'scope_mismatch');
    return '{"outcome":"held","observationsCreated":0,"messagesCreated":0}'::jsonb;
  end if;
  if not private.linkedin_inbox_json_keys(p_result,array['outcome','conversations','nextCursor','reportedTotalCount','timeBounds','absenceProof'])
    or p_result->>'outcome' is distinct from 'observed' or p_result->>'timeBounds' is distinct from 'advisory' or p_result->'absenceProof' is distinct from 'false'::jsonb
    or pg_catalog.jsonb_typeof(p_result->'conversations')<>'array' or pg_catalog.jsonb_array_length(p_result->'conversations')>100
    or coalesce(p_result->>'reportedTotalCount','') !~ '^[0-9]{1,16}$'
    or (p_result->>'reportedTotalCount')::numeric<pg_catalog.jsonb_array_length(p_result->'conversations')
  then return '{"outcome":"invalid_request","observationsCreated":0,"messagesCreated":0}'::jsonb; end if;
  thread_ids:=poll_row.discovery_threads;
  for fact in select value from pg_catalog.jsonb_array_elements(p_result->'conversations') loop
    if not private.linkedin_inbox_json_keys(fact,array['conversationId','senderAccountId','profileUrl','lastMessageAt','reportedTotalMessages'])
      or fact->>'senderAccountId' is distinct from poll_row.provider_account_id or fact->>'profileUrl' is distinct from poll_row.profile_url
      or coalesce(pg_catalog.length(fact->>'conversationId'),0) not between 1 and 4096
      or coalesce(fact->>'reportedTotalMessages','') !~ '^[0-9]{1,16}$'
    then return '{"outcome":"invalid_request","observationsCreated":0,"messagesCreated":0}'::jsonb; end if;
    if not ((fact->>'conversationId')=any(thread_ids)) and pg_catalog.cardinality(thread_ids)<2 then thread_ids:=pg_catalog.array_append(thread_ids,fact->>'conversationId'); end if;
  end loop;
  next_cursor:=nullif(p_result->'nextCursor','null'::jsonb);
  scope_hash:=private.linkedin_inbox_discovery_hash(poll_row.id);
  if next_cursor is not null then
    if not private.linkedin_inbox_json_keys(next_cursor,array['value','scopeHash'])
      or coalesce(pg_catalog.length(next_cursor->>'value'),0) not between 1 and 4096
      or next_cursor->>'scopeHash' is distinct from scope_hash
    then return '{"outcome":"invalid_request","observationsCreated":0,"messagesCreated":0}'::jsonb; end if;
    cursor_digest:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(next_cursor->>'value','UTF8')),'hex');
    if cursor_digest=any(poll_row.discovery_cursor_hashes) then hold:='pagination_inconsistent'; end if;
  end if;
  if pg_catalog.cardinality(thread_ids)>1 then hold:='discovery_ambiguous';
  elsif poll_row.discovery_page_count>=19 and next_cursor is not null then hold:='discovery_limit'; end if;
  if hold is null and next_cursor is null and greatest(poll_row.discovery_reported_count,(p_result->>'reportedTotalCount')::bigint)>pg_catalog.cardinality(thread_ids) then hold:='coverage_gap'; end if;
  if hold is null and next_cursor is null and pg_catalog.cardinality(thread_ids)=1 then
    select membership.campaign_id into campaign_id_value from app.campaign_memberships membership join app.sequence_enrollments enrollment on enrollment.campaign_membership_id=membership.id where enrollment.id=poll_row.enrollment_id;
    select * into mapping_row from app.enrollment_conversations where sequence_enrollment_id=poll_row.enrollment_id;
    if found then select * into conversation_row from app.conversations where id=mapping_row.conversation_id for update;
    else select * into conversation_row from app.conversations where provider_connection_id=poll_row.provider_connection_id and channel='linkedin' and external_thread_id=thread_ids[1] for update; end if;
    if conversation_row.id is not null and (conversation_row.company_id is distinct from poll_row.company_id or conversation_row.role_id is distinct from poll_row.role_id
      or conversation_row.candidacy_id is distinct from poll_row.candidacy_id or conversation_row.channel<>'linkedin' or conversation_row.provider_connection_id<>poll_row.provider_connection_id
      or (conversation_row.external_thread_id is not null and conversation_row.external_thread_id<>thread_ids[1])
      or exists(select 1 from app.enrollment_conversations other where other.conversation_id=conversation_row.id and other.sequence_enrollment_id<>poll_row.enrollment_id)) then
      hold:='thread_conflict';
    else
      if conversation_row.id is null then
        insert into app.conversations(company_id,role_id,candidacy_id,campaign_id,channel,provider_connection_id,external_thread_id,status)
        values(poll_row.company_id,poll_row.role_id,poll_row.candidacy_id,campaign_id_value,'linkedin',poll_row.provider_connection_id,thread_ids[1],'open') returning * into conversation_row;
      elsif conversation_row.external_thread_id is null then
        update app.conversations set external_thread_id=thread_ids[1] where id=conversation_row.id;
      end if;
      if mapping_row.id is null then
        insert into app.enrollment_conversations(sequence_enrollment_id,conversation_id,company_id,role_id,candidacy_id,campaign_id)
        values(poll_row.enrollment_id,conversation_row.id,poll_row.company_id,poll_row.role_id,poll_row.candidacy_id,campaign_id_value);
      end if;
    end if;
  end if;
  if pg_catalog.clock_timestamp()>=poll_row.lease_expires_at then raise exception using errcode='P0615',message='Inbox lease expired'; end if;
  if hold is null and next_cursor is null and pg_catalog.cardinality(thread_ids)=0 then hold:='discovery_no_thread'; end if;
  update app.linkedin_inbox_polls set claim_token=null,lease_expires_at=null,last_succeeded_at=now_value,last_error_code=null,consecutive_failures=0,
    hold_reasons=case when hold is null then '{}'::text[] else array[hold] end,
    mode=case when hold is null and next_cursor is null and conversation_row.id is not null then 'thread' else mode end,
    external_thread_id=case when hold is null and next_cursor is null and conversation_row.id is not null then thread_ids[1] else external_thread_id end,
    conversation_id=case when hold is null and next_cursor is null and conversation_row.id is not null then conversation_row.id else conversation_id end,
    discovery_cursor_json=case when hold in ('discovery_no_thread','coverage_gap') and next_cursor is null then null else next_cursor end,
    discovery_threads=case when hold in ('discovery_no_thread','coverage_gap') and next_cursor is null then '{}'::text[] else thread_ids end,
    discovery_cursor_hashes=case when hold in ('discovery_no_thread','coverage_gap') and next_cursor is null then '{}'::text[] when cursor_digest is null or hold is not null then discovery_cursor_hashes else pg_catalog.array_append(discovery_cursor_hashes,cursor_digest) end,
    discovery_page_count=case when hold in ('discovery_no_thread','coverage_gap') and next_cursor is null then 0 else least(discovery_page_count+1,20) end,
    discovery_reported_count=case when hold in ('discovery_no_thread','coverage_gap') and next_cursor is null then 0 else greatest(discovery_reported_count,(p_result->>'reportedTotalCount')::bigint) end,
    discovery_to=case when hold in ('discovery_no_thread','coverage_gap') and next_cursor is null then now_value else discovery_to end,
    next_poll_at=case when hold in ('discovery_no_thread','coverage_gap') and next_cursor is null then now_value+interval '1 minute' else now_value end
  where id=poll_row.id;
  return pg_catalog.jsonb_build_object('outcome',case when hold is null then 'persisted' else 'held' end,'observationsCreated',0,'messagesCreated',0);
exception when sqlstate 'P0615' then
  return '{"outcome":"stale","observationsCreated":0,"messagesCreated":0}'::jsonb;
when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or unique_violation then
  return '{"outcome":"invalid_request","observationsCreated":0,"messagesCreated":0}'::jsonb;
end
$function$;
comment on function private.settle_linkedin_inbox_discovery(uuid,uuid,bigint,jsonb) is 'Atomically persist one frozen scoped discovery page. Bind a canonical thread only after the entire cycle proves one exact candidate, never from a campaign filter or clock cursor.';

create function private.linkedin_inbox_utf16_length(p_value text)
returns bigint language sql immutable security definer set search_path='' as $function$
  select coalesce(pg_catalog.sum(case when pg_catalog.ascii(character)>65535 then 2 else 1 end),0)::bigint
  from pg_catalog.regexp_split_to_table(p_value,'') character where character<>'';
$function$;
comment on function private.linkedin_inbox_utf16_length(text) is 'Transport text limits count UTF16 code units exactly as the provider adapter, including supplementary Unicode characters.';

create function private.linkedin_inbox_fact_timestamp(p_value timestamptz)
returns text language sql immutable security definer set search_path='' as $function$
  select pg_catalog.to_char(p_value at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
$function$;
comment on function private.linkedin_inbox_fact_timestamp(timestamptz) is 'Canonical UTC microseconds retain database timestamp precision for contradiction hashes; discovery cursor dates use the separate millisecond transport rendering.';

create function private.settle_linkedin_inbox_thread(p_poll_id uuid,p_claim_token uuid,p_generation bigint,p_payload jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare
  poll_row app.linkedin_inbox_polls%rowtype;
  conversation_row app.conversations%rowtype;
  existing_observation app.linkedin_message_observations%rowtype;
  fact jsonb;
  normalized jsonb;
  normalized_messages jsonb:='[]'::jsonb;
  direction_value text;
  identity_hash text;
  payload_hash text;
  occurred_at_value timestamptz;
  observation_id uuid;
  canonical_message_id uuid;
  person_id_value uuid;
  observations_created integer:=0;
  messages_created integer:=0;
  source_count integer;
  before_count integer;
  boundary_count integer;
  hold_reasons_value text[]:='{}'::text[];
  identity_values text[]:='{}'::text[];
  now_value timestamptz;
begin
  perform 1 from app.candidacies candidate join app.linkedin_inbox_polls poll on poll.candidacy_id=candidate.id
  where poll.id=p_poll_id for key share of candidate;
  perform 1 from app.campaign_memberships membership
  join app.sequence_enrollments enrollment on enrollment.campaign_membership_id=membership.id
  join app.linkedin_inbox_polls poll on poll.enrollment_id=enrollment.id
  where poll.id=p_poll_id for update of membership;
  perform 1 from app.sequence_enrollments enrollment join app.linkedin_inbox_polls poll on poll.enrollment_id=enrollment.id
  where poll.id=p_poll_id for update of enrollment;
  select * into poll_row from app.linkedin_inbox_polls where id=p_poll_id for update;
  now_value:=pg_catalog.clock_timestamp();
  if not found or poll_row.claim_token is distinct from p_claim_token or poll_row.generation is distinct from p_generation
    or poll_row.lease_expires_at is null or poll_row.lease_expires_at<=now_value or poll_row.mode<>'thread'
  then return '{"outcome":"stale","observationsCreated":0,"messagesCreated":0}'::jsonb; end if;
  if exists(select 1 from app.linkedin_enrollment_actions earlier where earlier.sequence_enrollment_id=poll_row.enrollment_id
    and earlier.kind in ('request','message') and earlier.state='confirmed' and earlier.actual_sent_at<poll_row.history_start_at) then
    update app.linkedin_inbox_polls set claim_token=null,lease_expires_at=null,hold_reasons=array(select distinct reason from pg_catalog.unnest(hold_reasons||array['boundary_conflict']) reason) where id=poll_row.id;
    return '{"outcome":"held","observationsCreated":0,"messagesCreated":0}'::jsonb;
  end if;
  if not private.linkedin_inbox_scope_is_usable(poll_row.id,poll_row.provider_workspace_id) then
    perform private.fail_linkedin_inbox_poll(p_poll_id,p_claim_token,p_generation,'scope_mismatch');
    return '{"outcome":"held","observationsCreated":0,"messagesCreated":0}'::jsonb;
  end if;
  if not private.linkedin_inbox_json_keys(p_payload,array['conversation','messages','sourceMessageCount','excludedBeforeBoundaryCount','boundaryAmbiguousCount','historyCoverage'])
    or pg_catalog.octet_length(p_payload::text)>2097152
    or pg_catalog.jsonb_typeof(p_payload->'messages')<>'array'
    or pg_catalog.jsonb_array_length(p_payload->'messages')>2000
    or coalesce(p_payload->>'sourceMessageCount','') !~ '^[0-9]{1,4}$'
    or coalesce(p_payload->>'excludedBeforeBoundaryCount','') !~ '^[0-9]{1,4}$'
    or coalesce(p_payload->>'boundaryAmbiguousCount','') !~ '^[0-9]{1,4}$'
    or coalesce(p_payload->>'historyCoverage','') not in ('reported_count_matches','reported_count_gap')
    or not private.linkedin_inbox_json_keys(p_payload->'conversation',array['conversationId','senderAccountId','profileUrl','lastMessageAt','reportedTotalMessages'])
    or p_payload#>>'{conversation,conversationId}' is distinct from poll_row.external_thread_id
    or p_payload#>>'{conversation,senderAccountId}' is distinct from poll_row.provider_account_id
    or p_payload#>>'{conversation,profileUrl}' is distinct from poll_row.profile_url
    or coalesce(p_payload#>>'{conversation,reportedTotalMessages}','') !~ '^[0-9]{1,16}$'
  then return '{"outcome":"invalid_request","observationsCreated":0,"messagesCreated":0}'::jsonb; end if;
  source_count:=(p_payload->>'sourceMessageCount')::integer;
  before_count:=(p_payload->>'excludedBeforeBoundaryCount')::integer;
  boundary_count:=(p_payload->>'boundaryAmbiguousCount')::integer;
  if source_count>2000 or source_count<>pg_catalog.jsonb_array_length(p_payload->'messages')+before_count+boundary_count
    or ((p_payload->>'historyCoverage'='reported_count_matches') is distinct from ((p_payload#>>'{conversation,reportedTotalMessages}')::bigint=source_count))
  then return '{"outcome":"invalid_request","observationsCreated":0,"messagesCreated":0}'::jsonb; end if;
  if boundary_count>0 or poll_row.boundary_ambiguous then hold_reasons_value:=pg_catalog.array_append(hold_reasons_value,'boundary_ambiguous'); end if;
  if p_payload->>'historyCoverage'='reported_count_gap' then hold_reasons_value:=pg_catalog.array_append(hold_reasons_value,'coverage_gap'); end if;

  -- Normalize and validate the entire page before retaining any content. Boundary
  -- counts carry no text, IDs or hashes from excluded personal history.
  for fact in select value from pg_catalog.jsonb_array_elements(p_payload->'messages') order by value->>'messageId' loop
    if not private.linkedin_inbox_json_keys(fact,array['messageId','occurredAt','direction','senderMarker','body','subject','postLink','isInMail','kind','providerType'])
      or pg_catalog.jsonb_typeof(fact->'messageId')<>'string' or coalesce(pg_catalog.length(fact->>'messageId'),0) not between 1 and 4096
      or pg_catalog.jsonb_typeof(fact->'occurredAt')<>'string' or pg_catalog.length(fact->>'occurredAt')>64 or fact->>'occurredAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}([.][0-9]+)?(Z|[+-]\d{2}:\d{2})$'
      or coalesce(fact->>'kind','') not in ('text','voice','unknown') or pg_catalog.jsonb_typeof(fact->'isInMail')<>'boolean'
      or pg_catalog.jsonb_typeof(fact->'senderMarker') not in ('string','null')
      or pg_catalog.jsonb_typeof(fact->'body') not in ('string','null')
      or pg_catalog.jsonb_typeof(fact->'subject') not in ('string','null')
      or pg_catalog.jsonb_typeof(fact->'postLink') not in ('string','null')
      or pg_catalog.jsonb_typeof(fact->'providerType') not in ('string','null')
      or private.linkedin_inbox_utf16_length(fact->>'body')>32000
      or private.linkedin_inbox_utf16_length(fact->>'subject')>1000
      or private.linkedin_inbox_utf16_length(fact->>'senderMarker')>200
      or private.linkedin_inbox_utf16_length(fact->>'postLink')>4096
      or private.linkedin_inbox_utf16_length(fact->>'providerType')>100
    then return '{"outcome":"invalid_request","observationsCreated":0,"messagesCreated":0}'::jsonb; end if;
    occurred_at_value:=(fact->>'occurredAt')::timestamptz;
    if occurred_at_value<=poll_row.history_start_at then
      return '{"outcome":"invalid_request","observationsCreated":0,"messagesCreated":0}'::jsonb;
    end if;
    direction_value:=case when fact->>'senderMarker'='ME' then 'outbound' else 'unknown' end;
    if fact->>'direction' is distinct from direction_value then
      return '{"outcome":"invalid_request","observationsCreated":0,"messagesCreated":0}'::jsonb;
    end if;
    identity_hash:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(poll_row.provider_account_id,fact->>'messageId')::text,'UTF8')),'hex');
    if identity_hash=any(identity_values) then
      return '{"outcome":"invalid_request","observationsCreated":0,"messagesCreated":0}'::jsonb;
    end if;
    identity_values:=pg_catalog.array_append(identity_values,identity_hash);
    normalized:=fact||pg_catalog.jsonb_build_object('occurredAt',private.linkedin_inbox_fact_timestamp(occurred_at_value));
    payload_hash:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(normalized::text,'UTF8')),'hex');
    normalized_messages:=normalized_messages||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('fact',normalized,'identity',identity_hash,'hash',payload_hash));
  end loop;

  -- The only canonical message writer for this transport locks identities in the
  -- same order across polls. A collision holds the entire page without adoption.
  for fact in select value from pg_catalog.jsonb_array_elements(normalized_messages) order by value->>'identity' loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('linkedin-message:'||poll_row.provider_connection_id::text||':'||(fact->>'identity'),0));
    select * into existing_observation from app.linkedin_message_observations
    where provider_connection_id=poll_row.provider_connection_id and identity_sha256=fact->>'identity';
    if found and (existing_observation.poll_id<>poll_row.id or existing_observation.provider_account_id<>poll_row.provider_account_id
      or existing_observation.provider_message_id<>(fact#>>'{fact,messageId}') or existing_observation.external_thread_id<>poll_row.external_thread_id
      or existing_observation.payload_sha256<>(fact->>'hash')) then
      hold_reasons_value:=array['message_conflict'];
      exit;
    end if;
  end loop;
  if hold_reasons_value=array['message_conflict']::text[] then
    if pg_catalog.clock_timestamp()>=poll_row.lease_expires_at then raise exception using errcode='P0615',message='Inbox lease expired'; end if;
    update app.linkedin_inbox_polls set claim_token=null,lease_expires_at=null,hold_reasons=hold_reasons_value where id=poll_row.id;
    return '{"outcome":"held","observationsCreated":0,"messagesCreated":0}'::jsonb;
  end if;
  select * into conversation_row from app.conversations where id=poll_row.conversation_id for update;
  if not found or conversation_row.company_id is distinct from poll_row.company_id or conversation_row.role_id is distinct from poll_row.role_id
    or conversation_row.candidacy_id is distinct from poll_row.candidacy_id or conversation_row.provider_connection_id<>poll_row.provider_connection_id
    or conversation_row.channel<>'linkedin' or conversation_row.external_thread_id is distinct from poll_row.external_thread_id
    or not exists(select 1 from app.enrollment_conversations mapping where mapping.sequence_enrollment_id=poll_row.enrollment_id and mapping.conversation_id=conversation_row.id)
  then
    update app.linkedin_inbox_polls set claim_token=null,lease_expires_at=null,hold_reasons=array['thread_conflict'] where id=poll_row.id;
    return '{"outcome":"held","observationsCreated":0,"messagesCreated":0}'::jsonb;
  end if;
  if pg_catalog.clock_timestamp()>=poll_row.lease_expires_at then raise exception using errcode='P0615',message='Inbox lease expired'; end if;
  select person_id into person_id_value from app.sequence_enrollments where id=poll_row.enrollment_id;
  for normalized in select value from pg_catalog.jsonb_array_elements(normalized_messages) loop
    fact:=normalized->'fact';
    select * into existing_observation from app.linkedin_message_observations
    where provider_connection_id=poll_row.provider_connection_id and identity_sha256=normalized->>'identity';
    if not found then
      insert into app.linkedin_message_observations(poll_id,provider_connection_id,provider_account_id,provider_message_id,external_thread_id,identity_sha256,payload_sha256,direction,kind,occurred_at,payload_json)
      values(poll_row.id,poll_row.provider_connection_id,poll_row.provider_account_id,fact->>'messageId',poll_row.external_thread_id,normalized->>'identity',normalized->>'hash',fact->>'direction',fact->>'kind',(fact->>'occurredAt')::timestamptz,fact)
      returning id into observation_id;
      observations_created:=observations_created+1;
      if fact->>'direction'='outbound' and fact->>'kind'='text' and fact->'isInMail'='false'::jsonb
        and fact->'postLink'='null'::jsonb and fact->'providerType'='null'::jsonb and coalesce(fact->>'body','')<>'' then
        insert into app.messages(conversation_id,company_id,role_id,candidacy_id,person_id,channel,direction,sender_actor_kind,sender_provider_connection_id,subject,body_text,external_message_id,provider_connection_id,delivery_status,sent_at,occurred_at)
        values(poll_row.conversation_id,poll_row.company_id,poll_row.role_id,poll_row.candidacy_id,person_id_value,'linkedin','outbound','provider',poll_row.provider_connection_id,fact->>'subject',fact->>'body',null,poll_row.provider_connection_id,'sent',(fact->>'occurredAt')::timestamptz,(fact->>'occurredAt')::timestamptz)
        returning id into canonical_message_id;
        update app.linkedin_message_observations set message_id=canonical_message_id where id=observation_id;
        messages_created:=messages_created+1;
      end if;
    end if;
  end loop;
  if exists(select 1 from app.linkedin_message_observations where poll_id=poll_row.id and direction='unknown') then hold_reasons_value:=pg_catalog.array_append(hold_reasons_value,'direction_unproven'); end if;
  if exists(select 1 from app.linkedin_message_observations where poll_id=poll_row.id and message_id is null) then hold_reasons_value:=pg_catalog.array_append(hold_reasons_value,'unsupported_message'); end if;
  if pg_catalog.clock_timestamp()>=poll_row.lease_expires_at then raise exception using errcode='P0615',message='Inbox lease expired'; end if;
  update app.linkedin_inbox_polls set claim_token=null,lease_expires_at=null,last_succeeded_at=pg_catalog.clock_timestamp(),last_error_code=null,consecutive_failures=0,
    hold_reasons=hold_reasons_value,history_coverage=p_payload->>'historyCoverage',boundary_ambiguous=boundary_ambiguous or boundary_count>0,next_poll_at=pg_catalog.clock_timestamp()+interval '1 minute'
  where id=poll_row.id;
  return pg_catalog.jsonb_build_object('outcome',case when pg_catalog.cardinality(hold_reasons_value)=0 then 'persisted' else 'held' end,'observationsCreated',observations_created,'messagesCreated',messages_created);
exception when sqlstate 'P0615' then
  return '{"outcome":"stale","observationsCreated":0,"messagesCreated":0}'::jsonb;
when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range then
  return '{"outcome":"invalid_request","observationsCreated":0,"messagesCreated":0}'::jsonb;
end
$function$;
comment on function private.settle_linkedin_inbox_thread(uuid,uuid,bigint,jsonb) is 'Fence one exact original thread page, retain strictly post-boundary observations and canonicalize only proven ME ordinary text. No inbound/reply/Triage inference. Stable identities deduplicate forever; contradictions hold without overwriting content or releasing outreach ownership.';

do $permissions$
declare signature text;
begin
  foreach signature in array array[
    'private.protect_linkedin_inbox_poll()',
    'private.protect_linkedin_message_observation()',
    'private.linkedin_inbox_scope_is_usable(uuid,text)',
    'private.linkedin_inbox_timestamp(timestamptz)',
    'private.linkedin_inbox_json_keys(jsonb,text[])',
    'private.linkedin_inbox_discovery_hash(uuid)',
    'private.linkedin_inbox_utf16_length(text)',
    'private.linkedin_inbox_fact_timestamp(timestamptz)',
    'private.claim_linkedin_inbox_poll(text)',
    'private.settle_linkedin_inbox_discovery(uuid,uuid,bigint,jsonb)',
    'private.settle_linkedin_inbox_thread(uuid,uuid,bigint,jsonb)',
    'private.fail_linkedin_inbox_poll(uuid,uuid,bigint,text)',
    'private.redact_linkedin_inbox_observations(integer)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',signature);
  end loop;
end
$permissions$;
grant execute on function private.claim_linkedin_inbox_poll(text),private.settle_linkedin_inbox_discovery(uuid,uuid,bigint,jsonb),private.settle_linkedin_inbox_thread(uuid,uuid,bigint,jsonb),private.fail_linkedin_inbox_poll(uuid,uuid,bigint,text),private.redact_linkedin_inbox_observations(integer) to provena_worker;

do $check$
begin
  if not pg_catalog.has_function_privilege('provena_worker','private.claim_linkedin_inbox_poll(text)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_web','private.claim_linkedin_inbox_poll(text)','EXECUTE')
    or pg_catalog.has_table_privilege('provena_worker','app.linkedin_message_observations','SELECT')
  then raise exception 'Managed inbox polling privileges invalid'; end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20261126060800','20261117030958',null);
reset search_path;
reset role;
commit;
