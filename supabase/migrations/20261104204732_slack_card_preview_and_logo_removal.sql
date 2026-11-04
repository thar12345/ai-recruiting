begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

alter table app.submissions
  add column employer_logo_removed boolean not null default false;
comment on column app.submissions.employer_logo_removed is
  'The submitting Member removed the employer logo from this card. Applies to this submission only; stored company data is unchanged.';

-- The transcript formatter a new snapshot selects is this one literal. It
-- keeps the version the serving presentation emits, so this migration never
-- changes the formatter; activating another version replaces only this
-- function.
do $formatter$
declare
  definition text := pg_catalog.pg_get_functiondef('private.slack_submission_presentation(uuid)'::pg_catalog.regprocedure);
  serving_version text := pg_catalog.substring(definition, '''version'', ([0-9]+),');
begin
  if serving_version is null or serving_version not in ('2', '3') then
    raise exception using errcode = '55000', message = 'slack_presentation_version_unrecognised';
  end if;
  execute pg_catalog.format($definition$
create function private.slack_transcript_formatter_version()
returns integer language sql immutable set search_path = '' as $function$
  select %s;
$function$;$definition$, serving_version);
end
$formatter$;
comment on function private.slack_transcript_formatter_version() is
  'The transcript formatter version a new Slack submission snapshot freezes, and the one Submit''s preview composes with.';
revoke all on function private.slack_transcript_formatter_version() from public, anon, authenticated, provena_web, provena_worker, provena_backup;

-- The card's visuals depend only on the Candidacy. They are lifted out of the
-- serving presentation by exact text, so whatever photo and logo selection is
-- live carries over unchanged and Submit's preview reads the same source.
do $visuals$
declare
  definition text := pg_catalog.pg_get_functiondef('private.slack_submission_presentation(uuid)'::pg_catalog.regprocedure);
  replacements constant text[][] := array[
    array['CREATE OR REPLACE FUNCTION private.slack_submission_presentation(p_submission_id uuid)',
      'CREATE FUNCTION private.slack_card_visuals(p_candidacy_id uuid)'],
    array['pg_catalog.jsonb_build_object(''version'', ' || private.slack_transcript_formatter_version()::text || ',',
      'pg_catalog.jsonb_build_object('],
    array['from app.submissions submission
  join app.candidacies candidacy on candidacy.id = submission.candidacy_id', 'from app.candidacies candidacy'],
    array['where submission.id = p_submission_id;', 'where candidacy.id = p_candidacy_id;']];
  index integer;
begin
  if pg_catalog.strpos(definition, 'google.com/s2/favicons') = 0
    or pg_catalog.strpos(definition, 'private.is_employer_identity_domain(') = 0 then
    raise exception using errcode = '55000', message = 'slack_presentation_visuals_unrecognised';
  end if;
  for index in 1 .. pg_catalog.array_length(replacements, 1) loop
    if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, replacements[index][1], '')))
      / pg_catalog.length(replacements[index][1]) <> 1 then
      raise exception using errcode = '55000', message = 'slack_presentation_shape_changed',
        detail = 'replacement ' || index::text;
    end if;
    definition := pg_catalog.replace(definition, replacements[index][1], replacements[index][2]);
  end loop;
  execute definition;
end
$visuals$;
comment on function private.slack_card_visuals(uuid) is
  'Card photo, employer name and employer logo for a Candidacy: the scoped profile or person fallback, exact employer logo or the favicon-service URL for the saved employer domain. A link-shortener or job-board domain has no logo. Redacted scoped profiles never fall back.';
revoke all on function private.slack_card_visuals(uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;

create or replace function private.slack_submission_presentation(p_submission_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object('version', private.slack_transcript_formatter_version())
    || private.slack_card_visuals(submission.candidacy_id)
    || case when submission.employer_logo_removed
      then pg_catalog.jsonb_build_object('employerLogoUrl', null) else '{}'::jsonb end
  from app.submissions submission
  where submission.id = p_submission_id;
$function$;
comment on function private.slack_submission_presentation(uuid) is
  'New cards freeze the Candidacy''s visuals from private.slack_card_visuals, the formatter version from private.slack_transcript_formatter_version, and the submitting Member''s logo removal.';
revoke all on function private.slack_submission_presentation(uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;

create function private.slack_card_headline(p_person_id uuid)
returns text language sql stable security definer set search_path = '' as $function$
  select snapshot.current_headline
  from app.person_profile_snapshots snapshot where snapshot.person_id = p_person_id
  order by snapshot.observed_at desc, snapshot.id desc limit 1;
$function$;
comment on function private.slack_card_headline(uuid) is
  'The headline a submission card shows: the latest saved profile headline of the Person.';
revoke all on function private.slack_card_headline(uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;

create function private.slack_card_sender_first_name(p_member_id uuid)
returns text language sql stable security definer set search_path = '' as $function$
  select pg_catalog.split_part(pg_catalog.btrim(member_row.display_name), ' ', 1)
  from app.members member_row where member_row.id = p_member_id;
$function$;
comment on function private.slack_card_sender_first_name(uuid) is
  'The first name a submission card credits: the first word of the submitting Member''s display name.';
revoke all on function private.slack_card_sender_first_name(uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;

-- The messages Submit freezes, in the order the card thread shows them.
create function private.triage_submission_transcript(p_conversation_id uuid)
returns table (ordinal integer, message_id uuid)
language sql stable security definer set search_path = '' as $function$
  select (pg_catalog.row_number() over (
      order by thread_message.occurred_at, thread_message.id) - 1)::integer,
    thread_message.id
  from app.messages as thread_message
  where thread_message.conversation_id = p_conversation_id
    and thread_message.direction in ('inbound', 'outbound');
$function$;
comment on function private.triage_submission_transcript(uuid) is
  'The inbound and outbound messages of a Triage thread that Submit freezes into the transcript, with their ordinals.';
revoke all on function private.triage_submission_transcript(uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;

-- One transcript line as the delivery snapshot freezes it, with the author
-- fallback the card thread prints.
create function private.slack_transcript_line(p_message_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object(
      'author', coalesce(sender_member.display_name, sender_person.full_name,
        case when sender_inbox.id is not null then sender_inbox.first_name || ' ' || sender_inbox.last_name end,
        sender_participant.display_name_snapshot, sender_participant.address_snapshot, 'Unknown'),
      'at', message.occurred_at, 'body', coalesce(message.body_text, ''),
      'direction', message.direction::text)
  from app.messages message
  left join app.members sender_member on sender_member.id = message.sender_member_id
  left join app.people sender_person on sender_person.id = message.sender_person_id
  left join app.sending_inboxes sender_inbox on sender_inbox.id = message.sender_sending_inbox_id
  left join lateral (select participant.display_name_snapshot, participant.address_snapshot
    from app.message_participants participant where participant.message_id = message.id
    and participant.role = 'from' order by participant.ordinal limit 1) sender_participant on true
  where message.id = p_message_id;
$function$;
comment on function private.slack_transcript_line(uuid) is
  'One frozen transcript line: author with its fallbacks, timestamp, body and direction.';
revoke all on function private.slack_transcript_line(uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;

do $snapshot$
declare
  definition text := pg_catalog.pg_get_functiondef('private.submission_delivery_snapshot(uuid)'::pg_catalog.regprocedure);
  replacements constant text[][] := array[
    array[$old$'headline', (select snapshot.current_headline
      from app.person_profile_snapshots snapshot where snapshot.person_id = person.id
      order by snapshot.observed_at desc, snapshot.id desc limit 1),$old$,
      $new$'headline', private.slack_card_headline(person.id),$new$],
    array[$old$'cplFirstName', pg_catalog.split_part(pg_catalog.btrim(member_row.display_name), ' ', 1),$old$,
      $new$'cplFirstName', private.slack_card_sender_first_name(member_row.id),$new$],
    array[$old$'transcript', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'author', coalesce(sender_member.display_name, sender_person.full_name,
        case when sender_inbox.id is not null then sender_inbox.first_name || ' ' || sender_inbox.last_name end,
        sender_participant.display_name_snapshot, sender_participant.address_snapshot, 'Unknown'),
      'at', message.occurred_at, 'body', coalesce(message.body_text, ''),
      'direction', message.direction::text) order by transcript.ordinal), '[]'::jsonb)
      from app.submission_transcript_messages transcript
      join app.messages message on message.id = transcript.message_id
      left join app.members sender_member on sender_member.id = message.sender_member_id
      left join app.people sender_person on sender_person.id = message.sender_person_id
      left join app.sending_inboxes sender_inbox on sender_inbox.id = message.sender_sending_inbox_id
      left join lateral (select participant.display_name_snapshot, participant.address_snapshot
        from app.message_participants participant where participant.message_id = message.id
        and participant.role = 'from' order by participant.ordinal limit 1) sender_participant on true
      where transcript.submission_id = submission.id))$old$,
      $new$'transcript', (select coalesce(pg_catalog.jsonb_agg(
        private.slack_transcript_line(transcript.message_id) order by transcript.ordinal), '[]'::jsonb)
      from app.submission_transcript_messages transcript
      where transcript.submission_id = submission.id))$new$]];
  index integer;
begin
  for index in 1 .. pg_catalog.array_length(replacements, 1) loop
    if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, replacements[index][1], '')))
      / pg_catalog.length(replacements[index][1]) <> 1 then
      raise exception using errcode = '55000', message = 'submission_snapshot_shape_changed',
        detail = 'replacement ' || index::text;
    end if;
    definition := pg_catalog.replace(definition, replacements[index][1], replacements[index][2]);
  end loop;
  execute definition;
end
$snapshot$;

-- Submit with the logo choice. The removal is part of the command hash only
-- when chosen, so a keep-logo command hashes exactly as the original door did
-- and an in-flight retry across this release still replays.
do $submit$
declare
  definition text := pg_catalog.pg_get_functiondef('private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid)'::pg_catalog.regprocedure);
  replacements constant text[][] := array[
    array['p_source_draft_id uuid)', 'p_source_draft_id uuid, p_remove_employer_logo boolean)'],
    array['or p_correlation_id is null or normalized_note is null',
      'or p_correlation_id is null or p_remove_employer_logo is null or normalized_note is null'],
    array[$old$command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object($old$, $new$command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    (pg_catalog.jsonb_build_object($new$],
    array[$old$'expectedLockVersion', p_expected_lock_version)::text,$old$,
      $new$'expectedLockVersion', p_expected_lock_version)
      || case when p_remove_employer_logo
        then pg_catalog.jsonb_build_object('employerLogoRemoved', true) else '{}'::jsonb end)::text,$new$],
    array['submitted_from_reply_message_id
  ) values (', 'submitted_from_reply_message_id, employer_logo_removed
  ) values ('],
    array['linkedin_url, latest_reply_id
  );', 'linkedin_url, latest_reply_id, p_remove_employer_logo
  );'],
    array[$old$  select created_submission_id,
    (pg_catalog.row_number() over (
      order by thread_message.occurred_at, thread_message.id) - 1)::integer,
    thread_message.id
  from app.messages as thread_message
  where thread_message.conversation_id = p_conversation_id
    and thread_message.direction in ('inbound', 'outbound');$old$,
      $new$  select created_submission_id, frozen.ordinal, frozen.message_id
  from private.triage_submission_transcript(p_conversation_id) as frozen;$new$],
    array[$old$'hasLinkedin', linkedin_url is not null,$old$,
      $new$'hasLinkedin', linkedin_url is not null,
      'employerLogoRemoved', p_remove_employer_logo,$new$]];
  index integer;
begin
  for index in 1 .. pg_catalog.array_length(replacements, 1) loop
    if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, replacements[index][1], '')))
      / pg_catalog.length(replacements[index][1]) <> 1 then
      raise exception using errcode = '55000', message = 'unexpected_submit_from_triage_shape',
        detail = 'replacement ' || index::text;
    end if;
    definition := pg_catalog.replace(definition, replacements[index][1], replacements[index][2]);
  end loop;
  execute definition;
end
$submit$;
comment on function private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean) is
  'Records a Triage submission, holds it for Slack delivery and records whether the Member removed the employer logo from this card.';
revoke all on function private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean) from public, anon, authenticated, provena_web, provena_worker, provena_backup;
grant execute on function private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean) to provena_web;

-- Rolling compatibility: a web build from before the preview keeps the logo.
create or replace function private.submit_from_triage(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_conversation_id uuid,
  p_expected_lock_version bigint, p_idempotency_key uuid, p_correlation_id uuid,
  p_note_text text, p_source_draft_id uuid)
returns table (
  outcome text, triage_lock_version bigint, last_actor_display_name text,
  submission_id uuid, was_replayed boolean)
language sql volatile security definer set search_path = '' as $function$
  select * from private.submit_from_triage(p_actor_member_id, p_actor_auth_user_id,
    p_conversation_id, p_expected_lock_version, p_idempotency_key, p_correlation_id,
    p_note_text, p_source_draft_id, false);
$function$;
comment on function private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid) is
  'Rolling-compatibility Submit for web builds without the card preview; keeps the employer logo.';

-- Submit's card and thread preview. It applies Submit's actor, thread and
-- owner checks without taking Submit's lock, reads nothing Submit would not
-- freeze, and contacts no provider. Message bodies leave only through this
-- result, for the Member's own page.
create function private.load_triage_submission_card_preview(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_conversation_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  thread_record app.conversations%rowtype;
  candidacy_record app.candidacies%rowtype;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'actor_forbidden');
  end if;

  if p_conversation_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'invalid_request');
  end if;

  select conversation_row.* into thread_record
  from app.conversations as conversation_row
  where conversation_row.id = p_conversation_id
    and conversation_row.triage_state is not null;
  if thread_record.id is null
    or not private.triage_thread_owner_is_live(p_conversation_id) then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'not_found');
  end if;
  if thread_record.status = 'unmatched' then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'thread_unmatched');
  end if;

  select candidacy_row.* into candidacy_record
  from app.candidacies as candidacy_row
  where candidacy_row.id = thread_record.candidacy_id;
  if candidacy_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'not_found');
  end if;

  return pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'outcome', 'loaded',
    'card', pg_catalog.jsonb_build_object(
      'roleTitle', (select role_row.title from app.roles as role_row
        where role_row.id = thread_record.role_id),
      'cplFirstName', private.slack_card_sender_first_name(p_actor_member_id),
      'candidateName', (select person.full_name from app.people as person
        where person.id = candidacy_record.person_id),
      'headline', private.slack_card_headline(candidacy_record.person_id),
      'linkedinUrl', private.triage_submission_linkedin_url(candidacy_record.person_id),
      'presentation', private.slack_card_visuals(candidacy_record.id)),
    'transcript', pg_catalog.jsonb_build_object(
      'formatterVersion', private.slack_transcript_formatter_version(),
      'lines', (select coalesce(pg_catalog.jsonb_agg(
          private.slack_transcript_line(frozen.message_id) order by frozen.ordinal), '[]'::jsonb)
        from private.triage_submission_transcript(p_conversation_id) as frozen)));
end
$function$;
comment on function private.load_triage_submission_card_preview(uuid,uuid,uuid) is
  'Member door: the card facts, visuals and transcript lines Submit would freeze for this Triage thread, with the formatter version the snapshot would select. No provider call.';
revoke all on function private.load_triage_submission_card_preview(uuid,uuid,uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;
grant execute on function private.load_triage_submission_card_preview(uuid,uuid,uuid) to provena_web;

do $check$
begin
  if pg_catalog.to_regprocedure('private.triage_submission_linkedin_url(uuid)') is null
    or pg_catalog.to_regprocedure('private.triage_thread_owner_is_live(uuid)') is null
    or pg_catalog.to_regprocedure('private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean)') is null
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef('private.slack_card_visuals(uuid)'::pg_catalog.regprocedure),
      'google.com/s2/favicons') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef('private.submission_delivery_snapshot(uuid)'::pg_catalog.regprocedure),
      'private.slack_submission_presentation(p_submission_id)') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef('private.submission_delivery_snapshot(uuid)'::pg_catalog.regprocedure),
      'private.slack_transcript_line(transcript.message_id)') = 0 then
    raise exception 'Slack card preview prerequisites are missing.';
  end if;
end
$check$;

-- Additive for both runtimes: the original Submit signature stays served, the
-- presentation keeps its version and every snapshot keeps its shape. Only the
-- new web build calls the new doors.
insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20261104204732', '20261101021046', null);
reset search_path;
reset role;
commit;
