begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $migration$
declare definition text; needle text; replacement text;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.record_provider_campaign_recovery(uuid,text,text,text,integer,integer,date,text,text,text,timestamptz,uuid)'::pg_catalog.regprocedure);
  needle := $old$  -- Only a current confirmed authorization defines a limit/window to compare.$old$;
  replacement := $new$  -- A paused provider can expose the pending day's exact configuration before
  -- its fenced settlement replaces yesterday's authorization. This observation
  -- grants no sending authority and must not supersede that configuration.
  if p_observed_status = 'paused'
    and campaign_row.desired_state = 'active'
    and campaign_row.authorization_state = 'confirmed'
    and exists (
      select 1
      from app.provider_campaign_transitions transition
      join app.provider_campaign_control_requests request
        on request.subject_kind = 'provider_campaign_transition'
        and request.subject_id = transition.id
        and request.provider_campaign_id = transition.provider_campaign_id
      join app.mailbox_send_ledger ledger
        on ledger.sending_inbox_id = campaign_row.sending_inbox_id
        and ledger.company_id = campaign_row.company_id
        and ledger.policy_day = transition.ledger_day
      join app.campaigns campaign on campaign.id = campaign_row.campaign_id
      where transition.provider_campaign_id = campaign_row.id
        and transition.kind = 'authorize_day'
        and transition.state in ('pending', 'running', 'ambiguous')
        and transition.desired_generation = campaign_row.desired_generation
        and request.desired_generation = campaign_row.desired_generation
        and request.operation = 'configure_day'
        and (request.state in ('queued', 'claimed')
          or (request.state = 'settled' and request.resolution = 'ambiguous'))
        and campaign.status = 'launched'
        and campaign.current_version_id = campaign.client_reviewed_version_id
        and request.pinned_source_json->>'externalId' = p_provider_external_id
        and request.pinned_source_json->>'policyDay' = ledger.policy_day::text
        and request.pinned_source_json->'totalAllowance' = pg_catalog.to_jsonb(ledger.total_allowance)
        and request.pinned_source_json->'policy' = ledger.policy_snapshot_json->'dayPolicy'
        and request.pinned_source_json#>>'{copy,versionId}' = campaign.current_version_id::text
        and ledger.policy_day = (pg_catalog.clock_timestamp() at time zone ledger.send_time_zone)::date
        and pg_catalog.clock_timestamp() < ledger.window_end_at
        and p_now < ledger.window_end_at
        and p_policy_day = ledger.policy_day
        and p_daily_limit = ledger.total_allowance
        and p_daily_max_leads = greatest(30, ledger.total_allowance)
        and p_timezone = ledger.send_time_zone
        and p_window_from = pg_catalog.to_char(ledger.window_start_at at time zone ledger.send_time_zone, 'HH24:MI')
        and p_window_to = pg_catalog.to_char(ledger.window_end_at at time zone ledger.send_time_zone, 'HH24:MI')
    ) then
    update app.provider_campaigns as campaign
    set observed_state = 'paused', last_reconciled_at = p_now, updated_at = p_now
    where campaign.id = campaign_row.id;
    return query select 'deferred'::text, null::uuid, 0::integer;
    return;
  end if;

  -- Only a current confirmed authorization defines a limit/window to compare.$new$;
  if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, needle, '')))
    / pg_catalog.length(needle) <> 1 then
    raise exception 'Day reconciliation requires one exact authorization boundary.';
  end if;
  execute pg_catalog.replace(definition, needle, replacement);
end
$migration$;

do $check$
begin
  if pg_catalog.to_regprocedure('private.settle_sending_day_control(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)') is null then
    raise exception 'Fenced day settlement is required.';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261027234351', '20261021042258', null);

reset search_path;
reset role;
commit;
