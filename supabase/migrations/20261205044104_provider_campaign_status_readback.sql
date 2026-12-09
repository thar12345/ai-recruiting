begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- last_reconciled_at also advances on failed, unknown-status and unconfirmed
-- control reads, so it cannot show that Instantly was read after Provena's
-- newest intent. Recovery fetches before it locks the row, so one mapped read
-- may predate an intent recorded while it was in flight. A read counts only
-- when the previous mapped read was already recorded at the same desired
-- generation: recovery runs one pass at a time, so that read was fetched after
-- the generation existed. last_status_read_at is when that newest mapped read
-- happened; failed reads never move it, so a readback can age out. It is the
-- worker's time, capped at the database clock, so a worker clock running ahead
-- cannot stretch how long the read counts.
alter table app.provider_campaigns
  add column last_status_read_generation bigint,
  add column status_readback_generation bigint,
  add column last_status_read_at timestamptz;

comment on column app.provider_campaigns.last_status_read_generation is
  'Desired generation in force when recovery last recorded a mapped Instantly campaign status (draft, active, paused or completed). An unknown status clears it. Unavailable and missing reads leave it unchanged.';
comment on column app.provider_campaigns.status_readback_generation is
  'Desired generation for which recovery recorded a mapped Instantly campaign status fetched after that generation was in force: the previous mapped read was recorded at the same generation. An unknown status clears it. Null means no such read is recorded.';
comment on column app.provider_campaigns.last_status_read_at is
  'When recovery last recorded a mapped Instantly campaign status (draft, active, paused or completed): the worker''s time, capped at the database clock. Unknown, unavailable and missing reads leave it unchanged.';

do $migration$
declare
  definition text;
  patch record;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.record_provider_campaign_recovery(uuid,text,text,text,integer,integer,date,text,text,text,timestamptz,uuid)'::pg_catalog.regprocedure);
  for patch in select * from (values
    ($before$      else campaign.observed_state
    end,
$before$, $after$      else campaign.observed_state
    end,
    status_readback_generation = case
      when p_observed_status = 'unknown' then null
      when campaign.last_status_read_generation = campaign.desired_generation
        then campaign.desired_generation
    end,
    last_status_read_generation = case p_observed_status
      when 'unknown' then null
      else campaign.desired_generation
    end,
    last_status_read_at = case p_observed_status
      when 'unknown' then campaign.last_status_read_at
      else least(p_now, pg_catalog.clock_timestamp())
    end,
$after$),
    ($before$      observed_state = 'paused', observed_generation = next_generation,
$before$, $after$      observed_state = 'paused', observed_generation = next_generation,
      last_status_read_generation = next_generation,
      last_status_read_at = least(p_now, pg_catalog.clock_timestamp()),
$after$),
    ($before$    set desired_state = 'paused', desired_generation = next_generation,
      lock_version = campaign.lock_version + 1, updated_at = p_now
$before$, $after$    set desired_state = 'paused', desired_generation = next_generation,
      last_status_read_generation = case p_observed_status
        when 'unknown' then null
        else next_generation
      end,
      last_status_read_at = case p_observed_status
        when 'unknown' then campaign.last_status_read_at
        else least(p_now, pg_catalog.clock_timestamp())
      end,
      lock_version = campaign.lock_version + 1, updated_at = p_now
$after$),
    ($before$    set observed_state = 'paused', last_reconciled_at = p_now, updated_at = p_now
$before$, $after$    set observed_state = 'paused', last_reconciled_at = p_now, updated_at = p_now,
      status_readback_generation = case
        when campaign.last_status_read_generation = campaign.desired_generation
          then campaign.desired_generation
      end,
      last_status_read_generation = campaign.desired_generation,
      last_status_read_at = least(p_now, pg_catalog.clock_timestamp())
$after$)
  ) as changes(before_text, after_text)
  loop
    if (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, patch.before_text, '')))
      / pg_catalog.length(patch.before_text) <> 1 then
      raise exception 'Provider recovery status readback boundary must match exactly once.';
    end if;
    definition := pg_catalog.replace(definition, patch.before_text, patch.after_text);
  end loop;
  execute definition;
end
$migration$;

-- Keep v2 intact for a rolling web deployment. statusReadback compares the
-- recorded readback generation with the projected desired generation and
-- requires the newest mapped read to be at most an hour old at the transaction
-- timestamp, which the projection reports as observedAt, so a page can tell
-- when the evidence it shows will lapse. Failed reads leave the read time
-- behind, so a stop stops counting as confirmed once Instantly cannot be read.
-- Recovery reads at most 50 campaigns oldest-attempt-first every 5 minutes, so
-- at most 600 an hour, and fewer when slow reads or the deadline its pass
-- shares with the rest of the run cut it short. No campaign is ever retired
-- from that scan, so once a re-read takes longer than an hour a confirmed stop
-- alternates with waiting. Both fail toward waiting.
--
-- The readbacks are read before the v2 projection: under read committed each
-- statement takes a fresh snapshot, so a readback read afterwards could be
-- newer than the observation it is paired with.
create function private.load_campaign_sending_state_v3(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  readbacks jsonb;
  result_value jsonb;
begin
  select coalesce(pg_catalog.jsonb_object_agg(provider.id::text,
      pg_catalog.jsonb_build_object(
        'generation', provider.status_readback_generation,
        'readAt', provider.last_status_read_at,
        'recent', provider.last_status_read_at
          >= pg_catalog.transaction_timestamp() - interval '1 hour')), '{}'::jsonb)
  into readbacks
  from app.campaigns campaign
  join app.provider_campaigns provider on provider.campaign_id = campaign.id
  where campaign.role_id = p_role_id;

  result_value := private.load_campaign_sending_state_v2(
    p_actor_member_id, p_actor_auth_user_id, p_role_id);
  if result_value ->> 'outcome' is distinct from 'loaded' then
    return result_value;
  end if;
  return pg_catalog.jsonb_set(result_value, '{providerCampaigns}', (
    select coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_set(
        pg_catalog.jsonb_set(item.value, '{currentEvidence,statusReadback}',
          pg_catalog.to_jsonb(coalesce(
            (readback.value ->> 'generation')::bigint
              = (item.value ->> 'desiredGeneration')::bigint
              and (readback.value ->> 'recent')::boolean, false))),
        '{lastStatusReadAt}', coalesce(readback.value -> 'readAt', 'null'::jsonb))
      order by item.position), '[]'::jsonb)
    from pg_catalog.jsonb_array_elements(result_value -> 'providerCampaigns')
      with ordinality as item(value, position)
    left join lateral (
      select readbacks -> (item.value ->> 'id') as value
    ) as readback on true
  ));
end
$function$;

comment on function private.load_campaign_sending_state_v3(uuid,uuid,uuid) is
  'Active-Member-scoped sending progress with recorded approval presence and, per provider campaign, when recovery last recorded a mapped Instantly status and whether such a status, fetched after the current desired generation was in force, was read within the hour before observedAt. Readbacks are read before the projection, so the flag is never newer than the observation it accompanies. Grants no authority.';

revoke all on function private.load_campaign_sending_state_v3(uuid,uuid,uuid)
  from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
    provena_web,provena_worker,provena_backup,provena_release_operator;
grant execute on function private.load_campaign_sending_state_v3(uuid,uuid,uuid)
  to provena_web;

do $check$
begin
  if pg_catalog.to_regprocedure('private.load_campaign_sending_state_v2(uuid,uuid,uuid)') is null
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.record_provider_campaign_recovery(uuid,text,text,text,integer,integer,date,text,text,text,timestamptz,uuid)'::pg_catalog.regprocedure),
      'last_status_read_at') = 0 then
    raise exception 'Provider campaign status readback prerequisites missing.';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261205044104', '20261130133859', null);

reset search_path;
reset role;

commit;
