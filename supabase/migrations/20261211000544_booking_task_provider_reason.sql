-- PRO-827: the Tasks screen names the booking provider on the ambiguous-booking
-- and unhealthy-connection tasks. The deployed task reader accepts an exact key
-- set, so the provider travels in the existing reason value for those two kinds
-- rather than in a new key. Every other kind's document is unchanged.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $check$
begin
  if pg_catalog.to_regprocedure('private.slack_task_document(uuid)') is null
    or pg_catalog.to_regclass('app.meeting_bookings') is null
    or pg_catalog.to_regclass('app.provider_connections') is null
    or not exists (select 1 from pg_catalog.pg_attribute
      where attrelid = 'app.meeting_bookings'::pg_catalog.regclass and attname = 'provider' and not attisdropped) then
    raise exception 'booking task provider reason prerequisites are missing';
  end if;
end
$check$;

create or replace function private.slack_task_document(p_task_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object('id',t.id,'type',t.type,'status',t.status,'companyId',t.company_id,
    'companyName',co.name,'companySlug',co.slug,'roleId',t.role_id,'roleTitle',r.title,
    'hiringManagerName',nullif(pg_catalog.btrim(r.hiring_manager_name),''),
    'candidacyId',t.candidacy_id,'submissionId',t.submission_id,
    'candidateName',coalesce(s.delivery_snapshot_json->>'candidateName',person.full_name),
    'conversationId',m.conversation_id,'cardUrl',s.card_permalink,'createdAt',t.created_at,
    'dismissedAt',t.dismissed_at,'reason',case t.type
      when 'client_passed' then coalesce((select case when c.decision='pass' then c.note_text end
        from app.submission_decision_corrections c where c.submission_id=s.id
        order by c.submission_lock_version desc limit 1),
        private.slack_decision_document(s.id)->'reasonLabels'->>0,
        private.slack_decision_document(s.id)->>'note')
      when 'submission_delivery_failed' then s.delivery_last_error
      when 'slack_channel_unhealthy' then (select health_reason from app.slack_channels where company_id=t.company_id and retired_at is null limit 1)
      when 'booking_ambiguous' then (select b.provider from app.meeting_bookings b
        where b.id::text=pg_catalog.split_part(t.dedupe_key,':',2))
      when 'booking_connection_unhealthy' then (select pc.provider from app.provider_connections pc
        where pc.id::text=pg_catalog.split_part(t.dedupe_key,':',2)
          and pc.provider in ('calcom','calendly','google_calendar'))
      else null end,'postedAt',s.posted_at,'businessDays',case when s.posted_at is not null then private.slack_business_days(s.posted_at,pg_catalog.transaction_timestamp()) end)
  from app.operator_tasks t join app.companies co on co.id=t.company_id left join app.roles r on r.id=t.role_id
    left join app.submissions s on s.id=t.submission_id left join app.candidacies candidate on candidate.id=t.candidacy_id
    left join app.people person on person.id=candidate.person_id left join app.messages m on m.id=s.submitted_from_reply_message_id
  where t.id=p_task_id
$function$;

comment on function private.slack_task_document(uuid) is
  'Internal. One operator task as the Tasks screen reads it. For booking_ambiguous and booking_connection_unhealthy, reason carries the booking provider code (calcom, calendly or google_calendar), or null when the booking or connection is gone, because the deployed reader accepts an exact key set and a new key would break it. No grant.';

revoke all privileges on function private.slack_task_document(uuid) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261211000544', '20261130133859', null);

reset search_path;
reset role;
commit;
