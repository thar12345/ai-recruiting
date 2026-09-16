begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260914060000','20260908022000',null);

-- A late reply is an independent fact: record_reply deliberately retains a
-- completed/stopped historical execution. The protected member projection must
-- not keep counting that member as "No response". Retain all actor, campaign,
-- membership and conversation scope checks, and change no execution state.
do $patch$
declare
  definition text;
  old_fragment text := $old$      when projected.base_status in ('enrolled','completed') then
        case projected.enrollment_status$old$;
  new_fragment text := $new$      when projected.base_status='completed'
        and projected.reply_json->>'matchStatus' in ('matched','manually_matched') then
        pg_catalog.jsonb_build_object('baseStatus','completed','bucket','replied')
      when projected.base_status in ('enrolled','completed') then
        case projected.enrollment_status$new$;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition,old_fragment,'')))
    / pg_catalog.length(old_fragment) <> 1 then
    raise exception 'Late reply projection requires one exact member summary boundary.';
  end if;
  execute pg_catalog.replace(definition,old_fragment,new_fragment);
end $patch$;

reset search_path;
reset role;
commit;
