begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

create or replace function private.normalized_sending_html(p_body text)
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
      normalized := normalized || pg_catalog.regexp_replace(
        pg_catalog.replace(fragment, pg_catalog.chr(160), ' '), E'[\t\n\f\r ]+', ' ', 'g');
    end if;
  end loop;
  if original <> trimmed then return null; end if;
  return normalized;
end $function$;
comment on function private.normalized_sending_html(text) is
  'Comparison-only normalization of HTML text whitespace. Treats literal non-breaking spaces returned as ordinary spaces by the provider as text whitespace. Preserves tags, URLs and entities; unsupported markup and plain text return null.';

do $check$
begin
  if not private.sending_bodies_match('<p>Hi Ada,' || pg_catalog.chr(160) || '</p>', '<p>Hi Ada, </p>')
    or private.sending_bodies_match('<p><a href="https://example.test/a' || pg_catalog.chr(160) || 'b">A</a></p>',
      '<p><a href="https://example.test/a b">A</a></p>')
    or private.sending_bodies_match('<p>Hello Ada</p>', '<p>HelloAda</p>') then
    raise exception 'Provider text whitespace comparison contract is invalid';
  end if;
end $check$;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20261020221139', '20261019064524', null);
reset search_path;
reset role;
commit;
