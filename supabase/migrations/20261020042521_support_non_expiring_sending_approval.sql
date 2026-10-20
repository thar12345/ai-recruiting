begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Existing bounded approvals remain bounded. Only an explicit operator request
-- records a null expiry; credential/workspace binding and revocation still apply.
alter table app.sending_release_capability_evidence
  alter column valid_until drop not null,
  drop constraint sending_release_capability_evidence_window_check,
  add constraint sending_release_capability_evidence_window_check check (
    observed_at <= recorded_at + interval '1 minute'
    and (valid_until is null or (
      valid_until > recorded_at and valid_until <= observed_at + interval '90 days'
    ))
  );
alter table app.sending_release_authorizations
  alter column valid_until drop not null,
  drop constraint sending_release_authorizations_window_check,
  add constraint sending_release_authorizations_window_check check (
    valid_from <= authorized_at + interval '1 minute'
    and (valid_until is null or (
      valid_until > authorized_at and valid_until <= valid_from + interval '30 days'
    ))
  );

comment on column app.sending_release_capability_evidence.valid_until is
  'Null means explicitly recorded non-expiring evidence for the exact credential and workspace. A finite expiry retains the 90-day evidence limit.';
comment on column app.sending_release_authorizations.valid_until is
  'Null means explicit approval until revoked or invalidated by provider binding or evidence. A finite expiry retains the 30-day authorization limit.';
comment on table app.sending_release_authorizations is
  'Append-only Member approval for ordinary sending release, pinned to exact capability evidence and provider workspace. Expiry is optional; revocation and runtime checks remain mandatory.';

-- Patch the original effect helper so the scoped-grant wrapper and all existing
-- locking, freshness, idempotency and privilege boundaries remain intact.
-- PostgreSQL's function validator requires EXECUTE during replacement. Restore
-- the operator-only and worker-only ACLs before this transaction commits.
grant execute on function
  private.record_sending_release_capability_evidence(uuid,text,text,text[],timestamptz,timestamptz,text,uuid,uuid),
  private.authorize_sending_release(uuid,uuid,text,timestamptz,timestamptz,uuid,uuid),
  private.current_sending_release_authority(uuid,text)
to provena_migrator;

do $expiry_checks$
declare
  patch record;
  definition text;
begin
  for patch in select * from (values
    ('private.record_sending_release_capability_evidence(uuid,text,text,text[],timestamptz,timestamptz,text,uuid,uuid)',
      $before$or p_capabilities is null or p_observed_at is null or p_valid_until is null$before$,
      $after$or p_capabilities is null or p_observed_at is null$after$),
    ('private.record_sending_release_capability_evidence(uuid,text,text,text[],timestamptz,timestamptz,text,uuid,uuid)',
      $before$or p_valid_until <= now_value
    or p_valid_until > p_observed_at + interval '90 days'$before$,
      $after$or (p_valid_until is not null and (p_valid_until <= now_value
      or p_valid_until > p_observed_at + interval '90 days'))$after$),
    ('private.authorize_sending_release(uuid,uuid,text,timestamptz,timestamptz,uuid,uuid)',
      $before$or p_reason is null or p_valid_from is null or p_valid_until is null$before$,
      $after$or p_reason is null or p_valid_from is null$after$),
    ('private.authorize_sending_release(uuid,uuid,text,timestamptz,timestamptz,uuid,uuid)',
      $before$and existing.valid_until = p_valid_until$before$,
      $after$and existing.valid_until is not distinct from p_valid_until$after$),
    ('private.authorize_sending_release(uuid,uuid,text,timestamptz,timestamptz,uuid,uuid)',
      $before$or p_valid_until <= now_value
    or p_valid_until > p_valid_from + interval '30 days'
    or p_valid_until > evidence.valid_until
    or evidence.valid_until <= now_value$before$,
      $after$or (p_valid_until is not null and (p_valid_until <= now_value
      or p_valid_until > p_valid_from + interval '30 days'))
    or (evidence.valid_until is not null and (p_valid_until is null
      or p_valid_until > evidence.valid_until or evidence.valid_until <= now_value))$after$),
    ('private.current_sending_release_authority(uuid,text)',
      $before$and authorization_row.valid_until > now_value$before$,
      $after$and (authorization_row.valid_until is null or authorization_row.valid_until > now_value)$after$),
    ('private.current_sending_release_authority(uuid,text)',
      $before$and evidence.valid_until > now_value$before$,
      $after$and (evidence.valid_until is null or evidence.valid_until > now_value)$after$),
    ('private.admit_sending_release_effect_pre_scoped(uuid,uuid,bigint,uuid,bigint,text,uuid)',
      $before$or authorization_row.valid_until <= now_value$before$,
      $after$or (authorization_row.valid_until is not null and authorization_row.valid_until <= now_value)$after$),
    ('private.admit_sending_release_effect_pre_scoped(uuid,uuid,bigint,uuid,bigint,text,uuid)',
      $before$or evidence_row.valid_until <= now_value$before$,
      $after$or (evidence_row.valid_until is not null and evidence_row.valid_until <= now_value)$after$),
    ('private.load_campaign_sending_state_v2(uuid,uuid,uuid)',
      $before$and authorization_row.valid_until > now_value$before$,
      $after$and (authorization_row.valid_until is null or authorization_row.valid_until > now_value)$after$),
    ('private.load_campaign_sending_state_v2(uuid,uuid,uuid)',
      $before$and evidence.valid_until > now_value$before$,
      $after$and (evidence.valid_until is null or evidence.valid_until > now_value)$after$)
  ) as changes(signature,before_text,after_text)
  loop
    definition := pg_catalog.pg_get_functiondef(patch.signature::pg_catalog.regprocedure);
    if (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition,patch.before_text,'')))
      / pg_catalog.length(patch.before_text) <> 1 then
      raise exception 'Sending expiry check must match exactly once in %.', patch.signature;
    end if;
    execute pg_catalog.replace(definition,patch.before_text,patch.after_text);
  end loop;
end
$expiry_checks$;

revoke execute on function
  private.record_sending_release_capability_evidence(uuid,text,text,text[],timestamptz,timestamptz,text,uuid,uuid),
  private.authorize_sending_release(uuid,uuid,text,timestamptz,timestamptz,uuid,uuid),
  private.current_sending_release_authority(uuid,text)
from provena_migrator;

do $check$
begin
  if (select pg_catalog.count(*) from pg_catalog.pg_attribute
      where attrelid in ('app.sending_release_capability_evidence'::pg_catalog.regclass,
        'app.sending_release_authorizations'::pg_catalog.regclass)
        and attname = 'valid_until' and not attnotnull and not attisdropped) <> 2
    or pg_catalog.to_regprocedure('private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid)') is null
    or pg_catalog.to_regprocedure('private.revoke_sending_release_authorization(uuid,uuid,text,uuid,uuid)') is null then
    raise exception 'Non-expiring sending approval prerequisites missing.';
  end if;
end
$check$;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261020042521','20261019064524',null);

reset search_path;
reset role;
commit;
