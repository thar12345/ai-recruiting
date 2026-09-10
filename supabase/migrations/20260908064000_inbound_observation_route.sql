begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

create function private.load_sending_observation_route(p_observation_id uuid)
returns table (kind text, sequence_enrollment_id uuid)
language sql volatile security definer set search_path = '' as $function$
  select observation.kind, observation.sequence_enrollment_id
  from app.sending_observations as observation
  where observation.id = p_observation_id;
$function$;

revoke all privileges on function private.load_sending_observation_route(uuid)
  from public, anon, authenticated, provena_web, provena_worker;
grant execute on function private.load_sending_observation_route(uuid)
  to provena_worker;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260908064000', '20260908022000', null);

reset search_path;
reset role;
commit;
