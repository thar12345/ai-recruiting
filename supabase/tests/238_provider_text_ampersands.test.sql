begin;
select no_plan();
set local role provena_migrator;

select ok(private.sending_bodies_match(expected, actual), description)
from (values
  ('<p>Sales &amp; operations</p>', '<p>Sales & operations</p>', 'provider text ampersands match approved HTML'),
  ('<p>R&amp;D and P&amp;L</p>', '<p>R&D and P&L</p>', 'unambiguous ampersands inside abbreviations match'),
  ('<p>&amp; &amp;&amp; &amp;</p>', '<p>& && &</p>', 'leading trailing and repeated text ampersands match'),
  ('<p>Sales & operations</p>', '<p>Sales &amp; operations</p>', 'text comparison is symmetric'),
  ('<p><a href="https://example.test/?a=1&amp;b=2">Sales &amp; operations</a></p>',
   '<p><a href="https://example.test/?a=1&amp;b=2">Sales & operations</a></p>', 'link text normalizes while the URL stays exact'),
  ('<p>Sales' || pg_catalog.chr(160) || '&amp; operations</p>', E'<p>Sales\r\n & operations</p>', 'ampersands compose with nonbreaking spaces and MIME wrapping')
) cases(expected, actual, description);

select ok(not private.sending_bodies_match(expected, actual), description)
from (values
  ('<p>Sales &amp; operations</p>', '<p>Sales & finance</p>', 'changed words cannot match'),
  ('<p>Sales &amp; operations</p>', '<p>Sales& operations</p>', 'word separators remain significant'),
  ('<p>Sales &amp; operations</p>', '<p>Sales<br />& operations</p>', 'structural breaks remain significant'),
  ('<p><a href="https://example.test/?a=1&amp;b=2">Link</a></p>',
   '<p><a href="https://example.test/?a=1&b=2">Link</a></p>', 'URL ampersands remain byte exact'),
  ('<p>&amp;lt;</p>', '<p>&lt;</p>', 'encoded literal entity text cannot become a less-than sign'),
  ('<p>&amp;amp;</p>', '<p>&amp;</p>', 'double encoding remains significant'),
  ('<p>&amp;copy;</p>', '<p>&copy;</p>', 'named references with semicolons are not decoded'),
  ('<p>&amp;copy</p>', '<p>&copy</p>', 'named references without semicolons are not decoded'),
  ('<p>&amp;notit;</p>', '<p>&notit;</p>', 'legacy named reference prefixes remain significant'),
  ('<p>&amp;#38;</p>', '<p>&#38;</p>', 'decimal character references remain significant'),
  ('<p>&amp;#x26;</p>', '<p>&#x26;</p>', 'hexadecimal character references remain significant'),
  ('<p>&amp;#38</p>', '<p>&#38</p>', 'numeric references without semicolons remain significant'),
  ('<p>&amp;foo;</p>', '<p>&foo;</p>', 'unknown reference-like text is conservatively left unchanged'),
  ('<p>&amp;X;</p>', '<p>&X;</p>', 'single-letter reference-like text is conservatively left unchanged'),
  ('Sales &amp; operations', 'Sales & operations', 'plain text still requires exact equality'),
  ('<p class="note">Sales &amp; operations</p>', '<p class="note">Sales & operations</p>', 'unsupported markup still requires exact equality')
) cases(expected, actual, description);

select ok(not exists(
  select 1 from (values ('anon'),('authenticated'),('service_role'),('authenticator'),
    ('supabase_auth_admin'),('provena_web'),('provena_worker'),('provena_release_operator'),('provena_backup')) caller(name)
  cross join (values ('private.normalized_sending_html(text)'),('private.sending_bodies_match(text,text)')) helper(signature)
  where pg_catalog.has_function_privilege(caller.name,helper.signature,'EXECUTE')
), 'comparison helpers remain private to protected doors');
select is((select minimum_runtime_revision from app.schema_revisions where revision='20261023202918'),
  '20261021042258','the comparison-only change preserves existing runtime compatibility');
select * from finish();
rollback;
