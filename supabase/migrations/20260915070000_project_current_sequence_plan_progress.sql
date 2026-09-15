begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260915070000','20260908022000',null);

-- Progress describes proven sends against the current remaining-step plan, not
-- the next attempted execution or the immutable version at initial release.
-- Historical copies of a position cannot increase progress more than once.
do $patch$
declare
  definition text;
  old_fragment text := $old$      select case when counted.step_count=0 then null else
          least(counted.step_count,
            ((select pg_catalog.count(*) from app.sequence_step_executions execution
              where execution.sequence_enrollment_id=enrollment.id
                and execution.status in ('sent','delivered','bounced'))+1)::integer)
          end as step_position,
        counted.step_count
      from lateral (select pg_catalog.count(*)::integer as step_count
        from app.campaign_steps step
        where step.campaign_version_id=enrollment.campaign_version_id) counted$old$;
  new_fragment text := $new$      select case when counted.step_count=0 then null else
          least(counted.step_count,greatest(1,counted.last_sent_position))
          end as step_position,
        counted.step_count
      from lateral (
        select pg_catalog.count(*)::integer as step_count,
          coalesce(pg_catalog.max(step.provider_position) filter (
            where private.sequence_slot_send_time(enrollment.id,step.provider_position)
              is not null),0)::integer as last_sent_position
        from private.sequence_current_plan_steps(enrollment.id) step
      ) counted$new$;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition,old_fragment,'')))
    / pg_catalog.length(old_fragment) <> 1 then
    raise exception 'Current plan progress requires one exact member projection boundary.';
  end if;
  execute pg_catalog.replace(definition,old_fragment,new_fragment);
end $patch$;

reset search_path;
reset role;
commit;
