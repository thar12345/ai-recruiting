begin;
select plan(12);
set local role provena_migrator;

select ok(private.sending_bodies_match('<p>Hi Ada,' || pg_catalog.chr(160) || '</p>', '<p>Hi Ada, </p>'),
  'provider conversion of a literal nonbreaking space matches approved HTML');
select ok(private.sending_bodies_match('<p>Hi' || pg_catalog.chr(160) || 'Ada</p>', E'<p>Hi\r\n Ada</p>'),
  'provider text-space conversion composes with MIME line wrapping');
select ok(not private.sending_bodies_match('<p>Hi' || pg_catalog.chr(160) || 'Ada</p>', '<p>HiAda</p>'),
  'normalization cannot erase a word separator');
select ok(not private.sending_bodies_match('<p><a href="https://example.test/a' || pg_catalog.chr(160) || 'b">A</a></p>',
  '<p><a href="https://example.test/a b">A</a></p>'), 'URL bytes stay significant');
select ok(not private.sending_bodies_match('Hi' || pg_catalog.chr(160) || 'Ada', 'Hi Ada'),
  'plain-text nonbreaking spaces still require exact equality');
select ok(not private.sending_bodies_match('<p>Hi&nbsp;Ada</p>', '<p>Hi Ada</p>'),
  'HTML entities are not decoded by comparison');
select ok(not private.sending_bodies_match('<p>Hi' || pg_catalog.chr(8239) || 'Ada</p>', '<p>Hi Ada</p>'),
  'other Unicode whitespace is not folded speculatively');
select ok(not private.sending_bodies_match('<p style="white-space:pre">Hi' || pg_catalog.chr(160) || 'Ada</p>',
  '<p style="white-space:pre">Hi Ada</p>'), 'unsupported markup requires exact equality');
select ok(not private.sending_bodies_match('<p>Hi' || pg_catalog.chr(160) || 'Ada</p>', '<p>Hi<br />Ada</p>'),
  'explicit structural breaks remain significant');
select ok(not pg_catalog.has_function_privilege('provena_worker','private.sending_bodies_match(text,text)','EXECUTE'),
  'comparison remains behind the protected worker doors');
select ok(not pg_catalog.has_function_privilege('provena_web','private.normalized_sending_html(text)','EXECUTE'),
  'the web runtime cannot execute the comparison helper');
select is((select minimum_runtime_revision from app.schema_revisions where revision='20261020221139'),
  '20261019064524','the in-place helper change keeps existing runtimes compatible');
select * from finish();
rollback;
