begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $prerequisites$
begin
  if pg_catalog.to_regclass('app.context_requests') is null
    or pg_catalog.to_regclass('app.context_request_asks') is null
    or pg_catalog.to_regclass('app.context_ask_results') is null
    or pg_catalog.to_regclass('app.context_brain_builds') is null
    or pg_catalog.to_regclass('app.context_brain_sections') is null
    or pg_catalog.to_regclass('app.context_brain_versions') is null
    or pg_catalog.to_regclass('app.context_brains') is null
    or pg_catalog.to_regclass('app.context_items') is null
    or pg_catalog.to_regclass('app.client_connections') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regclass('app.outbox_events') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.context_brain_builds'::pg_catalog.regclass
        and constraint_row.conname = 'context_brain_builds_id_company_key')
    or pg_catalog.to_regprocedure('private.queue_context_request(uuid,uuid,text,text,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.context_ask_codes(text)') is null
    or pg_catalog.to_regprocedure('private.context_brain_section_keys(text)') is null
    or pg_catalog.to_regprocedure('private.context_request_answerable(text,timestamptz,timestamptz,timestamptz,timestamptz)') is null
    or pg_catalog.to_regprocedure('private.load_open_context_asks(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.delete_expired_context_records(integer,uuid)') is null then
    raise exception 'context follow-up prerequisites are missing';
  end if;
end
$prerequisites$;

alter table app.context_requests
  add column brain_build_id uuid;

alter table app.context_requests
  drop constraint context_requests_queued_by_check;
alter table app.context_requests
  add constraint context_requests_queued_by_check check (queued_by in (
    'client_connect', 'member', 'sweep', 'brain_build')),
  add constraint context_requests_brain_build_fkey foreign key (brain_build_id, company_id)
    references app.context_brain_builds (id, company_id) on delete restrict,
  add constraint context_requests_follow_up check (
    ((queued_by = 'brain_build') = (brain_build_id is not null))
    and (queued_by <> 'brain_build' or kind = 'follow_up')
    and (kind <> 'follow_up' or queued_by in ('brain_build', 'member')));

create unique index context_requests_brain_build_key
  on app.context_requests (brain_build_id, company_id) where brain_build_id is not null;
create unique index context_requests_open_follow_up_key
  on app.context_requests (company_id, role_id, queued_by) nulls not distinct
  where kind = 'follow_up' and status in ('queued', 'in_progress');

comment on table app.context_requests is
  'One statement that Provena needs context from a connected Company, for the whole Company or one Role. A Company gets one company_initial and a Role one role_initial, ever; a Member''s refresh is a further request while no company_initial, role_initial, refresh or gap follow-up is open for the scope; an open Member question does not stop it. A follow_up asks for what a Brain still lacks, queued by a build (brain_build) or by a Member with a question of their own. Written only by private.queue_context_request (every kind but follow_up) and private.queue_context_follow_up, moved by private.record_context_ask_results and private.sweep_context_requests. Holds no personal data itself; a Member question''s text lives on its ask.';
comment on column app.context_requests.kind is
  'company_initial or role_initial (queued once per scope, ever), refresh (a Member asked for fresh context) or follow_up (asks for what a Brain lacks: written by a build that found gaps, queued_by brain_build, or by a Member''s question, queued_by member). At most one open follow_up per scope and queued_by.';
comment on column app.context_requests.queued_by is
  'client_connect when a connection became active, member for a Member''s door, sweep for the periodic sweep, brain_build for the follow-up a finished build asked for.';
comment on column app.context_requests.brain_build_id is
  'The build whose gaps this follow-up asks about. Set exactly when queued_by is brain_build, unique, so a retried plan step finds the request it already queued.';

alter table app.context_request_asks
  add column question_text text,
  add column question_cleared_at timestamptz;

alter table app.context_request_asks
  drop constraint context_request_asks_code_check;
alter table app.context_request_asks
  add constraint context_request_asks_code_check check (ask_code in (
    'company_overview_product', 'company_customers_market', 'company_competitors',
    'company_technology', 'company_stage_funding', 'company_momentum_plans',
    'company_team_structure', 'company_past_hire_sources', 'company_why_join',
    'role_job_description', 'role_intake_notes', 'role_hire_discussions',
    'role_must_haves_dealbreakers', 'role_target_backgrounds', 'role_compensation_level',
    'role_location_setup', 'role_interview_process', 'role_why_attractive',
    'member_question')),
  add constraint context_request_asks_question check (
    ((ask_code = 'member_question') = (question_text is not null or question_cleared_at is not null))
    and (question_text is null or question_cleared_at is null)),
  add constraint context_request_asks_question_text_check check (
    question_text is null or (
      question_text = pg_catalog.normalize(question_text, 'NFKC')
      and question_text = pg_catalog.btrim(question_text)
      and pg_catalog.char_length(question_text) between 1 and 500
      and question_text !~ '[\x01-\x09\x0b-\x1f\x7f-\x9f\u00ad\u034f\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u115f-\u1160\u17b4-\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0000-\U000e0fff]'
      and question_text !~* '(?:(?<![A-Za-z0-9_])(?=[A-Za-z0-9_])|(?<=[A-Za-z0-9_])(?![A-Za-z0-9_]))[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}(?:(?<![A-Za-z0-9_])(?=[A-Za-z0-9_])|(?<=[A-Za-z0-9_])(?![A-Za-z0-9_]))'
      and question_text !~ '\+?[0-9][0-9 ().-]{7,}[0-9]'
      and question_text !~* 'https?://'
      and question_text !~* '\mwww\.'));

comment on table app.context_request_asks is
  'One row per ask of a request. A catalogue request holds one ask per code of its scope, in catalogue order: nine for a Company, nine for a Role; the wording lives in the domain package and this table holds only the stable code. A gap follow-up holds 1 to 9 of them. A Member''s question is a follow-up with one member_question ask, whose text this table holds: Member-written text that may contain personal data. It never leaves the database except to an active Member''s read and to the Company''s own connections, and it is cleared 90 days after the request was queued.';
comment on column app.context_request_asks.ask_code is
  'A code of the closed catalogue, or member_question for a Member''s own question. The catalogue list is private.context_ask_codes and the domain list; a test keeps them and this check equal.';
comment on column app.context_request_asks.question_text is
  'The Member''s question, set exactly on a member_question ask until it is cleared: NFKC, trimmed, 1 to 500 characters, no control, Unicode format or default-ignorable character but a line feed. Member-written and personal: the text refuses control and format characters, email addresses, phone-like digit runs and links. Never in an event, audit row, log line or error. Cleared by private.delete_expired_context_records.';
comment on column app.context_request_asks.question_cleared_at is
  'When the question text was cleared by retention. Set only on a member_question ask, and never together with the text.';

create function private.context_follow_up_state(p_company_id uuid, p_role_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  now_at constant timestamptz := pg_catalog.transaction_timestamp();
  scope_value constant text := case when p_role_id is null then 'company' else 'role' end;
  brain_row app.context_brains%rowtype;
  version_row app.context_brain_versions%rowtype;
  sections_json jsonb;
  connections_json jsonb;
  asks_json jsonb;
  gap_follow_up_id uuid;
  member_question_id uuid;
begin
  select brain_candidate.* into brain_row from app.context_brains as brain_candidate
  where brain_candidate.company_id = p_company_id
    and brain_candidate.role_id is not distinct from p_role_id;
  if brain_row.current_version_id is not null then
    select version_candidate.* into version_row from app.context_brain_versions as version_candidate
    where version_candidate.id = brain_row.current_version_id;
  end if;

  select coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('sectionKey', section_row.section_key,
        'coverage', section_row.coverage)
      order by pg_catalog.array_position(
        private.context_brain_section_keys(scope_value), section_row.section_key)),
    '[]'::jsonb)
  into sections_json
  from app.context_brain_sections as section_row
  where section_row.version_id = version_row.id;

  select coalesce(pg_catalog.jsonb_agg(page.document order by page.connection_id), '[]'::jsonb)
  into connections_json
  from (
    select connection_row.id as connection_id,
      pg_catalog.jsonb_build_object(
        'reportedSourceGroups', pg_catalog.to_jsonb(connection_row.reported_source_groups),
        'sourcesReportedAt', connection_row.sources_reported_at) as document
    from app.client_connections as connection_row
    where connection_row.company_id = p_company_id and connection_row.status = 'active'
    order by connection_row.id
    limit 200) as page;

  select coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'askCode', code_row.ask_code,
        'waitingSince', (
          select pg_catalog.min(request_row.queued_at)
          from app.context_request_asks as ask_row
          join app.context_requests as request_row
            on request_row.id = ask_row.request_id and request_row.company_id = ask_row.company_id
          where request_row.company_id = p_company_id
            and request_row.role_id is not distinct from p_role_id
            and ask_row.ask_code = code_row.ask_code
            and request_row.status in ('queued', 'in_progress')
            and private.context_request_answerable(
              request_row.status, request_row.expires_at, request_row.fulfilled_at,
              request_row.superseded_at, now_at)
            and not exists (select 1 from app.context_ask_results as result_row
              where result_row.ask_id = ask_row.id)),
        'lastFoundAt', outcome_row.found_at,
        'lastNothingFoundAt', outcome_row.nothing_found_at,
        'lastSourceUnavailableAt', outcome_row.source_unavailable_at,
        'lastDeclinedAt', outcome_row.declined_at)
      order by code_row.ask_position),
    '[]'::jsonb)
  into asks_json
  from pg_catalog.unnest(private.context_ask_codes(scope_value))
    with ordinality as code_row(ask_code, ask_position)
  cross join lateral (
    select
      pg_catalog.max(result_row.reported_at) filter (where result_row.outcome = 'found') as found_at,
      pg_catalog.max(result_row.reported_at) filter (where result_row.outcome = 'nothing_found') as nothing_found_at,
      pg_catalog.max(result_row.reported_at) filter (where result_row.outcome = 'source_unavailable') as source_unavailable_at,
      pg_catalog.max(result_row.reported_at) filter (where result_row.outcome = 'declined') as declined_at
    from app.context_ask_results as result_row
    join app.context_request_asks as ask_row
      on ask_row.id = result_row.ask_id and ask_row.company_id = result_row.company_id
    join app.context_requests as request_row
      on request_row.id = ask_row.request_id and request_row.company_id = ask_row.company_id
    where request_row.company_id = p_company_id
      and request_row.role_id is not distinct from p_role_id
      and ask_row.ask_code = code_row.ask_code) as outcome_row;

  select request_row.id into gap_follow_up_id from app.context_requests as request_row
  where request_row.company_id = p_company_id
    and request_row.role_id is not distinct from p_role_id
    and request_row.kind = 'follow_up' and request_row.queued_by = 'brain_build'
    and request_row.status in ('queued', 'in_progress') and request_row.expires_at > now_at
  order by request_row.queued_at, request_row.id limit 1;
  select request_row.id into member_question_id from app.context_requests as request_row
  where request_row.company_id = p_company_id
    and request_row.role_id is not distinct from p_role_id
    and request_row.kind = 'follow_up' and request_row.queued_by = 'member'
    and request_row.status in ('queued', 'in_progress') and request_row.expires_at > now_at
  order by request_row.queued_at, request_row.id limit 1;

  return pg_catalog.jsonb_build_object(
    'scope', scope_value,
    'versionNumber', version_row.version_number,
    'sections', sections_json,
    'hasSeniorityBand', case when p_role_id is null then null
      else version_row.seniority_band_json is not null end,
    'hasActiveConnection', exists (select 1 from app.client_connections as connection_row
      where connection_row.company_id = p_company_id and connection_row.status = 'active'),
    'connections', connections_json,
    'asks', asks_json,
    'openGapFollowUpId', gap_follow_up_id,
    'openMemberQuestionId', member_question_id,
    'readAt', now_at);
end
$function$;
comment on function private.context_follow_up_state(uuid, uuid) is
  'Internal helper, no runtime grant. What the follow-up rules decide from, for one scope (the Company, or one of its Roles): the scope, the number of the Brain''s current version (null when it has none), that version''s sections with their coverage in section order, whether a Role''s version carries a seniority band (null for a Company), whether the Company has an active connection, what each active connection last reported about its sources, and for each catalogue ask of the scope in catalogue order when it has been waiting (queued in a request that can still be answered and with no result yet) and the latest time each outcome was reported over every request of the scope. Also the open gap follow-up and the open Member question of the scope, open meaning not past its window, and the time of the read. Ids, codes, times and booleans only; never question text. Writes nothing. Called by private.load_context_follow_up_plan and private.load_context_follow_up_status.';

create function private.queue_context_follow_up(
  p_company_id uuid, p_role_id uuid, p_queued_by text, p_member_id uuid, p_brain_build_id uuid,
  p_ask_codes text[], p_question_text text, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  now_value constant timestamptz := pg_catalog.transaction_timestamp();
  scope_value constant text := case when p_role_id is null then 'company' else 'role' end;
  existing app.context_requests%rowtype;
  remaining_codes text[];
  new_request_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  if p_company_id is null or p_correlation_id is null
    or p_queued_by is null or p_queued_by not in ('brain_build', 'member')
    or (p_queued_by = 'brain_build' and (
      p_brain_build_id is null or p_member_id is not null or p_question_text is not null
      or p_ask_codes is null or pg_catalog.cardinality(p_ask_codes) not between 1 and 9
      or not (p_ask_codes <@ private.context_ask_codes(scope_value))
      or not exists (select 1 from app.context_brain_builds as build_row
        where build_row.id = p_brain_build_id and build_row.company_id = p_company_id
          and build_row.role_id is not distinct from p_role_id)))
    or (p_queued_by = 'member' and (
      p_member_id is null or p_brain_build_id is not null or p_question_text is null
      or p_ask_codes is not null)) then
    raise exception 'context follow-up queued with an invalid combination' using errcode = 'P0001';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'context_request:' || p_company_id::text || ':' || coalesce(p_role_id::text, 'company'), 0));

  if not exists (select 1 from app.companies as company_row
    where company_row.id = p_company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if p_role_id is not null and not exists (select 1 from app.roles as role_row
    where role_row.company_id = p_company_id and role_row.id = p_role_id
      and role_row.status in ('draft'::app.role_status, 'active'::app.role_status)) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if not exists (select 1 from app.client_connections as connection_row
    where connection_row.company_id = p_company_id and connection_row.status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'no_active_connection');
  end if;

  update app.context_requests
  set status = 'expired', expired_at = now_value
  where company_id = p_company_id and role_id is not distinct from p_role_id
    and status in ('queued', 'in_progress') and expires_at <= now_value;

  if p_queued_by = 'brain_build' then
    select request_row.* into existing from app.context_requests as request_row
    where request_row.brain_build_id = p_brain_build_id;
    if existing.id is not null then
      return pg_catalog.jsonb_build_object('outcome', 'already_queued', 'requestId', existing.id);
    end if;
  end if;
  select request_row.* into existing from app.context_requests as request_row
  where request_row.company_id = p_company_id
    and request_row.role_id is not distinct from p_role_id
    and request_row.kind = 'follow_up' and request_row.queued_by = p_queued_by
    and request_row.status in ('queued', 'in_progress')
  order by request_row.queued_at, request_row.id limit 1;
  if existing.id is not null then
    return pg_catalog.jsonb_build_object('outcome', 'already_open', 'requestId', existing.id);
  end if;

  if p_queued_by = 'brain_build' then
    remaining_codes := array(
      select ask_code_row.ask_code
      from pg_catalog.unnest(p_ask_codes) as ask_code_row(ask_code)
      where not exists (
        select 1
        from app.context_request_asks as ask_row
        join app.context_requests as request_row
          on request_row.id = ask_row.request_id and request_row.company_id = ask_row.company_id
        where request_row.company_id = p_company_id
          and request_row.role_id is not distinct from p_role_id
          and ask_row.ask_code = ask_code_row.ask_code
          and request_row.status in ('queued', 'in_progress')
          and private.context_request_answerable(
            request_row.status, request_row.expires_at, request_row.fulfilled_at,
            request_row.superseded_at, now_value)
          and not exists (select 1 from app.context_ask_results as result_row
            where result_row.ask_id = ask_row.id))
      order by pg_catalog.array_position(
        private.context_ask_codes(scope_value), ask_code_row.ask_code));
    if pg_catalog.cardinality(remaining_codes) = 0 then
      return pg_catalog.jsonb_build_object('outcome', 'nothing_to_ask');
    end if;
  else
    remaining_codes := array['member_question'];
  end if;

  insert into app.context_requests (
    id, company_id, role_id, kind, status, queued_by, requested_by_member_id, brain_build_id,
    queued_at, expires_at, correlation_id)
  values (new_request_id, p_company_id, p_role_id, 'follow_up', 'queued', p_queued_by,
    p_member_id, p_brain_build_id, now_value, now_value + interval '14 days', p_correlation_id)
  on conflict do nothing;
  if not found then
    -- The scope lock already serializes writers; the unique indexes are the backstop.
    select request_row.* into existing from app.context_requests as request_row
    where (p_queued_by = 'brain_build' and request_row.brain_build_id = p_brain_build_id)
      or (request_row.company_id = p_company_id
        and request_row.role_id is not distinct from p_role_id
        and request_row.kind = 'follow_up' and request_row.queued_by = p_queued_by
        and request_row.status in ('queued', 'in_progress'))
    order by (request_row.brain_build_id is not distinct from p_brain_build_id) desc,
      request_row.queued_at, request_row.id limit 1;
    if existing.id is null then
      raise exception 'context follow-up conflicted with no existing request' using errcode = 'P0001';
    end if;
    return pg_catalog.jsonb_build_object(
      'outcome', case when p_queued_by = 'brain_build'
        and existing.brain_build_id is not distinct from p_brain_build_id
        then 'already_queued' else 'already_open' end,
      'requestId', existing.id);
  end if;

  if p_queued_by = 'brain_build' then
    insert into app.context_request_asks (request_id, company_id, ask_code, position)
    select new_request_id, p_company_id, ask_code_row.ask_code, ask_code_row.ask_position::smallint
    from pg_catalog.unnest(remaining_codes) with ordinality as ask_code_row(ask_code, ask_position);
  else
    insert into app.context_request_asks (request_id, company_id, ask_code, position, question_text)
    values (new_request_id, p_company_id, 'member_question', 1, p_question_text);
  end if;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id)
  values (
    new_outbox_id, 'context_request', new_request_id, 'provena/context-request.queued.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'correlationId', p_correlation_id, 'causationId', null,
      'outboxEventId', new_outbox_id, 'companyId', p_company_id, 'roleId', p_role_id,
      'candidacyId', null, 'recordId', new_request_id),
    1, 'context-request.queued.v1:' || new_request_id::text, p_correlation_id);

  return pg_catalog.jsonb_build_object('outcome', 'queued', 'requestId', new_request_id,
    'askCodes', pg_catalog.to_jsonb(remaining_codes), 'outboxEventId', new_outbox_id);
end
$function$;
comment on function private.queue_context_follow_up(uuid, uuid, text, uuid, uuid, text[], text, uuid) is
  'Internal helper, no runtime grant: the only writer of follow_up requests, beside private.queue_context_request, which writes every other kind. Takes the same advisory lock for the scope as that helper, so a follow-up and any other request of the scope never interleave. queued_by brain_build names the build and 1 to 9 catalogue codes of the scope and no Member or text; member names the Member and the question text and no codes. A Company that is not active and unarchived, or a Role of another Company or one that is not draft or active, is not_found. A Company with no active connection is no_active_connection and nothing is written. An open request past its window in the scope is first recorded as expired. A build that already has a follow-up answers already_queued with it; an open follow-up of the scope with the same queued_by answers already_open with it, so one gap follow-up and one Member question are open per scope. For brain_build, codes that are asks of a request that can still be answered and has no result yet are dropped, in catalogue order, and none left is nothing_to_ask. A queued request gets its asks and one ids-only provena/context-request.queued.v1 outbox row, the payload private.queue_context_request writes, in the same transaction. Neither kind ends the answer window of an earlier request: only a request that asks the whole catalogue does, through private.queue_context_request. Raises only for a call that breaks the argument rules. Called by private.request_context_follow_up and private.ask_client_assistant.';

create function private.load_context_follow_up_plan(p_build_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  build_row app.context_brain_builds%rowtype;
begin
  if p_build_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  select build_candidate.* into build_row from app.context_brain_builds as build_candidate
  where build_candidate.id = p_build_id;
  if build_row.id is null then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if build_row.status not in ('published', 'unchanged') then
    return pg_catalog.jsonb_build_object('outcome', 'not_eligible');
  end if;
  if exists (select 1 from app.context_brain_builds as later_row
    where later_row.brain_id = build_row.brain_id and later_row.id <> build_row.id
      and later_row.status in ('published', 'unchanged')
      and (later_row.completed_at > build_row.completed_at
        or (later_row.completed_at = build_row.completed_at and later_row.id > build_row.id))) then
    return pg_catalog.jsonb_build_object('outcome', 'superseded');
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'buildId', build_row.id,
    'companyId', build_row.company_id, 'roleId', build_row.role_id,
    'followUpRequestId', (select request_row.id from app.context_requests as request_row
      where request_row.brain_build_id = build_row.id),
    'state', private.context_follow_up_state(build_row.company_id, build_row.role_id));
end
$function$;
comment on function private.load_context_follow_up_plan(uuid) is
  'Worker door that reads what the follow-up rules decide from, after a build settled. The build must have ended published or unchanged (not_eligible otherwise; unknown is not_found) and no later build of the same Brain may have ended published or unchanged (superseded, because the later build plans). Then loaded, with the build id, its Company and Role, the follow-up this build already queued (null when it has none, so a retried plan answers already_queued) and the state of private.context_follow_up_state for that scope. Writes nothing. Ids, codes, times and booleans only. Outcomes: loaded, not_found, not_eligible, superseded, invalid_request. Worker only.';

create function private.request_context_follow_up(
  p_build_id uuid, p_ask_codes text[], p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  build_row app.context_brain_builds%rowtype;
begin
  if p_build_id is null or p_correlation_id is null or p_ask_codes is null
    or pg_catalog.cardinality(p_ask_codes) not between 1 and 9
    or pg_catalog.array_position(p_ask_codes, null) is not null
    or (select pg_catalog.count(distinct ask_code_row.ask_code)
        from pg_catalog.unnest(p_ask_codes) as ask_code_row(ask_code))
      <> pg_catalog.cardinality(p_ask_codes) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  select build_candidate.* into build_row from app.context_brain_builds as build_candidate
  where build_candidate.id = p_build_id;
  if build_row.id is null then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if build_row.status not in ('published', 'unchanged') then
    return pg_catalog.jsonb_build_object('outcome', 'not_eligible');
  end if;
  if exists (select 1 from app.context_brain_builds as later_row
    where later_row.brain_id = build_row.brain_id and later_row.id <> build_row.id
      and later_row.status in ('published', 'unchanged')
      and (later_row.completed_at > build_row.completed_at
        or (later_row.completed_at = build_row.completed_at and later_row.id > build_row.id))) then
    return pg_catalog.jsonb_build_object('outcome', 'superseded');
  end if;
  if not (p_ask_codes <@ private.context_ask_codes(build_row.scope)) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  return private.queue_context_follow_up(
    build_row.company_id, build_row.role_id, 'brain_build', null, build_row.id, p_ask_codes,
    null, p_correlation_id);
end
$function$;
comment on function private.request_context_follow_up(uuid, text[], uuid) is
  'Worker door that queues the follow-up a settled build asks for. Checks the shape (invalid_request, nothing locked): 1 to 9 distinct, non-null codes and a correlation id. The build must be known (not_found), have ended published or unchanged (not_eligible) and have no later published or unchanged build of its Brain (superseded). Every code must belong to the build''s scope (invalid_request). Then private.queue_context_follow_up with queued_by brain_build, which holds the scope lock and answers queued (request id, the codes kept in catalogue order, the outbox event id), already_queued (this build already has a follow-up), already_open (the scope has an open gap follow-up), nothing_to_ask (every code is already waiting), no_active_connection or not_found (the Company or Role is gone). Writes no audit row, as no Member acted. Outcomes: queued, already_queued, already_open, nothing_to_ask, no_active_connection, not_found, not_eligible, superseded, invalid_request. Worker only.';

create function private.ask_client_assistant(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid, p_role_id uuid,
  p_question_text text, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  queued jsonb;
begin
  if not exists (select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_company_id is null or p_correlation_id is null or p_question_text is null
    or p_question_text <> pg_catalog.normalize(p_question_text, 'NFKC')
    or p_question_text <> pg_catalog.btrim(p_question_text)
    or pg_catalog.char_length(p_question_text) not between 1 and 500
    or p_question_text ~ '[\x01-\x09\x0b-\x1f\x7f-\x9f\u00ad\u034f\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u115f-\u1160\u17b4-\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0000-\U000e0fff]'
    or p_question_text ~* '(?:(?<![A-Za-z0-9_])(?=[A-Za-z0-9_])|(?<=[A-Za-z0-9_])(?![A-Za-z0-9_]))[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}(?:(?<![A-Za-z0-9_])(?=[A-Za-z0-9_])|(?<=[A-Za-z0-9_])(?![A-Za-z0-9_]))'
    or p_question_text ~ '\+?[0-9][0-9 ().-]{7,}[0-9]'
    or p_question_text ~* 'https?://'
    or p_question_text ~* '\mwww\.' then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  queued := private.queue_context_follow_up(
    p_company_id, p_role_id, 'member', p_actor_member_id, null, null, p_question_text,
    p_correlation_id);
  if queued->>'outcome' = 'queued' then
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id, correlation_id, after_json,
      occurred_at)
    values ('context_request.queued', 'context_request', (queued->>'requestId')::uuid,
      'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
      pg_catalog.jsonb_build_object('companyId', p_company_id, 'roleId', p_role_id,
        'kind', 'follow_up'),
      pg_catalog.transaction_timestamp());
    return pg_catalog.jsonb_build_object('outcome', 'queued',
      'requestId', queued->'requestId', 'outboxEventId', queued->'outboxEventId');
  end if;
  return queued;
end
$function$;
comment on function private.ask_client_assistant(uuid, uuid, uuid, uuid, text, uuid) is
  'Active-Member door that sends one free-text question to the connected Company''s assistant, for the Company or, when p_role_id is set, one of its Roles. Checks the actor pair first (actor_forbidden), then the shape (invalid_request, nothing locked): a Company and correlation id, and text that is already NFKC-normalized and trimmed, 1 to 500 characters, with no control, Unicode format or default-ignorable character but a line feed, and no email address, phone-like run of digits or link. The deny-list of tools and connectors is not repeated here: the application applies it before this door. Then private.queue_context_follow_up with queued_by member, which holds the scope lock: at most one Member question is open per scope, so a second answers already_open with the first. A queued question is a follow_up request with one member_question ask holding the text, requested_by_member_id set to the Member, an ids-only outbox row and one member audit row holding the Company, Role and kind and never the text. A Role of another Company, or one that is not draft or active, or an inactive Company, is not_found. A Company with no active connection answers no_active_connection. Outcomes: queued, already_open, no_active_connection, not_found, actor_forbidden, invalid_request. Web only.';

create function private.load_context_follow_up_status(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid, p_role_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  now_at constant timestamptz := pg_catalog.transaction_timestamp();
  questions_json jsonb;
begin
  if not exists (select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_company_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (select 1 from app.companies as company_row where company_row.id = p_company_id)
    or (p_role_id is not null and not exists (select 1 from app.roles as role_row
      where role_row.company_id = p_company_id and role_row.id = p_role_id)) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;

  select coalesce(pg_catalog.jsonb_agg(page.document order by page.queued_at desc, page.request_id desc),
    '[]'::jsonb)
  into questions_json
  from (
    select request_row.queued_at, request_row.id as request_id,
      pg_catalog.jsonb_build_object(
        'requestId', request_row.id,
        'askId', ask_row.id,
        'status', case
          when request_row.status in ('queued', 'in_progress') and request_row.expires_at <= now_at
            then 'expired'
          else request_row.status end,
        'queuedAt', request_row.queued_at,
        'askedByMemberId', request_row.requested_by_member_id,
        'questionText', ask_row.question_text,
        'answeredItemCount', (
          select pg_catalog.count(*)::integer from app.context_items as item_row
          where item_row.ask_id = ask_row.id and item_row.status = 'complete'),
        'lastOutcome', (
          select result_row.outcome from app.context_ask_results as result_row
          where result_row.ask_id = ask_row.id
          order by result_row.reported_at desc, result_row.connection_id limit 1),
        'lastReportedAt', (
          select pg_catalog.max(result_row.reported_at) from app.context_ask_results as result_row
          where result_row.ask_id = ask_row.id)) as document
    from app.context_requests as request_row
    join app.context_request_asks as ask_row
      on ask_row.request_id = request_row.id and ask_row.company_id = request_row.company_id
    where request_row.company_id = p_company_id
      and request_row.role_id is not distinct from p_role_id
      and request_row.kind = 'follow_up' and request_row.queued_by = 'member'
      and ask_row.ask_code = 'member_question'
    order by request_row.queued_at desc, request_row.id desc
    limit 10) as page;

  return pg_catalog.jsonb_build_object('outcome', 'loaded',
    'state', private.context_follow_up_state(p_company_id, p_role_id),
    'memberQuestions', questions_json);
end
$function$;
comment on function private.load_context_follow_up_status(uuid, uuid, uuid, uuid) is
  'Active-Member door that reads, for one scope (the Company, or one of its Roles when p_role_id is set), what the follow-up rules decide from: the state of private.context_follow_up_state (the Brain''s section coverage, the asks waiting and when each outcome was last reported, the open follow-ups, whether a connection is active) and the scope''s 10 newest Member questions, each with its request and ask ids, its status (an open request past its window reads expired), when it was queued, the asking Member, its text (null once retention cleared it), the number of complete items linked to the ask, and the latest outcome and time reported for it. Any active Member reads it, as with the connection doors. The Company must exist and the Role belong to it, in any status, so an archived Role''s history still reads. Writes nothing. Outcomes: loaded, actor_forbidden, invalid_request, not_found. Web only.';

create or replace function private.load_open_context_asks(p_connection_id uuid, p_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  allowed_groups jsonb;
  company_name_value text;
  asks_json jsonb;
  probe_count integer;
begin
  if p_connection_id is null or p_company_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (select 1 from app.client_connections as connection_row
    join app.companies as company_row on company_row.id = connection_row.company_id
    where connection_row.id = p_connection_id and connection_row.company_id = p_company_id
      and connection_row.status = 'active'
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  select company_row.name into company_name_value from app.companies as company_row
  where company_row.id = p_company_id;
  select coalesce(pg_catalog.jsonb_agg(grant_row.source_group
      order by grant_row.source_group collate pg_catalog."C"), '[]'::jsonb)
  into allowed_groups
  from app.client_connection_source_grants as grant_row
  where grant_row.connection_id = p_connection_id and grant_row.granted;
  select pg_catalog.count(*) into probe_count from (
    select 1 from private.open_context_asks_for_connection(p_connection_id, p_company_id) as probe
    limit 201) as limited;
  select coalesce(pg_catalog.jsonb_agg(page.document
      order by page.queued_at, page.request_id, page.ask_position), '[]'::jsonb)
  into asks_json
  from (
    select open_ask.queued_at, open_ask.request_id, open_ask.ask_position,
      pg_catalog.jsonb_build_object(
        'requestId', open_ask.request_id,
        'requestKind', open_ask.request_kind,
        'requestStatus', open_ask.request_status,
        'expiresAt', open_ask.expires_at,
        'fulfilledAt', open_ask.fulfilled_at,
        'askId', open_ask.ask_id,
        'askCode', open_ask.ask_code,
        'roleId', open_ask.role_id,
        'roleTitle', open_ask.role_title,
        'roleReference', role_row.public_id,
        'questionText', ask_row.question_text) as document
    from private.open_context_asks_for_connection(p_connection_id, p_company_id) as open_ask
    join app.context_request_asks as ask_row
      on ask_row.id = open_ask.ask_id and ask_row.company_id = p_company_id
    left join app.roles as role_row
      on role_row.company_id = p_company_id and role_row.id = open_ask.role_id
    order by open_ask.queued_at, open_ask.request_id, open_ask.ask_position
    limit 200) as page;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'companyName', company_name_value,
    'allowedSourceGroups', allowed_groups, 'asks', asks_json, 'truncated', probe_count > 200);
end
$function$;

comment on function private.load_open_context_asks(uuid, uuid) is
  'Worker door that lists the asks open for one connection, oldest request first and at most 200, with whether more were left, and the source groups the connection allows, sorted. The result also names the Company. Each ask carries its request, kind and status, the request''s expiry and fulfilment time, the ask id and code, the Role id, title and opaque Role reference (roles.public_id) for a Role ask, and questionText: the Member''s question for a member_question ask, null for a catalogue ask, whose wording and source hints come from the domain package. This is the one place question text leaves the database for a connection. An ask is open for a connection until that connection reports on it, while its request can still be answered. The connection must be active and its Company active and unarchived and paired with it, else not_found. Writes nothing. Outcomes: loaded, not_found, invalid_request. Worker only.';

create or replace function private.delete_expired_context_records(p_limit integer, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  now_at constant timestamptz := pg_catalog.statement_timestamp();
  receiving_ids uuid[];
  receiving_total integer;
  refusal_total integer;
  call_total integer;
  idempotency_total integer;
  authorization_total integer;
  question_total integer;
begin
  if p_limit is null or p_limit not between 1 and 1000 or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  -- An item that did not finish arriving within 24 hours, with its parts. A holder of the row, such
  -- as the accept door finishing the item, is skipped.
  receiving_ids := array(
    select item_row.id
    from app.context_items as item_row
    where item_row.status = 'receiving' and item_row.receiving_expires_at <= now_at
    order by item_row.receiving_expires_at, item_row.id
    limit p_limit
    for update skip locked);
  delete from app.context_item_parts where item_id = any (receiving_ids);
  delete from app.context_items where id = any (receiving_ids);
  receiving_total := pg_catalog.cardinality(receiving_ids);

  delete from app.context_item_refusals
  where id = any (array(
    select refusal_row.id from app.context_item_refusals as refusal_row
    where refusal_row.occurred_at <= now_at - interval '90 days'
    order by refusal_row.occurred_at, refusal_row.id
    limit p_limit
    for update skip locked));
  get diagnostics refusal_total = row_count;

  delete from app.client_connection_calls
  where id = any (array(
    select call_row.id from app.client_connection_calls as call_row
    where call_row.occurred_at <= now_at - interval '90 days'
    order by call_row.occurred_at, call_row.id
    limit p_limit
    for update skip locked));
  get diagnostics call_total = row_count;

  delete from app.idempotency_records
  where id = any (array(
    select record_row.id from app.idempotency_records as record_row
    where record_row.scope = any (array[
        'context_item.submit', 'context_item.member_add', 'context_deletion.request'])
      and record_row.expires_at <= now_at
    order by record_row.expires_at, record_row.id
    limit p_limit
    for update skip locked));
  get diagnostics idempotency_total = row_count;

  delete from app.mcp_oauth_authorization_requests
  where id = any (array(
    select request_row.id from app.mcp_oauth_authorization_requests as request_row
    where request_row.consumed_at is null
      and request_row.expires_at <= now_at - interval '24 hours'
      and not exists (
        select 1 from app.mcp_oauth_grants as grant_row
        where grant_row.authorization_request_id = request_row.id)
    order by request_row.expires_at, request_row.id
    limit p_limit
    for update skip locked));
  get diagnostics authorization_total = row_count;

  -- Member-written text is kept for 90 days from the day the question was queued, then cleared in
  -- place: the ask, its request and its results stay as the history the follow-up rules read.
  update app.context_request_asks
  set question_text = null, question_cleared_at = now_at
  where id = any (array(
    select ask_row.id
    from app.context_request_asks as ask_row
    join app.context_requests as request_row
      on request_row.id = ask_row.request_id and request_row.company_id = ask_row.company_id
    where ask_row.ask_code = 'member_question' and ask_row.question_text is not null
      and request_row.queued_at <= now_at - interval '90 days'
    order by request_row.queued_at, ask_row.id
    limit p_limit
    for update of ask_row skip locked));
  get diagnostics question_total = row_count;

  return pg_catalog.jsonb_build_object('outcome', 'deleted', 'receivingItemCount', receiving_total,
    'refusalCount', refusal_total, 'callCount', call_total,
    'idempotencyRecordCount', idempotency_total, 'authorizationRequestCount', authorization_total,
    'questionTextCount', question_total,
    'hasMore', greatest(receiving_total, refusal_total, call_total, idempotency_total,
      authorization_total, question_total) >= p_limit);
end
$function$;
comment on function private.delete_expired_context_records(integer, uuid) is
  'Worker door the redaction function calls to delete what has outlived its purpose, up to p_limit (1 to 1000) rows of each kind, oldest first, skipping any row another session holds. Checks the shape (invalid_request). Deletes items still receiving 24 hours after their first part, with their parts; refusal rows and connector call-log rows older than 90 days; idempotency records of the context item, Member add and deletion request scopes past their expiry (a key can then be used again); and authorization requests that nobody consumed, 24 hours after they expired and when no grant names them. It also clears, rather than deletes, the text of Member questions 90 days after their request was queued: the text becomes null and question_cleared_at is set, and the ask, request and results stay. Returns the count of each kind and whether any kind hit the limit, never an identifier or text. Outcomes: deleted, invalid_request. Worker only.';

create or replace function private.queue_context_request(
  p_company_id uuid, p_role_id uuid, p_kind text, p_queued_by text, p_member_id uuid,
  p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  now_value constant timestamptz := pg_catalog.transaction_timestamp();
  existing app.context_requests%rowtype;
  new_request_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  if p_company_id is null or p_correlation_id is null
    or p_kind is null or p_kind not in ('company_initial', 'role_initial', 'refresh')
    or p_queued_by is null or p_queued_by not in ('client_connect', 'member', 'sweep')
    or (p_kind = 'company_initial' and p_role_id is not null)
    or (p_kind = 'role_initial' and p_role_id is null)
    or ((p_queued_by = 'member') <> (p_member_id is not null))
    or (p_kind = 'refresh' and p_queued_by <> 'member') then
    raise exception 'context request queued with an invalid combination' using errcode = 'P0001';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'context_request:' || p_company_id::text || ':' || coalesce(p_role_id::text, 'company'), 0));

  if not exists (select 1 from app.companies as company_row
    where company_row.id = p_company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if p_role_id is not null and not exists (select 1 from app.roles as role_row
    where role_row.company_id = p_company_id and role_row.id = p_role_id
      and role_row.status in ('draft'::app.role_status, 'active'::app.role_status)) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if not exists (select 1 from app.client_connections as connection_row
    where connection_row.company_id = p_company_id and connection_row.status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'no_active_connection');
  end if;

  update app.context_requests
  set status = 'expired', expired_at = now_value
  where company_id = p_company_id and role_id is not distinct from p_role_id
    and status in ('queued', 'in_progress') and expires_at <= now_value;

  if p_kind = 'refresh' then
    select request_row.* into existing from app.context_requests as request_row
    where request_row.company_id = p_company_id
      and request_row.role_id is not distinct from p_role_id
      and (request_row.kind in ('company_initial', 'role_initial', 'refresh')
        or (request_row.kind = 'follow_up' and request_row.queued_by = 'brain_build'))
      and request_row.status in ('queued', 'in_progress')
    order by request_row.queued_at, request_row.id limit 1;
    if existing.id is not null then
      return pg_catalog.jsonb_build_object('outcome', 'already_open', 'requestId', existing.id,
        'kind', existing.kind, 'status', existing.status, 'outboxEventId', null);
    end if;
  else
    select request_row.* into existing from app.context_requests as request_row
    where request_row.company_id = p_company_id
      and request_row.role_id is not distinct from p_role_id
      and request_row.kind = p_kind;
    if existing.id is not null then
      return pg_catalog.jsonb_build_object('outcome', 'already_queued', 'requestId', existing.id,
        'kind', existing.kind, 'status', existing.status, 'outboxEventId', null);
    end if;
  end if;

  insert into app.context_requests (
    id, company_id, role_id, kind, status, queued_by, requested_by_member_id, queued_at,
    expires_at, correlation_id)
  values (new_request_id, p_company_id, p_role_id, p_kind, 'queued', p_queued_by, p_member_id,
    now_value, now_value + interval '14 days', p_correlation_id)
  on conflict do nothing;
  if not found then
    -- The scope lock already serializes writers; the unique indexes are the backstop.
    select request_row.* into existing from app.context_requests as request_row
    where request_row.company_id = p_company_id
      and request_row.role_id is not distinct from p_role_id
      and ((p_kind = 'refresh'
          and (request_row.kind in ('company_initial', 'role_initial', 'refresh')
            or (request_row.kind = 'follow_up' and request_row.queued_by = 'brain_build'))
          and request_row.status in ('queued', 'in_progress'))
        or request_row.kind = p_kind)
    order by request_row.queued_at, request_row.id limit 1;
    if existing.id is null then
      raise exception 'context request conflicted with no existing request' using errcode = 'P0001';
    end if;
    return pg_catalog.jsonb_build_object(
      'outcome', case when p_kind = 'refresh' then 'already_open' else 'already_queued' end,
      'requestId', existing.id, 'kind', existing.kind, 'status', existing.status,
      'outboxEventId', null);
  end if;

  insert into app.context_request_asks (request_id, company_id, ask_code, position)
  select new_request_id, p_company_id, ask_code_row.ask_code, ask_code_row.ask_position::smallint
  from pg_catalog.unnest(private.context_ask_codes(
    case when p_role_id is null then 'company' else 'role' end))
    with ordinality as ask_code_row(ask_code, ask_position);

  -- A request that was fulfilled earlier stops being answerable now, so a connection that never
  -- reported on it sees each ask code of the scope once, in the new request. A Member's question
  -- is not one of them: its words are its own and the new request does not ask them again.
  update app.context_requests
  set superseded_at = now_value
  where company_id = p_company_id and role_id is not distinct from p_role_id
    and status = 'fulfilled' and superseded_at is null and id <> new_request_id
    and not (kind = 'follow_up' and queued_by = 'member');

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id)
  values (
    new_outbox_id, 'context_request', new_request_id, 'provena/context-request.queued.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'correlationId', p_correlation_id, 'causationId', null,
      'outboxEventId', new_outbox_id, 'companyId', p_company_id, 'roleId', p_role_id,
      'candidacyId', null, 'recordId', new_request_id),
    1, 'context-request.queued.v1:' || new_request_id::text, p_correlation_id);

  return pg_catalog.jsonb_build_object('outcome', 'queued', 'requestId', new_request_id,
    'kind', p_kind, 'status', 'queued', 'outboxEventId', new_outbox_id);
end
$function$;
comment on function private.queue_context_request(uuid, uuid, text, text, uuid, uuid) is
  'Internal helper, no runtime grant: the writer of every context request but a follow_up, which private.queue_context_follow_up writes under the same scope lock and refuses here as an argument combination no caller sends. Takes an advisory lock for the scope (Company or Role), so racing callers queue one request. A Company that is not active and unarchived, or a Role of another Company or one that is not draft or active, is not_found. A Company with no active connection is no_active_connection and nothing is written. An open request past its window in the scope is first recorded as expired. A company_initial or role_initial is queued once per scope, ever: a later call answers already_queued with the first. A refresh answers already_open with any open company_initial, role_initial or refresh of the scope, or an open gap follow-up (queued by a build), but not an open Member question, so asks are never duplicated; otherwise it queues. A queued request gets one ask per catalogue code of its scope and one ids-only provena/context-request.queued.v1 outbox row in the same transaction, and ends the answer window of any earlier fulfilled request of the scope so each ask code is open once, except a Member question, which no new request ends. Raises only for a call that breaks the argument rules. Called by the accept door, the Member doors and the sweep.';

comment on column app.context_requests.superseded_at is
  'When a newer request that asks the whole catalogue (company_initial, role_initial or refresh) was queued for the same scope after this one was fulfilled. From then on this request is no longer answerable, so a connection that never reported on it sees the newer request''s asks once, not both. Set only on a fulfilled request, by private.queue_context_request. A Member question is never superseded, and a gap follow-up supersedes nothing.';
comment on function private.request_context_refresh(uuid, uuid, uuid, uuid, uuid) is
  'Active-Member door that asks a connected Company, or one of its Roles when p_role_id is set, for fresh context. At most one request is open per scope: while a company_initial, role_initial, refresh or gap follow-up (queued by a build) is open the door answers already_open with it and writes nothing. An open Member question does not stop a refresh. Otherwise it queues a refresh with every ask of the scope, an ids-only outbox row in the same transaction and one member audit row holding the Company, Role and kind. A Role of another Company, or one that is not draft or active, is not_found. A Company with no active connection answers no_active_connection. Outcomes: queued, already_open, no_active_connection, not_found, actor_forbidden, invalid_request. Web only.';

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.context_follow_up_state(uuid,uuid)',
    'private.queue_context_follow_up(uuid,uuid,text,uuid,uuid,text[],text,uuid)',
    'private.load_context_follow_up_plan(uuid)',
    'private.request_context_follow_up(uuid,text[],uuid)',
    'private.ask_client_assistant(uuid,uuid,uuid,uuid,text,uuid)',
    'private.load_context_follow_up_status(uuid,uuid,uuid,uuid)',
    'private.load_open_context_asks(uuid,uuid)',
    'private.delete_expired_context_records(integer,uuid)',
    'private.queue_context_request(uuid,uuid,text,text,uuid,uuid)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
  end loop;
end
$grants$;
grant execute on function
  private.ask_client_assistant(uuid, uuid, uuid, uuid, text, uuid),
  private.load_context_follow_up_status(uuid, uuid, uuid, uuid)
to provena_web;
grant execute on function
  private.load_context_follow_up_plan(uuid),
  private.request_context_follow_up(uuid, text[], uuid),
  private.load_open_context_asks(uuid, uuid),
  private.delete_expired_context_records(integer, uuid)
to provena_worker;

do $check$
begin
  if not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.context_requests'::pg_catalog.regclass
        and attribute_row.attname = 'brain_build_id' and not attribute_row.attisdropped)
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.context_request_asks'::pg_catalog.regclass
        and attribute_row.attname = 'question_text' and not attribute_row.attisdropped)
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.context_request_asks'::pg_catalog.regclass
        and attribute_row.attname = 'question_cleared_at' and not attribute_row.attisdropped)
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
        where constraint_row.conrelid = 'app.context_requests'::pg_catalog.regclass
          and constraint_row.conname in ('context_requests_queued_by_check',
            'context_requests_brain_build_fkey', 'context_requests_follow_up')) <> 3
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
        where constraint_row.conrelid = 'app.context_request_asks'::pg_catalog.regclass
          and constraint_row.conname in ('context_request_asks_code_check',
            'context_request_asks_question', 'context_request_asks_question_text_check')) <> 3
    or pg_catalog.to_regclass('app.context_requests_brain_build_key') is null
    or pg_catalog.to_regclass('app.context_requests_open_follow_up_key') is null
    or pg_catalog.to_regprocedure('private.context_follow_up_state(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.queue_context_follow_up(uuid,uuid,text,uuid,uuid,text[],text,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_context_follow_up_plan(uuid)') is null
    or pg_catalog.to_regprocedure('private.request_context_follow_up(uuid,text[],uuid)') is null
    or pg_catalog.to_regprocedure('private.ask_client_assistant(uuid,uuid,uuid,uuid,text,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_context_follow_up_status(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_open_context_asks(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.delete_expired_context_records(integer,uuid)') is null then
    raise exception 'context follow-up objects are missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130042334', '20261127081500', null);

reset search_path;
reset role;

commit;
