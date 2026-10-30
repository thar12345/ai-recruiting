begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

alter table app.campaign_steps drop constraint campaign_steps_subject_check;
alter table app.campaign_steps add constraint campaign_steps_subject_check check (
  (position=1 and subject_template is not null and pg_catalog.length(subject_template)<=200)
  or (position>1 and subject_template is null)
);
comment on column app.campaign_steps.subject_template is
  'First-email subject, with an empty string representing an intentionally absent subject. Follow-ups are null and inherit the first email thread.';

do $migration$
declare definition text; needle text; replacement text;
begin
  definition := pg_catalog.pg_get_functiondef('private.campaign_sequence_is_sendable(uuid)'::pg_catalog.regprocedure);
  needle := $old$and pg_catalog.btrim(coalesce(step_row.subject_template, '')) <> ''$old$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,needle,'')))/pg_catalog.length(needle)<>1 then
    raise exception 'Expected one first-subject sendability boundary.';
  end if;
  execute pg_catalog.replace(definition,needle,'and step_row.subject_template is not null');

  definition := pg_catalog.pg_get_functiondef('private.save_campaign_sequence_unserialized(uuid,uuid,uuid,bigint,uuid,jsonb,text,uuid,jsonb,text,uuid)'::pg_catalog.regprocedure);
  needle := $old$coalesce(pg_catalog.btrim(entry.value ->> 'subject'), '') = ''
        or pg_catalog.length(pg_catalog.btrim(entry.value ->> 'subject')) > 200$old$;
  replacement := $new$(entry.value ? 'subject' and pg_catalog.jsonb_typeof(entry.value -> 'subject') not in ('string','null'))
        or pg_catalog.length(pg_catalog.btrim(coalesce(entry.value ->> 'subject',''))) > 200$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,needle,'')))/pg_catalog.length(needle)<>1 then
    raise exception 'Expected one first-subject save boundary.';
  end if;
  definition := pg_catalog.replace(definition,needle,replacement);
  needle := $old$then pg_catalog.btrim(entry.value ->> 'subject')$old$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,needle,'')))/pg_catalog.length(needle)<>1 then
    raise exception 'Expected one first-subject persistence boundary.';
  end if;
  execute pg_catalog.replace(definition,needle,$new$then pg_catalog.btrim(coalesce(entry.value ->> 'subject',''))$new$);
end
$migration$;
comment on function private.campaign_sequence_is_sendable(uuid) is
  'Whether a version has at least two nonblank bodies and an explicit first subject, which may be empty. Review, suppression and sending authorization are separate gates.';

-- Empty is known subject evidence; null still means the subject is unavailable.
do $subjects$
declare definition text; needle text; constraint_definition text;
begin
  definition := pg_catalog.pg_get_functiondef('private.sending_outbound_effective_subjects(uuid,timestamptz,integer,text,text)'::pg_catalog.regprocedure);
  needle := 'length(evidence.subject) between 1 and 1000';
  if pg_catalog.strpos(definition,needle)=0 then raise exception 'Expected original-subject evidence boundary.'; end if;
  execute pg_catalog.replace(definition,needle,'length(evidence.subject) between 0 and 1000');

  definition := pg_catalog.pg_get_functiondef('private.triage_reply_subject(uuid,uuid)'::pg_catalog.regprocedure);
  needle := 'case when base.subject ~* ''^re:'' then base.subject else ''Re: '' || base.subject end';
  if pg_catalog.strpos(definition,needle)=0 then raise exception 'Expected reply-subject inheritance boundary.'; end if;
  definition := pg_catalog.replace(definition,needle,
    'case when base.subject = '''' or base.subject ~* ''^re:'' then base.subject else ''Re: '' || base.subject end');
  definition := pg_catalog.replace(definition,
    'nullif(pg_catalog.btrim(message_row.subject), '''')','pg_catalog.btrim(message_row.subject)');
  definition := pg_catalog.replace(definition,
    'nullif(pg_catalog.btrim(conversation_row.subject_snapshot), '''')','pg_catalog.btrim(conversation_row.subject_snapshot)');
  execute definition;

  select pg_catalog.pg_get_constraintdef(oid) into constraint_definition from pg_catalog.pg_constraint
    where conrelid='app.triage_reply_sends'::pg_catalog.regclass and conname='triage_reply_sends_text_check';
  needle := '(btrim(subject) <> ''''::text) AND ';
  if pg_catalog.strpos(constraint_definition,needle)=0 then raise exception 'Expected reply-subject text constraint.'; end if;
  execute 'alter table app.triage_reply_sends drop constraint triage_reply_sends_text_check';
  execute 'alter table app.triage_reply_sends add constraint triage_reply_sends_text_check '
    || pg_catalog.replace(constraint_definition,needle,'');
end
$subjects$;
comment on function private.triage_reply_subject(uuid,uuid) is
  'Inherits the answered reply, thread, or latest outbound subject. Known empty text stays empty; null without any subject evidence still refuses reply sending.';

do $check$
begin
  if pg_catalog.to_regprocedure('private.save_campaign_sequence(uuid,uuid,uuid,bigint,uuid,jsonb,text,uuid,jsonb,text,uuid)') is null then
    raise exception 'Serialized campaign sequence save is required.';
  end if;
end
$check$;
-- Older row readers and serializers reject an empty first subject. They must
-- fail readiness before a newer writer can persist this newly valid copy.
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261028000544','20261028000544',null);
reset search_path;
reset role;
commit;
