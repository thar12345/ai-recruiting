begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-578. Every model call records what it cost. The application prices a
-- call's reported usage from the dated table in @provena/domain and hands the
-- amount to the completion door. Cost is stored twice: exactly, in micro-USD
-- (ai_runs.cost_micro_usd), and as whole cents rounded up (cost_minor, which
-- stays not null and is 0 whenever there is no calculated amount). A call has
-- one of three cost statuses: calculated, unpriced (the model has no price in
-- force) and unknown (no usable usage, a failed call, a cut-short step). An old
-- build that calls an existing door signature still records unknown.
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.ai_runs') is null
    or pg_catalog.to_regclass('app.agent_turns') is null
    or pg_catalog.to_regprocedure('private.close_agent_turn(uuid,text,text,text)') is null
    or pg_catalog.to_regprocedure('private.record_agent_turn_step(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,integer,integer,bigint,boolean)') is null
    or pg_catalog.to_regprocedure('private.complete_reply_classification(uuid,uuid,uuid,app.reply_label,text,integer,integer,bigint)') is null
    or pg_catalog.to_regprocedure('private.complete_message_draft(uuid,uuid,uuid,text,jsonb,integer,integer,bigint)') is null
    or pg_catalog.to_regprocedure('private.complete_campaign_copy_draft(uuid,uuid,uuid,jsonb,jsonb,jsonb,integer,integer,bigint)') is null
    or pg_catalog.to_regprocedure('private.complete_role_brain_generation(uuid,uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint)') is null
    or pg_catalog.to_regprocedure('private.complete_role_brain_diff(uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint)') is null
    or pg_catalog.to_regprocedure('private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint,integer)') is null
    or pg_catalog.to_regprocedure('private.complete_company_brain_generation(uuid,uuid,uuid,jsonb,jsonb,integer,integer,text,text,integer)') is null
    or pg_catalog.to_regprocedure('private.complete_sourcing_chat_turn(uuid,uuid,uuid,jsonb,text,text,text,jsonb,jsonb,integer,integer,integer,jsonb,jsonb,jsonb,jsonb,jsonb,text,integer,jsonb,text,jsonb,bigint)') is null then
    raise exception 'AI run cost prerequisites are missing.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- ai_runs columns and checks
-- ---------------------------------------------------------------------------

alter table app.ai_runs add column cost_micro_usd bigint;

comment on column app.ai_runs.cost_micro_usd is
  'PRO-578: the exact cost of the run in millionths of a US dollar, set only when cost_calculation_status is calculated. cost_minor is the same amount in whole cents, rounded up, and is 0 for an unpriced or unknown run. Priced by the application from the provider''s reported usage and the dated table in @provena/domain; never estimated.';
comment on column app.ai_runs.cost_calculation_status is
  'PRO-578: calculated (cost_micro_usd holds the amount), unpriced (the model had no price in force, so there is no amount) or unknown (no usable usage was reported, or the call failed or was cut short). Null on a run that has not settled and on runs settled before PRO-578.';

alter table app.ai_runs drop constraint ai_runs_cost_calculation_check;
alter table app.ai_runs
  add constraint ai_runs_cost_calculation_check check (
    cost_calculation_status is null
    or cost_calculation_status in ('unknown', 'calculated', 'unpriced')
  ),
  add constraint ai_runs_cost_micro_usd_check check (
    cost_micro_usd is null
    or (
      cost_calculation_status = 'calculated'
      and cost_micro_usd between 0 and 1000000000000
      and cost_minor = pg_catalog.ceil(cost_micro_usd::numeric / 10000)
    )
  ),
  add constraint ai_runs_cost_unpriced_check check (
    cost_calculation_status is distinct from 'unpriced'
    or (cost_micro_usd is null and cost_minor = 0)
  );

-- ---------------------------------------------------------------------------
-- Helpers. Internal; no grant.
-- ---------------------------------------------------------------------------

create function private.ai_run_cost_is_valid(
  p_cost_micro_usd bigint, p_cost_calculation_status text
)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select coalesce(
    p_cost_calculation_status in ('calculated', 'unpriced', 'unknown')
    and (p_cost_calculation_status = 'calculated') = (p_cost_micro_usd is not null)
    and (p_cost_micro_usd is null or p_cost_micro_usd between 0 and 1000000000000),
    false
  );
$function$;

create function private.ai_run_cost_minor(p_cost_micro_usd bigint)
returns bigint
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_cost_micro_usd is null then 0::bigint
    else pg_catalog.ceil(p_cost_micro_usd::numeric / 10000)::bigint
  end;
$function$;

-- Whether a run is still open: the state a door must find it in for its own
-- call to be the one that settles it. A run that is not there is not open.
create function private.ai_run_is_open(p_ai_run_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select coalesce((
    select run_row.status not in (
      'succeeded'::app.work_status, 'failed'::app.work_status,
      'dead_lettered'::app.work_status, 'cancelled'::app.work_status)
    from app.ai_runs as run_row
    where run_row.id = p_ai_run_id
  ), false);
$function$;

-- The one write of a door's cost. It prices a run only when this very call
-- settled it, which it proves three ways: the run was open before the door ran,
-- it is settled now, and its row was written by this transaction (a row another
-- transaction settled carries that transaction's id). A run that is settled
-- already, or that the door replayed or left alone, is never repriced. The
-- amount comes from the door's own arguments, never from session state a caller
-- could set. A run the door wrote inside a savepoint carries the savepoint's id,
-- so it is left as the default trigger marked it, unknown, never mispriced.
create function private.record_ai_run_cost(
  p_ai_run_id uuid, p_was_open boolean, p_cost_micro_usd bigint,
  p_cost_calculation_status text
)
returns void
language plpgsql
volatile
set search_path = ''
as $function$
begin
  if not private.ai_run_cost_is_valid(p_cost_micro_usd, p_cost_calculation_status) then
    raise exception using errcode = '22023', message = 'AI run cost is invalid.';
  end if;
  if p_was_open is not true then
    return;
  end if;

  update app.ai_runs as run_row
  set cost_micro_usd = p_cost_micro_usd,
    cost_calculation_status = p_cost_calculation_status,
    cost_minor = private.ai_run_cost_minor(p_cost_micro_usd)
  where run_row.id = p_ai_run_id
    and run_row.status in (
      'succeeded'::app.work_status, 'failed'::app.work_status,
      'dead_lettered'::app.work_status, 'cancelled'::app.work_status)
    and (run_row.cost_calculation_status is null or run_row.cost_calculation_status = 'unknown')
    and run_row.xmin = pg_catalog.pg_current_xact_id()::pg_catalog.xid;
end
$function$;

-- A run that settles with no cost status becomes unknown, so no failure door,
-- dead-letter door or older build leaves a settled run unrecorded. Update only,
-- and only on the change into a settled state, so rows a data-only restore
-- inserts keep the status they were backed up with.
create function private.default_ai_run_cost_status()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.status in (
    'succeeded'::app.work_status, 'failed'::app.work_status,
    'dead_lettered'::app.work_status, 'cancelled'::app.work_status
  ) then
    new.cost_calculation_status := 'unknown';
  end if;
  return new;
end
$function$;

create trigger ai_runs_default_cost_status
before update on app.ai_runs
for each row
when (old.status is distinct from new.status and new.cost_calculation_status is null)
execute function private.default_ai_run_cost_status();

comment on function private.ai_run_cost_is_valid(bigint, text) is
  'PRO-578: true for a cost a completion door may record: a known status, an amount exactly when the status is calculated, and an amount within one million dollars. Internal; no grant.';
comment on function private.ai_run_cost_minor(bigint) is
  'PRO-578: whole US cents, rounded up, for an exact micro-USD amount; 0 when there is no amount. Internal; no grant.';
comment on function private.ai_run_is_open(uuid) is
  'PRO-578: true while the run exists and has not settled. A door reads it before it settles the run, so private.record_ai_run_cost can tell that this call settled it. Internal; no grant.';
comment on function private.record_ai_run_cost(uuid, boolean, bigint, text) is
  'PRO-578: writes a door''s validated cost onto its run, and only when that run was open before the door ran, is settled now with no status or unknown, and was written by this transaction. Anything else writes nothing. Internal; no grant.';
comment on function private.default_ai_run_cost_status() is
  'PRO-578: before-update trigger on app.ai_runs. When a run changes into a settled state (succeeded, failed, dead_lettered or cancelled) with no cost status, it records unknown. Inserts are never touched, so a data-only restore keeps what it restores. Internal; no grant.';

revoke all privileges on function
  private.ai_run_cost_is_valid(bigint, text),
  private.ai_run_cost_minor(bigint),
  private.ai_run_is_open(uuid),
  private.record_ai_run_cost(uuid, boolean, bigint, text),
  private.default_ai_run_cost_status()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

-- ---------------------------------------------------------------------------
-- Completion doors that carry a cost. Each takes the amount and status in place
-- of p_cost_minor, refuses an inconsistent cost, runs the existing door, which
-- settles the run, and then records the cost on the run that call settled. The
-- existing signatures stay for builds that still call them and record unknown.
-- ---------------------------------------------------------------------------

create function private.complete_reply_classification(
  p_job_id uuid, p_ai_run_id uuid, p_claim_token uuid, p_label app.reply_label,
  p_rationale text, p_input_token_count integer, p_output_token_count integer,
  p_ai_cost_micro_usd bigint, p_ai_cost_calculation_status text
)
returns table (outcome text, label_applied boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  was_open boolean;
begin
  if not private.ai_run_cost_is_valid(p_ai_cost_micro_usd, p_ai_cost_calculation_status) then
    raise exception using errcode = '22023', message = 'AI run cost is invalid.';
  end if;
  was_open := private.ai_run_is_open(p_ai_run_id);
  return query select * from private.complete_reply_classification(
    p_job_id, p_ai_run_id, p_claim_token, p_label, p_rationale,
    p_input_token_count, p_output_token_count, 0::bigint
  );
  perform private.record_ai_run_cost(
    p_ai_run_id, was_open, p_ai_cost_micro_usd, p_ai_cost_calculation_status);
end
$function$;

create function private.complete_message_draft(
  p_job_id uuid, p_ai_run_id uuid, p_claim_token uuid, p_text text,
  p_unverified_proper_nouns jsonb, p_input_token_count integer,
  p_output_token_count integer, p_ai_cost_micro_usd bigint,
  p_ai_cost_calculation_status text
)
returns table (outcome text, draft_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  was_open boolean;
begin
  if not private.ai_run_cost_is_valid(p_ai_cost_micro_usd, p_ai_cost_calculation_status) then
    raise exception using errcode = '22023', message = 'AI run cost is invalid.';
  end if;
  was_open := private.ai_run_is_open(p_ai_run_id);
  return query select * from private.complete_message_draft(
    p_job_id, p_ai_run_id, p_claim_token, p_text, p_unverified_proper_nouns,
    p_input_token_count, p_output_token_count, 0::bigint
  );
  perform private.record_ai_run_cost(
    p_ai_run_id, was_open, p_ai_cost_micro_usd, p_ai_cost_calculation_status);
end
$function$;

create function private.complete_campaign_copy_draft(
  p_job_id uuid, p_ai_run_id uuid, p_claim_token uuid, p_steps jsonb,
  p_unverified_spans jsonb, p_output_json jsonb, p_input_token_count integer,
  p_output_token_count integer, p_ai_cost_micro_usd bigint,
  p_ai_cost_calculation_status text
)
returns table (
  outcome text, draft_id uuid, version_id uuid, version_number integer,
  step_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  was_open boolean;
begin
  if not private.ai_run_cost_is_valid(p_ai_cost_micro_usd, p_ai_cost_calculation_status) then
    raise exception using errcode = '22023', message = 'AI run cost is invalid.';
  end if;
  was_open := private.ai_run_is_open(p_ai_run_id);
  return query select * from private.complete_campaign_copy_draft(
    p_job_id, p_ai_run_id, p_claim_token, p_steps, p_unverified_spans,
    p_output_json, p_input_token_count, p_output_token_count, 0::bigint
  );
  perform private.record_ai_run_cost(
    p_ai_run_id, was_open, p_ai_cost_micro_usd, p_ai_cost_calculation_status);
end
$function$;

create function private.complete_role_brain_generation(
  p_job_id uuid, p_ai_run_id uuid, p_claim_token uuid, p_transcript_id uuid,
  p_output_json jsonb, p_draft jsonb, p_input_token_count integer,
  p_output_token_count integer, p_ai_cost_micro_usd bigint,
  p_ai_cost_calculation_status text
)
returns table (
  outcome text, version_id uuid, version_number integer, item_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  was_open boolean;
begin
  if not private.ai_run_cost_is_valid(p_ai_cost_micro_usd, p_ai_cost_calculation_status) then
    raise exception using errcode = '22023', message = 'AI run cost is invalid.';
  end if;
  was_open := private.ai_run_is_open(p_ai_run_id);
  return query select * from private.complete_role_brain_generation(
    p_job_id, p_ai_run_id, p_claim_token, p_transcript_id, p_output_json,
    p_draft, p_input_token_count, p_output_token_count, 0::bigint
  );
  perform private.record_ai_run_cost(
    p_ai_run_id, was_open, p_ai_cost_micro_usd, p_ai_cost_calculation_status);
end
$function$;

create function private.complete_role_brain_diff(
  p_job_id uuid, p_ai_run_id uuid, p_change_set_id uuid, p_claim_token uuid,
  p_transcript_id uuid, p_output_json jsonb, p_proposals jsonb,
  p_input_token_count integer, p_output_token_count integer,
  p_ai_cost_micro_usd bigint, p_ai_cost_calculation_status text
)
returns table (outcome text, proposal_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  was_open boolean;
begin
  if not private.ai_run_cost_is_valid(p_ai_cost_micro_usd, p_ai_cost_calculation_status) then
    raise exception using errcode = '22023', message = 'AI run cost is invalid.';
  end if;
  was_open := private.ai_run_is_open(p_ai_run_id);
  return query select * from private.complete_role_brain_diff(
    p_job_id, p_ai_run_id, p_change_set_id, p_claim_token, p_transcript_id,
    p_output_json, p_proposals, p_input_token_count, p_output_token_count,
    0::bigint
  );
  perform private.record_ai_run_cost(
    p_ai_run_id, was_open, p_ai_cost_micro_usd, p_ai_cost_calculation_status);
end
$function$;

create function private.settle_sourcing_judgement_batch(
  p_job_id uuid, p_batch_index integer, p_ai_run_id uuid, p_claim_token uuid,
  p_rows jsonb, p_diagnostics jsonb, p_error_code text, p_retryable boolean,
  p_input_token_count integer, p_output_token_count integer,
  p_ai_cost_micro_usd bigint, p_ai_cost_calculation_status text,
  p_projection_version integer
)
returns table (outcome text, scored_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  was_open boolean;
begin
  if not private.ai_run_cost_is_valid(p_ai_cost_micro_usd, p_ai_cost_calculation_status) then
    raise exception using errcode = '22023', message = 'AI run cost is invalid.';
  end if;
  was_open := private.ai_run_is_open(p_ai_run_id);
  return query select * from private.settle_sourcing_judgement_batch(
    p_job_id, p_batch_index, p_ai_run_id, p_claim_token, p_rows, p_diagnostics,
    p_error_code, p_retryable, p_input_token_count, p_output_token_count,
    0::bigint, p_projection_version
  );
  perform private.record_ai_run_cost(
    p_ai_run_id, was_open, p_ai_cost_micro_usd, p_ai_cost_calculation_status);
end
$function$;

create function private.complete_company_brain_generation(
  p_job_id uuid, p_ai_run_id uuid, p_claim_token uuid, p_output_json jsonb,
  p_draft jsonb, p_input_token_count integer, p_output_token_count integer,
  p_usage_measurement_status text, p_provider_response_id text,
  p_tool_call_count integer, p_ai_cost_micro_usd bigint,
  p_ai_cost_calculation_status text
)
returns table (
  outcome text, version_id uuid, content_state text, item_count integer,
  source_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  was_open boolean;
begin
  if not private.ai_run_cost_is_valid(p_ai_cost_micro_usd, p_ai_cost_calculation_status) then
    raise exception using errcode = '22023', message = 'AI run cost is invalid.';
  end if;
  was_open := private.ai_run_is_open(p_ai_run_id);
  return query select * from private.complete_company_brain_generation(
    p_job_id, p_ai_run_id, p_claim_token, p_output_json, p_draft,
    p_input_token_count, p_output_token_count, p_usage_measurement_status,
    p_provider_response_id, p_tool_call_count
  );
  perform private.record_ai_run_cost(
    p_ai_run_id, was_open, p_ai_cost_micro_usd, p_ai_cost_calculation_status);
end
$function$;

create function private.complete_sourcing_chat_turn(
  p_job_id uuid, p_ai_run_id uuid, p_claim_token uuid, p_spec jsonb,
  p_agent_reply text, p_filters_display_text text, p_criteria_display_text text,
  p_assumptions jsonb, p_output_json jsonb, p_input_token_count integer,
  p_output_token_count integer, p_ai_cost_micro_usd bigint,
  p_ai_cost_calculation_status text, p_preview jsonb, p_web_sources jsonb,
  p_questions jsonb, p_estimate jsonb, p_analysis jsonb, p_turn_intent text,
  p_envelope_version integer, p_components jsonb, p_prompt_text text,
  p_query_plan jsonb, p_turn_cost_micro_usd bigint
)
returns table (
  outcome text, turn_id uuid, strategy_id uuid, result_version_id uuid,
  version_number integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  was_open boolean;
begin
  if not private.ai_run_cost_is_valid(p_ai_cost_micro_usd, p_ai_cost_calculation_status) then
    raise exception using errcode = '22023', message = 'AI run cost is invalid.';
  end if;
  was_open := private.ai_run_is_open(p_ai_run_id);
  return query select * from private.complete_sourcing_chat_turn(
    p_job_id, p_ai_run_id, p_claim_token, p_spec, p_agent_reply,
    p_filters_display_text, p_criteria_display_text, p_assumptions,
    p_output_json, p_input_token_count, p_output_token_count, 0,
    p_preview, p_web_sources, p_questions, p_estimate, p_analysis,
    p_turn_intent, p_envelope_version, p_components, p_prompt_text,
    p_query_plan, p_turn_cost_micro_usd
  );
  perform private.record_ai_run_cost(
    p_ai_run_id, was_open, p_ai_cost_micro_usd, p_ai_cost_calculation_status);
end
$function$;

comment on function private.complete_reply_classification(uuid, uuid, uuid, app.reply_label, text, integer, integer, bigint, text) is
  'PRO-578: complete_reply_classification with the run''s priced cost (micro-USD amount and calculated, unpriced or unknown status) in place of cost_minor. Refuses an inconsistent cost; otherwise settles through the existing door and records the cost on the run that call settled. Worker only.';
comment on function private.complete_message_draft(uuid, uuid, uuid, text, jsonb, integer, integer, bigint, text) is
  'PRO-578: complete_message_draft with the run''s priced cost in place of cost_minor. Refuses an inconsistent cost; otherwise settles through the existing door and records the cost on the run that call settled. Worker only.';
comment on function private.complete_campaign_copy_draft(uuid, uuid, uuid, jsonb, jsonb, jsonb, integer, integer, bigint, text) is
  'PRO-578: complete_campaign_copy_draft with the run''s priced cost in place of cost_minor. Refuses an inconsistent cost; otherwise settles through the existing door and records the cost on the run that call settled. Worker only.';
comment on function private.complete_role_brain_generation(uuid, uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint, text) is
  'PRO-578: complete_role_brain_generation with the run''s priced cost in place of cost_minor. Refuses an inconsistent cost; otherwise settles through the existing door and records the cost on the run that call settled. Worker only.';
comment on function private.complete_role_brain_diff(uuid, uuid, uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint, text) is
  'PRO-578: complete_role_brain_diff with the run''s priced cost in place of cost_minor. Refuses an inconsistent cost; otherwise settles through the existing door and records the cost on the run that call settled. Worker only.';
comment on function private.settle_sourcing_judgement_batch(uuid, integer, uuid, uuid, jsonb, jsonb, text, boolean, integer, integer, bigint, text, integer) is
  'PRO-578: settle_sourcing_judgement_batch with the run''s priced cost in place of cost_minor, for a settled and a failed batch alike. Refuses an inconsistent cost; otherwise settles through the existing door and records the cost on the run that call settled. Worker only.';
comment on function private.complete_company_brain_generation(uuid, uuid, uuid, jsonb, jsonb, integer, integer, text, text, integer, bigint, text) is
  'PRO-578: complete_company_brain_generation with the run''s priced cost, which the existing door could not carry. Refuses an inconsistent cost; otherwise settles through the existing door and records the cost on the run that call settled. Worker only.';
comment on function private.complete_sourcing_chat_turn(uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer, bigint, text, jsonb, jsonb, jsonb, jsonb, jsonb, text, integer, jsonb, text, jsonb, bigint) is
  'PRO-578: the 23-argument complete_sourcing_chat_turn with the run''s priced OpenAI cost (p_ai_cost_micro_usd and status) in place of cost_minor. p_turn_cost_micro_usd stays the turn''s Exa spend. Refuses an inconsistent cost; otherwise settles through the existing door and records the cost on the run that call settled. Worker only.';

revoke all privileges on function
  private.complete_reply_classification(uuid, uuid, uuid, app.reply_label, text, integer, integer, bigint, text),
  private.complete_message_draft(uuid, uuid, uuid, text, jsonb, integer, integer, bigint, text),
  private.complete_campaign_copy_draft(uuid, uuid, uuid, jsonb, jsonb, jsonb, integer, integer, bigint, text),
  private.complete_role_brain_generation(uuid, uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint, text),
  private.complete_role_brain_diff(uuid, uuid, uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint, text),
  private.settle_sourcing_judgement_batch(uuid, integer, uuid, uuid, jsonb, jsonb, text, boolean, integer, integer, bigint, text, integer),
  private.complete_company_brain_generation(uuid, uuid, uuid, jsonb, jsonb, integer, integer, text, text, integer, bigint, text),
  private.complete_sourcing_chat_turn(uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer, bigint, text, jsonb, jsonb, jsonb, jsonb, jsonb, text, integer, jsonb, text, jsonb, bigint)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.complete_reply_classification(uuid, uuid, uuid, app.reply_label, text, integer, integer, bigint, text),
  private.complete_message_draft(uuid, uuid, uuid, text, jsonb, integer, integer, bigint, text),
  private.complete_campaign_copy_draft(uuid, uuid, uuid, jsonb, jsonb, jsonb, integer, integer, bigint, text),
  private.complete_role_brain_generation(uuid, uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint, text),
  private.complete_role_brain_diff(uuid, uuid, uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint, text),
  private.settle_sourcing_judgement_batch(uuid, integer, uuid, uuid, jsonb, jsonb, text, boolean, integer, integer, bigint, text, integer),
  private.complete_company_brain_generation(uuid, uuid, uuid, jsonb, jsonb, integer, integer, text, text, integer, bigint, text),
  private.complete_sourcing_chat_turn(uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer, bigint, text, jsonb, jsonb, jsonb, jsonb, jsonb, text, integer, jsonb, text, jsonb, bigint)
to provena_worker;

-- ---------------------------------------------------------------------------
-- Agent turns
-- ---------------------------------------------------------------------------

alter table app.agent_turns
  add column cost_calculation_status text not null default 'calculated';

-- A turn recorded before this revision with no amount reported none.
update app.agent_turns as turn_row
set cost_calculation_status = 'unknown'
where turn_row.cost_micro_usd is null;

alter table app.agent_turns
  add constraint agent_turns_cost_calculation_check check (
    cost_calculation_status in ('calculated', 'unpriced', 'unknown')
    and (cost_calculation_status = 'calculated') = (cost_micro_usd is not null)
  );

comment on column app.agent_turns.cost_micro_usd is
  'PRO-578: sum of the final steps'' costs in millionths of a US dollar. Starts at 0 and is set only while cost_calculation_status is calculated; it becomes null once a step is unpriced or unknown, and when the turn does not succeed. Never estimated.';
comment on column app.agent_turns.cost_calculation_status is
  'PRO-578: calculated while every recorded step was priced; unpriced once a step ran on a model with no price in force; unknown once a step reported no usage. A turn that is failed, stopped or interrupted, and a turn with no recorded step, settles unknown, because the call that was cut short may have been billed. Unknown outranks unpriced.';

do $step$
declare
  definition text;
  patch record;
  occurrences integer;
begin
  select pg_catalog.pg_get_functiondef(
    'private.record_agent_turn_step(uuid, uuid, uuid, uuid, integer, text, jsonb, jsonb, integer, integer, bigint, boolean)'::pg_catalog.regprocedure
  ) into strict definition;

  for patch in
    select * from (values
      ($m$p_cost_micro_usd bigint, p_final boolean)$m$,
        $r$p_cost_micro_usd bigint, p_final boolean, p_cost_calculation_status text)$r$,
        1),
      ($m$    or (p_cost_micro_usd is not null
      and p_cost_micro_usd not between 0 and 1000000000000)$m$,
        $r$    or not private.ai_run_cost_is_valid(p_cost_micro_usd, p_cost_calculation_status)$r$,
        1),
      ($m$      cost_micro_usd = case
        when turn_row.cost_micro_usd is null or p_cost_micro_usd is null then null
        else turn_row.cost_micro_usd + p_cost_micro_usd
      end$m$,
        $r$      cost_calculation_status = case
        when turn_row.cost_calculation_status = 'unknown'
          or p_cost_calculation_status = 'unknown' then 'unknown'
        when turn_row.cost_calculation_status = 'unpriced'
          or p_cost_calculation_status = 'unpriced' then 'unpriced'
        else 'calculated'
      end,
      cost_micro_usd = case
        when turn_row.cost_calculation_status = 'calculated'
          and p_cost_calculation_status = 'calculated'
          then turn_row.cost_micro_usd + p_cost_micro_usd
      end$r$,
        1)
    ) as patches(marker, replacement, expected_occurrences)
  loop
    occurrences := (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, patch.marker, '')))
      / pg_catalog.length(patch.marker);
    if occurrences <> patch.expected_occurrences then
      raise exception 'Unexpected definition of record_agent_turn_step: found % occurrences of the marker %.',
        occurrences, patch.marker;
    end if;
    definition := pg_catalog.replace(definition, patch.marker, patch.replacement);
  end loop;

  execute definition;
end
$step$;

create or replace function private.record_agent_turn_step(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_turn_id uuid,
  p_runner_token uuid,
  p_step_index integer,
  p_assistant_text text,
  p_display_json jsonb,
  p_provider_state_json jsonb,
  p_input_tokens integer,
  p_output_tokens integer,
  p_cost_micro_usd bigint,
  p_final boolean
)
returns table (outcome text, message_id uuid, message_ordinal integer)
language sql
volatile
security definer
set search_path = ''
as $function$
  select * from private.record_agent_turn_step(
    p_actor_member_id, p_actor_auth_user_id, p_turn_id, p_runner_token,
    p_step_index, p_assistant_text, p_display_json, p_provider_state_json,
    p_input_tokens, p_output_tokens, p_cost_micro_usd, p_final,
    case when p_cost_micro_usd is null then 'unknown' else 'calculated' end
  );
$function$;

do $close$
declare
  definition text;
  patch record;
  occurrences integer;
begin
  select pg_catalog.pg_get_functiondef(
    'private.close_agent_turn(uuid, text, text, text)'::pg_catalog.regprocedure
  ) into strict definition;

  for patch in
    select * from (values
      ($m$    stop_requested_at = case when p_status = 'cancelled' then closed_at end
  where turn_row.id = p_turn_id$m$,
        $r$    stop_requested_at = case when p_status = 'cancelled' then closed_at end,
    cost_calculation_status = case
      when p_status <> 'succeeded' or turn_row.step_count = 0 then 'unknown'
      else turn_row.cost_calculation_status
    end,
    cost_micro_usd = case
      when p_status <> 'succeeded' or turn_row.step_count = 0 then null
      else turn_row.cost_micro_usd
    end
  where turn_row.id = p_turn_id$r$,
        1),
      ($m$    cost_minor = case
      when turn_record.cost_micro_usd is null then 0
      else pg_catalog.ceil(turn_record.cost_micro_usd::numeric / 10000)::bigint
    end,
    cost_calculation_status = case
      when turn_record.cost_micro_usd is null then 'unknown' else 'calculated'
    end,$m$,
        $r$    cost_minor = private.ai_run_cost_minor(turn_record.cost_micro_usd),
    cost_micro_usd = turn_record.cost_micro_usd,
    cost_calculation_status = turn_record.cost_calculation_status,$r$,
        1)
    ) as patches(marker, replacement, expected_occurrences)
  loop
    occurrences := (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, patch.marker, '')))
      / pg_catalog.length(patch.marker);
    if occurrences <> patch.expected_occurrences then
      raise exception 'Unexpected definition of close_agent_turn: found % occurrences of the marker %.',
        occurrences, patch.marker;
    end if;
    definition := pg_catalog.replace(definition, patch.marker, patch.replacement);
  end loop;

  execute definition;
end
$close$;

comment on function private.record_agent_turn_step(uuid, uuid, uuid, uuid, integer, text, jsonb, jsonb, integer, integer, bigint, boolean, text) is
  'PRO-570, PRO-578. Runner write of one assistant step, fenced on the turn''s runner_token and lease: streaming while p_final is false, complete when true. Usage, the step count and the priced cost are added once, on the final write; the cost is an amount with status calculated, or no amount with status unpriced or unknown, and the turn''s status folds unknown over unpriced over calculated. Outcomes: recorded, stale, limit_reached, invalid_request, not_found, actor_forbidden. Web only.';
comment on function private.record_agent_turn_step(uuid, uuid, uuid, uuid, integer, text, jsonb, jsonb, integer, integer, bigint, boolean) is
  'PRO-570, PRO-578. The step door before costs carried a status: a null cost is recorded unknown, any amount calculated. For builds that still call it. Web only.';
comment on function private.close_agent_turn(uuid, text, text, text) is
  'Internal: settles a running turn in one place for complete, fail, stop and interrupt. Sets the status, clears the runner fence, closes streaming messages and running tool calls, finishes the ai_runs row with the turn''s usage and cost (a turn that did not succeed, or recorded no step, is unknown) and moves the conversation''s activity and attention. The caller holds the conversation and turn locks. No grant.';

revoke all privileges on function
  private.record_agent_turn_step(uuid, uuid, uuid, uuid, integer, text, jsonb, jsonb, integer, integer, bigint, boolean, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.record_agent_turn_step(uuid, uuid, uuid, uuid, integer, text, jsonb, jsonb, integer, integer, bigint, boolean, text)
to provena_web;

-- ---------------------------------------------------------------------------
-- Spend read
-- ---------------------------------------------------------------------------

create function private.read_ai_spend_by_member_day(p_from date, p_through date)
returns table (
  usage_day date,
  member_id uuid,
  capability text,
  model text,
  calculated_micro_usd bigint,
  calculated_runs bigint,
  unpriced_runs bigint,
  unknown_runs bigint,
  unrecorded_runs bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_from is null or p_through is null or p_through < p_from
    or p_through - p_from > 92
  then
    raise exception using errcode = '22023', message = 'AI spend range is invalid.';
  end if;

  return query
  select
    (run_row.created_at at time zone 'UTC')::date,
    coalesce(
      agent_turn.requested_by_member_id,
      chat_turn.created_by_member_id,
      copy_draft.created_by_member_id,
      draft_job.requested_by_member_id,
      classification_job.requested_by_member_id
    ),
    run_row.capability,
    run_row.model,
    coalesce(
      pg_catalog.sum(run_row.cost_micro_usd) filter (
        where run_row.cost_calculation_status = 'calculated'
      ), 0
    )::bigint,
    pg_catalog.count(*) filter (where run_row.cost_calculation_status = 'calculated'),
    pg_catalog.count(*) filter (where run_row.cost_calculation_status = 'unpriced'),
    pg_catalog.count(*) filter (where run_row.cost_calculation_status = 'unknown'),
    pg_catalog.count(*) filter (where run_row.cost_calculation_status is null)
  from app.ai_runs as run_row
  left join app.agent_turns as agent_turn on agent_turn.ai_run_id = run_row.id
  left join app.sourcing_chat_turns as chat_turn on chat_turn.ai_run_id = run_row.id
  left join app.campaign_copy_drafts as copy_draft on copy_draft.ai_run_id = run_row.id
  left join app.message_draft_jobs as draft_job on draft_job.ai_run_id = run_row.id
  left join app.reply_classification_jobs as classification_job
    on classification_job.ai_run_id = run_row.id
  where run_row.created_at >= (p_from::timestamp at time zone 'UTC')
    and run_row.created_at < ((p_through + 1)::timestamp at time zone 'UTC')
  group by 1, 2, run_row.capability, run_row.model
  order by 1, 2 nulls last, run_row.capability, run_row.model;
end
$function$;

comment on function private.read_ai_spend_by_member_day(date, date) is
  'PRO-578: read-only AI spend per UTC day (of ai_runs.created_at), Member, capability and model for an inclusive range of at most 93 days: the exact calculated micro-USD and the counts of calculated, unpriced, unknown and unrecorded (no status) runs. The Member is the one who requested the run through the agent turn, sourcing chat turn, campaign copy draft, message draft job or reply classification job; every other capability reports under a null Member. Returns ids and amounts only. Release operator only.';

revoke all privileges on function private.read_ai_spend_by_member_day(date, date)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.read_ai_spend_by_member_day(date, date)
to provena_release_operator;

do $verify$
begin
  if pg_catalog.to_regprocedure('private.record_agent_turn_step(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,integer,integer,bigint,boolean,text)') is null
    or pg_catalog.to_regprocedure('private.read_ai_spend_by_member_day(date,date)') is null
    or pg_catalog.to_regprocedure('private.complete_reply_classification(uuid,uuid,uuid,app.reply_label,text,integer,integer,bigint,text)') is null
    or pg_catalog.to_regprocedure('private.complete_message_draft(uuid,uuid,uuid,text,jsonb,integer,integer,bigint,text)') is null
    or pg_catalog.to_regprocedure('private.complete_campaign_copy_draft(uuid,uuid,uuid,jsonb,jsonb,jsonb,integer,integer,bigint,text)') is null
    or pg_catalog.to_regprocedure('private.complete_role_brain_generation(uuid,uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint,text)') is null
    or pg_catalog.to_regprocedure('private.complete_role_brain_diff(uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint,text)') is null
    or pg_catalog.to_regprocedure('private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint,text,integer)') is null
    or pg_catalog.to_regprocedure('private.complete_company_brain_generation(uuid,uuid,uuid,jsonb,jsonb,integer,integer,text,text,integer,bigint,text)') is null
    or pg_catalog.to_regprocedure('private.complete_sourcing_chat_turn(uuid,uuid,uuid,jsonb,text,text,text,jsonb,jsonb,integer,integer,bigint,text,jsonb,jsonb,jsonb,jsonb,jsonb,text,integer,jsonb,text,jsonb,bigint)') is null
    or pg_catalog.to_regprocedure('private.record_ai_run_cost(uuid,boolean,bigint,text)') is null
    or not exists (
      select 1 from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgrelid = 'app.ai_runs'::pg_catalog.regclass
        and trigger_row.tgname = 'ai_runs_default_cost_status'
        and trigger_row.tgtype & 2 = 2 and trigger_row.tgtype & 16 = 16
        and trigger_row.tgtype & (4 | 8 | 32) = 0
    ) then
    raise exception 'AI run cost objects are incomplete.';
  end if;
end
$verify$;

-- Additive: a nullable column, a widened check, new door signatures beside the
-- old ones, and one update trigger that defaults a settling run to unknown. A build
-- that still calls an existing door records unknown, so the runtime floor
-- stays where it is.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261113230800', '20261101021046', null);

reset search_path;
reset role;

commit;
