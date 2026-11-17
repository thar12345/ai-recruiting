begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create or replace function private.historical_reply_review_candidates(p_message_id uuid)
returns table(enrollment_id uuid, candidacy_id uuid, person_id uuid, company_id uuid,
  role_id uuid, campaign_id uuid, sending_inbox_id uuid)
language sql stable security definer set search_path = '' as $function$
  -- Resolve ownership once per exact reply recipient before joining enrollment details.
  -- Reordering these joins otherwise repeats the historical search for each inbox enrollment.
  with evidence as materialized (
    select message.id as message_id, message.occurred_at as message_occurred_at,
      observation.occurred_at as observation_occurred_at,
      observation.provider_connection_id, observation.observed_mailbox_address,
      observation.observed_lead_email, inbox.id as inbox_id, inbox.company_id,
      (select sender.address_snapshot from app.message_participants sender
        where sender.message_id=message.id and sender.role='from'
        order by sender.ordinal limit 1) as sender_address
    from app.replies reply
    join app.messages message on message.id=reply.message_id
    join app.sending_observations observation on observation.id=reply.sending_observation_id
      and observation.provider_connection_id=message.provider_connection_id
    join app.message_participants recipient on recipient.message_id=message.id and recipient.role='to'
    join app.sending_inboxes inbox on inbox.id=recipient.sending_inbox_id
      and inbox.provider_connection_id=observation.provider_connection_id
      and private.normalize_email(inbox.email::text)=observation.observed_mailbox_address
    where reply.message_id=p_message_id and reply.match_status='unmatched'
      and message.direction='inbound' and message.channel='email'
      and observation.sequence_enrollment_id is null
  ), candidates as materialized (
    select evidence.*, candidate.sequence_enrollment_id
    from evidence
    cross join lateral private.reply_ownership_candidates(evidence.provider_connection_id,
      evidence.observed_mailbox_address,evidence.observed_lead_email,evidence.sender_address) candidate
  )
  select e.id,e.candidacy_id,e.person_id,e.company_id,m.role_id,m.campaign_id,e.sending_inbox_id
  from candidates candidate
  join app.sequence_enrollments e on e.id=candidate.sequence_enrollment_id
    and e.company_id=candidate.company_id and e.sending_inbox_id=candidate.inbox_id
  join app.sending_address_ownership ownership on ownership.sequence_enrollment_id=e.id
    and ownership.claimed_at<=candidate.observation_occurred_at
    and ownership.claimed_at<=candidate.message_occurred_at
  join app.campaign_memberships m on m.id=e.campaign_membership_id
    and m.candidacy_id=e.candidacy_id and m.person_id=e.person_id;
$function$;

comment on function private.historical_reply_review_candidates(uuid) is
  'Exact historical enrollment choices from reply provider, recipient mailbox and address evidence; resolves ownership once before joining enrollment details.';

DO $check$
begin
  if pg_catalog.to_regprocedure('private.reply_ownership_candidates(uuid,text,text,text)') is null
    or pg_catalog.to_regprocedure('private.load_historical_reply_reviews(uuid,uuid,uuid)') is null then
    raise exception 'Historical reply review dependencies missing';
  end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261117094324','20261117030958',null);
reset search_path;
reset role;
commit;
