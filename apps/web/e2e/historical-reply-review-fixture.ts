import { createHash, randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";
import {
  createMembersFixture,
  seedMemberSendingEnrollments,
  seedMemberSendingObservationEvidence,
} from "./outreach-members-fixture";

export type HistoricalReplyReviewFixture = Readonly<{
  conversationId: string;
  olderMessageId: string;
  newerMessageId: string;
  messageIds: readonly [string, string];
  enrollmentIds: readonly [string, string];
  candidateName: string;
  senderAddress: string;
  roleTitle: string;
  olderBody: string;
  newerBody: string;
}>;

async function withClient<T>(
  worker: boolean,
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    connectionString: worker
      ? localWorkerDatabaseUrl
      : resolveLocalDatabaseConnectionUrl(),
    application_name: "provena_e2e_historical_reply_review",
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await client.connect();
    await client.query("begin");
    if (!worker) await client.query("set local role provena_migrator");
    const result = await operation(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end().catch(() => undefined);
  }
}

/**
 * Fresh synthetic history, following triage-fixture.ts: worker intake creates
 * replies and obligations, and accepts the handoff with classification off.
 * The worker's thread-binding producer merges the provider thread. Handled
 * closing facts have no producer that retains both unresolved obligations;
 * 277_historical_reply_review.test.sql models those legacy facts as the
 * migrator. No append-only history is deleted.
 */
export async function createHistoricalReplyReviewFixture(
  memberId: string,
): Promise<HistoricalReplyReviewFixture> {
  const candidateName = "Morgan Historical";
  const fixture = await createMembersFixture(
    memberId,
    [{ name: candidateName, status: "enrolled" }],
    { launched: true },
  );
  const membershipId = fixture.membershipIds[0];
  if (membershipId === undefined)
    throw new Error("Synthetic membership missing");
  await seedMemberSendingEnrollments(fixture.roleId, [
    { membershipId, state: "completed_no_response" },
  ]);
  const liveEnrollmentId = randomUUID();
  const scope = await withClient(false, async (owner) => {
    await owner.query(
      `update app.roles set assigned_member_id=$2 where id=$1`,
      [fixture.roleId, memberId],
    );
    const result = await owner.query<{
      enrollment_id: string;
      person_id: string;
      provider_connection_id: string;
      mailbox_address: string;
      role_title: string;
    }>(
      `select enrollment.id enrollment_id,enrollment.person_id,
        enrollment.provider_connection_id,inbox.email::text mailbox_address,
        role.title role_title
       from app.sequence_enrollments enrollment
       join app.sending_inboxes inbox on inbox.id=enrollment.sending_inbox_id
       join app.roles role on role.id=$2
       where enrollment.campaign_membership_id=$1`,
      [membershipId, fixture.roleId],
    );
    const row = result.rows[0];
    if (row === undefined || result.rows.length !== 1)
      throw new Error("Synthetic historical enrollment missing");
    // Historical enrollment facts use the same fixture-only insert as 276.
    await owner.query(
      `insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
        candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,
        company_id,sending_inbox_id,enrolled_at,idempotency_key)
       select $2,campaign_membership_id,campaign_version_id,candidacy_id,person_id,
        channel,contact_method_id,'active',provider_connection_id,company_id,
        sending_inbox_id,now()-interval '1 day',$3
       from app.sequence_enrollments where id=$1`,
      [
        row.enrollment_id,
        liveEnrollmentId,
        `historical-review:${liveEnrollmentId}`,
      ],
    );
    await owner.query(
      `update app.people set first_name='Morgan',last_name='Historical',full_name=$2 where id=$1`,
      [row.person_id, candidateName],
    );
    return row;
  });
  await seedMemberSendingObservationEvidence(fixture.roleId);
  const senderAddress = `synthetic-${membershipId}@example.test`;
  const threadId = `historical-review-thread-${randomUUID()}`;
  const olderBody =
    "Please clarify which opportunity this older message concerns.";
  const newerBody = "I also need clarification about this newer message.";
  const messageIds: string[] = [];
  for (const [index, body] of [olderBody, newerBody].entries()) {
    const externalId = `historical-review-message-${randomUUID()}`;
    const occurredAt = new Date(Date.now() - (10 - index) * 60_000);
    const correlationId = randomUUID();
    const messageId = await withClient(true, async (worker) => {
      const observed = await worker.query<{ observation_id: string }>(
        `select observation_id from private.record_sending_observation(
          $1,'unattributed_inbound','reconcile',null,'email',$2,$3,null,$4,
          null,null,$5,null,null,$6,null,null,$2,$7,$8,false,$9,$10,false)`,
        [
          scope.provider_connection_id,
          externalId,
          occurredAt,
          createHash("sha256").update(externalId).digest("hex"),
          correlationId,
          scope.mailbox_address,
          threadId,
          body,
          "Historical opportunity",
          senderAddress,
        ],
      );
      const observationId = observed.rows[0]?.observation_id;
      if (observationId === undefined)
        throw new Error("Synthetic observation missing");
      const recorded = await worker.query<{
        message_id: string;
        outcome: string;
      }>(
        `select message_id,outcome from private.record_unattributed_inbound(
          $1,$2,$3,$4,false,$5,$6,$7,$8,$9)`,
        [
          observationId,
          externalId,
          threadId,
          body,
          "Historical opportunity",
          senderAddress,
          scope.mailbox_address,
          occurredAt,
          correlationId,
        ],
      );
      const row = recorded.rows[0];
      if (row?.outcome !== "recorded")
        throw new Error("Synthetic historical reply not recorded");
      return row.message_id;
    });
    const generation = await withClient(false, async (owner) => {
      const result = await owner.query<{ dispatch_generation: number }>(
        `select dispatch_generation from app.reply_classification_handoffs where message_id=$1`,
        [messageId],
      );
      const value = result.rows[0]?.dispatch_generation;
      if (value === undefined)
        throw new Error("Synthetic historical handoff missing");
      return value;
    });
    await withClient(true, async (worker) => {
      const result = await worker.query<{ outcome: string }>(
        `select outcome from private.accept_reply_handoff($1,$2,false,now(),$3)`,
        [messageId, generation, randomUUID()],
      );
      if (result.rows[0]?.outcome !== "accepted")
        throw new Error("Synthetic historical handoff not accepted");
    });
    messageIds.push(messageId);
  }
  const [olderMessageId, newerMessageId] = messageIds;
  if (olderMessageId === undefined || newerMessageId === undefined)
    throw new Error("Synthetic historical replies missing");
  const conversations = await withClient(false, async (owner) => {
    const result = await owner.query<{ conversation_id: string }>(
      `select conversation_id from app.messages where id=any($1::uuid[]) order by occurred_at,id`,
      [[olderMessageId, newerMessageId]],
    );
    if (result.rows.length !== 2)
      throw new Error("Synthetic historical threads missing");
    return result.rows;
  });
  await withClient(true, async (worker) => {
    for (const [index, conversation] of conversations.entries()) {
      const result = await worker.query<{ outcome: string }>(
        `select outcome from private.bind_sending_conversation_thread($1,$2,$3)`,
        [conversation.conversation_id, threadId, scope.provider_connection_id],
      );
      if (result.rows[0]?.outcome !== (index === 0 ? "bound" : "merged"))
        throw new Error("Synthetic historical thread binding failed");
    }
  });
  const conversationId = await withClient(false, async (owner) => {
    const result = await owner.query<{ conversation_id: string }>(
      `select conversation_id from app.messages where id=$1`,
      [newerMessageId],
    );
    const id = result.rows[0]?.conversation_id;
    if (id === undefined)
      throw new Error("Synthetic historical thread missing");
    await owner.query(
      `update app.conversations set triage_state='handled',handled_at=now(),
        handled_by_member_id=$2,close_outcome='dismissed' where id=$1`,
      [id, memberId],
    );
    return id;
  });
  const result: HistoricalReplyReviewFixture = {
    conversationId,
    olderMessageId,
    newerMessageId,
    messageIds: [olderMessageId, newerMessageId],
    enrollmentIds: [scope.enrollment_id, liveEnrollmentId],
    candidateName,
    senderAddress,
    roleTitle: scope.role_title,
    olderBody,
    newerBody,
  };
  const state = await readHistoricalReplyReviewState(result);
  if (
    state.olderPending !== 1 ||
    state.newerPending !== 1 ||
    state.triageState !== "handled"
  )
    throw new Error("Synthetic historical review obligations missing");
  return result;
}

export async function readHistoricalReplyReviewState(
  fixture: HistoricalReplyReviewFixture,
): Promise<
  Readonly<{ olderPending: number; newerPending: number; triageState: string }>
> {
  return withClient(false, async (owner) => {
    const result = await owner.query<{
      older_pending: number;
      newer_pending: number;
      triage_state: string;
      older_enrollment_id: string | null;
    }>(
      `select (select count(*)::integer from app.reply_ownership_hold_obligations
        where message_id=$2 and resolved_at is null) older_pending,
       (select count(*)::integer from app.reply_ownership_hold_obligations
        where message_id=$3 and resolved_at is null) newer_pending,
       (select mapping.sequence_enrollment_id from app.messages message
         join app.enrollment_conversations mapping on mapping.conversation_id=message.conversation_id
         where message.id=$2) older_enrollment_id,
       triage_state from app.conversations where id=$1`,
      [fixture.conversationId, fixture.olderMessageId, fixture.newerMessageId],
    );
    const row = result.rows[0];
    if (row === undefined)
      throw new Error("Synthetic historical thread disappeared");
    return {
      olderPending: row.older_pending,
      newerPending: row.newer_pending,
      triageState: row.triage_state,
      olderEnrollmentId: row.older_enrollment_id,
    };
  });
}
