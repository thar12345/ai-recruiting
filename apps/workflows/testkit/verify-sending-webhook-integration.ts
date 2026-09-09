import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { Client, types as pgTypes } from "pg";

import {
  createEnrollmentControlRepository,
  createSendingReplyRepository,
  createSendingWebhookRepository,
  type SendingWebhookQueryExecutor,
} from "@provena/database";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../../../scripts/database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../../../scripts/database/local-supabase-topology.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";
import { createInstantlyWebhookHandler } from "../src/app/api/webhooks/instantly/[connectionPublicId]/handler.js";
import {
  createProcessWebhookInbox,
  type ProcessWebhookInboxDatabase,
} from "../src/inngest/process-webhook-inbox.js";

const failureMessage =
  "The local sending-webhook workflow integration check failed.";

function fail(): never {
  throw new Error(failureMessage);
}

function inngest(): Inngest {
  return new Inngest({
    id: "sending-webhook-runtime-proof",
    isDev: true,
    fetch: async () => {
      throw new Error("sending_webhook_test_network_forbidden");
    },
  });
}

function executor(client: Client): SendingWebhookQueryExecutor {
  return async (strings, ...values) => {
    let text = strings[0] ?? "";
    for (let index = 0; index < values.length; index += 1) {
      text += "$" + String(index + 1) + (strings[index + 1] ?? "");
    }
    const result = await client.query(text, values as unknown[]);
    return result.rows;
  };
}

type MatchedReplyFixture = Readonly<{
  authUserId: string;
  campaignId: string;
  campaignVersionId: string;
  candidacyId: string;
  candidateEventId: string;
  companyId: string;
  contactMethodId: string;
  enrollmentId: string;
  externalCampaignId: string;
  inboxId: string;
  leadEmail: string;
  mailboxAddress: string;
  memberId: string;
  membershipId: string;
  personId: string;
  providerCampaignId: string;
  providerMappingId: string;
  publicationId: string;
  roleId: string;
  sendingDomainId: string;
}>;

function matchedReplyFixture(): MatchedReplyFixture {
  const id = () => randomUUID();
  const suffix = id();
  return Object.freeze({
    authUserId: id(),
    campaignId: id(),
    campaignVersionId: id(),
    candidacyId: id(),
    candidateEventId: id(),
    companyId: id(),
    contactMethodId: id(),
    enrollmentId: id(),
    externalCampaignId: id(),
    inboxId: id(),
    leadEmail: `candidate-${suffix}@example.invalid`,
    mailboxAddress: `sender-${suffix}@example.invalid`,
    memberId: id(),
    membershipId: id(),
    personId: id(),
    providerCampaignId: id(),
    providerMappingId: id(),
    publicationId: id(),
    roleId: id(),
    sendingDomainId: id(),
  });
}

async function insertMatchedReplyFixture(
  owner: Client,
  connectionId: string,
  input: MatchedReplyFixture,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set constraints all deferred");
    await owner.query("insert into auth.users(id) values($1::uuid)", [
      input.authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members(id,auth_user_id,email,display_name)
       values($1,$2,$3,'Matched reply integration')`,
      [
        input.memberId,
        input.authUserId,
        `member-${input.memberId}@example.invalid`,
      ],
    );
    await owner.query(
      `insert into app.companies(id,name,slug,time_zone,created_by_member_id)
       values($1,'Matched reply integration',$2,'UTC',$3)`,
      [input.companyId, `matched-${input.companyId}`, input.memberId],
    );
    await owner.query(
      `insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
       values($1,$2,'Matched reply integration','active','UTC',$3)`,
      [input.roleId, input.companyId, input.memberId],
    );
    await owner.query(
      `insert into app.campaigns(id,company_id,role_id,created_by_member_id)
       values($1,$2,$3,$4)`,
      [input.campaignId, input.companyId, input.roleId, input.memberId],
    );
    await owner.query(
      `insert into app.campaign_versions(id,campaign_id,company_id,version_number,
        schema_version,created_by_member_id,origin,content_hash)
       values($1,$2,$3,1,1,$4,'cpl_edited',repeat('d',64))`,
      [
        input.campaignVersionId,
        input.campaignId,
        input.companyId,
        input.memberId,
      ],
    );
    await owner.query(
      "update app.campaigns set current_version_id=$2 where id=$1",
      [input.campaignId, input.campaignVersionId],
    );
    await owner.query("insert into app.people(id,full_name) values($1,$2)", [
      input.personId,
      "Matched reply synthetic person",
    ]);
    await owner.query(
      `insert into app.contact_methods(id,person_id,kind,classification,value,
        normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
       values($1,$2,'email','personal',$3,$3,'verified',now(),now(),now())`,
      [input.contactMethodId, input.personId, input.leadEmail],
    );
    await owner.query(
      `insert into app.candidacies(id,role_id,person_id,current_state_event_id,surfaced_at)
       values($1,$2,$3,$4,now())`,
      [input.candidacyId, input.roleId, input.personId, input.candidateEventId],
    );
    await owner.query(
      `insert into app.candidate_state_events(id,candidacy_id,sequence_number,
        role_id,company_id,to_state,actor_kind,source_type,occurred_at)
       values($1,$2,1,$3,$4,'surfaced','system','manual',now())`,
      [
        input.candidateEventId,
        input.candidacyId,
        input.roleId,
        input.companyId,
      ],
    );
    await owner.query(
      `insert into app.campaign_publication_batches(id,campaign_id,
        campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,
        request_hash) values($1,$2,$3,$4,$5,now(),repeat('e',64))`,
      [
        input.publicationId,
        input.campaignId,
        input.campaignVersionId,
        input.memberId,
        `matched-${input.publicationId}`,
      ],
    );
    await owner.query(
      `insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
        publication_batch_id,candidacy_id,role_id,person_id,published_at,status,
        selected_contact_method_id)
       values($1,$2,$3,$4,$5,$6,$7,now(),'email_eligible',$8)`,
      [
        input.membershipId,
        input.campaignId,
        input.campaignVersionId,
        input.publicationId,
        input.candidacyId,
        input.roleId,
        input.personId,
        input.contactMethodId,
      ],
    );
    await owner.query(
      `insert into app.sending_domains(id,company_id,role_id,domain_name,
        created_by_member_id,provider_connection_id)
       values($1,$2,$3,$4,$5,$6)`,
      [
        input.sendingDomainId,
        input.companyId,
        input.roleId,
        `matched-${input.sendingDomainId}.example.invalid`,
        input.memberId,
        connectionId,
      ],
    );
    await owner.query(
      `insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,
        email,first_name,last_name,title,provider_connection_id)
       values($1,$2,$3,'sender',$4,'Synthetic','Sender','Recruiter',$5)`,
      [
        input.inboxId,
        input.sendingDomainId,
        input.companyId,
        input.mailboxAddress,
        connectionId,
      ],
    );
    await owner.query(
      `insert into app.provider_object_mappings(id,provider_connection_id,
        object_type,internal_type,internal_id,external_id,metadata_json,first_seen_at)
       values($1,$2,'campaign','provider_campaign',$3,$4,'{}',now())`,
      [
        input.providerMappingId,
        connectionId,
        input.providerCampaignId,
        input.externalCampaignId,
      ],
    );
    await owner.query(
      `insert into app.provider_campaigns(id,campaign_id,role_id,company_id,
        sending_inbox_id,provider_connection_id,provider_mapping_id)
       values($1,$2,$3,$4,$5,$6,$7)`,
      [
        input.providerCampaignId,
        input.campaignId,
        input.roleId,
        input.companyId,
        input.inboxId,
        connectionId,
        input.providerMappingId,
      ],
    );
    await owner.query(
      `insert into app.sequence_enrollments(id,campaign_membership_id,
        campaign_version_id,candidacy_id,person_id,channel,contact_method_id,
        status,provider_connection_id,idempotency_key,company_id,sending_inbox_id)
       values($1,$2,$3,$4,$5,'email',$6,'active',$7,$8,$9,$10)`,
      [
        input.enrollmentId,
        input.membershipId,
        input.campaignVersionId,
        input.candidacyId,
        input.personId,
        input.contactMethodId,
        connectionId,
        `matched-${input.enrollmentId}`,
        input.companyId,
        input.inboxId,
      ],
    );
    await owner.query(
      `insert into app.sending_address_ownership(sending_inbox_id,company_id,
        normalized_email,person_id,provider_campaign_id,sequence_enrollment_id,
        provider_lead_id)
       values($1,$2,$3,$4,$5,$6,$7)`,
      [
        input.inboxId,
        input.companyId,
        input.leadEmail,
        input.personId,
        input.providerCampaignId,
        input.enrollmentId,
        `lead-${input.enrollmentId}`,
      ],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function verifyConcurrentConversationBinding(
  connectionId: string,
): Promise<void> {
  const firstConversationId = randomUUID();
  const secondConversationId = randomUUID();
  const threadId = "concurrent-thread-" + randomUUID();
  const owner = new Client({
    application_name: "provena_sending_thread_race_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const first = new Client({
    application_name: "provena_sending_thread_race_first",
    connectionString: localWorkerDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const second = new Client({
    application_name: "provena_sending_thread_race_second",
    connectionString: localWorkerDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  let ownerConnected = false;
  let firstConnected = false;
  let secondConnected = false;
  try {
    await owner.connect();
    ownerConnected = true;
    await first.connect();
    firstConnected = true;
    await second.connect();
    secondConnected = true;
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.conversations(
         id,channel,provider_connection_id,status)
       values($1::uuid,'email',$3::uuid,'unmatched'),
         ($2::uuid,'email',$3::uuid,'unmatched')`,
      [firstConversationId, secondConversationId, connectionId],
    );
    await owner.query("commit");

    const bind = async (client: Client, conversationId: string) => {
      await client.query("begin");
      try {
        const result = await client.query<{ outcome: string }>(
          `select outcome from private.bind_sending_conversation_thread(
             $1::uuid,$2::text,$3::uuid)`,
          [conversationId, threadId, connectionId],
        );
        await client.query("commit");
        return result.rows[0]?.outcome;
      } catch (error) {
        await client.query("rollback").catch(() => undefined);
        throw error;
      }
    };
    const outcomes = await Promise.all([
      bind(first, firstConversationId),
      bind(second, secondConversationId),
    ]);
    assert.deepEqual(outcomes.toSorted(), ["bound", "merged"]);
    const canonical = await owner.query<{ count: string }>(
      `select count(*)::text as count from app.conversations
       where id=any($1::uuid[]) and external_thread_id=$2::text`,
      [[firstConversationId, secondConversationId], threadId],
    );
    assert.equal(canonical.rows[0]?.count, "1");
  } finally {
    if (firstConnected) await first.query("rollback").catch(() => undefined);
    if (secondConnected) await second.query("rollback").catch(() => undefined);
    if (ownerConnected) {
      await owner.query("rollback").catch(() => undefined);
      await owner.query("begin");
      try {
        await owner.query("set local session_replication_role='replica'");
        await owner.query("set local role provena_migrator");
        await owner.query(
          "delete from app.conversations where id=any($1::uuid[])",
          [[firstConversationId, secondConversationId]],
        );
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        throw error;
      }
    }
    if (firstConnected) await first.end();
    if (secondConnected) await second.end();
    if (ownerConnected) await owner.end();
  }
}

export async function verifySendingWebhookIntegration(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) fail();
  const connectionId = randomUUID();
  const publicId = randomUUID();
  const correlationId = randomUUID();
  const matchedCorrelationId = randomUUID();
  const matchedExternalMessageId = "matched-message-" + randomUUID();
  const externalMessageId = "unmatched-message-" + randomUUID();
  const externalThreadId = "unmatched-thread-" + randomUUID();
  const matched = matchedReplyFixture();
  const secret = "local-webhook-" + randomUUID();
  const owner = new Client({
    application_name: "provena_sending_webhook_integration_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const worker = new Client({
    application_name: "provena_sending_webhook_integration_worker",
    connectionString: localWorkerDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
    types: {
      getTypeParser: (oid, format) =>
        oid === 20
          ? (value: string) => BigInt(value)
          : pgTypes.getTypeParser(oid, format),
    },
  });
  let connected = false;
  let workerConnected = false;
  let transactionOpen = false;
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") fail();
    await owner.connect();
    connected = true;
    await worker.connect();
    workerConnected = true;
    await owner.query("begin");
    transactionOpen = true;
    await owner.query("set constraints all deferred");
    await owner.query("set local role provena_migrator");
    const pending = await owner.query<{ count: string }>(
      "select count(*)::text as count from app.webhook_inbox where status in ('pending','processing')",
    );
    if (pending.rows[0]?.count !== "0") fail();
    await owner.query(
      `insert into app.provider_connections(
         id,provider,scope_type,scope_key,display_name,status,connected_at,
         config_json,capabilities_json,public_id)
       values($1::uuid,'instantly','global','global',
         'M12 webhook integration','connected',now(),'{}','{}',$2::uuid)`,
      [connectionId, publicId],
    );
    await owner.query("commit");
    transactionOpen = false;
    await insertMatchedReplyFixture(owner, connectionId, matched);

    const query = executor(worker);
    const repository = createSendingWebhookRepository(query);
    const replyRepository = createSendingReplyRepository(query);
    let requestCorrelationId = correlationId;
    const handler = createInstantlyWebhookHandler({
      createStore: () => ({
        ...repository,
        close: async () => undefined,
      }),
      loadConfig: () =>
        ({
          instantlyWebhookSecret: secret,
          workerDatabaseUrl: "postgresql://unused.invalid/provena",
        }) as never,
      now: () => new Date("2026-09-09T12:00:01Z"),
      randomId: () => requestCorrelationId,
    });
    const response = await handler(
      new Request("http://127.0.0.1/webhook", {
        body: JSON.stringify({
          campaign_id: null,
          email: "candidate@example.com",
          email_account: "sender@example.com",
          email_id: externalMessageId,
          event_type: "reply_received",
          lead_email: "candidate@example.com",
          provena_enrollment_id: null,
          reply_subject: "Re: Senior engineer",
          reply_text: "Who is this?",
          step: null,
          timestamp: "2026-09-09T12:00:00Z",
          thread_id: externalThreadId,
          workspace: "m12-workspace",
        }),
        headers: { Authorization: "Bearer " + secret },
        method: "POST",
      }),
      publicId,
    );
    assert.equal(response.status, 202);

    await owner.query("begin");
    transactionOpen = true;
    await owner.query("set local role provena_migrator");
    const accepted = await owner.query<{
      data: Record<string, unknown>;
      inbox_id: string;
      outbox_count: number;
    }>(
      `select inbox.id::text as inbox_id,event.payload_json as data,
         count(*) over()::integer as outbox_count
       from app.webhook_inbox as inbox
       join app.outbox_events as event
         on event.aggregate_type='webhook_inbox' and event.aggregate_id=inbox.id
       where inbox.provider_connection_id=$1::uuid
         and inbox.correlation_id=$2::uuid`,
      [connectionId, correlationId],
    );
    assert.equal(accepted.rows.length, 1);
    assert.equal(accepted.rows[0]?.outbox_count, 1);
    await owner.query("commit");
    transactionOpen = false;

    const database = {
      ...repository,
      ...replyRepository,
      invalidateContactMethodForBounce: async () => ({
        outcome: "unavailable" as const,
      }),
      raise: async () => {
        throw new Error("unexpected_operator_alert");
      },
    } as ProcessWebhookInboxDatabase;
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    const result = await new InngestTestEngine({
      function: createProcessWebhookInbox(
        inngest(),
        database,
        {
          claimToken: () => randomUUID(),
          now: () => new Date("2026-09-09T12:00:02Z"),
        },
        { record: (fields) => telemetry.push(fields) },
      ),
    }).execute({
      events: [
        {
          data: accepted.rows[0]!.data,
          name: "provena/webhook.process.requested.v1",
        },
      ],
    });
    assert.equal(result.error, undefined);
    assert.deepEqual(result.result, {
      applied: 0,
      claimLost: 0,
      deadLettered: 0,
      informational: 0,
      pendingConsumer: 0,
      retried: 0,
      unknown: 0,
      unmatched: 1,
    });
    assert.equal(telemetry.length, 1);

    await owner.query("begin");
    transactionOpen = true;
    await owner.query("set local role provena_migrator");
    const final = await owner.query<{
      application_state: string;
      body_text: string;
      content_availability: string;
      external_message_id: string;
      external_thread_id_evidence: string;
      handoff_state: string;
      inbox_status: string;
      kind: string;
      observation_id: string;
      outcome_code: string;
      task_dedupe_key: string;
      task_status: string;
      task_type: string;
      workspace_id: string;
    }>(
      `select inbox.status::text as inbox_status,inbox.outcome_code,
         observation.kind,observation.application_state,
         connection.config_json->>'workspace_id' as workspace_id,
         message.external_message_id,message.body_text,
         message.content_availability,reply.external_thread_id_evidence,
         handoff.state as handoff_state,task.status as task_status,
         task.type as task_type,task.dedupe_key as task_dedupe_key,
         observation.id::text as observation_id
       from app.webhook_inbox as inbox
       join app.sending_observations as observation
         on observation.webhook_inbox_id=inbox.id
       join app.provider_connections as connection
         on connection.id=inbox.provider_connection_id
       join app.replies as reply
         on reply.sending_observation_id=observation.id
       join app.messages as message on message.id=reply.message_id
       join app.reply_classification_handoffs as handoff
         on handoff.message_id=message.id
       join app.operator_tasks as task on task.webhook_inbox_id=inbox.id
       where inbox.id=$1::uuid`,
      [accepted.rows[0]!.inbox_id],
    );
    assert.deepEqual(final.rows, [
      {
        application_state: "applied",
        body_text: "Who is this?",
        content_availability: "available",
        external_message_id: externalMessageId,
        external_thread_id_evidence: externalThreadId,
        handoff_state: "pending",
        inbox_status: "succeeded",
        kind: "unattributed_inbound",
        observation_id: final.rows[0]!.observation_id,
        outcome_code: "unmatched",
        task_dedupe_key:
          "sending_unattributed_inbound:" + final.rows[0]!.observation_id,
        task_status: "open",
        task_type: "manual_triage",
        workspace_id: "m12-workspace",
      },
    ]);
    await owner.query("commit");
    transactionOpen = false;

    requestCorrelationId = matchedCorrelationId;
    const matchedResponse = await handler(
      new Request("http://127.0.0.1/webhook", {
        body: JSON.stringify({
          campaign_id: matched.externalCampaignId,
          email: matched.leadEmail,
          email_account: matched.mailboxAddress,
          email_id: matchedExternalMessageId,
          event_type: "reply_received",
          lead_email: matched.leadEmail,
          provena_enrollment_id: matched.enrollmentId,
          reply_subject: "Re: Matched role",
          reply_text: "I am interested.",
          step: 1,
          timestamp: "2026-09-09T12:05:00Z",
          thread_id: "matched-thread-" + matched.enrollmentId,
          workspace: "m12-workspace",
        }),
        headers: { Authorization: "Bearer " + secret },
        method: "POST",
      }),
      publicId,
    );
    assert.equal(matchedResponse.status, 202);
    await owner.query("begin");
    transactionOpen = true;
    await owner.query("set local role provena_migrator");
    const matchedAccepted = await owner.query<{
      data: Record<string, unknown>;
      inbox_id: string;
    }>(
      `select inbox.id::text as inbox_id,event.payload_json as data
       from app.webhook_inbox as inbox
       join app.outbox_events as event
         on event.aggregate_type='webhook_inbox' and event.aggregate_id=inbox.id
       where inbox.provider_connection_id=$1::uuid
         and inbox.correlation_id=$2::uuid`,
      [connectionId, matchedCorrelationId],
    );
    assert.equal(matchedAccepted.rows.length, 1);
    await owner.query("commit");
    transactionOpen = false;

    const matchedResult = await new InngestTestEngine({
      function: createProcessWebhookInbox(
        inngest(),
        database,
        {
          claimToken: () => randomUUID(),
          now: () => new Date("2026-09-09T12:05:01Z"),
        },
        { record: (fields) => telemetry.push(fields) },
      ),
    }).execute({
      events: [
        {
          data: matchedAccepted.rows[0]!.data,
          name: "provena/webhook.process.requested.v1",
        },
      ],
    });
    assert.equal(matchedResult.error, undefined);
    assert.deepEqual(matchedResult.result, {
      applied: 1,
      claimLost: 0,
      deadLettered: 0,
      informational: 0,
      pendingConsumer: 0,
      retried: 0,
      unknown: 0,
      unmatched: 0,
    });

    await owner.query("begin");
    transactionOpen = true;
    await owner.query("set local role provena_migrator");
    const replyTransition = await owner.query<{
      id: string;
      outbox_event_id: string;
    }>(
      `select id::text,outbox_event_id::text
       from app.enrollment_control_transitions
       where sequence_enrollment_id=$1::uuid and cause='reply'`,
      [matched.enrollmentId],
    );
    assert.equal(replyTransition.rows.length, 1);
    await owner.query("commit");
    transactionOpen = false;

    const controls = createEnrollmentControlRepository(query);
    const controlClaimToken = randomUUID();
    const claimedControl = await controls.claimEnrollmentControl({
      claimToken: controlClaimToken,
      effectToken: randomUUID(),
      leaseSeconds: 120,
      transitionId: replyTransition.rows[0]!.id,
      workerId: "sending-webhook-runtime-proof",
    });
    assert.equal(claimedControl.outcome, "claimed");
    if (claimedControl.outcome !== "claimed") fail();
    assert.equal(claimedControl.correlationId, matchedCorrelationId);
    assert.equal(claimedControl.transitionId, replyTransition.rows[0]!.id);
    assert.equal(
      await controls.releaseEnrollmentControlClaim({
        claimToken: controlClaimToken,
        transitionId: claimedControl.transitionId,
      }),
      "released",
    );

    await verifyConcurrentConversationBinding(connectionId);
  } finally {
    if (connected && transactionOpen)
      await owner.query("rollback").catch(() => undefined);
    if (connected) {
      await owner.query("begin");
      try {
        await owner.query("set local session_replication_role='replica'");
        await owner.query("set local role provena_migrator");
        await owner.query(
          "delete from app.audit_events where member_id=$1::uuid",
          [matched.memberId],
        );
        await owner.query(
          `delete from app.operator_tasks
           where webhook_inbox_id in (
             select id from app.webhook_inbox where provider_connection_id=$1::uuid
           )`,
          [connectionId],
        );
        await owner.query(
          "delete from app.enrollment_holds where sequence_enrollment_id=$1::uuid",
          [matched.enrollmentId],
        );
        const deletedControls = await owner.query<{
          control_request_id: string | null;
          id: string;
          outbox_event_id: string | null;
        }>(
          `delete from app.enrollment_control_transitions
           where sequence_enrollment_id=$1::uuid
           returning id::text,outbox_event_id::text,control_request_id::text`,
          [matched.enrollmentId],
        );
        for (const control of deletedControls.rows) {
          if (control.control_request_id !== null) {
            await owner.query(
              "delete from app.provider_campaign_control_requests where id=$1::uuid",
              [control.control_request_id],
            );
          }
          await owner.query(
            `delete from app.idempotency_records
             where scope='provider_effect:instantly' and idempotency_key=$1`,
            [`v1|instantly_lead_stop|${control.id}`],
          );
          if (control.outbox_event_id !== null) {
            await owner.query(
              "delete from app.outbox_events where id=$1::uuid",
              [control.outbox_event_id],
            );
          }
        }
        await owner.query(
          `delete from app.reply_handoff_dispatches
           where message_id in (
             select id from app.messages where provider_connection_id=$1::uuid
           )`,
          [connectionId],
        );
        await owner.query(
          `delete from app.reply_classification_handoffs
           where message_id in (
             select id from app.messages where provider_connection_id=$1::uuid
           )`,
          [connectionId],
        );
        await owner.query(
          `delete from app.outbox_events
           where aggregate_type='reply' and aggregate_id in (
             select id from app.messages where provider_connection_id=$1::uuid
           )`,
          [connectionId],
        );
        await owner.query(
          `delete from app.replies where message_id in (
             select id from app.messages where provider_connection_id=$1::uuid
           )`,
          [connectionId],
        );
        await owner.query(
          `delete from app.message_participants where message_id in (
             select id from app.messages where provider_connection_id=$1::uuid
           )`,
          [connectionId],
        );
        await owner.query(
          "delete from app.messages where provider_connection_id=$1::uuid",
          [connectionId],
        );
        await owner.query(
          "delete from app.enrollment_conversations where sequence_enrollment_id=$1::uuid",
          [matched.enrollmentId],
        );
        await owner.query(
          "delete from app.conversations where provider_connection_id=$1::uuid",
          [connectionId],
        );
        await owner.query(
          "delete from app.sending_observations where provider_connection_id=$1::uuid",
          [connectionId],
        );
        await owner.query(
          `delete from app.outbox_events where aggregate_type='webhook_inbox'
           and aggregate_id in (
             select id from app.webhook_inbox where provider_connection_id=$1::uuid
           )`,
          [connectionId],
        );
        await owner.query(
          "delete from app.webhook_inbox where provider_connection_id=$1::uuid",
          [connectionId],
        );
        await owner.query(
          "delete from app.webhook_dedupe_keys where provider_connection_id=$1::uuid",
          [connectionId],
        );
        await owner.query(
          "delete from app.sending_address_ownership where sequence_enrollment_id=$1::uuid",
          [matched.enrollmentId],
        );
        await owner.query(
          "delete from app.sequence_enrollments where id=$1::uuid",
          [matched.enrollmentId],
        );
        await owner.query(
          "delete from app.campaign_memberships where id=$1::uuid",
          [matched.membershipId],
        );
        await owner.query(
          "delete from app.campaign_publication_batches where id=$1::uuid",
          [matched.publicationId],
        );
        await owner.query(
          "delete from app.candidate_state_events where id=$1::uuid",
          [matched.candidateEventId],
        );
        await owner.query("delete from app.candidacies where id=$1::uuid", [
          matched.candidacyId,
        ]);
        await owner.query("delete from app.contact_methods where id=$1::uuid", [
          matched.contactMethodId,
        ]);
        await owner.query("delete from app.people where id=$1::uuid", [
          matched.personId,
        ]);
        await owner.query(
          "delete from app.provider_campaigns where id=$1::uuid",
          [matched.providerCampaignId],
        );
        await owner.query(
          "delete from app.provider_object_mappings where id=$1::uuid",
          [matched.providerMappingId],
        );
        await owner.query(
          "delete from app.campaign_versions where id=$1::uuid",
          [matched.campaignVersionId],
        );
        await owner.query("delete from app.campaigns where id=$1::uuid", [
          matched.campaignId,
        ]);
        await owner.query("delete from app.sending_inboxes where id=$1::uuid", [
          matched.inboxId,
        ]);
        await owner.query("delete from app.sending_domains where id=$1::uuid", [
          matched.sendingDomainId,
        ]);
        await owner.query("delete from app.strategies where role_id=$1::uuid", [
          matched.roleId,
        ]);
        await owner.query("delete from app.roles where id=$1::uuid", [
          matched.roleId,
        ]);
        await owner.query("delete from app.companies where id=$1::uuid", [
          matched.companyId,
        ]);
        await owner.query("delete from app.members where id=$1::uuid", [
          matched.memberId,
        ]);
        await owner.query(
          "delete from app.provider_connections where id=$1::uuid",
          [connectionId],
        );
        await owner.query("reset role");
        await owner.query("delete from auth.users where id=$1::uuid", [
          matched.authUserId,
        ]);
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        throw error;
      }
    }
    if (workerConnected) await worker.end();
    if (connected) await owner.end();
    prepared.session.dispose();
  }
}
