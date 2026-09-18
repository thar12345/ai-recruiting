begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- The member facet keeps its signature, but each enrollment gains a
-- `triageOutcome` key that an earlier web runtime's exact reader rejects. Only
-- the web reads this document, so the web's own minimum moves to this revision
-- and the stored floor does not.
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260917080000','20260917042941',null);

-- A Members row says how Triage closed the enrollment's thread (T29). The
-- outcome is read from the thread the enrollment was bound to at release, and
-- it outlives a reopen as the thread's own closing facts do. Every stored
-- outcome is projected: which ones produce a row line is the reader's
-- decision, so an outcome added later reaches it as an unknown value rather
-- than disappearing here.
do $patch$
declare
  definition text;
  select_old text := $old$      reply.reply_json
    from scoped_members as membership$old$;
  select_new text := $new$      reply.reply_json,
      triage.outcome_json as triage_outcome_json
    from scoped_members as membership$new$;
  join_old text := $old$      order by reply_row.received_at desc,reply_row.message_id desc limit 1
    ) as reply on true
  )$old$;
  join_new text := $new$      order by reply_row.received_at desc,reply_row.message_id desc limit 1
    ) as reply on true
    left join lateral (
      select pg_catalog.jsonb_build_object(
        'outcome',thread.close_outcome,
        'handledAt',thread.handled_at,
        'reasonSummary',thread.close_reason_summary,
        'reasonSource',thread.close_reason_source
      ) as outcome_json
      from app.enrollment_conversations as binding
      join app.conversations as thread on thread.id=binding.conversation_id
      where binding.sequence_enrollment_id=enrollment.id
        and thread.close_outcome is not null
    ) as triage on true
  )$new$;
  document_old text := $old$        'reply',projected.reply_json)$old$;
  document_new text := $new$        'reply',projected.reply_json,
        'triageOutcome',projected.triage_outcome_json)$new$;
  fragment record;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])'::pg_catalog.regprocedure);
  for fragment in
    select * from (values (select_old,select_new),(join_old,join_new),
      (document_old,document_new)) as pair(old_text,new_text)
  loop
    if (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition,fragment.old_text,'')))
      / pg_catalog.length(fragment.old_text) <> 1 then
      raise exception 'Triage outcome projection requires one exact member projection boundary.';
    end if;
    definition := pg_catalog.replace(definition,fragment.old_text,fragment.new_text);
  end loop;
  execute definition;
end $patch$;

reset search_path;
reset role;
commit;
