begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Additive: the member facet keeps its signature and document shape, so an
-- older runtime reads this database unchanged and the stored floor does not move.
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260917043000','20260917042941',null);

-- record_unattributed_inbound writes an unmatched reply with no Company or Role
-- and records the receiving mailbox only as its `to` participant, so the Role
-- column could never select one and the count was always zero. The Role is the
-- receiving mailbox's domain's Role, the same join Triage resolves an unmatched
-- thread through. A retired mailbox or domain keeps its Role, so a reply to one
-- still counts there, as it still resolves there for Triage.
do $patch$
declare
  definition text;
  old_fragment text := $old$  select pg_catalog.count(*)::integer into unmatched_count
  from app.replies as reply_row
  join app.messages as message on message.id=reply_row.message_id
  where message.role_id=role_id_value and reply_row.match_status='unmatched';$old$;
  new_fragment text := $new$  select pg_catalog.count(*)::integer into unmatched_count
  from app.replies as reply_row
  where reply_row.match_status='unmatched'
    and exists(select 1 from app.message_participants as recipient
      join app.sending_inboxes as inbox on inbox.id=recipient.sending_inbox_id
      join app.sending_domains as domain on domain.id=inbox.sending_domain_id
      where recipient.message_id=reply_row.message_id and recipient.role='to'
        and domain.role_id=role_id_value);$new$;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition,old_fragment,'')))
    / pg_catalog.length(old_fragment) <> 1 then
    raise exception 'Unmatched reply Role derivation requires one exact member projection boundary.';
  end if;
  execute pg_catalog.replace(definition,old_fragment,new_fragment);
end $patch$;

reset search_path;
reset role;
commit;
