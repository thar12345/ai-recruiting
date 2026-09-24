begin;
set local lock_timeout='5s';
set local statement_timeout='120s';
set role provena_migrator;
set search_path='';

-- Instantly Completed can mean no live leads, and adding a new lead resumes an
-- already activated campaign (S1 provider evidence, V1-OUT-74). It can also mean
-- a finished schedule. Normalize only the former inside its existing confirmed
-- day authority; the original provider snapshot remains Completed. No Activate,
-- grant, generation, allowance, or provider-effect evidence is manufactured.
do $recovery$
declare definition text;needle text;
begin
 definition:=pg_get_functiondef('private.record_provider_campaign_recovery(uuid,text,text,text,integer,integer,date,text,text,text,timestamptz,uuid)'::regprocedure);
 needle:=$old$    and p_observed_status = 'active';$old$;
 if strpos(definition,needle)=0 then raise exception 'Provider recovery desired-Pause boundary changed.';end if;
 definition:=replace(definition,needle,$new$    and p_observed_status in ('active', 'completed');$new$);
 needle:=$old$      when 'completed' then 'stopped'$old$;
 if strpos(definition,needle)=0 then raise exception 'Provider recovery Completed projection changed.';end if;
 definition:=replace(definition,needle,$new$      when 'completed' then case when (
        campaign_row.launch_state = 'live'
        and campaign_row.desired_state = 'active'
        and campaign_row.observed_generation = campaign_row.desired_generation
        and campaign_row.authorization_state = 'confirmed'
        and campaign_row.authorized_ledger_day =
          (pg_catalog.clock_timestamp() at time zone ledger_row.send_time_zone)::date
        and p_now >= campaign_row.confirmed_window_start_at
        and p_now < campaign_row.confirmed_window_end_at
        and pg_catalog.clock_timestamp() >= campaign_row.confirmed_window_start_at
        and pg_catalog.clock_timestamp() < campaign_row.confirmed_window_end_at
        and not drifted
      ) is true then 'active' else 'stopped' end$new$);
 needle:=$old$    and p_observed_status not in ('paused', 'completed') then$old$;
 if strpos(definition,needle)=0 then raise exception 'Provider recovery Pause allocation boundary changed.';end if;
 definition:=replace(definition,needle,$new$    and p_observed_status <> 'paused' then$new$);
 execute definition;
end
$recovery$;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20260921060000','20260920150000',null);
reset role;
commit;
