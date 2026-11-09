begin;
select plan(12);

select ok(exists (
  select 1 from app.schema_revisions
  where revision = '20261109222547'
    and minimum_runtime_revision = '20261101021046'
    and release_sha is null
), 'Slack display fallbacks retain the runtime floor');

select has_function('private', 'slack_card_headline', array['uuid'],
  'the headline helper keeps its signature');

select ok(not pg_catalog.has_function_privilege(runtime.name, helper.name, 'EXECUTE'),
  runtime.name || ' cannot invoke ' || helper.name)
from pg_catalog.unnest(array['provena_web', 'provena_worker', 'provena_backup', 'anon', 'authenticated']) runtime(name)
cross join pg_catalog.unnest(array['private.slack_card_headline(uuid)', 'private.slack_card_visuals(uuid)']) helper(name);

select * from finish();
rollback;
