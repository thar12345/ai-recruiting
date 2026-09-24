begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set role provena_migrator;
set search_path='';

do $patch$
declare definition text;needle text;replacement text;
begin
 definition:=pg_get_functiondef('private.release_members_pre_scoped(uuid,uuid,uuid[],uuid,text,uuid)'::regprocedure);
 needle:=$old$      and acknowledged.acknowledged_at is not null
      and acknowledged.payload_hash = serialization_row.payload_hash$old$;
 replacement:=$new$      and acknowledged.acknowledged_at is not null
      and acknowledged.id = (
        select latest.id from app.provider_campaign_serializations as latest
        where latest.provider_campaign_id = provider_row.id
          and latest.source_version_id = provider_row.serialized_version_id
          and latest.desired_generation = provider_row.desired_generation
          and latest.acknowledged_at is not null
        order by latest.requested_at desc, latest.id
        limit 1
      )
      and acknowledged.payload_hash = serialization_row.payload_hash$new$;
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
  raise exception 'Release serialization gate changed';
 end if;
 execute replace(definition,needle,replacement);
end $patch$;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260923070000','20260923020000',null);
reset search_path;
reset role;
commit;
