begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';
do $preflight$
begin
  if pg_catalog.to_regclass('app.outbox_events') is null
    or pg_catalog.to_regprocedure(
      'private.recover_company_brain_generations(integer)'
    ) is null then
    raise exception using errcode = '23514',
      message = 'Company Brain outbox recovery prerequisites are unavailable.';
  end if;
end
$preflight$;
create function private.enforce_company_brain_outbox_causation()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  payload_causation text := new.payload_json ->> 'causationId';
  parsed_causation uuid;
begin
  if new.event_type <> 'provena/company-brain.generate.requested.v1' then
    return new;
  end if;
  if payload_causation is null then
    if new.causation_id is not null then
      raise exception using errcode = '23514',
        message = 'Company Brain outbox causation is inconsistent.';
    end if;
    return new;
  end if;
  begin
    parsed_causation := payload_causation::uuid;
  exception when invalid_text_representation then
    raise exception using errcode = '23514',
      message = 'Company Brain outbox causation is invalid.';
  end;
  if new.causation_id is null then
    new.causation_id := parsed_causation;
  elsif new.causation_id is distinct from parsed_causation then
    raise exception using errcode = '23514',
      message = 'Company Brain outbox causation is inconsistent.';
  end if;
  return new;
end
$function$;
revoke all privileges on function
  private.enforce_company_brain_outbox_causation()
from public, anon, authenticated, service_role, authenticator,
  provena_web, provena_worker, provena_backup;
update app.outbox_events
set causation_id = (payload_json ->> 'causationId')::uuid
where event_type = 'provena/company-brain.generate.requested.v1'
  and causation_id is null
  and payload_json ->> 'causationId' is not null;
create trigger company_brain_outbox_causation_consistency
before insert or update of event_type, payload_json, causation_id
on app.outbox_events
for each row execute function private.enforce_company_brain_outbox_causation();
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260904220000', '20260904200000', null);
reset search_path;
reset role;
commit;
