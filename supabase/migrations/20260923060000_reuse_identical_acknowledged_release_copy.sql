begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set role provena_migrator;
set search_path='';

do $patch$
declare definition text;needle text;replacement text;
begin
 definition:=pg_get_functiondef('private.release_members_pre_scoped(uuid,uuid,uuid[],uuid,text,uuid)'::regprocedure);
 needle:=$old$  if serialization_row.id is null
    or serialization_row.acknowledged_at is null
    or serialization_row.desired_generation <> provider_row.desired_generation then$old$;
 replacement:=$new$  -- Resume can prepare the same immutable copy after day authorization has
  -- already acknowledged it. A later identical, undispatched preparation must
  -- not hide that evidence. Never reuse another generation or different copy.
  if serialization_row.acknowledged_at is null
    and serialization_row.desired_generation = provider_row.desired_generation then
    select acknowledged.* into serialization_row
    from app.provider_campaign_serializations as acknowledged
    where acknowledged.provider_campaign_id = provider_row.id
      and acknowledged.source_version_id = provider_row.serialized_version_id
      and acknowledged.desired_generation = provider_row.desired_generation
      and acknowledged.acknowledged_at is not null
      and acknowledged.payload_hash = serialization_row.payload_hash
      and acknowledged.step_mapping_json = serialization_row.step_mapping_json
      and acknowledged.pinned_source_json is not distinct from serialization_row.pinned_source_json
    order by acknowledged.requested_at desc, acknowledged.id
    limit 1;
  end if;
  if serialization_row.id is null
    or serialization_row.acknowledged_at is null
    or serialization_row.desired_generation <> provider_row.desired_generation then$new$;
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
  raise exception 'Release serialization gate changed';
 end if;
 execute replace(definition,needle,replacement);
end $patch$;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260923060000','20260923020000',null);
reset search_path;
reset role;
commit;
