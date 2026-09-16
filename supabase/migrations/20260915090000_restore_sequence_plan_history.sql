begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260915090000','20260908022000',null);

-- Durable plan lineage remains valid after provider generation/version moves
-- forward or the enrollment finishes. These are creation eligibility operands,
-- already enforced by the locked replan command, not historical row invariants.
-- Keep every same-subject/version/connection/serialization/confirmed-control
-- predicate; no runtime role gains a direct table write or a restore bypass.
do $patch$
declare definition text; patch record;
begin
  definition:=pg_get_functiondef('private.guard_sequence_send_plan_scope()'::regprocedure);
  for patch in select * from (values
    ('    if new.superseded_at is not null or not exists(', '    if not exists('),
    ('      where e.id=new.sequence_enrollment_id and e.status in (''active'',''paused'')',
      '      where e.id=new.sequence_enrollment_id'),
    ('        and p.serialized_version_id=s.source_version_id' || chr(10), ''),
    ('        and q.desired_generation=p.desired_generation' || chr(10), '')
  ) changes(old_fragment,new_fragment)
  loop
    if (length(definition)-length(replace(definition,patch.old_fragment,'')))/length(patch.old_fragment)<>1 then
      raise exception 'Historical plan scope requires one exact eligibility boundary'; end if;
    definition:=replace(definition,patch.old_fragment,patch.new_fragment);
  end loop;
  execute definition;
end $patch$;

-- COPY order cannot satisfy trigger-only cycles: cross-version executions need
-- plan history; null plan execution pointers need slot proof; slot proof itself
-- needs the plan's execution mappings. Validate the complete restored graph at
-- commit, without disabling triggers or weakening its structural predicates.
drop trigger sequence_send_plans_scope on app.sequence_send_plans;
create constraint trigger sequence_send_plans_scope after insert on app.sequence_send_plans
deferrable initially deferred for each row execute function private.guard_sequence_send_plan_scope();
drop trigger sequence_send_plan_steps_scope on app.sequence_send_plan_steps;
create constraint trigger sequence_send_plan_steps_scope after insert on app.sequence_send_plan_steps
deferrable initially deferred for each row execute function private.guard_sequence_send_plan_scope();
drop trigger sequence_slot_fulfillments_scope on app.sequence_slot_fulfillments;
create constraint trigger sequence_slot_fulfillments_scope after insert on app.sequence_slot_fulfillments
deferrable initially deferred for each row execute function private.guard_sequence_send_plan_scope();

-- Source identity edits still fail immediately. Only INSERT's cross-table
-- lineage check waits for the rest of an atomic command or data-only restore.
drop trigger sequence_step_executions_plan_scope on app.sequence_step_executions;
create trigger sequence_step_executions_plan_scope before update on app.sequence_step_executions
for each row execute function private.guard_sequence_execution_plan_scope();
create constraint trigger sequence_step_executions_plan_insert_scope after insert on app.sequence_step_executions
deferrable initially deferred for each row execute function private.guard_sequence_execution_plan_scope();

reset search_path;
reset role;
commit;
