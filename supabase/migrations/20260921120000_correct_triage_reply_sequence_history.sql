begin;
set local lock_timeout='5s';
set local statement_timeout='120s';
set role provena_migrator;
set search_path='';

-- Retain the erroneous reducer's immutable evidence, but separately identify the
-- exact duplicate and its one accounted debit. No send, execution or copy is invented.
create table app.triage_reply_send_history_corrections (
 observation_id uuid primary key references app.sending_observations(id) on delete restrict,
 duplicate_message_id uuid not null unique references app.messages(id) on delete restrict,
 triage_reply_send_id uuid not null references app.triage_reply_sends(id) on delete restrict,
 canonical_message_id uuid not null references app.messages(id) on delete restrict,
 ledger_id uuid not null references app.mailbox_send_ledger(id) on delete restrict,
 sent_count_before integer not null check(sent_count_before>0),
 sent_count_after integer not null check(sent_count_after=sent_count_before-1),
 actor_member_id uuid not null references app.members(id) on delete restrict,
 actor_auth_user_id uuid not null,
 correlation_id uuid not null,
 recorded_at timestamptz not null default clock_timestamp(),
 check(duplicate_message_id<>canonical_message_id)
);
alter table app.triage_reply_send_history_corrections enable row level security;
revoke all on app.triage_reply_send_history_corrections from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant select on app.triage_reply_send_history_corrections to provena_backup;
create policy backup_select on app.triage_reply_send_history_corrections for select to provena_backup using(true);
create trigger immutable_triage_history_correction before update or delete on app.triage_reply_send_history_corrections
 for each row execute function private.reject_scoped_sending_authority_mutation();

create function private.correct_triage_reply_send_history(
 p_actor_member_id uuid,p_actor_auth_user_id uuid,p_observation_id uuid,
 p_duplicate_message_id uuid,p_triage_reply_send_id uuid,p_ledger_id uuid,
 p_expected_sent_count integer,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $fn$
declare
 o app.sending_observations%rowtype;e app.sequence_enrollments%rowtype;
 t app.triage_reply_sends%rowtype;d app.messages%rowtype;m app.messages%rowtype;
 l app.mailbox_send_ledger%rowtype;r app.triage_reply_send_history_corrections%rowtype;
 actual_count bigint;first_sent timestamptz;policy_zone text;
begin
 if p_correlation_id is null or p_expected_sent_count is null or p_expected_sent_count<1 then
  return '{"schemaVersion":1,"outcome":"refused"}';end if;
 perform 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active' for share;
 if not found then return '{"schemaVersion":1,"outcome":"refused"}';end if;
 select * into o from app.sending_observations where id=p_observation_id;
 if o.id is null then return '{"schemaVersion":1,"outcome":"refused"}';end if;
 -- Match the canonical reducer's candidacy -> membership -> enrollment -> observation order.
 perform 1 from app.candidacies c join app.sequence_enrollments x on x.candidacy_id=c.id
  where x.id=o.sequence_enrollment_id for key share of c;
 select member.first_sent_at into first_sent from app.campaign_memberships member
  join app.sequence_enrollments x on x.campaign_membership_id=member.id
  where x.id=o.sequence_enrollment_id for update of member;
 select * into e from app.sequence_enrollments where id=o.sequence_enrollment_id for update;
 select * into o from app.sending_observations where id=p_observation_id for update;
 select * into r from app.triage_reply_send_history_corrections where observation_id=p_observation_id;
 if r.observation_id is not null then
  if r.duplicate_message_id is distinct from p_duplicate_message_id or r.triage_reply_send_id is distinct from p_triage_reply_send_id
   or r.ledger_id is distinct from p_ledger_id or r.sent_count_before is distinct from p_expected_sent_count
   or r.actor_member_id<>p_actor_member_id or r.actor_auth_user_id<>p_actor_auth_user_id or r.correlation_id<>p_correlation_id
  then return '{"schemaVersion":1,"outcome":"refused"}';end if;
  return jsonb_build_object('schemaVersion',1,'outcome','replayed','observationId',r.observation_id,
   'duplicateMessageId',r.duplicate_message_id,'canonicalMessageId',r.canonical_message_id,'ledgerId',r.ledger_id,
   'sentCountBefore',r.sent_count_before,'sentCountAfter',r.sent_count_after);
 end if;
 select * into t from app.triage_reply_sends where id=p_triage_reply_send_id for share;
 -- Lock message rows deterministically. Existing messages and all their evidence survive.
 perform 1 from app.messages where id in(p_duplicate_message_id,t.sent_message_id) order by id for update;
 select * into d from app.messages where id=p_duplicate_message_id;
 select * into m from app.messages where id=t.sent_message_id;
 if e.id is null or t.id is null or d.id is null or m.id is null or d.id=m.id
  or e.status<>'replied' or e.channel<>'email'
  or o.kind<>'send' or o.source<>'reconcile' or o.application_state<>'applied' or o.association_state<>'attributed'
  or o.provider_resource_type<>'email' or o.provider_resource_id is null
  or o.sequence_enrollment_id is distinct from e.id or o.provider_connection_id is distinct from e.provider_connection_id
  or o.sequence_step_execution_id is not null or o.campaign_version_id is not null or o.provider_step_ordinal is not null
  or t.status<>'sent' or t.provider_email_id is distinct from o.provider_resource_id
  or t.provider_connection_id is distinct from o.provider_connection_id
  or t.candidacy_id is distinct from e.candidacy_id or t.sending_inbox_id is distinct from e.sending_inbox_id
  or m.external_message_id is distinct from t.provider_email_id or m.sender_actor_kind<>'member'
  or m.direction<>'outbound' or m.channel<>'email' or m.delivery_status<>'sent'
  or m.provider_connection_id is distinct from e.provider_connection_id
  or m.candidacy_id is distinct from e.candidacy_id or m.sender_member_id is distinct from t.requested_by_member_id
  or not exists(select 1 from app.message_participants sender where sender.message_id=m.id and sender.role='from'
   and sender.actor_kind='provider' and sender.sending_inbox_id=e.sending_inbox_id and private.normalize_email(sender.address_snapshot)=o.observed_mailbox_address)
  or d.external_message_id is not null or d.sender_actor_kind<>'provider'
  or d.direction<>'outbound' or d.channel<>'email' or d.delivery_status<>'sent'
  or d.provider_connection_id is distinct from e.provider_connection_id
  or d.candidacy_id is distinct from e.candidacy_id or d.person_id is distinct from e.person_id
  or d.sender_sending_inbox_id is distinct from e.sending_inbox_id or d.conversation_id is distinct from m.conversation_id
  or d.occurred_at is distinct from o.occurred_at or d.sent_at is distinct from o.occurred_at
  or abs(extract(epoch from(t.sent_at-o.occurred_at)))>1
  or first_sent is null or first_sent>=o.occurred_at
  or not exists(select 1 from app.sending_inboxes i where i.id=e.sending_inbox_id and i.email::text=o.observed_mailbox_address)
  or not exists(select 1 from app.message_participants p where p.message_id=m.id and p.role='to'
   and private.normalize_email(p.address_snapshot)=o.observed_lead_email)
  or not exists(select 1 from app.replies reply join app.messages inbound on inbound.id=reply.message_id
   where inbound.conversation_id=d.conversation_id and inbound.direction='inbound' and inbound.occurred_at<o.occurred_at)
  or exists(select 1 from app.sequence_step_executions x where x.message_id in(d.id,m.id))
  or exists(select 1 from app.replies where message_id=d.id)
  or exists(select 1 from app.triage_reply_sends where reply_to_message_id=d.id or sent_message_id=d.id)
  or (select count(*) from app.message_delivery_events where message_id=d.id)<>1
  or not exists(select 1 from app.message_delivery_events where message_id=d.id and sending_observation_id=o.id
   and status='sent' and provider_connection_id=e.provider_connection_id and occurred_at=o.occurred_at)
 then return '{"schemaVersion":1,"outcome":"refused"}';end if;
 select * into l from app.mailbox_send_ledger where id=p_ledger_id for update;
 select send_time_zone into policy_zone from private.current_sending_policy();
 if l.id is null or l.sending_inbox_id is distinct from e.sending_inbox_id
  or l.sent_count is distinct from p_expected_sent_count or l.created_at>o.applied_at
  or l.send_time_zone is distinct from policy_zone or l.policy_day<>(o.occurred_at at time zone l.send_time_zone)::date
  or greatest(coalesce(l.carried_over_count,0),coalesce(l.bounced_count,0),coalesce(l.complained_count,0))>l.sent_count-1
 then return '{"schemaVersion":1,"outcome":"refused"}';end if;
 -- Reconcile the current counter to its retained reduction facts, rather than
 -- guessing that a current positive count necessarily includes this old fact.
 select count(*) into actual_count from app.message_delivery_events delivery
  join app.sending_observations observation on observation.id=delivery.sending_observation_id
  join app.messages message on message.id=delivery.message_id
  where delivery.status='sent' and observation.kind='send' and observation.application_state='applied'
   and message.sender_sending_inbox_id=l.sending_inbox_id
   and (observation.occurred_at at time zone l.send_time_zone)::date=l.policy_day
   and observation.applied_at>=l.created_at
   and not exists(select 1 from app.triage_reply_send_history_corrections correction where correction.observation_id=observation.id);
 if actual_count<>l.sent_count then return '{"schemaVersion":1,"outcome":"refused"}';end if;
 update app.mailbox_send_ledger set sent_count=sent_count-1,updated_at=clock_timestamp() where id=l.id;
 insert into app.triage_reply_send_history_corrections(observation_id,duplicate_message_id,triage_reply_send_id,canonical_message_id,
  ledger_id,sent_count_before,sent_count_after,actor_member_id,actor_auth_user_id,correlation_id)
 values(o.id,d.id,t.id,m.id,l.id,l.sent_count,l.sent_count-1,p_actor_member_id,p_actor_auth_user_id,p_correlation_id);
 insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,before_json,after_json,occurred_at)
 values('sending.triage_reply_history_corrected','sending_observation',o.id,'member',p_actor_member_id,p_correlation_id,
  jsonb_build_object('ledgerId',l.id,'sentCount',l.sent_count),
  jsonb_build_object('ledgerId',l.id,'sentCount',l.sent_count-1,'duplicateMessageId',d.id,'canonicalMessageId',m.id,'triageReplySendId',t.id),clock_timestamp());
 return jsonb_build_object('schemaVersion',1,'outcome','corrected','observationId',o.id,'duplicateMessageId',d.id,
  'canonicalMessageId',m.id,'ledgerId',l.id,'sentCountBefore',l.sent_count,'sentCountAfter',l.sent_count-1);
end $fn$;
revoke all on function private.correct_triage_reply_send_history(uuid,uuid,uuid,uuid,uuid,uuid,integer,uuid)
 from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;
grant execute on function private.correct_triage_reply_send_history(uuid,uuid,uuid,uuid,uuid,uuid,integer,uuid) to provena_release_operator;

do $projection$
declare definition text;needle text;
begin
 definition:=pg_get_functiondef('private.load_triage_thread(uuid,uuid,uuid)'::regprocedure);
 needle:=E'    where message_row.conversation_id = thread_record.id\n  ) as shaped;';
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then raise exception 'Triage correction projection drifted';end if;
 execute replace(definition,needle,E'    where message_row.conversation_id = thread_record.id\n      and not exists(select 1 from app.triage_reply_send_history_corrections correction where correction.duplicate_message_id=message_row.id)\n  ) as shaped;');
 definition:=pg_get_functiondef('private.list_relevant_provisional_sends(uuid,jsonb,integer,integer,bigint)'::regprocedure);
 needle:='        and observation.application_state = ''applied''';
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then raise exception 'Triage correction attribution discovery drifted';end if;
 execute replace(definition,needle,needle||E'\n        and not exists(select 1 from app.triage_reply_send_history_corrections correction where correction.observation_id=observation.id)');
 -- A previously discovered candidate may race the correction. Check again after
 -- the existing membership/enrollment/observation locks, before any attribution.
 definition:=pg_get_functiondef('private.settle_sending_observation_attribution(uuid,uuid,uuid,uuid,text,text,text,timestamptz)'::regprocedure);
 needle:='  -- Stated by the command rather than left to the execution-link check';
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then raise exception 'Triage correction attribution settlement drifted';end if;
 execute replace(definition,needle,E'  if exists(select 1 from app.triage_reply_send_history_corrections correction where correction.observation_id=p_observation_id) then\n    return query select ''conflict''::text;return;\n  end if;\n\n'||needle);
end $projection$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20260921120000','20260921110000',null);
reset role;
commit;
