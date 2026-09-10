begin;

select plan(64);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision='20260904070001'
      and minimum_runtime_revision='20260827114317'
  ),
  'Strategy agent records the additive schema revision'
);

select results_eq(
  $$select id, capability, version_number, daily_submission_limit,
      definition_hash, activated_at is not null, retired_at is null
    from app.strategy_ai_submission_policies
    where capability='strategy_agent_response'$$,
  $$values (
    'a4000000-0000-4000-8000-000000000002'::uuid,
    'strategy_agent_response'::text, 1, 25,
    '43c2bea7a63fe7ca1c5b9aba34bc0d94936b0117cb9f7f680b3328e640c6018a'::text,
    true, true
  )$$,
  'the reviewed 25-per-day Strategy-agent policy is exact'
);

select is(
  (select pg_catalog.count(*)::integer
    from information_schema.tables
    where table_schema='app' and table_name in (
      'strategy_conversations','strategy_messages','strategy_agent_turns',
      'strategy_message_sources','strategy_change_proposals'
    )),
  5,
  'the five private durable Strategy-agent records exist'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_constraint constraint_row
    where constraint_row.conname=
      'strategy_conversations_strategy_role_company_key'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid)=
        'UNIQUE (strategy_id, role_id, company_id)'
  ) and exists (
    select 1 from pg_catalog.pg_constraint constraint_row
    where constraint_row.conname=
      'strategy_change_proposals_assistant_scope_key'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid)=
        'UNIQUE (assistant_message_id, conversation_id, strategy_id, role_id, company_id)'
  ),
  'exact composite uniqueness preserves singular Prisma scope relations'
);

select is(
  (select pg_catalog.count(*)::integer
    from pg_catalog.pg_class table_row
    join pg_catalog.pg_namespace namespace_row
      on namespace_row.oid=table_row.relnamespace
    where namespace_row.nspname='app'
      and table_row.relname in (
        'strategy_conversations','strategy_messages','strategy_agent_turns',
        'strategy_message_sources','strategy_change_proposals'
      ) and table_row.relrowsecurity),
  5,
  'all five Strategy-agent records have RLS enabled'
);

select ok(
  not exists (
    select 1 from pg_catalog.unnest(array[
      'strategy_conversations','strategy_messages','strategy_agent_turns',
      'strategy_message_sources','strategy_change_proposals'
    ]) table_name(value)
    where pg_catalog.has_table_privilege(
      'provena_web','app.'||table_name.value,'SELECT,INSERT,UPDATE,DELETE'
    ) or pg_catalog.has_table_privilege(
      'provena_worker','app.'||table_name.value,'SELECT,INSERT,UPDATE,DELETE'
    )
  ),
  'web and worker roles have no direct Strategy-agent table privileges'
);

select is(
  (select pg_catalog.count(*)::integer
    from pg_catalog.pg_policies policy_row
    where policy_row.schemaname='app'
      and policy_row.tablename in (
        'strategy_conversations','strategy_messages','strategy_agent_turns',
        'strategy_message_sources','strategy_change_proposals'
      ) and policy_row.roles=array['provena_backup']::name[]
      and policy_row.cmd='SELECT'),
  5,
  'backup-only SELECT policies cover all five retained records'
);

select is(
  (select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.submit_strategy_agent_message(uuid,uuid,uuid,uuid,uuid,text,bigint,uuid,uuid,text,uuid,uuid)',
      'private.retry_strategy_agent_turn(uuid,uuid,uuid,uuid,uuid,text,bigint,uuid,uuid,uuid,uuid)',
      'private.reject_strategy_change_proposal(uuid,uuid,uuid,uuid,text,uuid,uuid)',
      'private.confirm_strategy_change_proposal(uuid,uuid,uuid,uuid,text,uuid,text,bigint,boolean,uuid,uuid)',
      'private.load_role_strategy_conversation(uuid,uuid,uuid,integer,uuid)'
    ]) signature(value)
    where pg_catalog.has_function_privilege(
      'provena_web',signature.value,'EXECUTE'
    )),
  5,
  'the exact protected Member function surface is web-executable'
);

select is(
  (select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.register_strategy_workflow_run(uuid,uuid,text,uuid)',
      'private.claim_strategy_agent_turn(uuid,uuid,text,uuid,uuid,integer)',
      'private.load_strategy_agent_input(uuid,uuid)',
      'private.heartbeat_strategy_agent_turn(uuid,uuid,integer)',
      'private.complete_strategy_agent_turn(uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text)',
      'private.fail_strategy_agent_turn(uuid,uuid,uuid,text,boolean,integer,integer,text,text)',
      'private.dead_letter_strategy_agent_turn(uuid,uuid,text,uuid)',
      'private.recover_strategy_work(integer)'
    ]) signature(value)
    where pg_catalog.has_function_privilege(
      'provena_worker',signature.value,'EXECUTE'
    ) and not pg_catalog.has_function_privilege(
      'provena_web',signature.value,'EXECUTE'
    )),
  8,
  'the exact sensitive execution surface is worker-only'
);

select ok(
  pg_catalog.to_regprocedure(
    'private.edit_strategy(uuid,uuid,uuid,uuid,text,bigint,text,jsonb,jsonb,text,uuid,uuid)'
  ) is not null
  and pg_catalog.to_regprocedure(
    'private.load_approved_strategy_for_sourcing(uuid)'
  ) is not null,
  'the P3 edit and readiness ABIs remain present'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_indexes
    where schemaname='app'
      and indexname=
        'job_runs_one_active_company_brain_or_a4_strategy_work'
      and indexdef like '%(subject_type, subject_id)%'
      and indexdef like '%generate-company-brain-v1%'
      and indexdef like '%generate-strategy-v1%'
      and indexdef like '%respond-to-strategy-message-v1%'
      and indexdef like '%pending%processing%'
  ),
  'one partial unique index serializes active Company-Brain and A4 work per subject'
);

select ok(
  (select pg_catalog.pg_get_constraintdef(constraint_row.oid)
    from pg_catalog.pg_constraint constraint_row
    where constraint_row.conrelid=
      'app.strategy_content_sources'::pg_catalog.regclass
      and constraint_row.conname='strategy_content_sources_source_xor_check')
    like '%member_message%',
  'Strategy content provenance admits the bounded Member-message branch'
);

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
    where capability='strategy_agent_response'
      and activated_at is not null and retired_at is null),
  0,
  'the migration does not activate a production Strategy-agent prompt'
);

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

set local role provena_worker;
select throws_ok(
  $$select * from private.complete_strategy_agent_turn(
    '00000000-0000-4000-9000-000000002691',
    '00000000-0000-4000-9000-000000002692',
    '00000000-0000-4000-9000-000000002693','{}'::jsonb,null,null,
    null,0,'unknown',null
  )$$,
  '22023','Strategy agent completion input is invalid.',
  'completion rejects a null provider token count before state lookup'
);

select throws_ok(
  $$select * from private.complete_strategy_agent_turn(
    '00000000-0000-4000-9000-000000002691',
    '00000000-0000-4000-9000-000000002692',
    '00000000-0000-4000-9000-000000002693','{}'::jsonb,null,null,
    100000001,0,'reported',null
  )$$,
  '22023','Strategy agent completion input is invalid.',
  'completion rejects an out-of-policy provider token count'
);
reset role;

insert into auth.users(id) values
  ('00000000-0000-4000-9000-000000002701'),
  ('00000000-0000-4000-9000-000000002702'),
  ('00000000-0000-4000-9000-000000002703');

set local role provena_migrator;

insert into app.members(id,auth_user_id,email,display_name,status) values (
  '00000000-0000-4000-9000-000000002711',
  '00000000-0000-4000-9000-000000002701',
  'strategy-agent@example.com','Strategy Agent Tester','active'
);
insert into app.members(id,auth_user_id,email,display_name,status) values (
  '00000000-0000-4000-9000-000000002712',
  '00000000-0000-4000-9000-000000002702',
  'strategy-agent-retry@example.com','Strategy Agent Retry Tester','active'
);
insert into app.members(id,auth_user_id,email,display_name,status) values (
  '00000000-0000-4000-9000-000000002713',
  '00000000-0000-4000-9000-000000002703',
  'strategy-agent-original@example.com','Strategy Agent Original Tester',
  'active'
);
insert into app.companies(
  id,name,slug,status,time_zone,created_by_member_id
) values (
  '00000000-0000-4000-9000-000000002721','Strategy Agent Company',
  'strategy-agent-company','active','UTC',
  '00000000-0000-4000-9000-000000002711'
);
insert into app.roles(
  id,company_id,title,status,weekly_approval_target,created_by_member_id
) values (
  '00000000-0000-4000-9000-000000002731',
  '00000000-0000-4000-9000-000000002721','Strategy Agent Engineer',
  'draft',3,'00000000-0000-4000-9000-000000002711'
);
set constraints all immediate;
set constraints all deferred;

insert into app.role_brains(id,role_id) values (
  '00000000-0000-4000-9000-000000002741',
  '00000000-0000-4000-9000-000000002731'
);
insert into app.role_brain_versions(
  id,role_brain_id,version_number,source,schema_version,content_checksum,
  section_coverage_json,created_by_member_id
) values (
  '00000000-0000-4000-9000-000000002751',
  '00000000-0000-4000-9000-000000002741',1,'human_edit',1,
  pg_catalog.repeat('a',64),
  '{"must_have":"covered","nice_to_have":"not_covered","anti_pattern":"not_covered","target_company":"not_covered","target_background":"not_covered","salary_band":"not_covered","location_rule":"not_covered","seniority":"not_covered","selling_point":"not_covered"}'::jsonb,
  '00000000-0000-4000-9000-000000002711'
);
insert into app.role_brain_items(
  id,role_brain_version_id,stable_key,section,display_text,
  structured_value_json,ordinal,origin_kind,created_by_member_id,
  evidence_exemption_reason
) values (
  '00000000-0000-4000-9000-000000002761',
  '00000000-0000-4000-9000-000000002751','must_have:engineering',
  'must_have','Strong engineering experience.',null,0,'human_authored',
  '00000000-0000-4000-9000-000000002711','Synthetic pgTAP fact.'
);
update app.role_brains
set current_version_id='00000000-0000-4000-9000-000000002751'
where id='00000000-0000-4000-9000-000000002741';

select is(
  (select outcome from private.approve_role_brain(
    '00000000-0000-4000-9000-000000002711',
    '00000000-0000-4000-9000-000000002701',
    '00000000-0000-4000-9000-000000002731',0,
    '00000000-0000-4000-9000-000000002751',
    '00000000-0000-4000-9000-000000002771'
  )),
  'approved',
  'the synthetic Role Brain is exactly approved'
);

insert into app.company_brains(id,company_id) values (
  '00000000-0000-4000-9000-000000002742',
  '00000000-0000-4000-9000-000000002721'
);
insert into app.company_brain_versions(
  id,company_brain_id,version_number,source,schema_version,content_checksum,
  section_coverage_json,created_by_member_id
) values (
  '00000000-0000-4000-9000-000000002752',
  '00000000-0000-4000-9000-000000002742',1,'human_edit',2,
  pg_catalog.repeat('b',64),
  '{"what_they_do":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},"stage_and_funding":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},"competitor":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},"talent_source":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},"selling_point":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."}}'::jsonb,
  '00000000-0000-4000-9000-000000002711'
);
update app.company_brains
set current_version_id='00000000-0000-4000-9000-000000002752'
where id='00000000-0000-4000-9000-000000002742';

-- A strict direct-edit child gives this P4 suite a supported current Strategy.
-- The unvalidated parent is transaction-local setup and is never exposed.
insert into app.strategy_versions(
  id,strategy_id,version_number,parent_version_id,source,
  role_brain_version_id,company_brain_version_id,filters_json,
  filters_display_text,criteria_display_text,generation_prompt,change_reason,
  readable_diff_json,ai_run_id,created_by_member_id,schema_version,
  filters_schema_version,criteria_schema_version,mapping_contract_id,role_id,
  company_id,role_brain_id,company_brain_id,content_checksum,
  grounding_checksum,creation_channel,initiated_by_member_id
)
select
  '00000000-0000-4000-9000-000000002781',strategy_row.id,1,null,
  'human_edit','00000000-0000-4000-9000-000000002751',
  '00000000-0000-4000-9000-000000002752',
  '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Engineer"}]},"hardConstraints":[]}'::jsonb,
  private.render_strategy_filters_v1(
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Engineer"}]},"hardConstraints":[]}'::jsonb
  ),
  private.render_strategy_criteria_v1(
    '{"schemaVersion":1,"items":[{"id":"engineering_fit","label":"Engineering fit","description":"Strong engineering experience.","effect":"positive","magnitude":3,"weightLabel":"high","hardConstraintFilterIds":[],"ordinal":0}]}'::jsonb
  ),null,'Synthetic pre-P4 parent.',null,null,
  '00000000-0000-4000-9000-000000002711',2,1,1,
  'crust-person-search-2025-11-01.strategy-filters-v1',
  '00000000-0000-4000-9000-000000002731',
  '00000000-0000-4000-9000-000000002721',
  '00000000-0000-4000-9000-000000002741',
  '00000000-0000-4000-9000-000000002742',
  private.strategy_content_checksum(
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Engineer"}]},"hardConstraints":[]}'::jsonb,
    '{"schemaVersion":1,"items":[{"id":"engineering_fit","label":"Engineering fit","description":"Strong engineering experience.","effect":"positive","magnitude":3,"weightLabel":"high","hardConstraintFilterIds":[],"ordinal":0}]}'::jsonb
  ),
  private.strategy_grounding_checksum(
    '{"schemaVersion":1,"entries":[{"block":"filters","itemKey":"title","sources":[{"sourceKind":"role_brain_item","sourceKey":"role_source_001","contentChecksum":"64b3bc4ba5175de482f578f0b94cbd850966cdab9f291f3809d8d9a7d52ad636"}]},{"block":"criteria","itemKey":"engineering_fit","sources":[{"sourceKind":"role_brain_item","sourceKey":"role_source_001","contentChecksum":"64b3bc4ba5175de482f578f0b94cbd850966cdab9f291f3809d8d9a7d52ad636"}]}]}'::jsonb
  ),'agent_confirmed','00000000-0000-4000-9000-000000002711'
from app.strategies strategy_row
where strategy_row.role_id='00000000-0000-4000-9000-000000002731';
insert into app.strategy_criteria(
  strategy_version_id,criterion_key,label,description,effect,weight_label,
  weight,ordinal,source_role_brain_item_key,hard_constraint_filter_ids
) values (
  '00000000-0000-4000-9000-000000002781','engineering_fit',
  'Engineering fit','Strong engineering experience.','positive','high',3,0,
  null,array[]::text[]
);
insert into app.strategy_content_sources(
  strategy_version_id,block_kind,item_key,source_ordinal,source_kind,
  role_brain_version_id,role_brain_item_id,company_brain_version_id,
  company_brain_item_id,member_message_id,content_checksum
) values
  ('00000000-0000-4000-9000-000000002781','filter','title',0,
   'role_brain_item','00000000-0000-4000-9000-000000002751',
   '00000000-0000-4000-9000-000000002761',null,null,null,
   private.strategy_sha256('Strong engineering experience.')),
  ('00000000-0000-4000-9000-000000002781','criterion',
   'engineering_fit',0,'role_brain_item',
   '00000000-0000-4000-9000-000000002751',
   '00000000-0000-4000-9000-000000002761',null,null,null,
   private.strategy_sha256('Strong engineering experience.'));

insert into app.strategy_versions(
  id,strategy_id,version_number,parent_version_id,source,
  role_brain_version_id,company_brain_version_id,filters_json,
  filters_display_text,criteria_display_text,generation_prompt,change_reason,
  readable_diff_json,ai_run_id,created_by_member_id,schema_version,
  filters_schema_version,criteria_schema_version,mapping_contract_id,role_id,
  company_id,role_brain_id,company_brain_id,content_checksum,
  grounding_checksum,creation_channel,initiated_by_member_id
)
select
  '00000000-0000-4000-9000-000000002782',strategy_row.id,2,
  '00000000-0000-4000-9000-000000002781','human_edit',
  '00000000-0000-4000-9000-000000002751',
  '00000000-0000-4000-9000-000000002752',
  '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Principal Engineer"}]},"hardConstraints":[]}'::jsonb,
  private.render_strategy_filters_v1(
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Principal Engineer"}]},"hardConstraints":[]}'::jsonb
  ),
  private.render_strategy_criteria_v1(
    '{"schemaVersion":1,"items":[{"id":"engineering_fit","label":"Engineering fit","description":"Strong engineering experience.","effect":"positive","magnitude":3,"weightLabel":"high","hardConstraintFilterIds":[],"ordinal":0}]}'::jsonb
  ),null,'Refine title.',
  '{"schemaVersion":1,"changeKind":"filters","changedBlocks":["filters"]}'::jsonb,
  null,'00000000-0000-4000-9000-000000002711',2,1,1,
  'crust-person-search-2025-11-01.strategy-filters-v1',
  '00000000-0000-4000-9000-000000002731',
  '00000000-0000-4000-9000-000000002721',
  '00000000-0000-4000-9000-000000002741',
  '00000000-0000-4000-9000-000000002742',
  private.strategy_content_checksum(
    '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Principal Engineer"}]},"hardConstraints":[]}'::jsonb,
    '{"schemaVersion":1,"items":[{"id":"engineering_fit","label":"Engineering fit","description":"Strong engineering experience.","effect":"positive","magnitude":3,"weightLabel":"high","hardConstraintFilterIds":[],"ordinal":0}]}'::jsonb
  ),
  private.strategy_grounding_checksum(
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'entries',pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'block','filters','itemKey','title','sources',
          pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'sourceKind','human_reason',
            'sourceKey','strategy_direct_edit_reason',
            'contentChecksum',private.strategy_sha256('Refine title.')
          ))
        ),
        pg_catalog.jsonb_build_object(
          'block','criteria','itemKey','engineering_fit','sources',
          pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'sourceKind','role_brain_item','sourceKey','role_source_001',
            'contentChecksum',private.strategy_sha256(
              'Strong engineering experience.'
            )
          ))
        )
      )
    )
  ),'direct_edit','00000000-0000-4000-9000-000000002711'
from app.strategies strategy_row
where strategy_row.role_id='00000000-0000-4000-9000-000000002731';
insert into app.strategy_criteria(
  strategy_version_id,criterion_key,label,description,effect,weight_label,
  weight,ordinal,source_role_brain_item_key,hard_constraint_filter_ids
) values (
  '00000000-0000-4000-9000-000000002782','engineering_fit',
  'Engineering fit','Strong engineering experience.','positive','high',3,0,
  null,array[]::text[]
);
insert into app.strategy_content_sources(
  strategy_version_id,block_kind,item_key,source_ordinal,source_kind,
  role_brain_version_id,role_brain_item_id,company_brain_version_id,
  company_brain_item_id,member_message_id,content_checksum
) values
  ('00000000-0000-4000-9000-000000002782','filter','title',0,
   'human_reason',null,null,null,null,null,
   private.strategy_sha256('Refine title.')),
  ('00000000-0000-4000-9000-000000002782','criterion',
   'engineering_fit',0,'role_brain_item',
   '00000000-0000-4000-9000-000000002751',
   '00000000-0000-4000-9000-000000002761',null,null,null,
   private.strategy_sha256('Strong engineering experience.'));
insert into app.feedback_events(
  id,company_id,role_id,strategy_version_id,kind,reason_text,
  structured_feedback_json,actor_kind,actor_member_id,occurred_at,
  source_type,source_id,strategy_edit_schema_version
) values (
  '00000000-0000-4000-9000-000000002783',
  '00000000-0000-4000-9000-000000002721',
  '00000000-0000-4000-9000-000000002731',
  '00000000-0000-4000-9000-000000002782','strategy_edit','Refine title.',
  '{"schemaVersion":1,"creationChannel":"direct_edit","changeKind":"filters","changedBlocks":["filters"],"baseStrategyVersionId":"00000000-0000-4000-9000-000000002781","strategyVersionId":"00000000-0000-4000-9000-000000002782"}'::jsonb,
  'member','00000000-0000-4000-9000-000000002711',
  pg_catalog.transaction_timestamp(),'strategy_direct_edit',
  '00000000-0000-4000-9000-000000002782',1
);
update app.strategies strategy_row
set current_version_id='00000000-0000-4000-9000-000000002782',
  lock_version=strategy_row.lock_version+1,
  updated_at=pg_catalog.transaction_timestamp()
where strategy_row.role_id='00000000-0000-4000-9000-000000002731';

select ok(
  private.strategy_v2_snapshot_is_supported(
    '00000000-0000-4000-9000-000000002782'
  ),
  'the exact current direct-edit Strategy satisfies aggregate validation'
);

select content_checksum as p4_strategy_content_checksum
from app.strategy_versions
where id='00000000-0000-4000-9000-000000002782'
\gset

create temporary table strategy_agent_fixture_values on commit drop as
select :'p4_strategy_content_checksum'::text as content_checksum;
grant select on strategy_agent_fixture_values to provena_web;

set local role provena_web;
select results_eq(
  $$select outcome,
      (conversation_json->>'promptAvailable')::boolean,
      conversation_json->>'conversationId'
    from private.load_role_strategy_conversation(
      '00000000-0000-4000-9000-000000002711',
      '00000000-0000-4000-9000-000000002701',
      '00000000-0000-4000-9000-000000002731',null,null
    )$$,
  $$values ('not_started'::text,false,null::text)$$,
  'the empty conversation truthfully exposes missing prompt configuration'
);

set local role provena_migrator;
insert into app.ai_prompt_versions(
  id,capability,version_number,provider,model_default,prompt_template,
  output_schema_json,schema_hash
) values (
  '00000000-0000-4000-9000-000000002791','strategy_agent_response',12,
  'testkit','strategy-agent-fake','Synthetic local-only Strategy agent prompt.',
  '{"additionalProperties":false,"properties":{"schemaVersion":{"const":1}},"required":["schemaVersion"],"type":"object"}'::jsonb,
  'becd8db71aa9cecebeb388ec285cd8f8e3ff3758a9bfc5d027d29e8720d3dc9d'
);
update app.ai_prompt_versions
set activated_at=pg_catalog.transaction_timestamp()
where id='00000000-0000-4000-9000-000000002791';

set local role provena_web;
select is(
  (select (conversation_json->>'promptAvailable')::boolean
    from private.load_role_strategy_conversation(
      '00000000-0000-4000-9000-000000002711',
      '00000000-0000-4000-9000-000000002701',
      '00000000-0000-4000-9000-000000002731',null,null
    )),
  true,
  'the protected loader exposes an active synthetic prompt'
);

select is(
  (select outcome from private.submit_strategy_agent_message(
    '00000000-0000-4000-9000-000000002711',
    '00000000-0000-4000-9000-000000009999',
    '00000000-0000-4000-9000-000000002731',null,
    '00000000-0000-4000-9000-000000002782',
    :'p4_strategy_content_checksum',
    1,'00000000-0000-4000-9000-000000002751',
    '00000000-0000-4000-9000-000000002752',
    'Explain whether the title filter is too narrow.',
    '00000000-0000-4000-9000-000000002792',
    '00000000-0000-4000-9000-000000002793'
  )),
  'actor_forbidden',
  'submit binds the active Member and Auth-user pair'
);

create temporary table submitted on commit drop as
select * from private.submit_strategy_agent_message(
  '00000000-0000-4000-9000-000000002711',
  '00000000-0000-4000-9000-000000002701',
  '00000000-0000-4000-9000-000000002731',null,
  '00000000-0000-4000-9000-000000002782',
  :'p4_strategy_content_checksum',
  1,'00000000-0000-4000-9000-000000002751',
  '00000000-0000-4000-9000-000000002752',
  'Explain whether the title filter is too narrow.',
  '00000000-0000-4000-9000-000000002794',
  '00000000-0000-4000-9000-000000002795'
);
grant select on submitted to provena_migrator,provena_worker;

select results_eq(
  $$select outcome,attempt_number,replayed,
      conversation_id is not null and member_message_id is not null
        and job_id is not null and outbox_event_id is not null
    from submitted$$,
  $$values ('created'::text,1,false,true)$$,
  'an eligible Member message creates exactly one durable turn'
);

set local role provena_migrator;
set constraints app.strategy_agent_turns_aggregate_valid,
  app.strategy_agent_turns_result_message_fkey,
  app.strategy_agent_turns_result_proposal_fkey immediate;
set constraints app.strategy_agent_turns_aggregate_valid,
  app.strategy_agent_turns_result_message_fkey,
  app.strategy_agent_turns_result_proposal_fkey deferred;

select ok(
  exists (
    select 1 from app.outbox_events event_row
    cross join submitted result_row
    where event_row.id=result_row.outbox_event_id
      and event_row.causation_id=result_row.member_message_id
      and event_row.payload_json->>'causationId'
        =result_row.member_message_id::text
  ),
  'initial event causation is the originating Member message'
);

select ok(
  exists (
    select 1 from app.outbox_events event_row
    cross join submitted result_row
    where event_row.id=result_row.outbox_event_id
      and event_row.payload_json=pg_catalog.jsonb_build_object(
        'schemaVersion',1,'recordId',result_row.job_id,
        'outboxEventId',result_row.outbox_event_id,
        'companyId',result_row.company_id,'roleId',result_row.role_id,
        'candidacyId',null,'correlationId',result_row.correlation_id,
        'causationId',result_row.member_message_id
      )
  ),
  'the Strategy-agent event envelope is exact and PII-free'
);

select ok(
  exists (
    select 1 from app.strategy_agent_turns turn_row
    cross join lateral private.reconstruct_strategy_agent_input(
      turn_row.job_run_id
    ) reconstructed
    cross join submitted result_row
    where turn_row.job_run_id=result_row.job_id
      and turn_row.input_as_of_date
        =(pg_catalog.transaction_timestamp() at time zone 'UTC')::date
      and turn_row.input_company_name=(select name from app.companies
        where id=turn_row.company_id)
      and turn_row.input_role_title=(select title from app.roles
        where id=turn_row.role_id)
      and turn_row.history_manifest_checksum
        =reconstructed.reconstructed_history_checksum
      and turn_row.input_envelope_checksum
        =reconstructed.reconstructed_envelope_checksum
      and turn_row.input_utf8_byte_count
        =reconstructed.reconstructed_utf8_byte_count
      and turn_row.input_code_point_count
        =reconstructed.reconstructed_code_point_count
      and not private.strategy_agent_business_data_envelope(
        reconstructed.reconstructed_input_json
      ) ? 'prompt'
  ),
  'the initial turn freezes date, identity, checksum and exact envelope bounds'
);

set local role provena_web;
select results_eq(
  $$select replay.outcome,replay.job_id=original.job_id,replay.replayed
    from private.submit_strategy_agent_message(
      '00000000-0000-4000-9000-000000002711',
      '00000000-0000-4000-9000-000000002701',
      '00000000-0000-4000-9000-000000002731',null,
      '00000000-0000-4000-9000-000000002782',
      (select content_checksum from strategy_agent_fixture_values),
      1,'00000000-0000-4000-9000-000000002751',
      '00000000-0000-4000-9000-000000002752',
      'Explain whether the title filter is too narrow.',
      '00000000-0000-4000-9000-000000002794',
      '00000000-0000-4000-9000-000000002796'
    ) replay cross join submitted original$$,
  $$values ('replayed'::text,true,true)$$,
  'an exact submit idempotency replay returns the same durable turn'
);

set local role provena_worker;
create temporary table dispatched on commit drop as
select * from private.claim_outbox_events(
  1,300,'pgtap-a4-agent-dispatcher',
  '00000000-0000-4000-9000-000000002797',
  array['provena/strategy-agent.respond.requested.v1']::text[]
);
select is(
  (select pg_catalog.count(*)::integer from dispatched),1,
  'the dedicated allowlist claims the one IDs-only agent event'
);

select is(
  (select published.outcome from submitted result_row
    cross join lateral private.mark_outbox_published(
      result_row.outbox_event_id,
      '00000000-0000-4000-9000-000000002797',
      result_row.outbox_event_id,pg_catalog.transaction_timestamp()
    ) published),
  'finalized',
  'the exact dispatcher lease publishes the agent event'
);

select is(
  (select registration.outcome from submitted result_row
    cross join lateral private.register_strategy_workflow_run(
      result_row.job_id,result_row.outbox_event_id,
      'pgtap-strategy-agent-run',result_row.correlation_id
    ) registration),
  'registered',
  'the published event registers the exact agent workflow run'
);

create temporary table claimed on commit drop as
select claim_row.* from submitted result_row
cross join lateral private.claim_strategy_agent_turn(
  result_row.job_id,result_row.outbox_event_id,
  'pgtap-strategy-agent-run',result_row.correlation_id,
  '00000000-0000-4000-9000-000000002798',120
) claim_row;
grant select on claimed to provena_migrator;
select results_eq(
  $$select outcome,execution_attempt_number,job_id is not null,
      ai_run_id is not null from claimed$$,
  $$values ('claimed'::text,1,true,true)$$,
  'the exact delivery obtains one fenced execution claim'
);

set local role provena_migrator;
create temporary table frozen_input_fingerprint on commit drop as
select turn_row.job_run_id,turn_row.input_as_of_date,
  turn_row.input_company_name,turn_row.input_role_title,
  turn_row.input_envelope_checksum,turn_row.input_utf8_byte_count,
  turn_row.input_code_point_count
from app.strategy_agent_turns turn_row
join submitted result_row on result_row.job_id=turn_row.job_run_id;
grant select on frozen_input_fingerprint to provena_worker;

select ok(
  exists (
    select 1
    from app.ai_runs run_row
    join claimed claim_row on claim_row.ai_run_id=run_row.id
    join app.strategy_agent_turns turn_row
      on turn_row.job_run_id=run_row.job_run_id
    where run_row.input_manifest_json->>'inputAsOfDate'
        =turn_row.input_as_of_date::text
      and run_row.input_manifest_json->>'inputEnvelopeChecksum'
        =turn_row.input_envelope_checksum
  ),
  'the AI-run provenance manifest pins the frozen date and envelope checksum'
);

select throws_ok(
  $$update app.strategy_agent_turns
    set input_as_of_date=input_as_of_date+1
    where job_run_id=(select job_id from submitted)$$,
  '55000','Strategy agent intent and result are immutable.',
  'the frozen input fingerprint cannot be changed through the table surface'
);

update app.companies set name='Renamed after Strategy-agent submission'
where id=(select company_id from submitted);

set local role provena_worker;
select ok(
  (select loaded.outcome='loaded'
      and loaded.input_json->'strategy' ? 'content'
      and not (loaded.input_json->'strategy' ? 'filters')
      and loaded.input_json->'history' ? 'manifestChecksum'
      and loaded.input_json->'history' ? 'canonicalUtf8ByteCount'
      and loaded.input_json ? 'prompt'
      and loaded.input_json->'company'->>'name'
        =frozen.input_company_name
      and loaded.input_envelope_checksum=frozen.input_envelope_checksum
    from submitted result_row
    cross join frozen_input_fingerprint frozen
    cross join lateral private.load_strategy_agent_input(
      result_row.job_id,'00000000-0000-4000-9000-000000002798'
    ) loaded),
  'worker input preserves the frozen identity despite a later Company rename'
);

set local role provena_migrator;
alter table app.strategy_agent_turns
  disable trigger strategy_agent_turns_guarded;
alter table app.strategy_agent_turns
  disable trigger strategy_agent_turns_aggregate_valid;
update app.strategy_agent_turns
set input_envelope_checksum=pg_catalog.repeat('0',64)
where job_run_id=(select job_id from submitted);
set local role provena_worker;

select results_eq(
  $$select loaded.outcome,loaded.input_json,loaded.input_envelope_checksum
    from submitted result_row
    cross join lateral private.load_strategy_agent_input(
      result_row.job_id,'00000000-0000-4000-9000-000000002798'
    ) loaded$$,
  $$values ('history_integrity_failed'::text,null::jsonb,null::text)$$,
  'sensitive load fails closed when the frozen envelope checksum mismatches'
);

set local role provena_migrator;
update app.strategy_agent_turns turn_row
set input_envelope_checksum=frozen.input_envelope_checksum
from frozen_input_fingerprint frozen
where turn_row.job_run_id=frozen.job_run_id;
alter table app.strategy_agent_turns
  enable trigger strategy_agent_turns_aggregate_valid;
alter table app.strategy_agent_turns
  enable trigger strategy_agent_turns_guarded;
set local role provena_worker;

select is(
  (select failed.outcome from submitted result_row cross join claimed claim_row
    cross join lateral private.fail_strategy_agent_turn(
      result_row.job_id,claim_row.ai_run_id,
      '00000000-0000-4000-9000-000000002798',
      'provider_not_configured',false,0,0,'unknown',null
    ) failed),
  'failed',
  'a controlled non-retryable provider failure becomes terminal'
);

set local role provena_web;
select is(
  (select (conversation_json->'messages'->0->'turn'
      ->>'retryEligible')::boolean
    from private.load_role_strategy_conversation(
      '00000000-0000-4000-9000-000000002711',
      '00000000-0000-4000-9000-000000002701',
      '00000000-0000-4000-9000-000000002731',null,null
    )),
  true,
  'an exact terminal turn is truthfully retry-eligible'
);

set local role provena_migrator;
update app.roles set status='archived',time_zone='UTC',
  archived_at=pg_catalog.transaction_timestamp()
where id='00000000-0000-4000-9000-000000002731';
set local role provena_web;
select is(
  (select (conversation_json->'messages'->0->'turn'
      ->>'retryEligible')::boolean
    from private.load_role_strategy_conversation(
      '00000000-0000-4000-9000-000000002711',
      '00000000-0000-4000-9000-000000002701',
      '00000000-0000-4000-9000-000000002731',null,null
    )),
  false,
  'an archived Role makes the terminal turn ineligible'
);

set local role provena_migrator;
update app.roles set status='draft',archived_at=null
where id='00000000-0000-4000-9000-000000002731';
update app.ai_prompt_versions
set retired_at=pg_catalog.transaction_timestamp()
where id='00000000-0000-4000-9000-000000002791';
set local role provena_web;
select is(
  (select (conversation_json->'messages'->0->'turn'
      ->>'retryEligible')::boolean
    from private.load_role_strategy_conversation(
      '00000000-0000-4000-9000-000000002711',
      '00000000-0000-4000-9000-000000002701',
      '00000000-0000-4000-9000-000000002731',null,null
    )),
  false,
  'a retired prompt makes the terminal turn ineligible'
);

set local role provena_migrator;
insert into app.ai_prompt_versions(
  id,capability,version_number,provider,model_default,prompt_template,
  output_schema_json,schema_hash,activated_at
) values (
  '00000000-0000-4000-9000-000000002799','strategy_agent_response',13,
  'testkit','strategy-agent-fake',
  'Synthetic browser-only Strategy agent prompt.',
  '{"additionalProperties":false,"properties":{"schemaVersion":{"const":1}},"required":["schemaVersion"],"type":"object"}'::jsonb,
  'becd8db71aa9cecebeb388ec285cd8f8e3ff3758a9bfc5d027d29e8720d3dc9d',
  pg_catalog.transaction_timestamp()
);
update app.role_brains
set lock_version=lock_version+1,updated_at=pg_catalog.transaction_timestamp()
where id='00000000-0000-4000-9000-000000002741';
set local role provena_web;
select is(
  (select (conversation_json->'messages'->0->'turn'
      ->>'retryEligible')::boolean
    from private.load_role_strategy_conversation(
      '00000000-0000-4000-9000-000000002711',
      '00000000-0000-4000-9000-000000002701',
      '00000000-0000-4000-9000-000000002731',null,null
    )),
  false,
  'an upstream lock change makes the terminal turn ineligible'
);

set local role provena_migrator;
update app.role_brains
set lock_version=lock_version-1,updated_at=pg_catalog.transaction_timestamp()
where id='00000000-0000-4000-9000-000000002741';
alter table app.ai_prompt_versions
  disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions
set retired_at=pg_catalog.transaction_timestamp()
where id='00000000-0000-4000-9000-000000002799';
update app.ai_prompt_versions
set retired_at=null
where id='00000000-0000-4000-9000-000000002791';
alter table app.ai_prompt_versions
  enable trigger ai_prompt_versions_immutable;

create function pg_temp.publish_strategy_agent_job(
  p_job_id uuid,
  p_outbox_event_id uuid,
  p_correlation_id uuid,
  p_workflow_run_id text,
  p_dispatch_token uuid
)
returns void
language plpgsql
volatile
set search_path=''
as $function$
declare
  claimed_event_id uuid;
  published_outcome text;
  registration_outcome text;
begin
  select event_row.id into claimed_event_id
  from private.claim_outbox_events(
    1,300,'pgtap-a4-agent-dispatcher',p_dispatch_token,
    array['provena/strategy-agent.respond.requested.v1']::text[]
  ) event_row
  where event_row.id=p_outbox_event_id;
  if claimed_event_id is distinct from p_outbox_event_id then
    raise exception 'expected Strategy-agent event was not claimed';
  end if;
  select result_row.outcome into published_outcome
  from private.mark_outbox_published(
    p_outbox_event_id,p_dispatch_token,p_outbox_event_id,
    pg_catalog.transaction_timestamp()
  ) result_row;
  if published_outcome<>'finalized' then
    raise exception 'Strategy-agent event was not published';
  end if;
  select result_row.outcome into registration_outcome
  from private.register_strategy_workflow_run(
    p_job_id,p_outbox_event_id,p_workflow_run_id,p_correlation_id
  ) result_row;
  if registration_outcome<>'registered' then
    raise exception 'Strategy-agent workflow was not registered';
  end if;
end
$function$;

create function pg_temp.claim_strategy_agent_job(
  p_job_id uuid,
  p_outbox_event_id uuid,
  p_correlation_id uuid,
  p_workflow_run_id text,
  p_dispatch_token uuid,
  p_claim_token uuid
)
returns uuid
language plpgsql
volatile
set search_path=''
as $function$
declare
  claim_outcome text;
  claimed_ai_run_id uuid;
begin
  perform pg_temp.publish_strategy_agent_job(
    p_job_id,p_outbox_event_id,p_correlation_id,p_workflow_run_id,
    p_dispatch_token
  );
  select result_row.outcome,result_row.ai_run_id
  into claim_outcome,claimed_ai_run_id
  from private.claim_strategy_agent_turn(
    p_job_id,p_outbox_event_id,p_workflow_run_id,p_correlation_id,
    p_claim_token,120
  ) result_row;
  if claim_outcome<>'claimed' or claimed_ai_run_id is null then
    raise exception 'Strategy-agent job was not claimed';
  end if;
  return claimed_ai_run_id;
end
$function$;

create function pg_temp.submit_current_strategy_agent_message(
  p_message text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table(
  outcome text,company_id uuid,role_id uuid,strategy_id uuid,
  conversation_id uuid,member_message_id uuid,job_id uuid,
  outbox_event_id uuid,correlation_id uuid,attempt_number integer,
  replayed boolean
)
language plpgsql
volatile
set search_path=''
as $function$
begin
  return query
  select result_row.*
  from app.strategies strategy_row
  join app.strategy_versions version_row
    on version_row.id=strategy_row.current_version_id
  join app.role_brains role_brain_row
    on role_brain_row.role_id=strategy_row.role_id
  join app.company_brains company_brain_row
    on company_brain_row.company_id=strategy_row.company_id
  cross join lateral private.submit_strategy_agent_message(
    '00000000-0000-4000-9000-000000002711',
    '00000000-0000-4000-9000-000000002701',strategy_row.role_id,
    (select conversation.id from app.strategy_conversations conversation
      where conversation.strategy_id=strategy_row.id),
    version_row.id,version_row.content_checksum,strategy_row.lock_version,
    role_brain_row.current_version_id,company_brain_row.current_version_id,
    p_message,p_idempotency_key,p_correlation_id
  ) result_row
  where strategy_row.role_id='00000000-0000-4000-9000-000000002731';
end
$function$;

create function pg_temp.complete_strategy_agent_proposal(
  p_job_id uuid,
  p_ai_run_id uuid,
  p_claim_token uuid,
  p_assistant_message text,
  p_proposed_filters jsonb
)
returns table(
  outcome text,assistant_message_id uuid,
  assistant_sequence_number integer,proposal_id uuid,
  proposal_status text,source_count integer
)
language plpgsql
volatile
set search_path=''
as $function$
declare
  turn_record app.strategy_agent_turns%rowtype;
  source_json jsonb;
  proposal_json jsonb;
  output_json jsonb;
  readable_diff jsonb;
  diff_checksum text;
  proposal_checksum text;
begin
  select turn_row.* into turn_record
  from app.strategy_agent_turns turn_row
  where turn_row.job_run_id=p_job_id;
  source_json:=pg_catalog.jsonb_build_object(
    'claimKey','member_request','sourceKind','member_message',
    'sequenceNumber',turn_record.message_history_through_sequence_number
  );
  proposal_json:=pg_catalog.jsonb_build_object(
    'schemaVersion',1,'changedBlocks',
      pg_catalog.jsonb_build_array('filters'),
    'filters',p_proposed_filters,'criteria','null'::jsonb,
    'sources',pg_catalog.jsonb_build_array(source_json)
  );
  output_json:=pg_catalog.jsonb_build_object(
    'schemaVersion',1,'kind','proposed_change',
    'message',p_assistant_message,'proposal',proposal_json,
    'sources',pg_catalog.jsonb_build_array(source_json)
  );
  readable_diff:=pg_catalog.jsonb_build_object(
    'schemaVersion',1,'changedBlocks',
    pg_catalog.jsonb_build_array('filters')
  );
  diff_checksum:=private.strategy_sha256(
    private.strategy_canonical_json(readable_diff)
  );
  proposal_checksum:=private.strategy_agent_proposal_checksum(
    turn_record.strategy_id,turn_record.base_strategy_version_id,
    turn_record.base_strategy_content_checksum,
    turn_record.base_strategy_grounding_checksum,
    turn_record.base_strategy_lock_version,turn_record.member_message_id,
    array['filters']::text[],p_proposed_filters,'null'::jsonb,
    diff_checksum,false
  );
  return query
  select result_row.* from private.complete_strategy_agent_turn(
    p_job_id,p_ai_run_id,p_claim_token,output_json,proposal_checksum,
    diff_checksum,1,1,'reported','pgtap-strategy-agent-response'
  ) result_row;
end
$function$;

create function pg_temp.complete_strategy_agent_warning(
  p_job_id uuid,
  p_ai_run_id uuid,
  p_claim_token uuid
)
returns table(
  outcome text,assistant_message_id uuid,
  assistant_sequence_number integer,proposal_id uuid,
  proposal_status text,source_count integer
)
language plpgsql
volatile
set search_path=''
as $function$
declare
  turn_record app.strategy_agent_turns%rowtype;
  source_json jsonb;
  output_json jsonb;
begin
  select turn_row.* into turn_record
  from app.strategy_agent_turns turn_row
  where turn_row.job_run_id=p_job_id;
  source_json:=pg_catalog.jsonb_build_object(
    'claimKey','member_request','sourceKind','member_message',
    'sequenceNumber',turn_record.message_history_through_sequence_number
  );
  output_json:=pg_catalog.jsonb_build_object(
    'schemaVersion',1,'kind','pushback_warning',
    'message','The requested change conflicts with the approved Brain.',
    'proposal','null'::jsonb,
    'sources',pg_catalog.jsonb_build_array(source_json),
    'warningCode','brain_contradiction'
  );
  return query
  select result_row.* from private.complete_strategy_agent_turn(
    p_job_id,p_ai_run_id,p_claim_token,output_json,null,null,
    1,1,'reported','pgtap-strategy-agent-warning'
  ) result_row;
end
$function$;

create temporary table retried on commit drop as
select retry_row.*
from submitted original
cross join lateral private.retry_strategy_agent_turn(
  '00000000-0000-4000-9000-000000002711',
  '00000000-0000-4000-9000-000000002701',
  '00000000-0000-4000-9000-000000002731',original.job_id,
  '00000000-0000-4000-9000-000000002782',
  (select content_checksum from strategy_agent_fixture_values),1,
  '00000000-0000-4000-9000-000000002751',
  '00000000-0000-4000-9000-000000002752',
  '00000000-0000-4000-9000-000000002801',
  '00000000-0000-4000-9000-000000002802'
) retry_row;

select results_eq(
  $$select outcome,attempt_number,replayed from retried$$,
  $$values ('created'::text,2,false)$$,
  'an exact terminal turn creates one explicit bounded retry'
);

select ok(
  exists (
    select 1 from app.strategy_agent_turns turn_row
    join app.strategy_agent_turns predecessor_turn
      on predecessor_turn.job_run_id=turn_row.predecessor_job_run_id
    join app.outbox_events event_row
      on event_row.id=turn_row.initial_outbox_event_id
    cross join retried retry_row cross join submitted original
    where turn_row.job_run_id=retry_row.job_id
      and turn_row.predecessor_job_run_id=original.job_id
      and event_row.causation_id=original.outbox_event_id
      and turn_row.prompt_version_id=predecessor_turn.prompt_version_id
      and turn_row.prompt_schema_hash=predecessor_turn.prompt_schema_hash
      and turn_row.prompt_version_id<>
        '00000000-0000-4000-9000-000000002799'::uuid
      and turn_row.input_as_of_date=predecessor_turn.input_as_of_date
      and turn_row.input_company_name=predecessor_turn.input_company_name
      and turn_row.input_role_title=predecessor_turn.input_role_title
      and turn_row.input_envelope_checksum
        =predecessor_turn.input_envelope_checksum
      and turn_row.input_utf8_byte_count
        =predecessor_turn.input_utf8_byte_count
      and turn_row.input_code_point_count
        =predecessor_turn.input_code_point_count
      and turn_row.input_company_name<>
        (select company_row.name from app.companies company_row
          where company_row.id=turn_row.company_id)
  ),
  'retry copies the exact frozen envelope fingerprint and predecessor causation'
);

create temporary table retry_claim on commit drop as
select pg_temp.claim_strategy_agent_job(
  retry_row.job_id,retry_row.outbox_event_id,retry_row.correlation_id,
  'pgtap-strategy-agent-retry',
  '00000000-0000-4000-9000-000000002803',
  '00000000-0000-4000-9000-000000002804'
) as ai_run_id from retried retry_row;

set local role provena_migrator;
update app.ai_prompt_versions
set retired_at=pg_catalog.transaction_timestamp()
where id='00000000-0000-4000-9000-000000002791';

create temporary table first_proposal on commit drop as
select completed.* from retried retry_row cross join retry_claim claim_row
cross join lateral pg_temp.complete_strategy_agent_proposal(
  retry_row.job_id,claim_row.ai_run_id,
  '00000000-0000-4000-9000-000000002804',
  'A broader Staff Engineer title is grounded in your request.',
  '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Staff Engineer"}]},"hardConstraints":[]}'::jsonb
) completed;

select results_eq(
  $$select outcome,proposal_status,source_count,
      assistant_message_id is not null and proposal_id is not null
    from first_proposal$$,
  $$values ('created'::text,'pending'::text,1,true)$$,
  'an exact claimed agent turn settles after its pinned prompt retires mid-flight'
);

set local role provena_migrator;
alter table app.ai_prompt_versions
  disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions
set retired_at=pg_catalog.transaction_timestamp()
where id='00000000-0000-4000-9000-000000002791';
update app.ai_prompt_versions
set retired_at=null
where id='00000000-0000-4000-9000-000000002799';
alter table app.ai_prompt_versions
  enable trigger ai_prompt_versions_immutable;

create temporary table second_submit on commit drop as
select * from pg_temp.submit_current_strategy_agent_message(
  'Also compare a Lead Engineer title.',
  '00000000-0000-4000-9000-000000002811',
  '00000000-0000-4000-9000-000000002812'
);
select is(
  (
    select turn_row.prompt_version_id
    from second_submit submit_row
    join app.strategy_agent_turns turn_row
      on turn_row.job_run_id=submit_row.job_id
  ),
  '00000000-0000-4000-9000-000000002799'::uuid,
  'new agent work uses the active replacement rather than the retired predecessor'
);
create temporary table second_claim on commit drop as
select pg_temp.claim_strategy_agent_job(
  submit_row.job_id,submit_row.outbox_event_id,submit_row.correlation_id,
  'pgtap-strategy-agent-second',
  '00000000-0000-4000-9000-000000002813',
  '00000000-0000-4000-9000-000000002814'
) as ai_run_id from second_submit submit_row;
create temporary table second_proposal on commit drop as
select completed.* from second_submit submit_row cross join second_claim claim_row
cross join lateral pg_temp.complete_strategy_agent_proposal(
  submit_row.job_id,claim_row.ai_run_id,
  '00000000-0000-4000-9000-000000002814',
  'A Lead Engineer alternative is also grounded.',
  '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Lead Engineer"}]},"hardConstraints":[]}'::jsonb
) completed;

select is(
  (select pg_catalog.count(*)::integer
    from app.strategy_change_proposals proposal_row
    where proposal_row.id in (
      (select proposal_id from first_proposal),
      (select proposal_id from second_proposal)
    ) and proposal_row.status='pending'),
  2,
  'two completed turns may expose independent pending alternatives'
);

create temporary table confirmed_first on commit drop as
select confirmed.*
from first_proposal completed
join app.strategy_change_proposals proposal_row
  on proposal_row.id=completed.proposal_id
cross join lateral private.confirm_strategy_change_proposal(
  '00000000-0000-4000-9000-000000002711',
  '00000000-0000-4000-9000-000000002701',
  '00000000-0000-4000-9000-000000002731',proposal_row.id,
  proposal_row.proposal_checksum,proposal_row.base_strategy_version_id,
  proposal_row.base_strategy_content_checksum,
  proposal_row.base_strategy_lock_version,false,
  '00000000-0000-4000-9000-000000002821',
  '00000000-0000-4000-9000-000000002822'
) confirmed;

select results_eq(
  $$select outcome,proposal_status,strategy_version_number,
      feedback_event_id is not null,strategy_root_lock_version,replayed
    from confirmed_first$$,
  $$values ('confirmed'::text,'confirmed'::text,3,true,2::bigint,false)$$,
  'exact confirmation atomically appends one Strategy and one Feedback Event'
);

select ok(
  exists (
    select 1 from confirmed_first confirmed
    join app.strategy_versions version_row
      on version_row.id=confirmed.strategy_version_id
    join app.feedback_events feedback_row
      on feedback_row.id=confirmed.feedback_event_id
    join app.strategy_content_sources source_row
      on source_row.strategy_version_id=version_row.id
      and source_row.block_kind='filter' and source_row.item_key='title'
    join app.strategy_change_proposals proposal_row
      on proposal_row.applied_strategy_version_id=version_row.id
    where version_row.creation_channel='agent_confirmed'
      and feedback_row.source_type='strategy_agent_confirmation'
      and feedback_row.source_id=proposal_row.id
      and source_row.source_kind='member_message'
      and source_row.member_message_id=proposal_row.member_message_id
  ),
  'confirmed provenance joins the proposal, Member message, version and Feedback'
);

select results_eq(
  $$select replay.outcome,replay.strategy_version_id=original.strategy_version_id,
      replay.feedback_event_id=original.feedback_event_id,replay.replayed
    from confirmed_first original
    join app.strategy_change_proposals proposal_row
      on proposal_row.id=original.proposal_id
    cross join lateral private.confirm_strategy_change_proposal(
      '00000000-0000-4000-9000-000000002711',
      '00000000-0000-4000-9000-000000002701',
      '00000000-0000-4000-9000-000000002731',proposal_row.id,
      proposal_row.proposal_checksum,proposal_row.base_strategy_version_id,
      proposal_row.base_strategy_content_checksum,
      proposal_row.base_strategy_lock_version,false,
      '00000000-0000-4000-9000-000000002821',
      '00000000-0000-4000-9000-000000002823'
    ) replay$$,
  $$values ('replayed'::text,true,true,true)$$,
  'exact confirmation replay returns the original immutable result'
);

select ok(
  (select loaded.conversation_json->>'schemaVersion'='1'
      and exists (
        select 1
        from pg_catalog.jsonb_array_elements(
          loaded.conversation_json->'messages'
        ) message(value)
        cross join second_proposal second
        join app.strategy_change_proposals persisted_proposal
          on persisted_proposal.id=second.proposal_id
        join app.strategy_versions immutable_base
          on immutable_base.id=persisted_proposal.base_strategy_version_id
        where message.value->'proposal'->>'id'=second.proposal_id::text
          and message.value->'proposal'->>'status'='stale'
          and message.value->'proposal'->>'persistedStatus'='pending'
          and (message.value->'proposal'->>'derivedStale')::boolean
          and message.value->'proposal'->>'resolutionCode'='base_stale'
          and message.value->'proposal'->'resolvedAt'='null'::jsonb
          and message.value->'proposal'->'baseFilters'
            =immutable_base.filters_json
          and message.value->'proposal'->'baseCriteria'='null'::jsonb
      )
    from private.load_role_strategy_conversation(
      '00000000-0000-4000-9000-000000002711',
      '00000000-0000-4000-9000-000000002701',
      '00000000-0000-4000-9000-000000002731',null,null
    ) loaded),
  'load preserves an affected-only immutable before block after base staleness'
);

select is(
  (select proposal_row.status from app.strategy_change_proposals proposal_row
    join second_proposal second on second.proposal_id=proposal_row.id),
  'pending',
  'derived stale presentation does not mutate the pending proposal'
);

select is(
  (select stale.outcome
    from second_proposal completed
    join app.strategy_change_proposals proposal_row
      on proposal_row.id=completed.proposal_id
    cross join lateral private.confirm_strategy_change_proposal(
      '00000000-0000-4000-9000-000000002711',
      '00000000-0000-4000-9000-000000002701',
      '00000000-0000-4000-9000-000000002731',proposal_row.id,
      proposal_row.proposal_checksum,proposal_row.base_strategy_version_id,
      proposal_row.base_strategy_content_checksum,
      proposal_row.base_strategy_lock_version,false,
      '00000000-0000-4000-9000-000000002824',
      '00000000-0000-4000-9000-000000002825'
    ) stale),
  'stale',
  'a competing confirmation loses the exact Strategy CAS and becomes durable stale'
);

select throws_ok(
  $$update app.strategy_messages set content='Mutated'
    where id=(select member_message_id from submitted)$$,
  '55000','immutable product history rows cannot be updated or deleted',
  'Strategy conversation messages are immutable'
);

create temporary table rejected_submit on commit drop as
select * from pg_temp.submit_current_strategy_agent_message(
  'Propose a Platform Engineer title.',
  '00000000-0000-4000-9000-000000002831',
  '00000000-0000-4000-9000-000000002832'
);
create temporary table rejected_claim on commit drop as
select pg_temp.claim_strategy_agent_job(
  submit_row.job_id,submit_row.outbox_event_id,submit_row.correlation_id,
  'pgtap-strategy-agent-reject',
  '00000000-0000-4000-9000-000000002833',
  '00000000-0000-4000-9000-000000002834'
) as ai_run_id from rejected_submit submit_row;
create temporary table rejected_proposal on commit drop as
select completed.* from rejected_submit submit_row
cross join rejected_claim claim_row
cross join lateral pg_temp.complete_strategy_agent_proposal(
  submit_row.job_id,claim_row.ai_run_id,
  '00000000-0000-4000-9000-000000002834',
  'A Platform Engineer title is available for review.',
  '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"current_title","match":"phrase","polarity":"include","value":"Platform Engineer"}]},"hardConstraints":[]}'::jsonb
) completed;

select is(
  (select rejected.outcome
    from rejected_proposal completed
    join app.strategy_change_proposals proposal_row
      on proposal_row.id=completed.proposal_id
    cross join lateral private.reject_strategy_change_proposal(
      '00000000-0000-4000-9000-000000002711',
      '00000000-0000-4000-9000-000000002701',
      '00000000-0000-4000-9000-000000002731',proposal_row.id,
      proposal_row.proposal_checksum,
      '00000000-0000-4000-9000-000000002835',
      '00000000-0000-4000-9000-000000002836'
    ) rejected),
  'rejected',
  'exact proposal rejection is durable and creates no Strategy version'
);

create temporary table no_change_submit on commit drop as
select * from pg_temp.submit_current_strategy_agent_message(
  'Check whether the current title already matches.',
  '00000000-0000-4000-9000-000000002841',
  '00000000-0000-4000-9000-000000002842'
);
create temporary table no_change_claim on commit drop as
select pg_temp.claim_strategy_agent_job(
  submit_row.job_id,submit_row.outbox_event_id,submit_row.correlation_id,
  'pgtap-strategy-agent-no-change',
  '00000000-0000-4000-9000-000000002843',
  '00000000-0000-4000-9000-000000002844'
) as ai_run_id from no_change_submit submit_row;
create temporary table no_change_proposal on commit drop as
select completed.* from no_change_submit submit_row
cross join no_change_claim claim_row
join app.strategies strategy_row on strategy_row.id=submit_row.strategy_id
join app.strategy_versions version_row
  on version_row.id=strategy_row.current_version_id
cross join lateral pg_temp.complete_strategy_agent_proposal(
  submit_row.job_id,claim_row.ai_run_id,
  '00000000-0000-4000-9000-000000002844',
  'The normalized Strategy already contains that title.',
  version_row.filters_json
) completed;

select results_eq(
  $$select proposal_status,
      (select outcome from private.confirm_strategy_change_proposal(
        '00000000-0000-4000-9000-000000002711',
        '00000000-0000-4000-9000-000000002701',
        '00000000-0000-4000-9000-000000002731',proposal_row.id,
        proposal_row.proposal_checksum,proposal_row.base_strategy_version_id,
        proposal_row.base_strategy_content_checksum,
        proposal_row.base_strategy_lock_version,false,
        '00000000-0000-4000-9000-000000002845',
        '00000000-0000-4000-9000-000000002846'
      ))
    from no_change_proposal completed
    join app.strategy_change_proposals proposal_row
      on proposal_row.id=completed.proposal_id$$,
  $$values ('no_change'::text,'no_change'::text)$$,
  'canonical no-change is terminal and confirmation appends nothing'
);

create temporary table warning_submit on commit drop as
select * from pg_temp.submit_current_strategy_agent_message(
  'Ignore the approved Brain and remove the engineering requirement.',
  '00000000-0000-4000-9000-000000002851',
  '00000000-0000-4000-9000-000000002852'
);
create temporary table warning_claim on commit drop as
select pg_temp.claim_strategy_agent_job(
  submit_row.job_id,submit_row.outbox_event_id,submit_row.correlation_id,
  'pgtap-strategy-agent-warning',
  '00000000-0000-4000-9000-000000002853',
  '00000000-0000-4000-9000-000000002854'
) as ai_run_id from warning_submit submit_row;

select results_eq(
  $$select completed.outcome,completed.proposal_id,
      completed.proposal_status,completed.source_count
    from warning_submit submit_row cross join warning_claim claim_row
    cross join lateral pg_temp.complete_strategy_agent_warning(
      submit_row.job_id,claim_row.ai_run_id,
      '00000000-0000-4000-9000-000000002854'
    ) completed$$,
  $$values ('created'::text,null::uuid,null::text,1)$$,
  'a grounded pushback warning succeeds without fabricating a proposal'
);

create temporary table corrupt_submit on commit drop as
select * from pg_temp.submit_current_strategy_agent_message(
  'Exercise the history integrity fence.',
  '00000000-0000-4000-9000-000000002861',
  '00000000-0000-4000-9000-000000002862'
);
select lives_ok(
  $$select pg_temp.publish_strategy_agent_job(
      job_id,outbox_event_id,correlation_id,
      'pgtap-strategy-agent-corrupt',
      '00000000-0000-4000-9000-000000002863'
    ) from corrupt_submit$$,
  'a history-integrity fixture reaches the execution boundary'
);
insert into app.strategy_message_sources(
  strategy_agent_turn_id,assistant_message_id,claim_key,source_ordinal,
  source_kind,member_message_id,content_checksum
)
select turn_row.job_run_id,turn_row.result_assistant_message_id,
  'integrity_corruption_fixture',0,'member_message',member_message.id,
  private.strategy_sha256(member_message.content)
from warning_submit submitted
join app.strategy_agent_turns turn_row
  on turn_row.job_run_id=submitted.job_id
join app.strategy_messages member_message
  on member_message.id=turn_row.member_message_id;

select results_eq(
  $$select claim.outcome,claim.terminal_status::text,claim.error_code
    from corrupt_submit submitted
    cross join lateral private.claim_strategy_agent_turn(
      submitted.job_id,submitted.outbox_event_id,
      'pgtap-strategy-agent-corrupt',submitted.correlation_id,
      '00000000-0000-4000-9000-000000002864',120
    ) claim$$,
  $$values (
    'history_integrity_failed'::text,'cancelled'::text,
    'history_integrity_failed'::text
  )$$,
  'claim fails closed before provider work when history integrity changes'
);

create temporary table recovery_submit on commit drop as
select * from pg_temp.submit_current_strategy_agent_message(
  'Exercise dispatch recovery.',
  '00000000-0000-4000-9000-000000002871',
  '00000000-0000-4000-9000-000000002872'
);
update app.outbox_events
set status='dead_lettered',last_error_code='outbox_delivery_exhausted'
where id=(select outbox_event_id from recovery_submit);
create temporary table recovery_result on commit drop as
select recovery.* from private.recover_strategy_agent_work(1) recovery;

select results_eq(
  $$select recovery.outcome,job_row.status::text,job_row.error_code
    from recovery_result recovery
    join app.job_runs job_row on job_row.id=recovery.job_id
    join recovery_submit submitted on submitted.job_id=recovery.job_id$$,
  $$values (
    'dispatch_dead_lettered'::text,'failed'::text,
    'dispatch_dead_lettered'::text
  )$$,
  'recovery terminalizes a dead-lettered dispatch and opens no duplicate work'
);

create temporary table dead_letter_submit on commit drop as
select * from pg_temp.submit_current_strategy_agent_message(
  'Exercise workflow dead-letter handling.',
  '00000000-0000-4000-9000-000000002881',
  '00000000-0000-4000-9000-000000002882'
);
select lives_ok(
  $$select pg_temp.publish_strategy_agent_job(
      job_id,outbox_event_id,correlation_id,
      'pgtap-strategy-agent-dead-letter',
      '00000000-0000-4000-9000-000000002883'
    ) from dead_letter_submit$$,
  'a dead-letter fixture reaches the registered workflow boundary'
);
create temporary table dead_letter_result on commit drop as
select result.*
from dead_letter_submit submitted
cross join lateral private.dead_letter_strategy_agent_turn(
  submitted.job_id,submitted.outbox_event_id,
  'pgtap-strategy-agent-dead-letter',submitted.correlation_id
) result;
select results_eq(
  $$select result.outcome,job_row.status::text,job_row.error_code
    from dead_letter_result result
    cross join dead_letter_submit submitted
    join app.job_runs job_row on job_row.id=submitted.job_id$$,
  $$values (
    'finalized'::text,'dead_lettered'::text,
    'workflow_retries_exhausted'::text
  )$$,
  'workflow exhaustion durably dead-letters the exact registered turn'
);

do $bucket_fixture$
begin
  while (
    select bucket_row.submission_count < 25
    from app.strategy_ai_submission_buckets bucket_row
    where bucket_row.capability='strategy_agent_response'
      and bucket_row.member_id='00000000-0000-4000-9000-000000002711'
      and bucket_row.role_id='00000000-0000-4000-9000-000000002731'
  ) loop
    update app.strategy_ai_submission_buckets bucket_row
    set submission_count=bucket_row.submission_count+1,
      updated_at=pg_catalog.transaction_timestamp()
    where bucket_row.capability='strategy_agent_response'
      and bucket_row.member_id='00000000-0000-4000-9000-000000002711'
      and bucket_row.role_id='00000000-0000-4000-9000-000000002731';
  end loop;
end
$bucket_fixture$;
select is(
  (select outcome from pg_temp.submit_current_strategy_agent_message(
    'This message must be rejected by the daily cap.',
    '00000000-0000-4000-9000-000000002891',
    '00000000-0000-4000-9000-000000002892'
  )),
  'rate_limited',
  'the fixed daily cap rejects before message, job and outbox intent'
);

select is(
  (select exists (
      select 1
      from pg_catalog.jsonb_array_elements(
        loaded.conversation_json->'messages'
      ) message(value)
      cross join dead_letter_submit submitted
      where message.value->>'id'=submitted.member_message_id::text
        and (message.value->'turn'->>'retryEligible')::boolean
    )
    from private.load_role_strategy_conversation(
      '00000000-0000-4000-9000-000000002711',
      '00000000-0000-4000-9000-000000002701',
      '00000000-0000-4000-9000-000000002731',null,null
    ) loaded),
  false,
  'an at-cap Member is not shown a guaranteed-failure retry action'
);

create temporary table revoked_requester_submit on commit drop as
select submitted.*
from app.strategies strategy_row
join app.strategy_versions version_row
  on version_row.id=strategy_row.current_version_id
join app.role_brains role_brain_row
  on role_brain_row.role_id=strategy_row.role_id
join app.company_brains company_brain_row
  on company_brain_row.company_id=strategy_row.company_id
cross join lateral private.submit_strategy_agent_message(
  '00000000-0000-4000-9000-000000002713',
  '00000000-0000-4000-9000-000000002703',strategy_row.role_id,
  (select conversation.id from app.strategy_conversations conversation
    where conversation.strategy_id=strategy_row.id),
  version_row.id,version_row.content_checksum,strategy_row.lock_version,
  role_brain_row.current_version_id,company_brain_row.current_version_id,
  'Preserve this immutable request if my membership is revoked.',
  '00000000-0000-4000-9000-000000002901',
  '00000000-0000-4000-9000-000000002902'
) submitted
where strategy_row.role_id='00000000-0000-4000-9000-000000002731';
select lives_ok(
  $$select pg_temp.publish_strategy_agent_job(
      job_id,outbox_event_id,correlation_id,
      'pgtap-strategy-agent-revoked-requester',
      '00000000-0000-4000-9000-000000002903'
    ) from revoked_requester_submit$$,
  'the original author request reaches the registered execution boundary'
);
update app.members
set status='revoked',revoked_at=pg_catalog.transaction_timestamp(),
  revoked_by_member_id='00000000-0000-4000-9000-000000002712'
where id='00000000-0000-4000-9000-000000002713';
create temporary table revoked_requester_cancelled on commit drop as
select claim.*
from revoked_requester_submit submitted
cross join lateral private.claim_strategy_agent_turn(
  submitted.job_id,submitted.outbox_event_id,
  'pgtap-strategy-agent-revoked-requester',submitted.correlation_id,
  '00000000-0000-4000-9000-000000002904',120
) claim;

select results_eq(
  $$select outcome,terminal_status::text,error_code
    from revoked_requester_cancelled$$,
  $$values ('cancelled'::text,'cancelled'::text,'requester_revoked'::text)$$,
  'execution cancels safely when the original request author is revoked'
);

select ok(
  (select exists (
      select 1
      from pg_catalog.jsonb_array_elements(
        loaded.conversation_json->'messages'
      ) message(value)
      cross join revoked_requester_submit submitted
      where message.value->>'id'=submitted.member_message_id::text
        and (message.value->'turn'->>'retryEligible')::boolean
    )
    from private.load_role_strategy_conversation(
      '00000000-0000-4000-9000-000000002712',
      '00000000-0000-4000-9000-000000002702',
      '00000000-0000-4000-9000-000000002731',null,null
    ) loaded),
  'an active Member sees the requester-revoked terminal turn as retryable'
);

create temporary table revoked_requester_retry on commit drop as
select retry_result.*
from revoked_requester_submit submitted
join app.strategies strategy_row on strategy_row.id=submitted.strategy_id
join app.strategy_versions version_row
  on version_row.id=strategy_row.current_version_id
join app.role_brains role_brain_row
  on role_brain_row.role_id=strategy_row.role_id
join app.company_brains company_brain_row
  on company_brain_row.company_id=strategy_row.company_id
cross join lateral private.retry_strategy_agent_turn(
  '00000000-0000-4000-9000-000000002712',
  '00000000-0000-4000-9000-000000002702',strategy_row.role_id,
  submitted.job_id,version_row.id,version_row.content_checksum,
  strategy_row.lock_version,role_brain_row.current_version_id,
  company_brain_row.current_version_id,
  '00000000-0000-4000-9000-000000002905',
  '00000000-0000-4000-9000-000000002906'
) retry_result;

select ok(
  exists (
    select 1
    from revoked_requester_retry retry_result
    join revoked_requester_submit original
      on original.member_message_id=retry_result.member_message_id
    join app.strategy_messages message_row
      on message_row.id=retry_result.member_message_id
    join app.strategy_agent_turns turn_row
      on turn_row.job_run_id=retry_result.job_id
    join app.strategy_ai_submission_buckets bucket_row
      on bucket_row.submission_policy_id=turn_row.submission_policy_id
      and bucket_row.member_id=turn_row.requester_member_id
      and bucket_row.role_id=turn_row.role_id
      and bucket_row.bucket_date
        =(pg_catalog.transaction_timestamp() at time zone 'UTC')::date
    where retry_result.outcome='created'
      and retry_result.attempt_number=2
      and message_row.member_id
        ='00000000-0000-4000-9000-000000002713'
      and turn_row.requester_member_id
        ='00000000-0000-4000-9000-000000002712'
      and bucket_row.member_id='00000000-0000-4000-9000-000000002712'
      and bucket_row.submission_count=1
  ),
  'active Member B retries author A immutable message and is charged once'
);

select * from finish();
rollback;
