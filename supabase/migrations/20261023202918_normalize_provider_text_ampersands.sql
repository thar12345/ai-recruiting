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
      -- Encode only unambiguous text ampersands. Decoding entities would conflate
      -- literal reference text with characters; leave possible references intact,
      -- including legacy names and numbers without a terminating semicolon.
      fragment := pg_catalog.regexp_replace(fragment,
        '&(?!(?:[A-Za-z][A-Za-z0-9]|[A-Za-z];|#))', '&amp;', 'g');
      normalized := normalized || pg_catalog.regexp_replace(
        pg_catalog.replace(fragment, pg_catalog.chr(160), ' '), E'[\t\n\f\r ]+', ' ', 'g');
    end if;
  end loop;
  if original <> trimmed then return null; end if;
  return normalized;
end $function$;
comment on function private.normalized_sending_html(text) is
  'Comparison-only normalization of HTML text whitespace and unambiguous raw ampersands. Preserves tags, URLs and possible character references; unsupported markup and plain text return null.';

do $check$
begin
  if not private.sending_bodies_match('<p>Sales &amp; operations</p>', '<p>Sales & operations</p>')
    or private.sending_bodies_match('<p>&amp;lt;</p>', '<p>&lt;</p>')
    or private.sending_bodies_match('<p><a href="https://example.test/?a=1&amp;b=2">A</a></p>',
      '<p><a href="https://example.test/?a=1&b=2">A</a></p>') then
    raise exception 'Provider text ampersand comparison contract is invalid';
  end if;
end $check$;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20261023202918', '20261021042258', null);
reset search_path;
reset role;
commit;
