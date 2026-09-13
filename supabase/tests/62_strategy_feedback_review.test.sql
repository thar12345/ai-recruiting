-- A5-13 bounded feedback review, exact acceptance, and repeat-run gate.
-- Synthetic feedback and model output only; no provider or network call.
begin;

select no_plan();

grant provena_web,provena_worker to postgres with inherit false,set true;

create function pg_temp.a513_id(n integer)
returns uuid language sql immutable as $function$
  select ('a5130000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

insert into auth.users(id) values(pg_temp.a513_id(1));
set local role provena_migrator;

select ok(exists(
  select 1 from app.schema_revisions
  where revision='20260909160000'
    and minimum_runtime_revision='20260908022000'
),'A5-13 advances the runtime projection while preserving the database floor');

select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.request_strategy_feedback_review(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,uuid,uuid)',
    'EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_web',
    'private.accept_strategy_feedback_review(uuid,uuid,uuid,uuid,uuid,uuid,text,bigint,text,text,boolean,uuid,uuid)',
    'EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'provena_worker',
    'private.accept_strategy_feedback_review(uuid,uuid,uuid,uuid,uuid,uuid,text,bigint,text,text,boolean,uuid,uuid)',
    'EXECUTE'
  ),'review request and acceptance are web-only');

select ok(
  pg_catalog.has_function_privilege(
    'provena_worker',
    'private.claim_strategy_feedback_review(uuid,uuid,text,uuid,integer,uuid)',
    'EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_worker',
    'private.settle_strategy_feedback_review(uuid,integer,uuid,jsonb,text,integer,integer,bigint,uuid)',
    'EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'provena_web',
    'private.settle_strategy_feedback_review(uuid,integer,uuid,jsonb,text,integer,integer,bigint,uuid)',
    'EXECUTE'
  ),'private feedback text reload and settlement remain worker-only');

select ok(not exists(
  select 1 from pg_catalog.unnest(array[
    'public','anon','authenticated','service_role','authenticator',
    'supabase_auth_admin','provena_web','provena_worker'
  ]) caller(role_name)
  where pg_catalog.has_table_privilege(
    caller.role_name,'app.strategy_feedback_review_inputs','SELECT,INSERT,UPDATE,DELETE'
  )
),'runtime and platform roles have no direct feedback-input access');

reset role;
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.a513_id(10),pg_temp.a513_id(1),
  'a513@example.test','A5-13 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.a513_id(20),'A5-13 Company','a513-company','UTC',pg_temp.a513_id(10));
insert into app.roles(
  id,company_id,title,status,time_zone,created_by_member_id,activated_at
) values(
  pg_temp.a513_id(30),pg_temp.a513_id(20),'A5-13 Role','active','UTC',
  pg_temp.a513_id(10),now()
);

insert into app.role_brain_versions(
  id,role_brain_id,version_number,source,schema_version,content_checksum,
  section_coverage_json,created_by_member_id
) values(
  pg_temp.a513_id(41),pg_temp.a513_id(40),1,'human_edit',1,repeat('b',64),
  '{}'::jsonb,pg_temp.a513_id(10)
);
insert into app.company_brain_versions(
  id,company_brain_id,version_number,source,schema_version,content_checksum,
  section_coverage_json,created_by_member_id
) values(
  pg_temp.a513_id(43),pg_temp.a513_id(42),1,'human_edit',2,repeat('c',64),
  '{
    "what_they_do":{"coverage":"supported","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"Synthetic product fact."},
    "stage_and_funding":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "competitor":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "talent_source":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "selling_point":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."}
  }'::jsonb,pg_temp.a513_id(10)
);
insert into app.role_brain_items(
  id,role_brain_version_id,stable_key,section,display_text,ordinal,
  origin_kind,created_by_member_id,evidence_exemption_reason
) values(
  pg_temp.a513_id(44),pg_temp.a513_id(41),'must_have:platform','must_have',
  'Platform leadership is required.',0,'human_authored',pg_temp.a513_id(10),
  'Synthetic feedback-review grounding fact.'
);
insert into app.company_brain_items(
  id,company_brain_version_id,section,display_text,ordinal,stable_key,
  origin_kind,created_by_member_id
) values(
  pg_temp.a513_id(45),pg_temp.a513_id(43),'what_they_do',
  'Builds developer infrastructure.',0,'what_they_do:developer_infrastructure',
  'human_authored',pg_temp.a513_id(10)
);
insert into app.role_brains(id,role_id,current_version_id,latest_approved_version_id)
values(pg_temp.a513_id(40),pg_temp.a513_id(30),pg_temp.a513_id(41),pg_temp.a513_id(41));
insert into app.company_brains(id,company_id,current_version_id)
values(pg_temp.a513_id(42),pg_temp.a513_id(20),pg_temp.a513_id(43));

insert into app.strategy_versions(
  id,strategy_id,version_number,source,role_brain_version_id,
  company_brain_version_id,filters_json,filters_display_text,
  criteria_display_text,change_reason,created_by_member_id,schema_version,
  filters_schema_version,criteria_schema_version,mapping_contract_id,
  role_id,company_id,role_brain_id,company_brain_id,content_checksum,
  grounding_checksum,creation_channel,initiated_by_member_id
) values(
  pg_temp.a513_id(51),pg_temp.a513_id(50),1,'human_edit',
  pg_temp.a513_id(41),pg_temp.a513_id(43),
  '{"schemaVersion":3,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"headline","match":"phrase","polarity":"include","value":"VP Engineering"}]},"hardConstraints":[]}'::jsonb,
  'Headline includes VP Engineering','Platform leadership',
  'A5-13 reviewed base',pg_temp.a513_id(10),2,3,1,
  'crust-person-search-2025-11-01.strategy-filters-v3',
  pg_temp.a513_id(30),pg_temp.a513_id(20),pg_temp.a513_id(40),pg_temp.a513_id(42),
  private.strategy_content_checksum(
    '{"schemaVersion":3,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"headline","match":"phrase","polarity":"include","value":"VP Engineering"}]},"hardConstraints":[]}'::jsonb,
    '{"schemaVersion":1,"items":[{"id":"platform","label":"Platform leadership","description":"Has led developer platform work.","effect":"positive","weightLabel":"high","magnitude":3,"ordinal":0,"hardConstraintFilterIds":[]}]}'::jsonb
  ),repeat('d',64),'direct_edit',pg_temp.a513_id(10)
);
insert into app.strategy_criteria(
  id,strategy_version_id,criterion_key,label,description,effect,
  weight_label,weight,ordinal,hard_constraint_filter_ids
) values(
  pg_temp.a513_id(52),pg_temp.a513_id(51),'platform','Platform leadership',
  'Has led developer platform work.','positive','high',3,0,array[]::text[]
);
insert into app.strategy_content_sources(
  strategy_version_id,block_kind,item_key,source_ordinal,source_kind,member_message_id,content_checksum
) values
  (pg_temp.a513_id(51),'filter','title',0,'human_reason',null,repeat('e',64)),
  (pg_temp.a513_id(51),'criterion','platform',0,'member_message',pg_temp.a513_id(54),private.strategy_sha256('Preserve platform leadership in the rubric.'));
insert into app.strategies(
  id,role_id,current_version_id,latest_approved_version_id,lock_version,company_id
) values(
  pg_temp.a513_id(50),pg_temp.a513_id(30),pg_temp.a513_id(51),
  pg_temp.a513_id(51),0,pg_temp.a513_id(20)
);
insert into app.strategy_conversations(id,strategy_id,role_id,company_id,created_by_member_id)
values(pg_temp.a513_id(53),pg_temp.a513_id(50),pg_temp.a513_id(30),pg_temp.a513_id(20),pg_temp.a513_id(10));
insert into app.strategy_messages(
  id,conversation_id,strategy_id,role_id,company_id,sequence_number,
  message_schema_version,message_role,content,member_id
) values(pg_temp.a513_id(54),pg_temp.a513_id(53),pg_temp.a513_id(50),pg_temp.a513_id(30),
  pg_temp.a513_id(20),1,1,'member','Preserve platform leadership in the rubric.',pg_temp.a513_id(10));

insert into app.sourcing_runs(
  id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,returned_count,
  net_new_count,qualified_count,requested_by_member_id,started_at,completed_at,
  completion_revision
) values(
  pg_temp.a513_id(60),pg_temp.a513_id(30),1,'crust_search',pg_temp.a513_id(51),
  pg_temp.a513_id(41),pg_temp.a513_id(43),100,'completed',30,19,19,
  pg_temp.a513_id(10),now()-interval '2 minutes',now()-interval '1 minute',1
);

reset role;
reset session_replication_role;
set local role provena_migrator;

insert into app.sourcing_run_completion_revisions(
  id,sourcing_run_id,role_id,completion_revision,run_generation,terminal_status,
  returned_count,result_count,quarantined_count,net_new_count,eligible_count,
  newly_surfaced_count,excluded_duplicate_count,excluded_identity_conflict_count,
  excluded_recent_contact_count,excluded_suppressed_count,
  historically_qualified_count,scoring_pending_count,scoring_processing_count,
  scoring_succeeded_count,scoring_failed_count,scoring_dead_lettered_count,
  scoring_cancelled_count,tier_1_count,tier_2_count,tier_3_count,
  limited_evidence_count,manual_review_count,median_evidence_coverage,
  counts_checksum,expansion_trigger_status,expansion_unavailable_reason,completed_at
) values(
  pg_temp.a513_id(70),pg_temp.a513_id(60),pg_temp.a513_id(30),1,1,'completed',
  30,19,0,19,19,19,2,1,3,5,19,0,0,19,0,0,0,9,10,0,0,0,0.8,
  repeat('1',64),'not_eligible','qualified_threshold_met',now()-interval '30 seconds'
);

-- Arrange terminal variants inside savepoints, but emit TAP after rollback so
-- pgTAP's transaction-local result count and the reported plan remain aligned.
create function pg_temp.a513_try_repeat(p_review_id uuid)
returns boolean language plpgsql as $function$
begin
  insert into app.sourcing_runs(id,role_id,run_number,source,strategy_version_id,
    strategy_feedback_review_id,role_brain_version_id,company_brain_version_id,
    requested_batch_size,status,requested_by_member_id)
  values(pg_temp.a513_id(806),pg_temp.a513_id(30),2,'crust_search',
    pg_temp.a513_id(51),p_review_id,pg_temp.a513_id(41),pg_temp.a513_id(43),
    100,'queued',pg_temp.a513_id(10));
  return true;
exception when others then return false;
end
$function$;
savepoint terminal_cancelled;
reset role;
set local session_replication_role=replica;
set local role provena_migrator;
update app.sourcing_runs set status='cancelled' where id=pg_temp.a513_id(60);
update app.sourcing_run_completion_revisions set terminal_status='cancelled'
where id=pg_temp.a513_id(70);
reset role;
reset session_replication_role;
set local role provena_web;
select (private.load_strategy_feedback_review_workspace(
  pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30)
)#>>'{workspace,reason}')='ready' as terminal_check_1 \gset
select (private.request_strategy_feedback_review(
  pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30),
  pg_temp.a513_id(60),pg_temp.a513_id(70),repeat('9',64),pg_temp.a513_id(51),0,
  pg_temp.a513_id(800),pg_temp.a513_id(801)
)->>'outcome')='not_eligible' as terminal_check_2 \gset
select private.request_strategy_feedback_review(
  pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30),
  pg_temp.a513_id(60),pg_temp.a513_id(70),repeat('1',64),pg_temp.a513_id(51),0,
  pg_temp.a513_id(802),pg_temp.a513_id(803)
) as terminal_review \gset
select (:'terminal_review'::jsonb->>'outcome')='no_change' as terminal_check_3 \gset
reset role;
set local role provena_migrator;
select private.strategy_feedback_review_basis_is_current(
  (:'terminal_review'::jsonb->>'reviewId')::uuid) as terminal_check_4 \gset
select (private.sourcing_feedback_readiness(pg_temp.a513_id(30),pg_temp.a513_id(51))
  ->>'outcome')='required' as terminal_check_5 \gset
reset role;
set local role provena_web;
select (private.accept_strategy_feedback_review(
  pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30),
  (:'terminal_review'::jsonb->>'reviewId')::uuid,
  pg_temp.a513_id(51),pg_temp.a513_id(70),repeat('1',64),0,
  :'terminal_review'::jsonb->>'proposalChecksum',
  'Keep the reviewed Strategy after this terminal run.',false,
  pg_temp.a513_id(804),pg_temp.a513_id(805)
)->>'outcome')='accepted' as terminal_check_6 \gset
reset role;
set local role provena_migrator;
select (private.sourcing_feedback_readiness(pg_temp.a513_id(30),pg_temp.a513_id(51))
  ->>'outcome')='accepted' as terminal_check_7 \gset
select pg_temp.a513_try_repeat((:'terminal_review'::jsonb->>'reviewId')::uuid)
  as terminal_check_8 \gset
rollback to savepoint terminal_cancelled;
select ok(:'terminal_check_1'::boolean,'cancelled history is reviewable');
select ok(:'terminal_check_2'::boolean,'cancelled history still requires exact counts');
select ok(:'terminal_check_3'::boolean,'cancelled history can request explicit no-change review');
select ok(:'terminal_check_4'::boolean,'cancelled review pins a current terminal basis');
select ok(:'terminal_check_5'::boolean,'cancelled history does not bypass Member acceptance');
select ok(:'terminal_check_6'::boolean,'cancelled review accepts the exact immutable basis');
select ok(:'terminal_check_7'::boolean,'cancelled accepted review unlocks repeat readiness');
select ok(:'terminal_check_8'::boolean,'a new Run accepts the exact review after cancelled history');

savepoint terminal_failed;
reset role;
set local session_replication_role=replica;
set local role provena_migrator;
update app.sourcing_runs set status='failed' where id=pg_temp.a513_id(60);
update app.sourcing_run_completion_revisions set terminal_status='failed'
where id=pg_temp.a513_id(70);
reset role;
reset session_replication_role;
set local role provena_web;
select (private.load_strategy_feedback_review_workspace(
  pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30)
)#>>'{workspace,reason}')='ready' as terminal_check_1 \gset
select (private.request_strategy_feedback_review(
  pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30),
  pg_temp.a513_id(60),pg_temp.a513_id(70),repeat('9',64),pg_temp.a513_id(51),0,
  pg_temp.a513_id(800),pg_temp.a513_id(801)
)->>'outcome')='not_eligible' as terminal_check_2 \gset
select private.request_strategy_feedback_review(
  pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30),
  pg_temp.a513_id(60),pg_temp.a513_id(70),repeat('1',64),pg_temp.a513_id(51),0,
  pg_temp.a513_id(802),pg_temp.a513_id(803)
) as terminal_review \gset
select (:'terminal_review'::jsonb->>'outcome')='no_change' as terminal_check_3 \gset
reset role;
set local role provena_migrator;
select private.strategy_feedback_review_basis_is_current(
  (:'terminal_review'::jsonb->>'reviewId')::uuid) as terminal_check_4 \gset
select (private.sourcing_feedback_readiness(pg_temp.a513_id(30),pg_temp.a513_id(51))
  ->>'outcome')='required' as terminal_check_5 \gset
reset role;
set local role provena_web;
select (private.accept_strategy_feedback_review(
  pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30),
  (:'terminal_review'::jsonb->>'reviewId')::uuid,
  pg_temp.a513_id(51),pg_temp.a513_id(70),repeat('1',64),0,
  :'terminal_review'::jsonb->>'proposalChecksum',
  'Keep the reviewed Strategy after this terminal run.',false,
  pg_temp.a513_id(804),pg_temp.a513_id(805)
)->>'outcome')='accepted' as terminal_check_6 \gset
reset role;
set local role provena_migrator;
select (private.sourcing_feedback_readiness(pg_temp.a513_id(30),pg_temp.a513_id(51))
  ->>'outcome')='accepted' as terminal_check_7 \gset
select pg_temp.a513_try_repeat((:'terminal_review'::jsonb->>'reviewId')::uuid)
  as terminal_check_8 \gset
rollback to savepoint terminal_failed;
select ok(:'terminal_check_1'::boolean,'failed history is reviewable');
select ok(:'terminal_check_2'::boolean,'failed history still requires exact counts');
select ok(:'terminal_check_3'::boolean,'failed history can request explicit no-change review');
select ok(:'terminal_check_4'::boolean,'failed review pins a current terminal basis');
select ok(:'terminal_check_5'::boolean,'failed history does not bypass Member acceptance');
select ok(:'terminal_check_6'::boolean,'failed review accepts the exact immutable basis');
select ok(:'terminal_check_7'::boolean,'failed accepted review unlocks repeat readiness');
select ok(:'terminal_check_8'::boolean,'a new Run accepts the exact review after failed history');

-- Zero eligible feedback is a durable explicit no-change without AI work.
-- The current approved basis may be newer than the immutable preceding Run.
savepoint refreshed_brain;
reset role;
set local session_replication_role=replica;
set local role provena_migrator;
insert into app.role_brain_versions(
  id,role_brain_id,version_number,source,schema_version,content_checksum,
  section_coverage_json,created_by_member_id
) values(pg_temp.a513_id(47),pg_temp.a513_id(40),2,'human_edit',1,
  repeat('7',64),'{}'::jsonb,pg_temp.a513_id(10));
update app.sourcing_runs set role_brain_version_id=pg_temp.a513_id(47)
where id=pg_temp.a513_id(60);
reset role;
reset session_replication_role;
set local role provena_web;
select is((private.request_strategy_feedback_review(
  pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30),
  pg_temp.a513_id(60),pg_temp.a513_id(70),repeat('1',64),
  pg_temp.a513_id(51),0,pg_temp.a513_id(91),pg_temp.a513_id(92)
))->>'outcome','no_change','a reviewed current Brain basis need not equal the previous Run basis');
rollback to savepoint refreshed_brain;
reset role;
set local role provena_web;
select private.request_strategy_feedback_review(
  pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30),
  pg_temp.a513_id(60),pg_temp.a513_id(70),repeat('1',64),
  pg_temp.a513_id(51),0,pg_temp.a513_id(100),pg_temp.a513_id(101)
) as empty_result \gset
select is((:'empty_result'::jsonb)->>'outcome','no_change',
  'zero eligible feedback persists a review that still needs explicit acceptance');
select is(
  private.load_strategy_feedback_review_workspace(
    pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30)
  )#>>'{workspace,reviews,0,countsChecksum}',
  repeat('1',64),
  'the protected workspace returns the exact completion checksum required by web commands'
);
reset role;
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.ai_runs
  where capability='strategy_feedback_review'),0,
  'an empty feedback review spends no AI call');
select is((select pg_catalog.count(*)::integer from app.outbox_events
  where event_type='provena/strategy-feedback-review.generate.requested.v1'),0,
  'an empty feedback review publishes no worker event');
select proposal_checksum from app.strategy_feedback_reviews
where id=((:'empty_result'::jsonb)->>'reviewId')::uuid \gset
reset role;
set local role provena_web;
select is((private.reject_strategy_feedback_review(
  pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30),
  ((:'empty_result'::jsonb)->>'reviewId')::uuid,:'proposal_checksum',
  'Collect the new feedback before another review.',pg_temp.a513_id(102),
  pg_temp.a513_id(103)
))->>'outcome','rejected',
  'rejecting the explicit no-change leaves room for one bounded retry');

savepoint free_reviews;
do $block$
declare response jsonb; review_checksum text;
begin
  for ordinal in 1..3 loop
    response:=private.request_strategy_feedback_review(
      pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30),
      pg_temp.a513_id(60),pg_temp.a513_id(70),repeat('1',64),pg_temp.a513_id(51),0,
      pg_temp.a513_id(5000+ordinal),pg_temp.a513_id(5100+ordinal));
    if response->>'outcome'<>'no_change' then raise exception 'free_review_refused'; end if;
    perform private.reject_strategy_feedback_review(
      pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30),
      (response->>'reviewId')::uuid,response->>'proposalChecksum',
      'No paid review has been requested.',pg_temp.a513_id(5200+ordinal),pg_temp.a513_id(5300+ordinal));
  end loop;
end
$block$;
reset role;
set local role provena_migrator;
select is((select count(*)::integer from app.ai_runs where capability='strategy_feedback_review'),0,
  'repeated free no-change decisions do not exhaust or consume paid attempts');
rollback to savepoint free_reviews;

-- Fifty-two tied eligible rows prove the stable recorded-at/id cutoff. A
-- manual note is deliberately unsupported and never enters the corpus.
reset role;
set local role provena_migrator;
insert into app.feedback_events(
  id,company_id,role_id,kind,reason_text,actor_kind,actor_member_id,
  occurred_at,recorded_at,source_type,source_id
) select pg_temp.a513_id(2000+n),pg_temp.a513_id(20),pg_temp.a513_id(30),
  'cpl_rejection','Synthetic reviewed feedback '||n,'member',pg_temp.a513_id(10),
  now()-interval '1 minute',now()-interval '1 minute','candidate_review',
  pg_temp.a513_id(3000+n)
from pg_catalog.generate_series(1,52) series(n);
insert into app.feedback_events(
  id,company_id,role_id,kind,reason_text,actor_kind,actor_member_id,
  occurred_at,recorded_at,source_type,source_id
) values(
  pg_temp.a513_id(2100),pg_temp.a513_id(20),pg_temp.a513_id(30),
  'manual_note','Do not treat raw notes as review evidence.','member',
  pg_temp.a513_id(10),now()-interval '1 minute',now()-interval '1 minute',
  'manual_note',pg_temp.a513_id(3100)
);
update app.ai_prompt_versions set activated_at=now()
where id='a5130000-0000-4000-8000-000000000003';

reset role;
set local role provena_web;
select private.request_strategy_feedback_review(
  pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30),
  pg_temp.a513_id(60),pg_temp.a513_id(70),repeat('1',64),
  pg_temp.a513_id(51),0,pg_temp.a513_id(110),pg_temp.a513_id(111)
) as queued_result \gset
select is((:'queued_result'::jsonb)->>'outcome','queued',
  'the first paid attempt queues its dedicated agent after free review');
select is(((:'queued_result'::jsonb)->>'inputCount')::integer,50,
  'the review persists no more than fifty exact input identifiers');
reset role;
set local role provena_migrator;
select results_eq(
  pg_catalog.format(
    'select feedback_event_id from app.strategy_feedback_review_inputs where strategy_feedback_review_id=%L::uuid order by ordinal limit 3',
    ((:'queued_result'::jsonb)->>'reviewId')
  ),
  $$values
    (pg_temp.a513_id(2052)),
    (pg_temp.a513_id(2051)),
    (pg_temp.a513_id(2050))$$,
  'cutoff ties use descending immutable Feedback Event id as the exact tie-break'
);
select ok(not exists(
  select 1 from app.strategy_feedback_review_inputs input_row
  where input_row.strategy_feedback_review_id=((:'queued_result'::jsonb)->>'reviewId')::uuid
    and input_row.feedback_event_id in(
      pg_temp.a513_id(2001),pg_temp.a513_id(2002),pg_temp.a513_id(2100)
    )
),'the oldest tied eligible rows and unsupported manual note are excluded');

select (:'queued_result'::jsonb)->>'reviewId' as review_id,
  (:'queued_result'::jsonb)->>'outboxEventId' as outbox_id \gset

reset role;
set local role provena_worker;
savepoint pro_195_short_lease;
select is(private.claim_strategy_feedback_review(
  :'review_id'::uuid,:'outbox_id'::uuid,'a5-13-synthetic-workflow',
  pg_temp.a513_id(120),89,pg_temp.a513_id(111)
)->>'outcome','already_terminal',
  'a lease that cannot outlive the pinned 30-second deadline plus a minute fails closed');
reset role;
set local role provena_migrator;
select ok((select review.status='failed'
    and review.error_code='configuration_unavailable'
    and run_row.error_code='configuration_unavailable'
    and not run_row.input_manifest_json ? 'a5Invocation'
  from app.strategy_feedback_reviews review
  join app.ai_runs run_row on run_row.id=review.ai_run_id
  where review.id=:'review_id'::uuid),
  'the short-lease refusal settles before the paid-call reservation records a dispatch');
rollback to savepoint pro_195_short_lease;
select private.claim_strategy_feedback_review(
  :'review_id'::uuid,:'outbox_id'::uuid,'a5-13-synthetic-workflow',
  pg_temp.a513_id(120),120,pg_temp.a513_id(111)
) as claim_result \gset
select is((:'claim_result'::jsonb)->>'outcome','claimed',
  'the worker reloads the exact private corpus inside its claimed operation');
select is((:'claim_result'::jsonb)#>>'{metadata,maximumOutputTokens}','4000',
  'a claim under the v1 purpose policy carries its pinned output cap');
select is((:'claim_result'::jsonb)#>>'{metadata,timeoutMilliseconds}','30000',
  'a claim under the v1 purpose policy carries its reviewed 30-second deadline');
select is(pg_catalog.jsonb_array_length((:'claim_result'::jsonb)#>'{input,feedbackInputs}'),50,
  'only the persisted bounded corpus reaches the sensitive worker step');
select private.settle_strategy_feedback_review(
  :'review_id'::uuid,1,pg_temp.a513_id(120),
  pg_catalog.jsonb_build_object(
    'schemaVersion',1,
    'afterState',pg_catalog.jsonb_build_object(
      'filters','{"schemaVersion":3,"root":{"id":"root","kind":"all","children":[{"id":"title","kind":"text","field":"headline","match":"phrase","polarity":"include","value":"Engineering leader"}]},"hardConstraints":[{"id":"hard_intern","kind":"text","field":"current_title","match":"phrase","polarity":"exclude","value":"Intern"}]}'::jsonb,
      'criteria','{"schemaVersion":1,"items":[{"id":"platform","label":"Platform leadership","description":"Has led developer platform work.","effect":"positive","weightLabel":"high","magnitude":3,"ordinal":0,"hardConstraintFilterIds":[]},{"id":"exclude_intern","label":"Exclude interns","description":"Exclude internship-level titles from this search.","effect":"hard_exclude","weightLabel":null,"magnitude":null,"ordinal":1,"hardConstraintFilterIds":["hard_intern"]}]}'::jsonb
    ),
    'changedBlocks',pg_catalog.jsonb_build_array('filters','criteria'),
    'reason','Broaden the reviewed equivalent title route.',
    'sourceFeedbackEventIds',pg_catalog.jsonb_build_array(pg_temp.a513_id(2052)),
    'warnings',pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'code','firm_constraint_changed',
      'message','This proposal adds a firm Intern exclusion.',
      'requiresAcknowledgement',true
    ))
  ),null,100,50,7,pg_temp.a513_id(111)
) as settle_result \gset
select is((:'settle_result'::jsonb)->>'outcome','proposed',
  'a grounded complete after-state becomes a readable pending proposal');

reset role;
set local role provena_migrator;
select proposal_checksum from app.strategy_feedback_reviews
where id=:'review_id'::uuid \gset
reset role;
set local role provena_web;
select matches((select review.value#>>'{diffLines,0,before}' from pg_catalog.jsonb_array_elements(private.load_strategy_feedback_review_workspace(
  pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30)
)#>'{workspace,reviews}') review(value) where review.value->>'reviewId'=:'review_id'), '^Targeting: ',
  'the diff renders reviewed filter language instead of canonical JSON');
select is((private.accept_strategy_feedback_review(
  pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30),:'review_id'::uuid,
  pg_temp.a513_id(51),pg_temp.a513_id(70),repeat('1',64),0,
  :'proposal_checksum','Apply the exact grounded feedback proposal.',false,
  pg_temp.a513_id(129),pg_temp.a513_id(131)
))->>'outcome','conflict',
  'a firm-constraint change cannot be accepted without explicit acknowledgement');
select private.accept_strategy_feedback_review(
  pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30),:'review_id'::uuid,
  pg_temp.a513_id(51),pg_temp.a513_id(70),repeat('1',64),0,
  :'proposal_checksum','Apply the exact grounded feedback proposal.',true,
  pg_temp.a513_id(130),pg_temp.a513_id(131)
) as accept_result \gset
select is((:'accept_result'::jsonb)->>'outcome','accepted',
  'Member acceptance appends one unapproved feedback-confirmed Strategy');

reset role;
set constraints all immediate;
set local role provena_migrator;
select ok((select status='accepted' and basis_invalidated_at is null
  and generated_feedback_event_id is not null
  from app.strategy_feedback_reviews where id=:'review_id'::uuid),
  'the review causally records and exempts only its own generated Feedback Event');
select is((select pg_catalog.count(*)::integer from app.feedback_events
  where source_type='strategy_feedback_confirmation' and source_id=:'review_id'::uuid),1,
  'acceptance appends exactly one schema-v2 Strategy Feedback Event');
select (:'accept_result'::jsonb)->>'strategyVersionId' as result_version_id \gset
select ok(exists(select 1 from app.strategy_content_sources
  where strategy_version_id=:'result_version_id'::uuid and item_key='platform'
    and source_kind='member_message' and member_message_id=pg_temp.a513_id(54)),
  'unchanged A4 member-message lineage survives feedback confirmation');
select content_checksum from app.strategy_versions
where id=:'result_version_id'::uuid \gset
reset role;
set constraints all deferred;
set local role provena_web;
select is((select outcome from private.approve_strategy(
  pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30),
  :'result_version_id'::uuid,:'content_checksum',1,
  pg_temp.a513_id(132),pg_temp.a513_id(133)
)),'created',
  'the exact accepted result still requires and can receive explicit approval');

-- The exact own event permits one repeat Run; a second concurrent active Run
-- cannot consume the same review.
reset role;
set local role provena_migrator;
savepoint missing_completion;
update app.strategy_feedback_reviews set completion_revision_id=null
where id=:'review_id'::uuid;
select throws_ok(pg_catalog.format(
  'insert into app.sourcing_runs(id,role_id,run_number,source,strategy_version_id,strategy_feedback_review_id,role_brain_version_id,company_brain_version_id,requested_batch_size,status,requested_by_member_id) values(%L::uuid,%L::uuid,2,''crust_search'',%L::uuid,%L::uuid,%L::uuid,%L::uuid,100,''queued'',%L::uuid)',
  pg_temp.a513_id(140),pg_temp.a513_id(30),:'result_version_id',:'review_id',
  pg_temp.a513_id(41),pg_temp.a513_id(43),pg_temp.a513_id(10)
),'23514','feedback_review_required',
  'a legacy accepted review without exact completion lineage cannot authorize paid work');
rollback to savepoint missing_completion;

savepoint exact_repeat;
select lives_ok(pg_catalog.format(
  'insert into app.sourcing_runs(id,role_id,run_number,source,strategy_version_id,strategy_feedback_review_id,role_brain_version_id,company_brain_version_id,requested_batch_size,status,requested_by_member_id) values(%L::uuid,%L::uuid,2,''crust_search'',%L::uuid,%L::uuid,%L::uuid,%L::uuid,100,''queued'',%L::uuid)',
  pg_temp.a513_id(140),pg_temp.a513_id(30),:'result_version_id',:'review_id',
  pg_temp.a513_id(41),pg_temp.a513_id(43),pg_temp.a513_id(10)
),'the next Run accepts the exact approved result despite its own generated event');
select throws_ok(pg_catalog.format(
  'insert into app.sourcing_runs(id,role_id,run_number,source,strategy_version_id,strategy_feedback_review_id,role_brain_version_id,company_brain_version_id,requested_batch_size,status,requested_by_member_id) values(%L::uuid,%L::uuid,3,''crust_search'',%L::uuid,%L::uuid,%L::uuid,%L::uuid,100,''queued'',%L::uuid)',
  pg_temp.a513_id(141),pg_temp.a513_id(30),:'result_version_id',:'review_id',
  pg_temp.a513_id(41),pg_temp.a513_id(43),pg_temp.a513_id(10)
),'23514',null,'the same accepted review cannot create two active repeat Runs');
rollback to savepoint exact_repeat;

-- A later completion revision invalidates the accepted review immediately.
savepoint completion_changed;
insert into app.sourcing_run_completion_revisions(
  id,sourcing_run_id,role_id,completion_revision,run_generation,terminal_status,
  returned_count,result_count,quarantined_count,net_new_count,eligible_count,
  newly_surfaced_count,excluded_duplicate_count,excluded_identity_conflict_count,
  excluded_recent_contact_count,excluded_suppressed_count,
  historically_qualified_count,scoring_pending_count,scoring_processing_count,
  scoring_succeeded_count,scoring_failed_count,scoring_dead_lettered_count,
  scoring_cancelled_count,tier_1_count,tier_2_count,tier_3_count,
  limited_evidence_count,manual_review_count,median_evidence_coverage,
  counts_checksum,expansion_trigger_status,expansion_unavailable_reason,completed_at
) values(
  pg_temp.a513_id(71),pg_temp.a513_id(60),pg_temp.a513_id(30),2,1,'completed',
  31,20,0,20,20,20,2,1,3,5,20,0,0,20,0,0,0,10,10,0,0,0,0.8,
  repeat('2',64),'not_eligible','qualified_threshold_met',now()
);
select ok((select status='stale' and basis_invalidation_reason='completion_changed'
  from app.strategy_feedback_reviews where id=:'review_id'::uuid),
  'a newer immutable completion revision invalidates the accepted review');
rollback to savepoint completion_changed;

-- Same actor and same category receive no broad exemption: only the stored
-- causal event id is ignored.
insert into app.feedback_events(
  id,company_id,role_id,kind,reason_text,actor_kind,actor_member_id,
  occurred_at,source_type,source_id
) values(
  pg_temp.a513_id(2200),pg_temp.a513_id(20),pg_temp.a513_id(30),
  'cpl_rejection','Unrelated feedback from the same Member.','member',
  pg_temp.a513_id(10),now(),'candidate_review',pg_temp.a513_id(3200)
);
select ok((select status='stale' and basis_invalidation_reason='feedback_added'
  from app.strategy_feedback_reviews where id=:'review_id'::uuid),
  'an unrelated newer event from the same Member invalidates the review');
select lives_ok(pg_catalog.format('select private.validate_strategy_v2_version(%L::uuid)', :'result_version_id'),
  'staling a review does not invalidate its accepted immutable Strategy history');
select throws_ok(pg_catalog.format(
  'insert into app.sourcing_runs(id,role_id,run_number,source,strategy_version_id,strategy_feedback_review_id,role_brain_version_id,company_brain_version_id,requested_batch_size,status,requested_by_member_id) values(%L::uuid,%L::uuid,2,''crust_search'',%L::uuid,%L::uuid,%L::uuid,%L::uuid,100,''queued'',%L::uuid)',
  pg_temp.a513_id(142),pg_temp.a513_id(30),:'result_version_id',:'review_id',
  pg_temp.a513_id(41),pg_temp.a513_id(43),pg_temp.a513_id(10)
),'23514',null,'the stale review cannot start a repeat Run');

reset role;
set local role provena_web;
select is((private.request_strategy_feedback_review(
  pg_temp.a513_id(10),pg_temp.a513_id(1),pg_temp.a513_id(30),
  pg_temp.a513_id(60),pg_temp.a513_id(70),repeat('1',64),
  :'result_version_id'::uuid,2,pg_temp.a513_id(2210),pg_temp.a513_id(2211)
))->>'outcome','queued',
  'new feedback over a new approved basis allows a fresh bounded decision');
reset role;
select * from finish();
rollback;
