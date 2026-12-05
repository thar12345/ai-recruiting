begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- last_reconciled_at also advances on failed, unknown-status and unconfirmed
-- control reads, so it cannot show that Instantly was read after Provena's
-- newest intent. Record the desired generation in force when recovery last
-- stored a mapped campaign status instead.
alter table app.provider_campaigns
  add column status_readback_generation bigint;

comment on column app.provider_campaigns.status_readback_generation is
  'Desired generation in force when recovery last recorded a mapped Instantly campaign status (draft, active, paused or completed). Unavailable, unknown and missing reads leave it unchanged. Null means no such read has been recorded.';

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
    status_readback_generation = case p_observed_status
      when 'unknown' then campaign.status_readback_generation
      else campaign.desired_generation
    end,
$after$),
    ($before$      observed_state = 'paused', observed_generation = next_generation,
$before$, $after$      observed_state = 'paused', observed_generation = next_generation,
      status_readback_generation = next_generation,
$after$),
    ($before$    set desired_state = 'paused', desired_generation = next_generation,
      lock_version = campaign.lock_version + 1, updated_at = p_now
$before$, $after$    set desired_state = 'paused', desired_generation = next_generation,
      status_readback_generation = case p_observed_status
        when 'unknown' then campaign.status_readback_generation
        else next_generation
      end,
      lock_version = campaign.lock_version + 1, updated_at = p_now
$after$),
    ($before$    set observed_state = 'paused', last_reconciled_at = p_now, updated_at = p_now
$before$, $after$    set observed_state = 'paused', last_reconciled_at = p_now, updated_at = p_now,
      status_readback_generation = campaign.desired_generation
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
-- recorded readback generation with the projected desired generation, so a
-- generation that moves after the projection is read reports false.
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
  result_value jsonb;
begin
  result_value := private.load_campaign_sending_state_v2(
    p_actor_member_id, p_actor_auth_user_id, p_role_id);
  if result_value ->> 'outcome' is distinct from 'loaded' then
    return result_value;
  end if;
  return pg_catalog.jsonb_set(result_value, '{providerCampaigns}', (
    select coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_set(item.value, '{currentEvidence,statusReadback}',
        pg_catalog.to_jsonb(coalesce(provider.status_readback_generation
          = (item.value ->> 'desiredGeneration')::bigint, false)))
      order by item.position), '[]'::jsonb)
    from pg_catalog.jsonb_array_elements(result_value -> 'providerCampaigns')
      with ordinality as item(value, position)
    left join app.provider_campaigns provider
      on provider.id = (item.value ->> 'id')::uuid
  ));
end
$function$;

comment on function private.load_campaign_sending_state_v3(uuid,uuid,uuid) is
  'Active-Member-scoped sending progress with recorded approval presence and, per provider campaign, whether a mapped Instantly status readback was recorded at its current desired generation. Grants no authority.';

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
      'status_readback_generation') = 0 then
    raise exception 'Provider campaign status readback prerequisites missing.';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261205044104', '20261130133859', null);

reset search_path;
reset role;

commit;
