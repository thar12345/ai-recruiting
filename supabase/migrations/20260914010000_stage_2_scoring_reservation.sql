-- PRO-217: under cost policy v6 every Stage-2 scoring claim raised a check
-- violation and no attempt was ever written.
--
-- * The Stage-2 attempt reserves the Stage-2 amount of its pinned policy (224
--   milli-USD under v6), but the attempt check still accepted 176 alone.
-- * The work-item insert trigger overwrote the reservation and authorization
--   that Stage-2 registration supplied with the Stage-1 amount, so the Run's
--   Stage-2 ledger would have counted 176 for a 224 attempt.
--
-- An attempt now reserves exactly the amount of its work item's evidence stage
-- under its pinned policy, and a Stage-2 work item carries that amount. Pending
-- Stage-2 work registered before this revision is corrected in place, through
-- the one correction the work-item protection trigger admits, so it can be
-- claimed without a reset. Nothing here calls a provider or activates a row.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260914010000','20260908022000',null);

create function private.pro_217_patch_function(
  p_function pg_catalog.regprocedure,
  p_old text,
  p_new text,
  p_occurrences integer default 1
)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  definition text;
  occurrences integer;
begin
  definition := pg_catalog.pg_get_functiondef(p_function);
  occurrences := (pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition, p_old, '')))
    / pg_catalog.length(p_old);
  if occurrences is distinct from p_occurrences then
    raise exception 'PRO-217 could not patch %: matched % time(s), expected %',
      p_function, occurrences, p_occurrences;
  end if;
  execute pg_catalog.replace(definition, p_old, p_new);
end
$function$;

-- A work item reserves and is authorized for one attempt of its own stage.
select private.pro_217_patch_function(
  'private.prepare_sourcing_evaluation_work()',
  $old$  new.reserved_scoring_milli_credits:=
    policy_record.reserved_cost_milli_usd_per_attempt;
  new.authorized_scoring_milli_usd:=
    policy_record.reserved_cost_milli_usd_per_attempt;$old$,
  $new$  new.reserved_scoring_milli_credits:=(select limits.reserved_cost_milli_usd
    from private.sourcing_scoring_stage_limits(
      policy_record.id,new.evidence_stage) limits);
  new.authorized_scoring_milli_usd:=new.reserved_scoring_milli_credits;$new$
);

-- Stage-2 registration and the enrichment quote read the same stage rule.
select private.pro_217_patch_function(
  'private.register_sourcing_stage_2_evaluation(uuid,uuid,timestamp with time zone)',
  $old$    or reserved+coalesce(policy_record.stage_2_reserved_cost_milli_usd_per_attempt,
      policy_record.reserved_cost_milli_usd_per_attempt)>ceiling then$old$,
  $new$    or reserved+(select limits.reserved_cost_milli_usd
      from private.sourcing_scoring_stage_limits(policy_record.id,2) limits)>ceiling then$new$
);
select private.pro_217_patch_function(
  'private.register_sourcing_stage_2_evaluation(uuid,uuid,timestamp with time zone)',
  $old$    policy_record.id,coalesce(policy_record.stage_2_reserved_cost_milli_usd_per_attempt,
      policy_record.reserved_cost_milli_usd_per_attempt),$old$,
  $new$    policy_record.id,(select limits.reserved_cost_milli_usd
      from private.sourcing_scoring_stage_limits(policy_record.id,2) limits),$new$
);
select private.pro_217_patch_function(
  'private.sourcing_enrichment_request_context(uuid)',
  $old$    'scoringReservationMilliUsd',coalesce(
      scoring_record.stage_2_reserved_cost_milli_usd_per_attempt,
      scoring_record.reserved_cost_milli_usd_per_attempt));$old$,
  $new$    'scoringReservationMilliUsd',(select limits.reserved_cost_milli_usd
      from private.sourcing_scoring_stage_limits(scoring_record.id,2) limits));$new$
);

-- A CHECK cannot read the pinned policy or the work item's stage, so the row
-- check closes the reservation to the two reviewed amounts
-- (sourcingScoringRequestLimits: 4,000 and 8,000 output tokens at the pinned
-- rate card) and the insert trigger below requires the exact stage amount.
alter table app.sourcing_evaluation_attempts
  drop constraint sourcing_evaluation_attempts_reservation_check,
  add constraint sourcing_evaluation_attempts_reservation_check check(
    reserved_cost_micro_usd in (176000,224000)
      and reserved_cost_milli_usd=(reserved_cost_micro_usd+999)/1000
  );

create function private.guard_sourcing_evaluation_attempt_reservation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists(
    select 1
    from app.sourcing_evaluation_work_items work_row
    cross join lateral private.sourcing_scoring_stage_limits(
      new.scoring_cost_policy_id,work_row.evidence_stage) limits
    where work_row.id=new.work_item_id
      and work_row.scoring_cost_policy_id=new.scoring_cost_policy_id
      and work_row.reserved_scoring_milli_credits=new.reserved_cost_milli_usd
      and limits.reserved_cost_micro_usd=new.reserved_cost_micro_usd
      and limits.reserved_cost_milli_usd=new.reserved_cost_milli_usd
  ) then
    raise exception using errcode='23514',
      message='Candidate-scoring attempt reservation does not match its evidence stage.';
  end if;
  return new;
end
$function$;

comment on function private.guard_sourcing_evaluation_attempt_reservation() is
  'An attempt reserves exactly the amount its work item carries, which is the reservation of that evidence stage under the pinned cost policy.';

create trigger sourcing_evaluation_attempts_stage_reservation
before insert on app.sourcing_evaluation_attempts
for each row execute function private.guard_sourcing_evaluation_attempt_reservation();

-- Stage-2 work registered before this revision under a policy with Stage-2
-- limits carries the Stage-1 amount. Its reservation is immutable provenance,
-- so the protection trigger admits exactly one correction: never-claimed
-- first-generation Stage-2 work moves to the Stage-2 reservation of its pinned
-- policy and nothing else on the row changes. Claimed, settled and replaced
-- rows keep what they reserved.
select private.pro_217_patch_function(
  'private.protect_sourcing_evaluation_work()',
  $old$  if tg_op='DELETE' then
    raise exception using errcode='55000',
      message='Candidate-scoring work cannot be deleted.';
  end if;$old$,
  $new$  if tg_op='DELETE' then
    raise exception using errcode='55000',
      message='Candidate-scoring work cannot be deleted.';
  end if;
  if old.evidence_stage=2 and old.work_generation=1
    and old.status in ('awaiting_prompt','pending')
    and old.authorized_scoring_milli_usd=old.reserved_scoring_milli_credits
    and new.authorized_scoring_milli_usd=new.reserved_scoring_milli_credits
    and new.reserved_scoring_milli_credits<>old.reserved_scoring_milli_credits
    and new.reserved_scoring_milli_credits=(select limits.reserved_cost_milli_usd
      from private.sourcing_scoring_stage_limits(
        old.scoring_cost_policy_id,old.evidence_stage) limits)
    and new.lock_version=old.lock_version+1
    and pg_catalog.to_jsonb(new)-array['reserved_scoring_milli_credits',
        'authorized_scoring_milli_usd','updated_at','lock_version']
      =pg_catalog.to_jsonb(old)-array['reserved_scoring_milli_credits',
        'authorized_scoring_milli_usd','updated_at','lock_version']
    and not exists(select 1 from app.sourcing_evaluation_attempts attempt_row
      where attempt_row.work_item_id=old.id) then
    return new;
  end if;$new$
);

drop function private.pro_217_patch_function(pg_catalog.regprocedure, text, text, integer);

-- A repeat run corrects nothing.
create function private.correct_pending_stage_2_scoring_reservations()
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  corrected integer;
begin
  update app.sourcing_evaluation_work_items work_row
  set reserved_scoring_milli_credits=limits.reserved_cost_milli_usd,
    authorized_scoring_milli_usd=limits.reserved_cost_milli_usd,
    updated_at=pg_catalog.transaction_timestamp(),
    lock_version=work_row.lock_version+1
  from app.sourcing_scoring_cost_policies policy_row
  cross join lateral private.sourcing_scoring_stage_limits(policy_row.id,2) limits
  where policy_row.id=work_row.scoring_cost_policy_id
    and work_row.evidence_stage=2
    and work_row.status in ('awaiting_prompt','pending')
    and work_row.work_generation=1
    and work_row.authorized_scoring_milli_usd=work_row.reserved_scoring_milli_credits
    and work_row.reserved_scoring_milli_credits<>limits.reserved_cost_milli_usd
    and not exists(
      select 1 from app.sourcing_evaluation_attempts attempt_row
      where attempt_row.work_item_id=work_row.id
    );
  get diagnostics corrected = row_count;
  return corrected;
end
$function$;

comment on function private.correct_pending_stage_2_scoring_reservations() is
  'Internal repair for PRO-217: gives never-claimed Stage-2 work registered with the Stage-1 amount the Stage-2 reservation of its pinned policy. Returns the number of corrected rows.';

select private.correct_pending_stage_2_scoring_reservations();

revoke all on function private.guard_sourcing_evaluation_attempt_reservation()
from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_web,provena_worker,provena_backup;
revoke all on function private.correct_pending_stage_2_scoring_reservations()
from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_web,provena_worker,provena_backup;

reset search_path;
reset role;
commit;
