begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
set role provena_migrator;
set search_path='';

-- The policy is also the provider capacity envelope. Chicago 08:00-19:00
-- matches Toronto 09:00-20:00 and keeps the provider reset outside that window.
update app.sending_policy set inbox_daily_send_cap=150,ramp_start=150,
 send_weekdays='{1,2,3,4,5,6,7}'::smallint[],updated_at=pg_catalog.clock_timestamp()
where id;

-- Match the wire ceiling without treating an already authorized smaller day as drift.
do $recovery$
declare
  definition text;
  needle constant text := 'p_daily_max_leads is distinct from 30';
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.record_provider_campaign_recovery(uuid,text,text,text,integer,integer,date,text,text,text,timestamptz,uuid)'::pg_catalog.regprocedure);
  if pg_catalog.strpos(definition, needle) = 0 then
    raise exception 'provider_campaign_recovery_ceiling_changed';
  end if;
  execute pg_catalog.replace(definition, needle,
    'p_daily_max_leads is distinct from greatest(30, campaign_row.confirmed_daily_limit)');
end
$recovery$;

do $check$ begin
 if not exists(select 1 from app.sending_policy where id and inbox_daily_send_cap=150 and ramp_start=150
   and send_weekdays='{1,2,3,4,5,6,7}'::smallint[] and send_time_zone='America/Chicago'
   and window_start_minute=480 and window_end_minute=1140) then
   raise exception 'weekly_sending_policy_mismatch';
 end if;
end $check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values ('20261021042258','20261021042258',null);
reset search_path;
reset role;
commit;
