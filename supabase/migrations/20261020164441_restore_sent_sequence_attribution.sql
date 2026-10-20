begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

create function private.normalized_sending_html(p_body text)
returns text language plpgsql immutable strict security definer set search_path = '' as $function$
declare
  trimmed text;
  fragment text;
  original text := '';
  normalized text := '';
begin
  if pg_catalog.length(p_body) > 100000 then return null; end if;
  trimmed := pg_catalog.btrim(p_body, E' \t\n\f\r');
  if (pg_catalog.left(trimmed, 3) <> '<p>' and pg_catalog.left(trimmed, 4) <> '<ul>')
    or (pg_catalog.right(trimmed, 4) <> '</p>' and pg_catalog.right(trimmed, 5) <> '</ul>') then
    return null;
  end if;
  for fragment in
    select token[1] from pg_catalog.regexp_matches(trimmed, '(<[^>]*>|[^<]+)', 'g') token
  loop
    original := original || fragment;
    if pg_catalog.left(fragment, 1) = '<' then
      if fragment !~ '^(</?(p|ul|li)>|<br />|<a href="[^"<>]*">|</a>)$' then return null; end if;
      normalized := normalized || fragment;
    else
      if fragment ~ '[<>]' then return null; end if;
      normalized := normalized || pg_catalog.regexp_replace(fragment, E'[\t\n\f\r ]+', ' ', 'g');
    end if;
  end loop;
  if original <> trimmed then return null; end if;
  return normalized;
end $function$;
comment on function private.normalized_sending_html(text) is
  'Comparison-only normalization of HTML text whitespace. Preserves tags, URLs, entities and non-breaking spaces; unsupported markup and plain text return null.';

create function private.sending_bodies_match(p_expected text, p_actual text)
returns boolean language sql immutable strict security definer set search_path = '' as $function$
  select p_expected = p_actual or coalesce(
    private.normalized_sending_html(p_expected) = private.normalized_sending_html(p_actual), false)
$function$;
comment on function private.sending_bodies_match(text,text) is
  'Matches approved serialized campaign HTML to retained outbound evidence without rewriting either value.';
revoke all on function private.normalized_sending_html(text), private.sending_bodies_match(text,text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup, provena_release_operator;

do $patch$
declare definition text; signature text; patch record;
begin
  foreach signature in array array[
    'private.settle_sending_observation_attribution(uuid,uuid,uuid,uuid,text,text,text,timestamptz)',
    'private.settle_sending_observation_attribution(uuid,uuid,uuid,uuid,text,text,text,timestamptz,text)'
  ] loop
    definition := pg_catalog.pg_get_functiondef(signature::regprocedure);
    for patch in select * from (values
      ('candidate.body_text=p_sent_body_text',
       'private.sending_bodies_match(candidate.body_text,p_sent_body_text)'),
      ('other.body_text=p_sent_body_text',
       'private.sending_bodies_match(other.body_text,p_sent_body_text)')
    ) as patches(old_fragment, new_fragment) loop
      if (pg_catalog.length(definition) -
        pg_catalog.length(pg_catalog.replace(definition, patch.old_fragment, '')))
        / pg_catalog.length(patch.old_fragment) <> 1 then
        raise exception 'Sent copy settlement boundary drifted: %', signature;
      end if;
      definition := pg_catalog.replace(definition, patch.old_fragment, patch.new_fragment);
    end loop;
    execute definition;
  end loop;

  for patch in select * from (values
    ('private.acknowledge_sending_outbound_evidence_before_replanning(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz)',
     'candidate.body_text=p_body_text',
     'private.sending_bodies_match(candidate.body_text,p_body_text)'),
    ('private.acknowledge_sending_outbound_evidence_before_replanning(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz)',
     $old$      and pg_catalog.replace(step_mapping ->> 'body','{{firstName}}',
        pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
          coalesce(release_member.frozen_first_name,''),'&','&amp;'),'<','&lt;'),'>','&gt;'))
        = p_body_text$old$,
     $new$      and private.sending_bodies_match(pg_catalog.replace(step_mapping ->> 'body','{{firstName}}',
        pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
          coalesce(release_member.frozen_first_name,''),'&','&amp;'),'<','&lt;'),'>','&gt;')),
        p_body_text)$new$),
    ('private.acknowledge_sending_outbound_evidence(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz)',
     'candidate.body_text=p_body_text',
     'private.sending_bodies_match(candidate.body_text,p_body_text)'),
    ('private.fulfill_sequence_slot_from_outbound_evidence(uuid,text,uuid)',
     'candidate.body_text=evidence.body_text',
     'private.sending_bodies_match(candidate.body_text,evidence.body_text)'),
    ('private.acknowledge_sending_outbound_evidence_before_replanning(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz)',
     '      and observation.occurred_at = p_occurred_at',
     $new$      and (observation.occurred_at = p_occurred_at
        or (observation.provider_resource_type = 'email'
          and observation.provider_resource_id = p_provider_resource_id
          and observation.occurred_at between p_occurred_at - interval '60 seconds'
            and p_occurred_at + interval '60 seconds'))$new$),
    ('private.acknowledge_sending_outbound_evidence_before_replanning(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz)',
     E'      and message.occurred_at = p_occurred_at\n      and message.sent_at = p_occurred_at',
     E'      and message.occurred_at = observation.occurred_at\n      and message.sent_at = observation.occurred_at'),
    ('private.sending_outbound_effective_subjects(uuid,timestamptz,integer,text,text)',
     '      and evidence.occurred_at=observation.occurred_at',
     $new$      and (evidence.occurred_at=observation.occurred_at
        or (observation.provider_resource_type='email'
          and observation.provider_resource_id=evidence.provider_resource_id
          and observation.occurred_at between evidence.occurred_at-interval '60 seconds'
            and evidence.occurred_at+interval '60 seconds'))$new$)
  ) as patches(signature, old_fragment, new_fragment) loop
    definition := pg_catalog.pg_get_functiondef(patch.signature::regprocedure);
    if (pg_catalog.length(definition) -
      pg_catalog.length(pg_catalog.replace(definition, patch.old_fragment, '')))
      / pg_catalog.length(patch.old_fragment) <> 1 then
      raise exception 'Sent copy evidence boundary drifted: %', patch.signature;
    end if;
    execute pg_catalog.replace(definition, patch.old_fragment, patch.new_fragment);
  end loop;
end $patch$;

do $check$
begin
  if not private.sending_bodies_match('<p>Hello Ada</p>', E'<p>Hello\r\n  Ada</p>')
    or private.sending_bodies_match('<p>Hello Ada</p>', '<p>HelloAda</p>')
    or private.sending_bodies_match('<p>Hello Ada</p>', '<p>Hello<br />Ada</p>') then
    raise exception 'Sent copy comparison contract is invalid';
  end if;
end $check$;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20261020164441', '20261019064524', null);
reset search_path;
reset role;
commit;
