import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

import type { Client } from "pg";

export async function verifyHistoryRepairRace(
  owner: Client,
  first: Client,
  second: Client,
  id: Readonly<{
    auth: string;
    member: string;
    enrollment: string;
    providerCampaign: string;
    inbox: string;
    company: string;
    correlation: string;
  }>,
  connectionId: string,
): Promise<void> {
  const resource = `repair-${randomUUID()}`;
  const occurredAt = new Date();
  const callbackAt = new Date(occurredAt.getTime() + 482);
  const digest = (value: string) =>
    createHash("sha256").update(value).digest("hex");
  await owner.query("set role provena_migrator");
  const scopeResult = await owner.query<{ mailbox: string; recipient: string }>(
    `select inbox.email::text mailbox,ownership.normalized_email recipient
     from app.sending_address_ownership ownership
     join app.sending_inboxes inbox on inbox.id=ownership.sending_inbox_id
     where ownership.sequence_enrollment_id=$1`,
    [id.enrollment],
  );
  const scope = scopeResult.rows[0];
  assert(scope !== undefined);
  const mapping = randomUUID();
  await owner.query(
    `insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,internal_id,external_id,metadata_json,first_seen_at)
     values($1,$2,'campaign','provider_campaign',$3::uuid,$3::uuid::text,'{}',now())`,
    [mapping, connectionId, id.providerCampaign],
  );
  await owner.query(
    "update app.provider_campaigns set provider_mapping_id=$2 where id=$1",
    [id.providerCampaign, mapping],
  );
  const ledgerResult = await owner.query<{ id: string }>(
    `insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,policy_snapshot_json,
       send_time_zone,window_start_at,window_end_at,total_allowance,ramp_day,sent_count)
     select $1,$2,(now() at time zone p.send_time_zone)::date,
       jsonb_set('{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5,6,7],"windowStartMinute":0,"windowEndMinute":1439},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}'::jsonb,
         '{dayPolicy,timeZone}',to_jsonb(p.send_time_zone)),p.send_time_zone,
       ((now() at time zone p.send_time_zone)::date::timestamp at time zone p.send_time_zone),
       (((now() at time zone p.send_time_zone)::date::timestamp+interval '23 hours 59 minutes') at time zone p.send_time_zone),30,1,0
     from private.current_sending_policy() p returning id`,
    [id.company, id.inbox],
  );
  const ledgerId = ledgerResult.rows[0]?.id;
  assert(ledgerId !== undefined);
  const canonical = await owner.query<{ observation_id: string }>(
    `select observation_id from private.record_sending_observation(
       $1,'send','reconcile',null,'email',$2,$3,$3,$4,$5,null,$6,null,$7,$8,$9,null)`,
    [
      connectionId,
      resource,
      occurredAt,
      digest(`${resource}:history`),
      id.enrollment,
      id.correlation,
      id.providerCampaign,
      scope.mailbox,
      scope.recipient,
    ],
  );
  const canonicalObservation = canonical.rows[0]?.observation_id;
  assert(canonicalObservation !== undefined);
  const sent = await owner.query<{ message_id: string; outcome: string }>(
    `select outcome,message_id from private.record_send_confirmed($1,$2,null,null,null,$3,null,$4)`,
    [id.enrollment, canonicalObservation, occurredAt, id.correlation],
  );
  assert.equal(sent.rows[0]?.outcome, "recorded");
  const canonicalMessage = sent.rows[0]?.message_id;
  assert(canonicalMessage !== undefined);
  const webhookId = randomUUID();
  const dedupeId = randomUUID();
  await owner.query(
    `insert into app.webhook_dedupe_keys(id,provider_connection_id,event_type,payload_sha256,dedupe_key,expires_at)
     values($1,$2,'email_sent',$3,$3,now()+interval '7 days')`,
    [dedupeId, connectionId, digest(`${resource}:webhook`)],
  );
  await owner.query(
    `insert into app.webhook_inbox(id,provider_connection_id,provider,webhook_dedupe_key_id,event_type,
       payload_json,payload_sha256,signature_verified_at,received_at,next_attempt_at,retention_expires_at,correlation_id)
     values($1,$2,'instantly',$3,'email_sent','{}',$4,now(),now(),now(),now()+interval '30 days',$5)`,
    [
      webhookId,
      connectionId,
      dedupeId,
      digest(`${resource}:webhook`),
      id.correlation,
    ],
  );
  const callback = await owner.query<{ observation_id: string }>(
    `select observation_id from private.record_sending_observation(
       $1,'send','webhook',$2,'email',$3,$4,$4,$5,$6,null,$7,null,$8,$9,$10,null)`,
    [
      connectionId,
      webhookId,
      resource,
      callbackAt,
      digest(`${resource}:webhook`),
      id.enrollment,
      id.correlation,
      id.providerCampaign,
      scope.mailbox,
      scope.recipient,
    ],
  );
  const duplicateObservation = callback.rows[0]?.observation_id;
  assert(duplicateObservation !== undefined);
  const duplicateMessage = randomUUID();
  // Reconstruct persisted legacy facts without weakening the current reducer.
  await owner.query(
    `insert into app.messages select (jsonb_populate_record(null::app.messages,to_jsonb(message)||jsonb_build_object(
       'id',$2::uuid,'external_message_id',$3::text,'occurred_at',$4::timestamptz,'sent_at',$4::timestamptz))).*
     from app.messages message where id=$1`,
    [canonicalMessage, duplicateMessage, resource, callbackAt],
  );
  await owner.query(
    `insert into app.message_delivery_events(message_id,status,provider_connection_id,occurred_at,sending_observation_id)
     values($1,'sent',$2,$3,$4)`,
    [duplicateMessage, connectionId, callbackAt, duplicateObservation],
  );
  await owner.query(
    "select private.mark_sending_observation_applied($1,clock_timestamp())",
    [duplicateObservation],
  );
  await owner.query(
    "update app.mailbox_send_ledger set sent_count=sent_count+1 where id=$1",
    [ledgerId],
  );
  await owner.query(
    `select * from private.acknowledge_sending_outbound_evidence($1,$2,$3,$4,$5,$6,'0_0_0',
       'Synthetic subject','<p>Synthetic body</p>',$7,$7,'unresolved',array[$8::uuid],
       'execution_evidence_not_found',clock_timestamp())`,
    [
      connectionId,
      resource,
      `${resource}-rfc`,
      id.providerCampaign,
      scope.mailbox,
      scope.recipient,
      occurredAt,
      canonicalObservation,
    ],
  );
  await owner.query("reset role");
  await owner.query(
    "grant provena_release_operator to postgres with inherit false, set true",
  );
  await Promise.all([
    first.query("set role provena_release_operator"),
    second.query("set role provena_release_operator"),
  ]);
  const args = [
    id.member,
    id.auth,
    duplicateObservation,
    canonicalObservation,
    duplicateMessage,
    canonicalMessage,
    ledgerId,
    2,
    id.correlation,
  ];
  const repairSql =
    "select private.correct_duplicate_physical_send_history($1,$2,$3,$4,$5,$6,$7,$8,$9)->>'outcome' outcome";
  await first.query("begin");
  const winner = await first.query<{ outcome: string }>(repairSql, args);
  assert.equal(winner.rows[0]?.outcome, "corrected");
  const pid = await second.query<{ pid: number }>(
    "select pg_backend_pid() pid",
  );
  const pending = second.query<{ outcome: string }>(repairSql, args);
  await new Promise((resolve) => setTimeout(resolve, 200));
  const blocked = await owner.query<{ blocked: boolean }>(
    "select cardinality(pg_blocking_pids($1::integer))>0 blocked",
    [pid.rows[0]?.pid],
  );
  assert.equal(blocked.rows[0]?.blocked, true);
  await first.query("commit");
  assert.equal((await pending).rows[0]?.outcome, "replayed");
  const state = await owner.query<{
    sent: number;
    receipts: number;
    deliveries: number;
  }>(
    `select (select sent_count from app.mailbox_send_ledger where id=$1) sent,
       (select count(*)::integer from app.sending_history_corrections where observation_id=$2) receipts,
       (select count(*)::integer from app.message_delivery_events where sending_observation_id=any($3::uuid[])) deliveries`,
    [
      ledgerId,
      duplicateObservation,
      [duplicateObservation, canonicalObservation],
    ],
  );
  assert.deepEqual(state.rows[0], { sent: 1, receipts: 1, deliveries: 2 });
  const evidenceResult = await owner.query<{
    id: string;
    retention_expires_at: Date;
  }>(
    "select id,retention_expires_at from app.sending_outbound_evidence_acknowledgements where provider_connection_id=$1 and provider_resource_id=$2",
    [connectionId, resource],
  );
  const retained = evidenceResult.rows[0];
  assert(retained !== undefined);
  await owner.query(
    "grant provena_worker to postgres with inherit false, set true",
  );
  await Promise.all([
    first.query("set role provena_worker"),
    second.query("set role provena_worker"),
  ]);
  const retrySql =
    "select outcome from private.retry_retained_sending_attribution($1,$2)";
  const retryAt = new Date();
  await first.query("begin");
  const retryWinner = await first.query<{ outcome: string }>(retrySql, [
    retained.id,
    retryAt,
  ]);
  assert.equal(retryWinner.rows[0]?.outcome, "unresolved");
  const retryPending = second.query<{ outcome: string }>(retrySql, [
    retained.id,
    retryAt,
  ]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  const retryBlocked = await owner.query<{ blocked: boolean }>(
    "select cardinality(pg_blocking_pids($1::integer))>0 blocked",
    [pid.rows[0]?.pid],
  );
  assert.equal(retryBlocked.rows[0]?.blocked, true);
  await first.query("commit");
  assert.equal((await retryPending).rows[0]?.outcome, "ineligible");
  const retryState = await owner.query<{
    sent: number;
    retention_expires_at: Date;
    attribution_retry_at: Date;
  }>(
    "select (select sent_count from app.mailbox_send_ledger where id=$1) sent,retention_expires_at,attribution_retry_at from app.sending_outbound_evidence_acknowledgements where id=$2",
    [ledgerId, retained.id],
  );
  assert.equal(retryState.rows[0]?.sent, 1);
  assert.equal(
    retryState.rows[0]?.retention_expires_at.valueOf(),
    retained.retention_expires_at.valueOf(),
  );
  assert.equal(
    retryState.rows[0]?.attribution_retry_at.valueOf(),
    retryAt.valueOf() + 300_000,
  );
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    "select membership.id from app.campaign_memberships membership join app.sequence_enrollments enrollment on enrollment.campaign_membership_id=membership.id where enrollment.id=$1 for update of membership",
    [id.enrollment],
  );
  const lockOrderPending = second.query<{ outcome: string }>(retrySql, [
    retained.id,
    new Date(retryAt.valueOf() + 300_000),
  ]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  const lockOrderBlocked = await owner.query<{ blocked: boolean }>(
    "select cardinality(pg_blocking_pids($1::integer))>0 blocked",
    [pid.rows[0]?.pid],
  );
  assert.equal(lockOrderBlocked.rows[0]?.blocked, true);
  // An operator holding the enrollment must still be able to read its evidence.
  await owner.query(
    "select id from app.sending_outbound_evidence_acknowledgements where id=$1 for share nowait",
    [retained.id],
  );
  await owner.query("commit");
  assert.equal((await lockOrderPending).rows[0]?.outcome, "unresolved");
}
