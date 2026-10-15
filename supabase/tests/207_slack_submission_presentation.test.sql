begin;
select plan(11);
select has_column('app','company_facts','logo_url','employer facts retain a logo');
select col_is_null('app','company_facts','logo_url','a missing logo is optional');
select has_function('private','slack_submission_presentation',array['uuid'],'presentation freezes before provider effects');
select ok(not pg_catalog.has_function_privilege(runtime,'private.slack_submission_presentation(uuid)','EXECUTE'),runtime||' cannot directly read private visuals')
from pg_catalog.unnest(array['provena_web','provena_worker','provena_backup','anon','authenticated'])runtime;
select is((select version_number from app.ai_prompt_versions where capability='triage_submission_note' and activated_at is not null and retired_at is null),3,'new drafts use structured notes');
select ok((select prompt_template like '%are editorial direction%'  and prompt_template like '%2 or 3 short headings%' from app.ai_prompt_versions where capability='triage_submission_note' and version_number=3),'the prompt requires scannability and clear authority for editorial feedback');
select is((select output_schema_json from app.ai_prompt_versions where capability='triage_submission_note' and version_number=3),(select output_schema_json from app.ai_prompt_versions where capability='triage_submission_note' and version_number=2),'the strict output contract remains compatible');
select * from finish();
rollback;
