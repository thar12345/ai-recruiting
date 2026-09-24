begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- The scoped wrapper's positive gate also hid already-ambiguous creates after
-- sender identity expired or changed. Check scope inside the canonical loader,
-- after it validates the exact immutable serialization and provider liability.
-- Performing or correcting a create still requires the fenced positive recheck.
do $patch$
declare definition text; needle text;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.load_sending_launch_event_pre_scoped(uuid,uuid)'::regprocedure);
  needle := $old$  if p.provider_mapping_id is null
    and not recoverable_ambiguous_effect$old$;
  if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, needle, '')))
    / pg_catalog.length(needle) <> 1 then
    raise exception 'Launch recovery admission boundary changed';
  end if;
  execute pg_catalog.replace(definition, needle, $new$  if not recoverable_ambiguous_effect
    and not private.scoped_sending_positive_scope_allows(p.id) then
    return pg_catalog.jsonb_build_object('outcome', 'blocked', 'reason', 'lifecycle_unavailable');
  end if;

  if p.provider_mapping_id is null
    and not recoverable_ambiguous_effect$new$);
end
$patch$;

create or replace function private.load_sending_launch_event(
  p_transition_id uuid, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  return private.load_sending_launch_event_pre_scoped(p_transition_id, p_correlation_id);
end
$function$;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260921160000', '20260921150000', null);
reset role;
commit;
