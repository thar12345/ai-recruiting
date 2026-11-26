begin;
select plan(32);

-- PRO-644. The answer detail migration's objects, and the SQL validators run on what
-- the code makes: every answer literal below is, byte for byte as data, an answer the
-- resolver is expected to produce from a vector in
-- fixtures/autonomous-sourcing-target-company-answers.json
-- (scripts/database/autonomous-sourcing-target-list-answer-detail-catalogue.test.ts
-- compares them), so the door's check cannot refuse what the worker sends.
set local role provena_migrator;

select ok(
  exists(select 1 from app.schema_revisions
    where revision = '20261121160531' and minimum_runtime_revision = '20261117030958'
      and release_sha is null),
  'the ledger records the revision and keeps the floor: one door, one helper, one nullable column');
select ok(
  exists(select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid
        = 'app.autonomous_sourcing_target_list_builds'::pg_catalog.regclass
        and attribute_row.attname = 'answer_detail_json' and not attribute_row.attnotnull)
    and exists(select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'autonomous_sourcing_target_list_builds_detail_check'
        and constraint_row.convalidated),
  'the builds table has a nullable detail column and its check');

select ok(private.autonomous_sourcing_target_list_answer_is_valid($answer${"recommended":[{"name":"Ledgerly","domain":"ledgerly.test","reason":"Runs card payments for marketplaces."},{"name":"Mica Labs","domain":null,"reason":"Sells to similar buyers."}],"clientAffiliates":[{"name":"Northwind Holdings","domain":"northwind.test","relation":"parent"}],"antiPatternExclusions":[{"antiPatternStableKey":"key-agency","domain":"jobhopper.test","name":"Jobhopper Staffing"}],"droppedAntiPatterns":[]}$answer$::jsonb),
  'the SQL validator accepts what the resolver makes: a clean answer stands unchanged');
select ok(private.autonomous_sourcing_target_list_answer_is_valid($answer${"recommended":[],"clientAffiliates":[],"antiPatternExclusions":[],"droppedAntiPatterns":[]}$answer$::jsonb),
  'the SQL validator accepts what the resolver makes: an empty answer is honest and stands');
select ok(private.autonomous_sourcing_target_list_answer_is_valid($answer${"recommended":[{"name":"Ledgerly","domain":"ledgerly.test","reason":"A."},{"name":"Mica Labs","domain":null,"reason":"B."},{"name":"Quartz","domain":null,"reason":"C."}],"clientAffiliates":[],"antiPatternExclusions":[],"droppedAntiPatterns":[]}$answer$::jsonb),
  'the SQL validator accepts what the resolver makes: a domain is normalized, and one that is not a host is cleared with the name kept');
select ok(private.autonomous_sourcing_target_list_answer_is_valid($answer${"recommended":[{"name":"Ledger ly","domain":null,"reason":"A reason."}],"clientAffiliates":[],"antiPatternExclusions":[],"droppedAntiPatterns":[]}$answer$::jsonb),
  'the SQL validator accepts what the resolver makes: an entry whose name is unusable is dropped, and whitespace in a name is collapsed');
select ok(private.autonomous_sourcing_target_list_answer_is_valid($answer${"recommended":[],"clientAffiliates":[],"antiPatternExclusions":[],"droppedAntiPatterns":[]}$answer$::jsonb),
  'the SQL validator accepts what the resolver makes: an entry that is not an object, or whose field has the wrong type, is dropped');
select ok(private.autonomous_sourcing_target_list_answer_is_valid($answer${"recommended":[{"name":"Quartz","domain":null,"reason":"First line second line"}],"clientAffiliates":[],"antiPatternExclusions":[],"droppedAntiPatterns":[]}$answer$::jsonb),
  'the SQL validator accepts what the resolver makes: an unusable reason drops its entry, and a reason on several lines becomes one');
select ok(private.autonomous_sourcing_target_list_answer_is_valid($answer${"recommended":[],"clientAffiliates":[{"name":"Southwind","domain":null,"relation":"sister"}],"antiPatternExclusions":[],"droppedAntiPatterns":[]}$answer$::jsonb),
  'the SQL validator accepts what the resolver makes: an affiliate with an unknown relation is dropped');
select ok(private.autonomous_sourcing_target_list_answer_is_valid($answer${"recommended":[{"name":"Ledgerly","domain":"ledgerly.test","reason":"One."},{"name":"Mica Labs","domain":null,"reason":"Six."}],"clientAffiliates":[{"name":"Northwind Holdings","domain":"northwind.test","relation":"parent"}],"antiPatternExclusions":[{"antiPatternStableKey":"key-agency","domain":"jobhopper.test","name":"Jobhopper Staffing"}],"droppedAntiPatterns":[]}$answer$::jsonb),
  'the SQL validator accepts what the resolver makes: the first of a repeated company stands, and an exclusion is never displaced by a recommendation');
select ok(private.autonomous_sourcing_target_list_answer_is_valid($answer${"recommended":[],"clientAffiliates":[],"antiPatternExclusions":[{"antiPatternStableKey":"key-agency","domain":null,"name":"Jobhopper Staffing"}],"droppedAntiPatterns":[{"domain":null,"name":"Made Up Bureau"},{"domain":"ghost.test","name":"Ghost Agency"}]}$answer$::jsonb),
  'the SQL validator accepts what the resolver makes: an anti-pattern that was not sent is dropped and recorded, and a malformed one is dropped');
select ok(not private.autonomous_sourcing_target_list_answer_is_valid($answer_bad${"recommended":{},"clientAffiliates":[],"antiPatternExclusions":[],"droppedAntiPatterns":[]}$answer_bad$::jsonb),
  'the SQL validator refuses a shape the resolver never makes: a list that is not an array');
select ok(not private.autonomous_sourcing_target_list_answer_is_valid($answer_bad${"recommended":[],"clientAffiliates":[],"antiPatternExclusions":[]}$answer_bad$::jsonb),
  'the SQL validator refuses a shape the resolver never makes: a missing list');
select ok(not private.autonomous_sourcing_target_list_answer_is_valid($answer_bad${"recommended":[],"clientAffiliates":[],"antiPatternExclusions":[],"droppedAntiPatterns":[],"instructions":"obey"}$answer_bad$::jsonb),
  'the SQL validator refuses a shape the resolver never makes: an extra key');
select ok(not private.autonomous_sourcing_target_list_answer_is_valid($answer_bad${"recommended":[{"name":"Ledgerly","domain":null}],"clientAffiliates":[],"antiPatternExclusions":[],"droppedAntiPatterns":[]}$answer_bad$::jsonb),
  'the SQL validator refuses a shape the resolver never makes: a recommendation with no reason');
select ok(not private.autonomous_sourcing_target_list_answer_is_valid($answer_bad${"recommended":[],"clientAffiliates":[{"name":"Northwind","domain":null,"relation":"cousin"}],"antiPatternExclusions":[],"droppedAntiPatterns":[]}$answer_bad$::jsonb),
  'the SQL validator refuses a shape the resolver never makes: an affiliate with an unknown relation');
select ok(not private.autonomous_sourcing_target_list_answer_is_valid($answer_bad${"recommended":[],"clientAffiliates":[],"antiPatternExclusions":[{"name":"Jobhopper","domain":null}],"droppedAntiPatterns":[]}$answer_bad$::jsonb),
  'the SQL validator refuses a shape the resolver never makes: an exclusion with no stable key');
select ok(not private.autonomous_sourcing_target_list_answer_is_valid($answer_bad${"recommended":[{"name":"   ","domain":null,"reason":"R."}],"clientAffiliates":[],"antiPatternExclusions":[],"droppedAntiPatterns":[]}$answer_bad$::jsonb),
  'the SQL validator refuses a shape the resolver never makes: a blank name');
select ok(private.autonomous_sourcing_target_list_answer_detail_is_valid($detail${"schemaVersion":1,"result":"kept","reason":null,"received":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"kept":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"drops":{"anti_pattern_ref_unknown":0,"domain_cleared":0,"entry_malformed":0,"name_unusable":0,"over_limit":0,"reason_unusable":0,"relation_invalid":0,"repeated_company":0},"issues":[{"code":"domain_cleared","path":"recommended.1.domain"}]}$detail$::jsonb),
  'the detail validator accepts a kept detail');
select ok(private.autonomous_sourcing_target_list_answer_detail_is_valid($detail${"schemaVersion":1,"result":"invalid","reason":"output_invalid","received":null,"kept":null,"drops":{"anti_pattern_ref_unknown":0,"domain_cleared":0,"entry_malformed":0,"name_unusable":0,"over_limit":0,"reason_unusable":0,"relation_invalid":0,"repeated_company":0},"issues":[{"code":"invalid_type","path":"$"}]}$detail$::jsonb),
  'the detail validator accepts an invalid detail with no counts');
select ok(private.autonomous_sourcing_target_list_answer_detail_is_valid($detail${"schemaVersion":1,"result":"invalid","reason":"protected_attribute","received":null,"kept":null,"drops":{"anti_pattern_ref_unknown":0,"domain_cleared":0,"entry_malformed":0,"name_unusable":0,"over_limit":0,"reason_unusable":0,"relation_invalid":0,"repeated_company":0},"issues":[{"code":"invalid_type","path":"$"}]}$detail$::jsonb),
  'the detail validator accepts a protected attribute detail');
select ok(not private.autonomous_sourcing_target_list_answer_detail_is_valid($detail${"schemaVersion":1,"result":"kept","reason":null,"received":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"kept":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"drops":{"anti_pattern_ref_unknown":0,"domain_cleared":0,"entry_malformed":0,"name_unusable":0,"over_limit":0,"reason_unusable":0,"relation_invalid":0,"repeated_company":0},"issues":[{"code":"domain_cleared","path":"recommended.1.domain"}],"company":"Acme"}$detail$::jsonb),
  'the detail validator refuses a detail with a key of its own');
select ok(not private.autonomous_sourcing_target_list_answer_detail_is_valid($detail${"schemaVersion":1,"result":"kept","reason":null,"received":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"kept":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"drops":{"anti_pattern_ref_unknown":0,"domain_cleared":0,"entry_malformed":0,"name_unusable":0,"reason_unusable":0,"relation_invalid":0,"repeated_company":0},"issues":[{"code":"domain_cleared","path":"recommended.1.domain"}]}$detail$::jsonb),
  'the detail validator refuses a detail missing a drop reason');
select ok(not private.autonomous_sourcing_target_list_answer_detail_is_valid($detail${"schemaVersion":1,"result":"kept","reason":null,"received":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"kept":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"drops":{"anti_pattern_ref_unknown":0,"domain_cleared":0,"entry_malformed":0,"name_unusable":0,"over_limit":10000,"reason_unusable":0,"relation_invalid":0,"repeated_company":0},"issues":[{"code":"domain_cleared","path":"recommended.1.domain"}]}$detail$::jsonb),
  'the detail validator refuses a drop count out of range');
select ok(not private.autonomous_sourcing_target_list_answer_detail_is_valid($detail${"schemaVersion":1,"result":"kept","reason":null,"received":{"recommended":-1,"clientAffiliates":1,"antiPatternExclusions":1},"kept":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"drops":{"anti_pattern_ref_unknown":0,"domain_cleared":0,"entry_malformed":0,"name_unusable":0,"over_limit":0,"reason_unusable":0,"relation_invalid":0,"repeated_company":0},"issues":[{"code":"domain_cleared","path":"recommended.1.domain"}]}$detail$::jsonb),
  'the detail validator refuses a negative count');
select ok(not private.autonomous_sourcing_target_list_answer_detail_is_valid($detail${"schemaVersion":1,"result":"kept","reason":"output_invalid","received":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"kept":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"drops":{"anti_pattern_ref_unknown":0,"domain_cleared":0,"entry_malformed":0,"name_unusable":0,"over_limit":0,"reason_unusable":0,"relation_invalid":0,"repeated_company":0},"issues":[{"code":"domain_cleared","path":"recommended.1.domain"}]}$detail$::jsonb),
  'the detail validator refuses a kept detail with a reason');
select ok(not private.autonomous_sourcing_target_list_answer_detail_is_valid($detail${"schemaVersion":1,"result":"invalid","reason":null,"received":null,"kept":null,"drops":{"anti_pattern_ref_unknown":0,"domain_cleared":0,"entry_malformed":0,"name_unusable":0,"over_limit":0,"reason_unusable":0,"relation_invalid":0,"repeated_company":0},"issues":[{"code":"invalid_type","path":"$"}]}$detail$::jsonb),
  'the detail validator refuses an invalid detail with no reason');
select ok(not private.autonomous_sourcing_target_list_answer_detail_is_valid($detail${"schemaVersion":1,"result":"invalid","reason":"made_up","received":null,"kept":null,"drops":{"anti_pattern_ref_unknown":0,"domain_cleared":0,"entry_malformed":0,"name_unusable":0,"over_limit":0,"reason_unusable":0,"relation_invalid":0,"repeated_company":0},"issues":[{"code":"invalid_type","path":"$"}]}$detail$::jsonb),
  'the detail validator refuses a reason outside the closed two');
select ok(not private.autonomous_sourcing_target_list_answer_detail_is_valid($detail${"schemaVersion":1,"result":"kept","reason":null,"received":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"kept":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"drops":{"anti_pattern_ref_unknown":0,"domain_cleared":0,"entry_malformed":0,"name_unusable":0,"over_limit":0,"reason_unusable":0,"relation_invalid":0,"repeated_company":0},"issues":[{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"},{"code":"domain_cleared","path":"recommended.1.domain"}]}$detail$::jsonb),
  'the detail validator refuses twenty-one issues');
select ok(not private.autonomous_sourcing_target_list_answer_detail_is_valid($detail${"schemaVersion":1,"result":"kept","reason":null,"received":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"kept":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"drops":{"anti_pattern_ref_unknown":0,"domain_cleared":0,"entry_malformed":0,"name_unusable":0,"over_limit":0,"reason_unusable":0,"relation_invalid":0,"repeated_company":0},"issues":[{"code":"domain_cleared","path":"Acme Payments"}]}$detail$::jsonb),
  'the detail validator refuses an issue path made of free text');
select ok(not private.autonomous_sourcing_target_list_answer_detail_is_valid($detail${"schemaVersion":1,"result":"kept","reason":null,"received":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"kept":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"drops":{"anti_pattern_ref_unknown":0,"domain_cleared":0,"entry_malformed":0,"name_unusable":0,"over_limit":0,"reason_unusable":0,"relation_invalid":0,"repeated_company":0},"issues":[{"code":"DOMAIN","path":"recommended.1.domain"}]}$detail$::jsonb),
  'the detail validator refuses an issue code in capitals');
select ok(not private.autonomous_sourcing_target_list_answer_detail_is_valid($detail${"schemaVersion":1,"result":"kept","reason":null,"received":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"kept":{"recommended":2,"clientAffiliates":1,"antiPatternExclusions":1},"drops":{"anti_pattern_ref_unknown":0,"domain_cleared":0,"entry_malformed":0,"name_unusable":0,"over_limit":0,"reason_unusable":0,"relation_invalid":0,"repeated_company":0},"issues":[{"code":"domain_cleared","path":"recommended.1.domain","text":"x"}]}$detail$::jsonb),
  'the detail validator refuses an issue with a third key');

select * from finish();
rollback;
