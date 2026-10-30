begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

alter table app.submissions
  add column employer_logo_removed boolean not null default false;
comment on column app.submissions.employer_logo_removed is
  'The submitting Member removed the employer logo from this card. Applies to this submission only; stored company data is unchanged.';

-- The card's visuals depend only on the Candidacy, so Submit's preview and the
-- frozen delivery snapshot share one selection instead of two copies.
create function private.slack_card_visuals(p_candidacy_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object(
    'photoUrl', case when snapshot.profile_redacted_at is null
      and pg_catalog.char_length(snapshot.photo_url) <= 2048
      and snapshot.photo_url ~ '^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(/[^[:space:]]*)?$'
      then snapshot.photo_url end,
    'employerName', case when snapshot.profile_redacted_at is null then snapshot.current_company_name end,
    'employerLogoUrl', case when snapshot.profile_redacted_at is null then employer.logo_url end)
  from app.candidacies candidacy
  join app.people person on person.id = candidacy.person_id
  left join app.person_profile_snapshots snapshot on snapshot.id = coalesce(candidacy.current_profile_snapshot_id, person.current_profile_snapshot_id)
    and snapshot.person_id = candidacy.person_id
  left join lateral (
    select coalesce(facts.logo_url, case
      when pg_catalog.length(job.value ->> 'employerDomain') <= 253
        and job.value ->> 'employerDomain' ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'
        and job.value ->> 'employerDomain' !~ '(^www\.|\.localhost$)'
      then 'https://' || (job.value ->> 'employerDomain') || '/favicon.ico' end) as logo_url
    from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(snapshot.profile_json -> 'currentEmployment') = 'array'
      then snapshot.profile_json -> 'currentEmployment' else '[]'::jsonb end) with ordinality job(value, ordinal)
    left join app.company_facts facts on facts.provider_company_id = case
      when job.value ->> 'companyId' ~ '^[0-9]{1,15}$' then (job.value ->> 'companyId')::bigint end
    where job.value ->> 'employerName' = snapshot.current_company_name
    order by job.ordinal limit 1
  ) employer on true
  where candidacy.id = p_candidacy_id;
$function$;
comment on function private.slack_card_visuals(uuid) is
  'Card photo, employer name and employer logo for a Candidacy: the scoped profile or person fallback, exact employer logo or saved employer-domain favicon. Redacted scoped profiles never fall back.';
revoke all on function private.slack_card_visuals(uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;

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

-- The frozen presentation keeps whichever version the serving definition
-- emits, so this migration never changes the transcript formatter a new
-- snapshot selects. It adds only the per-submission logo removal.
do $presentation$
declare
  definition text := pg_catalog.pg_get_functiondef('private.slack_submission_presentation(uuid)'::pg_catalog.regprocedure);
  serving_version text := pg_catalog.substring(definition, '''version'', ([0-9]+)');
begin
  if serving_version is null or serving_version not in ('2', '3') then
    raise exception using errcode = '55000', message = 'slack_presentation_version_unrecognised';
  end if;
  execute pg_catalog.format($definition$
create or replace function private.slack_submission_presentation(p_submission_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object('version', %s)
    || private.slack_card_visuals(submission.candidacy_id)
    || case when submission.employer_logo_removed
      then pg_catalog.jsonb_build_object('employerLogoUrl', null) else '{}'::jsonb end
  from app.submissions submission
  where submission.id = p_submission_id;
$function$;$definition$, serving_version);
end
$presentation$;
comment on function private.slack_submission_presentation(uuid) is
  'New cards freeze the Candidacy''s card visuals from private.slack_card_visuals, the transcript formatter version, and the submitting Member''s logo removal.';
revoke all on function private.slack_submission_presentation(uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;

do $snapshot$
declare
  definition text := pg_catalog.pg_get_functiondef('private.submission_delivery_snapshot(uuid)'::pg_catalog.regprocedure);
  old_headline constant text := $old$'headline', (select snapshot.current_headline
      from app.person_profile_snapshots snapshot where snapshot.person_id = person.id
      order by snapshot.observed_at desc, snapshot.id desc limit 1),$old$;
  old_first_name constant text := $old$'cplFirstName', pg_catalog.split_part(pg_catalog.btrim(member_row.display_name), ' ', 1),$old$;
begin
  if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, old_headline, ''))) / pg_catalog.length(old_headline) <> 1
    or (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, old_first_name, ''))) / pg_catalog.length(old_first_name) <> 1 then
    raise exception using errcode = '55000', message = 'submission_snapshot_shape_changed';
  end if;
  definition := pg_catalog.replace(definition, old_headline, $new$'headline', private.slack_card_headline(person.id),$new$);
  definition := pg_catalog.replace(definition, old_first_name, $new$'cplFirstName', private.slack_card_sender_first_name(member_row.id),$new$);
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

-- Submit's card preview. It applies Submit's actor, thread and owner checks
-- without taking Submit's lock, reads nothing Submit would not freeze, and
-- contacts no provider.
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
      'presentation', private.slack_card_visuals(candidacy_record.id)));
end
$function$;
comment on function private.load_triage_submission_card_preview(uuid,uuid,uuid) is
  'Member door: the facts and visuals Submit would freeze into the Slack card for this Triage thread, before submitting. No provider call.';
revoke all on function private.load_triage_submission_card_preview(uuid,uuid,uuid) from public, anon, authenticated, provena_web, provena_worker, provena_backup;
grant execute on function private.load_triage_submission_card_preview(uuid,uuid,uuid) to provena_web;

do $check$
begin
  if pg_catalog.to_regprocedure('private.triage_submission_linkedin_url(uuid)') is null
    or pg_catalog.to_regprocedure('private.triage_thread_owner_is_live(uuid)') is null
    or pg_catalog.to_regprocedure('private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean)') is null
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef('private.submission_delivery_snapshot(uuid)'::pg_catalog.regprocedure),
      'private.slack_submission_presentation(p_submission_id)') = 0 then
    raise exception 'Slack card preview prerequisites are missing.';
  end if;
end
$check$;

-- Additive for both runtimes: the original Submit signature stays served and
-- the presentation keeps its version. Only the new web build calls the doors.
insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20261030202717', '20261030175501', null);
reset search_path;
reset role;
commit;
