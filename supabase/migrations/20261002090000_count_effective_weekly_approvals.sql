begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- This is additive for web and worker callers: the Role dashboard keeps its
-- signature and output shape, but an Approve corrected to Pass no longer
-- counts toward the current weekly target. Keep the state-event history.
insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20261002090000', '20261002070000', null);

do $patch$
declare
  definition text;
  marker text := $old$and state_event.to_state = 'client_approved'::app.candidate_pipeline_state$old$;
  replacement text := $new$and state_event.to_state = 'client_approved'::app.candidate_pipeline_state
        -- An audit event is not a current approval. Read the latest state at
        -- the dashboard snapshot so a later CPL correction to Pass removes
        -- the candidate, while an introduction or later progress retains it.
        and (
          select latest_event.to_state
          from app.candidate_state_events as latest_event
          where latest_event.candidacy_id = state_event.candidacy_id
            and latest_event.occurred_at <= p_as_of
          order by latest_event.sequence_number desc, latest_event.id desc
          limit 1
        ) in (
          'client_approved'::app.candidate_pipeline_state,
          'introduced'::app.candidate_pipeline_state,
          'scheduled'::app.candidate_pipeline_state,
          'interviewing'::app.candidate_pipeline_state,
          'offer'::app.candidate_pipeline_state
        )$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'private.load_roles_dashboard(uuid,uuid,text,timestamptz)'::pg_catalog.regprocedure
  ) into strict definition;
  if pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  ) <> pg_catalog.length(marker) then
    raise exception 'Unexpected load_roles_dashboard approval projection';
  end if;
  execute pg_catalog.replace(definition, marker, replacement);
end
$patch$;

reset search_path;
reset role;
commit;
