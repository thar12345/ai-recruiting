import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { Client, types as pgTypes } from "pg";

import { parseHardBounceEvidenceResult } from "@provena/application";
import {
  createContactInvalidationRepository,
  createDatabase,
  createEnrollmentControlRepository,
  providerIdempotencyFor,
  createSendingHistoryRepository,
  createSendingReplyRepository,
  createSendingWebhookRepository,
  sendingWebhookRecoveryStoreFor,
  type SendingWebhookQueryExecutor,
} from "@provena/database";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../../../scripts/database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../../../scripts/database/local-supabase-topology.js";
import { cleanUpWithoutOutranking } from "../../../scripts/local/cleanup-diagnostics.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";
import { createInstantlyWebhookHandler } from "../src/app/api/webhooks/instantly/[connectionPublicId]/handler.js";
import { createReconcileSending } from "../src/inngest/reconcile-sending.js";
import {
  createSendingInboundHistoryReducer,
  createSendingWebhookRecoveryRuntime,
} from "../src/lib/sending-history.js";
import {
  createProcessWebhookInbox,
  type ProcessWebhookInboxDatabase,
} from "../src/inngest/process-webhook-inbox.js";

const failureMessage =
  "The local sending-webhook workflow integration check failed.";

// This provider-free runtime proof includes scheduled webhook subscription
// recovery through the production database/idempotency composition and the
// reviewed Instantly adapter. Its HTTP fake is stateful so create/adopt and
// disabled/resume/transition-consumption cross the same boundaries as runtime.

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

async function backendPid(client: Client): Promise<number> {
  const result = await client.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  const value = result.rows[0]?.pid;
  if (value === undefined) fail();
  return value;
}

async function transactionId(client: Client): Promise<string> {
  const result = await client.query<{ transaction_id: string }>(
    "select pg_catalog.pg_current_xact_id()::text as transaction_id",
  );
  const value = result.rows[0]?.transaction_id;
  if (value === undefined || !/^\d+$/u.test(value)) fail();
  return value;
}

// Direct row waits appear in pg_locks as transactionid waits, without a tuple
// identity. Tie the real edge to the XID captured inside this fixture's blocker
// transaction, and limit relation-footprint evidence to that same edge.
async function requireTransitivelyBlockedBy(
  observer: Client,
  blockedPid: number,
  rootBlockerPid: number,
  blockerTransactionId: string,
  relations: readonly string[],
  waiterQueryFragment: string,
  blockerQueryFragment: string,
): Promise<void> {
  const deadline = Date.now() + 10_000;
  let delay = 10;
  while (Date.now() < deadline) {
    const result = await observer.query<{
      blocked: boolean;
      blocker_query_matches: boolean;
      relation_trace: boolean;
      transaction_wait_trace: boolean;
      waiter_query_matches: boolean;
    }>(
      `with recursive edges(waiter_pid,blocker_pid) as (
         select $1::integer,blocker
         from pg_catalog.unnest(pg_catalog.pg_blocking_pids($1::integer)) as direct(blocker)
         union
         select edge.blocker_pid,blocker
         from edges as edge
         cross join lateral pg_catalog.unnest(
           pg_catalog.pg_blocking_pids(edge.blocker_pid)
         ) as next(blocker)
       )
       select
         exists(select 1 from edges where blocker_pid=$2::integer) as blocked,
         exists(
           select 1 from edges as edge
           join pg_catalog.pg_locks as waiting
             on waiting.pid=edge.waiter_pid and not waiting.granted
               and waiting.locktype='transactionid'
           join pg_catalog.pg_locks as held
             on held.pid=edge.blocker_pid and held.granted
               and held.locktype=waiting.locktype
               and held.transactionid=waiting.transactionid
           join pg_catalog.pg_stat_activity as blocker_activity
             on blocker_activity.pid=edge.blocker_pid
               and blocker_activity.backend_xid::text=$6::text
           where edge.blocker_pid=$2::integer
             and waiting.transactionid::text=$6::text
         ) as transaction_wait_trace,
         exists(
           select 1
           from edges as edge
           join pg_catalog.pg_locks as waiting_relation
             on waiting_relation.pid=edge.waiter_pid
           join pg_catalog.pg_locks as blocker_relation
             on blocker_relation.relation=waiting_relation.relation
               and blocker_relation.pid=edge.blocker_pid
               and blocker_relation.granted
           where edge.blocker_pid=$2::integer
             and waiting_relation.granted
             and waiting_relation.relation=any(
               select pg_catalog.to_regclass(name)
               from pg_catalog.unnest($3::text[]) as expected(name)
             )
         ) as relation_trace,
         coalesce((select query like '%'||$4::text||'%' from pg_catalog.pg_stat_activity where pid=$1::integer),false)
           as waiter_query_matches,
         coalesce((select query like '%'||$5::text||'%' from pg_catalog.pg_stat_activity where pid=$2::integer),false)
           as blocker_query_matches`,
      [
        blockedPid,
        rootBlockerPid,
        relations,
        waiterQueryFragment,
        blockerQueryFragment,
        blockerTransactionId,
      ],
    );
    const trace = result.rows[0];
    if (
      trace?.blocked &&
      trace.transaction_wait_trace &&
      trace.relation_trace &&
      trace.waiter_query_matches &&
      trace.blocker_query_matches
    )
      return;
    await new Promise((resolve) => setTimeout(resolve, delay));
    delay = Math.min(delay * 2, 100);
  }
  fail();
}

async function verifySendingHistoryRepository(
  query: SendingWebhookQueryExecutor,
  owner: Client,
  connectionId: string,
  fixture: MatchedWebhookFixture,
): Promise<void> {
  const now = new Date("2026-09-09T15:00:00.000Z");
  const inception = new Date("2026-08-01T00:00:00.000Z");
  const providerEmailId = randomUUID();
  const initialClaimToken = randomUUID();
  const history = createSendingHistoryRepository(query, async () => [
    {
      kind: "outbound",
      mailboxEmail: fixture.mailboxAddress,
      providerCampaignId: fixture.externalCampaignId,
      providerConnectionId: connectionId,
      resourceInceptionAt: inception,
    },
  ]);
  const initialClaim = await history.claimNext({
    claimToken: initialClaimToken,
    kinds: ["outbound"],
    leaseSeconds: 120,
    now,
    overlapMs: 15 * 60 * 1_000,
    workerId: "sending-history-runtime-proof",
  });
  assert(initialClaim !== null);
  assert.equal(initialClaim.cursor, null);
  assert.equal(
    initialClaim.scanLowerBound.toISOString(),
    inception.toISOString(),
  );
  assert.equal(initialClaim.scanUpperBound.toISOString(), now.toISOString());

  const retryAt = new Date(now.valueOf() + 60_000);
  assert.equal(
    await history.settle({
      claimToken: initialClaimToken,
      cursorId: initialClaim.cursorId,
      errorCode: "email_endpoint_rate_limited",
      now,
      progress: null,
      retryAt,
    }),
    "settled",
  );
  assert.equal(
    await history.claimNext({
      claimToken: randomUUID(),
      kinds: ["outbound"],
      leaseSeconds: 120,
      now: new Date(now.valueOf() + 30_000),
      overlapMs: 15 * 60 * 1_000,
      workerId: "sending-history-runtime-proof",
    }),
    null,
  );
  const resumedAt = new Date(retryAt.valueOf() + 1);
  const resumedClaimToken = randomUUID();
  const claim = await history.claimNext({
    claimToken: resumedClaimToken,
    kinds: ["outbound"],
    leaseSeconds: 120,
    now: resumedAt,
    overlapMs: 15 * 60 * 1_000,
    workerId: "sending-history-runtime-proof",
  });
  assert(claim !== null);
  assert.equal(claim.cursor, null);
  assert.equal(claim.scanLowerBound.toISOString(), inception.toISOString());
  assert.equal(claim.scanUpperBound.toISOString(), now.toISOString());

  const page = {
    bodyHtml: null,
    bodyText: "Synthetic outbound history body.",
    campaignId: fixture.externalCampaignId,
    createdAt: "2026-09-09T14:00:00.000Z",
    direction: "outbound" as const,
    externalConversationId: "synthetic-thread-" + randomUUID(),
    externalMessageId: "synthetic-message-" + randomUUID(),
    fromEmail: fixture.mailboxAddress,
    id: providerEmailId,
    leadEmail: fixture.leadEmail,
    leadId: randomUUID(),
    mailboxEmail: fixture.mailboxAddress,
    occurredAt: "2026-09-09T13:59:00.000Z",
    providerStep: "1",
    rawType: 1,
    subject: "Synthetic history proof",
    toEmails: [fixture.leadEmail],
  };
  const missingConnectionId = randomUUID();
  const missingProviderEmailId = randomUUID();
  assert.deepEqual(
    await history.commitPage({
      claim: {
        ...claim,
        providerConnectionId: missingConnectionId,
      },
      direction: "outbound",
      observations: [{ ...page, id: missingProviderEmailId }],
      observedAt: resumedAt,
    }),
    { observationsPersisted: 0 },
  );
  const missingObservation = await owner.query<{ count: number }>(
    `select pg_catalog.count(*)::int4 as count
     from app.sending_observations
     where provider_connection_id=$1::uuid
       or provider_resource_id=$2`,
    [missingConnectionId, missingProviderEmailId],
  );
  assert.equal(missingObservation.rows[0]?.count, 0);

  assert.deepEqual(
    await history.commitPage({
      claim,
      direction: "outbound",
      observations: [page],
      observedAt: resumedAt,
    }),
    { observationsPersisted: 1 },
  );
  const rolledBackEmailId = randomUUID();
  await assert.rejects(
    history.commitPage({
      claim,
      direction: "outbound",
      observations: [
        {
          ...page,
          id: rolledBackEmailId,
          externalMessageId: "synthetic-message-" + randomUUID(),
        },
        { ...page, occurredAt: "2026-09-09T13:59:01.000Z" },
      ],
      observedAt: resumedAt,
    }),
    { code: "query_failed" },
  );
  const rolledBackObservation = await owner.query<{ count: number }>(
    `select pg_catalog.count(*)::int4 as count
     from app.sending_observations
     where provider_connection_id=$1::uuid and provider_resource_id=$2`,
    [connectionId, rolledBackEmailId],
  );
  assert.equal(rolledBackObservation.rows[0]?.count, 0);
  assert.deepEqual(
    await history.commitPage({
      claim,
      direction: "outbound",
      observations: [page],
      observedAt: resumedAt,
    }),
    { observationsPersisted: 0 },
  );
  assert.equal(
    await history.settle({
      claimToken: resumedClaimToken,
      cursorId: claim.cursorId,
      errorCode: null,
      now: resumedAt,
      progress: {
        cursor: null,
        scanLowerBound: null,
        scanUpperBound: null,
        watermarkAt: claim.scanUpperBound,
      },
      retryAt: null,
    }),
    "settled",
  );

  const persisted = await owner.query<{
    cursor_json: Record<string, unknown>;
    kind: string;
    source: string;
    watermark_at: Date;
  }>(
    `select observation.kind,observation.source,
       cursor.cursor_json,cursor.watermark_at
     from app.sending_observations as observation
     join app.integration_sync_cursors as cursor
       on cursor.provider_connection_id=observation.provider_connection_id
     where observation.provider_connection_id=$1::uuid
       and observation.provider_resource_id=$2`,
    [connectionId, providerEmailId],
  );
  assert.equal(persisted.rows.length, 1);
  assert.equal(persisted.rows[0]?.kind, "send");
  assert.equal(persisted.rows[0]?.source, "reconcile");
  assert.equal(
    persisted.rows[0]?.watermark_at.toISOString(),
    now.toISOString(),
  );
  assert.deepEqual(persisted.rows[0]?.cursor_json, {
    cursor: null,
    kind: "outbound",
    mailboxEmail: fixture.mailboxAddress,
    previousCursors: [],
    providerCampaignId: fixture.externalCampaignId,
    retryAt: null,
    scanLowerBound: null,
    scanUpperBound: null,
    schemaVersion: 2,
  });
}

export type MatchedWebhookFixture = Readonly<{
  authUserId: string;
  campaignId: string;
  campaignVersionId: string;
  campaignStepId: string;
  campaignFollowupStepId: string;
  candidacyId: string;
  candidateEventId: string;
  companyId: string;
  contactMethodId: string;
  enrollmentId: string;
  executionId: string;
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

export function matchedWebhookFixture(): MatchedWebhookFixture {
  const id = () => randomUUID();
  const suffix = id();
  return Object.freeze({
    authUserId: id(),
    campaignId: id(),
    campaignVersionId: id(),
    campaignStepId: id(),
    campaignFollowupStepId: id(),
    candidacyId: id(),
    candidateEventId: id(),
    companyId: id(),
    contactMethodId: id(),
    enrollmentId: id(),
    executionId: id(),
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

export async function insertMatchedWebhookFixture(
  owner: Client,
  connectionId: string,
  input: MatchedWebhookFixture,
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
    await owner.query(
      `insert into app.campaign_steps(id,campaign_version_id,position,day_offset,
        subject_template,body_template,template_variables_json)
       values($1,$3,1,0,'Synthetic subject','<p>Synthetic opening.</p>','[]'),
         ($2,$3,2,3,null,'<p>Synthetic follow-up.</p>','[]')`,
      [
        input.campaignStepId,
        input.campaignFollowupStepId,
        input.campaignVersionId,
      ],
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
    await owner.query(
      `insert into app.sequence_step_executions(id,sequence_enrollment_id,
        campaign_version_id,provider_connection_id,channel,candidacy_id,
        campaign_step_id,status,scheduled_for,attempt_number)
       values($1,$2,$3,$4,'email',$5,$6,'scheduled',now(),1)`,
      [
        input.executionId,
        input.enrollmentId,
        input.campaignVersionId,
        connectionId,
        input.candidacyId,
        input.campaignStepId,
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

interface RecoveryHttpState {
  lifecycle: "active" | "disabled";
  providerWebhookId: string;
  targetUrl: string;
}

async function verifyWebhookRecoveryRuntime(
  owner: Client,
  worker: Client,
  connectionId: string,
  publicId: string,
): Promise<void> {
  const providerWebhookId = randomUUID();
  const resumeTaskId = randomUUID();
  const workflowsOrigin = "https://workflows.example.invalid";
  const targetUrl = `${workflowsOrigin}/api/webhooks/instantly/${publicId}`;
  const requests: Readonly<{ body: unknown; method: string; path: string }>[] =
    [];
  let remote: RecoveryHttpState | null = null;
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    if (url.hostname !== "api.instantly.ai") fail();
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    requests.push({ body, method, path: url.pathname });
    const response = (value: unknown) =>
      new Response(JSON.stringify(value), {
        headers: { "content-type": "application/json" },
        status: 200,
      });
    const hook = () => {
      if (remote === null) fail();
      return {
        campaign: null,
        event_type: "all_events",
        headers: { Authorization: "Bearer synthetic-runtime-secret" },
        id: remote.providerWebhookId,
        status: remote.lifecycle === "active" ? 1 : -1,
        target_hook_url: remote.targetUrl,
      };
    };

    if (method === "GET" && url.pathname === "/api/v2/webhooks") {
      return response({ items: remote === null ? [] : [hook()] });
    }
    if (method === "POST" && url.pathname === "/api/v2/webhooks") {
      if (
        remote !== null ||
        typeof body !== "object" ||
        body === null ||
        (body as Record<string, unknown>).target_hook_url !== targetUrl ||
        (body as Record<string, unknown>).event_type !== "all_events"
      )
        fail();
      remote = { lifecycle: "active", providerWebhookId, targetUrl };
      return response(hook());
    }
    if (
      method === "GET" &&
      url.pathname === `/api/v2/webhooks/${providerWebhookId}`
    ) {
      return response(hook());
    }
    if (
      method === "POST" &&
      url.pathname === `/api/v2/webhooks/${providerWebhookId}/resume`
    ) {
      if (remote === null || remote.lifecycle !== "disabled") fail();
      remote.lifecycle = "active";
      return response(hook());
    }
    fail();
  };
  const runtime = createSendingWebhookRecoveryRuntime(
    {
      instantlyApiKey: "synthetic-runtime-api-key",
      instantlyProviderExecutionEnabled: true,
      instantlyWebhookSecret: "synthetic-runtime-secret",
      workflowsOrigin,
    },
    fakeFetch,
  );
  if (runtime === null) fail();
  const database = createDatabase(localWorkerDatabaseUrl, {
    runtime: "worker",
  });
  const scheduled = () =>
    new InngestTestEngine({
      function: createReconcileSending(
        inngest(),
        database,
        null,
        database,
        null,
        null,
        { now: () => new Date(), token: randomUUID },
        runtime,
        {
          alerts: database,
          idempotency: providerIdempotencyFor(database),
          store: sendingWebhookRecoveryStoreFor(database),
        },
      ),
    }).execute({
      events: [
        { data: { cron: "*/5 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    });

  try {
    const created = await scheduled();
    assert.equal(created.error, undefined);
    const adopted = await owner.query<{
      lifecycle: string | null;
      provider_webhook_id: string | null;
      target_url: string | null;
    }>(
      `select config_json #>> '{webhook,lifecycle}' as lifecycle,
         config_json #>> '{webhook,id}' as provider_webhook_id,
         config_json #>> '{webhook,url}' as target_url
       from app.provider_connections where id=$1::uuid`,
      [connectionId],
    );
    assert.deepEqual(adopted.rows[0], {
      lifecycle: "active",
      provider_webhook_id: providerWebhookId,
      target_url: targetUrl,
    });
    const createEffect = await owner.query<{
      external_id: string | null;
      request_hash: string;
      status: string;
    }>(
      `select response_json #>> '{externalId}' as external_id,request_hash,status
       from app.idempotency_records
       where scope='provider_effect:instantly' and idempotency_key=$1::text`,
      [`v1|instantly_webhook_create|${connectionId}`],
    );
    assert.equal(createEffect.rows[0]?.external_id, providerWebhookId);
    assert.equal(createEffect.rows[0]?.status, "completed");
    const createRequestHash = createEffect.rows[0]?.request_hash ?? "";
    assert.equal(
      createRequestHash.startsWith(
        `v1|instantly_webhook_create|${connectionId}|`,
      ),
      true,
    );
    assert.match(createRequestHash.split("|").at(-1) ?? "", /^[0-9a-f-]{36}$/u);
    assert.equal(
      requests.filter(
        (request) =>
          request.method === "POST" && request.path === "/api/v2/webhooks",
      ).length,
      1,
    );

    const adoptedRemote = remote as RecoveryHttpState | null;
    if (adoptedRemote === null) fail();
    adoptedRemote.lifecycle = "disabled";
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `update app.provider_connections
       set config_json=pg_catalog.jsonb_set(
         config_json,'{webhook,lifecycle}','"disabled"'::jsonb,false)
       where id=$1::uuid`,
      [connectionId],
    );
    await owner.query(
      `insert into app.operator_tasks(id,type,status,dedupe_key)
       values($1::uuid,'provider_failure','open',$2::text)`,
      [resumeTaskId, `sending_webhook:resume_required:${connectionId}`],
    );
    await owner.query("commit");
    const authorization = await worker.query<{ outcome: string }>(
      `select outcome from private.authorize_sending_webhook_resume(
         $1::uuid,$2::uuid,pg_catalog.transaction_timestamp())`,
      [connectionId, resumeTaskId],
    );
    assert.equal(authorization.rows[0]?.outcome, "completed");

    const resumed = await scheduled();
    assert.equal(resumed.error, undefined);
    const consumed = await owner.query<{
      last_resume_task_id: string | null;
      lifecycle: string | null;
    }>(
      `select config_json #>> '{webhook,lifecycle}' as lifecycle,
         config_json #>> '{webhook,lastResumeTaskId}' as last_resume_task_id
       from app.provider_connections where id=$1::uuid`,
      [connectionId],
    );
    assert.deepEqual(consumed.rows[0], {
      last_resume_task_id: resumeTaskId,
      lifecycle: "active",
    });
    const resumeEffect = await owner.query<{
      external_id: string | null;
      status: string;
    }>(
      `select response_json #>> '{externalId}' as external_id,status
       from app.idempotency_records
       where scope='provider_effect:instantly' and idempotency_key=$1::text`,
      [`v1|instantly_webhook_resume|${resumeTaskId}`],
    );
    assert.deepEqual(resumeEffect.rows[0], {
      external_id: providerWebhookId,
      status: "completed",
    });
    const resumePath = `/api/v2/webhooks/${providerWebhookId}/resume`;
    assert.equal(
      requests.filter(
        (request) => request.method === "POST" && request.path === resumePath,
      ).length,
      1,
    );

    const replay = await scheduled();
    assert.equal(replay.error, undefined);
    assert.equal(
      requests.filter(
        (request) => request.method === "POST" && request.path === resumePath,
      ).length,
      1,
    );
  } finally {
    await database.close();
    await owner.query("rollback").catch(() => undefined);
    await owner.query("begin");
    await owner.query("set local session_replication_role='replica'");
    await owner.query("set local role provena_migrator");
    await owner.query(
      "delete from app.audit_events where resource_id=$1::uuid",
      [resumeTaskId],
    );
    await owner.query("delete from app.operator_tasks where id=$1::uuid", [
      resumeTaskId,
    ]);
    await owner.query(
      `delete from app.idempotency_records
       where scope='provider_effect:instantly'
         and idempotency_key in ($1::text,$2::text)`,
      [
        `v1|instantly_webhook_create|${connectionId}`,
        `v1|instantly_webhook_resume|${resumeTaskId}`,
      ],
    );
    await owner.query("commit");
  }
}

export async function verifySendingWebhookIntegration(): Promise<void> {
  // Dedupe creation uses the database clock, so a fixed receipt date expires
  // this fixture after seven days. Keep its event and lease offsets together.
  const fixtureEpoch = Date.now();
  const fixtureTime = (seconds: number) =>
    new Date(fixtureEpoch + seconds * 1_000);
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) fail();
  const connectionId = randomUUID();
  const publicId = randomUUID();
  const correlationId = randomUUID();
  const matchedCorrelationId = randomUUID();
  const bounceCorrelationId = randomUUID();
  const invalidationRaceCorrelationId = randomUUID();
  const matchedExternalMessageId = "matched-message-" + randomUUID();
  const externalMessageId = "unmatched-message-" + randomUUID();
  const externalThreadId = "unmatched-thread-" + randomUUID();
  const matched = matchedWebhookFixture();
  const bounced = matchedWebhookFixture();
  const invalidationRace = matchedWebhookFixture();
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
  const racingWorker = new Client({
    application_name: "provena_ce10_invalidation_race",
    connectionString: localWorkerDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const inspector = new Client({
    application_name: "provena_ce10_invalidation_inspector",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  let connected = false;
  let workerConnected = false;
  let racingWorkerConnected = false;
  let inspectorConnected = false;
  let transactionOpen = false;
  let failureInFlight = false;
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") fail();
    await owner.connect();
    connected = true;
    await worker.connect();
    workerConnected = true;
    await racingWorker.connect();
    racingWorkerConnected = true;
    await inspector.connect();
    inspectorConnected = true;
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
    await verifyWebhookRecoveryRuntime(owner, worker, connectionId, publicId);
    await insertMatchedWebhookFixture(owner, connectionId, matched);
    await insertMatchedWebhookFixture(owner, connectionId, bounced);
    await insertMatchedWebhookFixture(owner, connectionId, invalidationRace);

    const query = executor(worker);
    const repository = createSendingWebhookRepository(query);
    const replyRepository = createSendingReplyRepository(query);
    const invalidationRepository = createContactInvalidationRepository(query);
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
      now: () => fixtureTime(1),
      randomId: () => requestCorrelationId,
    });
    const response = await handler(
      new Request("http://127.0.0.1/webhook", {
        body: JSON.stringify({
          campaign_id: null,
          email: "candidate@example.com",
          email_account: matched.mailboxAddress,
          email_id: externalMessageId,
          event_type: "reply_received",
          lead_email: "candidate@example.com",
          provena_enrollment_id: null,
          reply_subject: "Re: Senior engineer",
          reply_text: "Who is this?",
          step: null,
          timestamp: fixtureTime(0).toISOString(),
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
      ...invalidationRepository,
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
          now: () => fixtureTime(2),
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
          timestamp: fixtureTime(5 * 60).toISOString(),
          // Observed reply webhooks can carry the body and enrollment but no thread.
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
          now: () => fixtureTime(5 * 60 + 1),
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

    // Regression for the actual provider shape: the webhook already has the
    // body, while a later history observation supplies the thread with no lead
    // ID. Both observations must converge on the same message and reply without
    // inventing original webhook evidence or duplicating downstream intent.
    const readMatchedReply = async () => {
      await owner.query("begin");
      transactionOpen = true;
      await owner.query("set local role provena_migrator");
      const snapshot = await owner.query<{
        message_id: string;
        reply_id: string;
        body_text: string;
        content_availability: string;
        external_thread_id: string | null;
        external_thread_id_evidence: string | null;
        message_count: number;
        reply_count: number;
        handoff_count: number;
        pending_handoff_count: number;
        handoff_event_count: number;
        stop_count: number;
        pending_reply_stop_count: number;
      }>(
        `select message.id::text as message_id,reply.message_id::text as reply_id,
           message.body_text,message.content_availability,
           conversation.external_thread_id,reply.external_thread_id_evidence,
           (select count(*)::integer from app.messages m
             where m.conversation_id=conversation.id) as message_count,
           (select count(*)::integer from app.replies r join app.messages m
             on m.id=r.message_id where m.conversation_id=conversation.id) as reply_count,
           (select count(*)::integer from app.reply_classification_handoffs h
             where h.message_id=message.id) as handoff_count,
           (select count(*)::integer from app.reply_classification_handoffs h
             where h.message_id=message.id and h.state='pending') as pending_handoff_count,
           (select count(*)::integer from app.outbox_events e
             where e.aggregate_type='reply' and e.aggregate_id=message.id
               and e.event_type='provena/reply.classify.requested.v1') as handoff_event_count,
           (select count(*)::integer from app.enrollment_control_transitions t
             where t.sequence_enrollment_id=$3::uuid) as stop_count,
           (select count(*)::integer from app.enrollment_control_transitions t
             where t.sequence_enrollment_id=$3::uuid and t.kind='stop'
               and t.cause='reply' and t.state='pending') as pending_reply_stop_count
         from app.messages message join app.replies reply on reply.message_id=message.id
         join app.conversations conversation on conversation.id=message.conversation_id
         where message.provider_connection_id=$1::uuid
           and message.external_message_id=$2::text`,
        [connectionId, matchedExternalMessageId, matched.enrollmentId],
      );
      await owner.query("commit");
      transactionOpen = false;
      assert.equal(snapshot.rows.length, 1);
      return snapshot.rows[0]!;
    };
    const beforeHistory = await readMatchedReply();
    assert.deepEqual(beforeHistory, {
      message_id: beforeHistory.message_id,
      reply_id: beforeHistory.reply_id,
      body_text: "I am interested.",
      content_availability: "available",
      external_thread_id: null,
      external_thread_id_evidence: null,
      message_count: 1,
      reply_count: 1,
      handoff_count: 1,
      pending_handoff_count: 1,
      handoff_event_count: 1,
      stop_count: 1,
      pending_reply_stop_count: 1,
    });
    const history = createSendingHistoryRepository(query, async () => []);
    const inboundHistory = createSendingInboundHistoryReducer({
      alerts: { raise: database.raise },
      identity: { findEnrollment: repository.findSendingEnrollment },
      replies: replyRepository,
      store: {
        recordInboundObservation: history.recordInboundObservation,
        recordReplyContent: replyRepository.recordReplyContent,
        recordUnattributedInbound: replyRepository.recordUnattributedInbound,
      },
    });
    const matchedThreadId = "matched-thread-" + matched.enrollmentId;
    for (let replay = 0; replay < 2; replay += 1) {
      const reduced = await inboundHistory.reduce({
        claim: {
          cursor: null,
          cursorId: randomUUID(),
          kind: "inbound",
          mailboxEmail: matched.mailboxAddress,
          previousCursors: [],
          providerCampaignId: matched.externalCampaignId,
          providerConnectionId: connectionId,
          scanLowerBound: fixtureTime(0),
          scanUpperBound: fixtureTime(5 * 60 + 3),
          watermarkAt: null,
        },
        observation: {
          id: matchedExternalMessageId,
          externalMessageId: "<synthetic-rfc-message@example.com>",
          externalConversationId: matchedThreadId,
          campaignId: matched.externalCampaignId,
          leadId: null,
          leadEmail: matched.leadEmail,
          mailboxEmail: matched.mailboxAddress,
          direction: "inbound",
          createdAt: fixtureTime(5 * 60 + 2).toISOString(),
          occurredAt: fixtureTime(5 * 60 - 1).toISOString(),
          fromEmail: matched.leadEmail,
          toEmails: [matched.mailboxAddress],
          subject: "Re: Matched role",
          bodyText: "I am interested.",
          bodyHtml: null,
          providerStep: "0_0_0",
          rawType: 2,
        },
        observedAt: fixtureTime(5 * 60 + 3),
      });
      assert.equal(reduced.outcome, "applied");
      const redelivery = await new InngestTestEngine({
        function: createProcessWebhookInbox(
          inngest(),
          database,
          { claimToken: randomUUID, now: () => fixtureTime(5 * 60 + 4) },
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
      assert.equal(redelivery.error, undefined);
      assert.deepEqual(await readMatchedReply(), {
        ...beforeHistory,
        external_thread_id: matchedThreadId,
      });
    }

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

    requestCorrelationId = bounceCorrelationId;
    const bounceResponse = await handler(
      new Request("http://127.0.0.1/webhook", {
        body: JSON.stringify({
          campaign_id: bounced.externalCampaignId,
          email_account: bounced.mailboxAddress,
          event_type: "email_bounced",
          lead_email: bounced.leadEmail,
          provena_enrollment_id: bounced.enrollmentId,
          step: 1,
          timestamp: fixtureTime(10 * 60).toISOString(),
          workspace: "m12-workspace",
        }),
        headers: { Authorization: "Bearer " + secret },
        method: "POST",
      }),
      publicId,
    );
    assert.equal(bounceResponse.status, 202);
    const bounceAccepted = await owner.query<{
      data: Record<string, unknown>;
      inbox_id: string;
    }>(
      `select inbox.id::text as inbox_id,event.payload_json as data
       from app.webhook_inbox as inbox
       join app.outbox_events as event
         on event.aggregate_type='webhook_inbox' and event.aggregate_id=inbox.id
       where inbox.provider_connection_id=$1::uuid
         and inbox.correlation_id=$2::uuid`,
      [connectionId, bounceCorrelationId],
    );
    assert.equal(bounceAccepted.rows.length, 1);

    let interruptedInvalidationCalls = 0;
    const interruptedDatabase = {
      ...database,
      invalidateContactMethodForBounce: async () => {
        interruptedInvalidationCalls += 1;
        throw new Error("synthetic_ce10_interruption_before_invalidation");
      },
    } as ProcessWebhookInboxDatabase;
    const interruptedResult = await new InngestTestEngine({
      function: createProcessWebhookInbox(
        inngest(),
        interruptedDatabase,
        {
          claimToken: () => randomUUID(),
          now: () => fixtureTime(10 * 60 + 1),
        },
        { record: (fields) => telemetry.push(fields) },
      ),
    }).execute({
      events: [
        {
          data: bounceAccepted.rows[0]!.data,
          name: "provena/webhook.process.requested.v1",
        },
      ],
    });
    assert.equal(interruptedResult.error, undefined);
    assert.deepEqual(interruptedResult.result, {
      applied: 0,
      claimLost: 0,
      deadLettered: 0,
      informational: 0,
      pendingConsumer: 0,
      retried: 1,
      unknown: 0,
      unmatched: 0,
    });
    assert.equal(interruptedInvalidationCalls, 1);

    const interruptedState = await owner.query<{
      application_count: string;
      application_state: string;
      contact_status: string;
      delivery_count: string;
      inbox_status: string;
      membership_status: string;
      observation_id: string;
    }>(
      `select inbox.status::text as inbox_status,
         observation.id::text as observation_id,
         observation.application_state,
         contact.verification_status::text as contact_status,
         membership.status::text as membership_status,
         (select count(*)::text from app.message_delivery_events as delivery
          where delivery.sending_observation_id=observation.id) as delivery_count,
         (select count(*)::text from app.contact_bounce_applications as application
          where application.contact_method_id=contact.id) as application_count
       from app.webhook_inbox as inbox
       join app.sending_observations as observation
         on observation.webhook_inbox_id=inbox.id
       join app.contact_methods as contact on contact.id=$2::uuid
       join app.campaign_memberships as membership on membership.id=$3::uuid
       where inbox.id=$1::uuid`,
      [
        bounceAccepted.rows[0]!.inbox_id,
        bounced.contactMethodId,
        bounced.membershipId,
      ],
    );
    assert.deepEqual(interruptedState.rows, [
      {
        application_count: "0",
        application_state: "pending",
        contact_status: "verified",
        delivery_count: "1",
        inbox_status: "pending",
        membership_status: "email_eligible",
        observation_id: interruptedState.rows[0]!.observation_id,
      },
    ]);

    const recoveredResult = await new InngestTestEngine({
      function: createProcessWebhookInbox(
        inngest(),
        database,
        {
          claimToken: () => randomUUID(),
          now: () => fixtureTime(70 * 60 + 1),
        },
        { record: (fields) => telemetry.push(fields) },
      ),
    }).execute({
      events: [
        {
          data: bounceAccepted.rows[0]!.data,
          name: "provena/webhook.process.requested.v1",
        },
      ],
    });
    assert.equal(recoveredResult.error, undefined);
    assert.deepEqual(recoveredResult.result, {
      applied: 1,
      claimLost: 0,
      deadLettered: 0,
      informational: 0,
      pendingConsumer: 0,
      retried: 0,
      unknown: 0,
      unmatched: 0,
    });

    const recoveredState = await owner.query<{
      application_count: string;
      application_state: string;
      audit_count: string;
      contact_status: string;
      delivery_count: string;
      execution_status: string;
      inbox_status: string;
      invalid_reason: string;
      membership_status: string;
      selected_contact_method_id: string | null;
    }>(
      `select inbox.status::text as inbox_status,
         observation.application_state,
         contact.verification_status::text as contact_status,
         contact.invalid_reason,
         membership.status::text as membership_status,
         membership.selected_contact_method_id::text,
         execution.status::text as execution_status,
         (select count(*)::text from app.message_delivery_events as delivery
          where delivery.sending_observation_id=observation.id) as delivery_count,
         (select count(*)::text from app.contact_bounce_applications as application
          where application.contact_method_id=contact.id) as application_count,
         (select count(*)::text from app.audit_events as audit
          where audit.action='enrichment.contact_invalidated'
            and audit.resource_id=contact.id) as audit_count
       from app.webhook_inbox as inbox
       join app.sending_observations as observation
         on observation.webhook_inbox_id=inbox.id
       join app.contact_methods as contact on contact.id=$2::uuid
       join app.campaign_memberships as membership on membership.id=$3::uuid
       join app.sequence_step_executions as execution on execution.id=$4::uuid
       where inbox.id=$1::uuid`,
      [
        bounceAccepted.rows[0]!.inbox_id,
        bounced.contactMethodId,
        bounced.membershipId,
        bounced.executionId,
      ],
    );
    assert.deepEqual(recoveredState.rows, [
      {
        application_count: "1",
        application_state: "applied",
        audit_count: "1",
        contact_status: "invalid",
        delivery_count: "1",
        execution_status: "cancelled",
        inbox_status: "succeeded",
        invalid_reason: "bounce",
        membership_status: "blocked",
        selected_contact_method_id: null,
      },
    ]);

    const recoveredEvidence = parseHardBounceEvidenceResult(
      await repository.recordHardBounceEvidence({
        correlationId: bounceCorrelationId,
        observationId: interruptedState.rows[0]!.observation_id,
      }),
    );
    if (recoveredEvidence === null || recoveredEvidence.outcome !== "duplicate")
      fail();
    const replayedApplication =
      await invalidationRepository.invalidateContactMethodForBounce({
        campaignMembershipId: recoveredEvidence.campaignMembershipId,
        contactMethodId: recoveredEvidence.contactMethodId,
        correlationId: bounceCorrelationId,
        deliveryEventId: recoveredEvidence.deliveryEventId,
        observedAt: recoveredEvidence.observedAt,
      });
    assert.equal(replayedApplication.outcome, "invalidated");
    if (replayedApplication.outcome !== "invalidated") fail();
    assert.equal(replayedApplication.replayed, true);
    assert.equal(replayedApplication.blockedOtherEligibleCount, 0);
    assert.equal(replayedApplication.untouchedEnrolledCount, 0);

    requestCorrelationId = invalidationRaceCorrelationId;
    const raceResponse = await handler(
      new Request("http://127.0.0.1/webhook", {
        body: JSON.stringify({
          campaign_id: invalidationRace.externalCampaignId,
          email_account: invalidationRace.mailboxAddress,
          event_type: "email_bounced",
          lead_email: invalidationRace.leadEmail,
          provena_enrollment_id: invalidationRace.enrollmentId,
          step: 1,
          timestamp: fixtureTime(20 * 60).toISOString(),
          workspace: "m12-workspace",
        }),
        headers: { Authorization: "Bearer " + secret },
        method: "POST",
      }),
      publicId,
    );
    assert.equal(raceResponse.status, 202);
    const raceAccepted = await owner.query<{
      data: Record<string, unknown>;
      inbox_id: string;
    }>(
      `select inbox.id::text as inbox_id,event.payload_json as data
       from app.webhook_inbox as inbox
       join app.outbox_events as event
         on event.aggregate_type='webhook_inbox' and event.aggregate_id=inbox.id
       where inbox.provider_connection_id=$1::uuid
         and inbox.correlation_id=$2::uuid`,
      [connectionId, invalidationRaceCorrelationId],
    );
    assert.equal(raceAccepted.rows.length, 1);
    const raceInterrupted = await new InngestTestEngine({
      function: createProcessWebhookInbox(
        inngest(),
        interruptedDatabase,
        {
          claimToken: () => randomUUID(),
          now: () => fixtureTime(20 * 60 + 1),
        },
        { record: (fields) => telemetry.push(fields) },
      ),
    }).execute({
      events: [
        {
          data: raceAccepted.rows[0]!.data,
          name: "provena/webhook.process.requested.v1",
        },
      ],
    });
    assert.equal(raceInterrupted.error, undefined);
    assert.equal(interruptedInvalidationCalls, 2);
    const raceObservation = await owner.query<{ observation_id: string }>(
      `select observation.id::text as observation_id
       from app.sending_observations as observation
       where observation.webhook_inbox_id=$1::uuid
         and observation.application_state='pending'`,
      [raceAccepted.rows[0]!.inbox_id],
    );
    assert.equal(raceObservation.rows.length, 1);
    const raceEvidence = parseHardBounceEvidenceResult(
      await repository.recordHardBounceEvidence({
        correlationId: invalidationRaceCorrelationId,
        observationId: raceObservation.rows[0]!.observation_id,
      }),
    );
    if (raceEvidence === null || raceEvidence.outcome !== "duplicate") fail();
    const raceCommand = {
      campaignMembershipId: raceEvidence.campaignMembershipId,
      contactMethodId: raceEvidence.contactMethodId,
      correlationId: invalidationRaceCorrelationId,
      deliveryEventId: raceEvidence.deliveryEventId,
      observedAt: raceEvidence.observedAt,
    };
    const racingInvalidationRepository = createContactInvalidationRepository(
      executor(racingWorker),
    );
    const [ownerPid, workerPid, racingWorkerPid] = await Promise.all([
      backendPid(owner),
      backendPid(worker),
      backendPid(racingWorker),
    ]);
    await owner.query("begin");
    transactionOpen = true;
    await owner.query("set local role provena_migrator");
    const invalidationOwnerTransactionId = await transactionId(owner);
    await owner.query(
      "select 1 from app.people where id=$1::uuid for no key update",
      [invalidationRace.personId],
    );
    await owner.query(
      "select 1 from app.contact_methods where id=$1::uuid for update",
      [invalidationRace.contactMethodId],
    );
    const firstApplicationPromise =
      invalidationRepository.invalidateContactMethodForBounce(raceCommand);
    const secondApplicationPromise =
      racingInvalidationRepository.invalidateContactMethodForBounce(
        raceCommand,
      );
    void firstApplicationPromise.catch(() => undefined);
    void secondApplicationPromise.catch(() => undefined);
    await Promise.all([
      requireTransitivelyBlockedBy(
        inspector,
        workerPid,
        ownerPid,
        invalidationOwnerTransactionId,
        ["app.people", "app.contact_methods"],
        "invalidate_contact_method_for_bounce",
        "app.contact_methods",
      ),
      requireTransitivelyBlockedBy(
        inspector,
        racingWorkerPid,
        ownerPid,
        invalidationOwnerTransactionId,
        ["app.people", "app.contact_methods"],
        "invalidate_contact_method_for_bounce",
        "app.contact_methods",
      ),
    ]);
    await owner.query("commit");
    transactionOpen = false;
    const racedApplications = await Promise.all([
      firstApplicationPromise,
      secondApplicationPromise,
    ]);
    assert.deepEqual(
      racedApplications.map((application) => application.outcome),
      ["invalidated", "invalidated"],
    );
    const [firstApplication, secondApplication] = racedApplications;
    if (
      firstApplication === undefined ||
      secondApplication === undefined ||
      !("applicationId" in firstApplication) ||
      !("applicationId" in secondApplication)
    )
      fail();
    assert.equal(
      firstApplication.applicationId,
      secondApplication.applicationId,
    );
    assert.deepEqual(
      [firstApplication.replayed, secondApplication.replayed].toSorted(),
      [false, true],
    );
    assert.deepEqual(
      (
        await owner.query<{
          application_count: string;
          contact_status: string;
          membership_status: string;
          selected_contact_method_id: string | null;
        }>(
          `select contact.verification_status::text as contact_status,
             membership.status::text as membership_status,
             membership.selected_contact_method_id::text,
             (select count(*)::text
                from app.contact_bounce_applications as application
               where application.contact_method_id=contact.id) as application_count
           from app.contact_methods as contact
           join app.campaign_memberships as membership on membership.id=$2::uuid
           where contact.id=$1::uuid`,
          [invalidationRace.contactMethodId, invalidationRace.membershipId],
        )
      ).rows,
      [
        {
          application_count: "1",
          contact_status: "invalid",
          membership_status: "blocked",
          selected_contact_method_id: null,
        },
      ],
    );

    await verifySendingHistoryRepository(query, owner, connectionId, matched);
    await verifyConcurrentConversationBinding(connectionId);
  } catch (error) {
    failureInFlight = true;
    throw error;
  } finally {
    let cleanupFailure: unknown;
    if (connected && transactionOpen)
      await owner.query("rollback").catch(() => undefined);
    if (connected) {
      try {
        await owner.query("begin");
        await owner.query("set local session_replication_role='replica'");
        await owner.query("set local role provena_migrator");
        await owner.query(
          `delete from app.audit_events
           where member_id=any($1::uuid[]) or resource_id=any($2::uuid[])`,
          [
            [matched.memberId, bounced.memberId, invalidationRace.memberId],
            [
              matched.contactMethodId,
              bounced.contactMethodId,
              invalidationRace.contactMethodId,
            ],
          ],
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
          `delete from app.contact_bounce_applications
           where contact_method_id=any($1::uuid[])`,
          [
            [
              matched.contactMethodId,
              bounced.contactMethodId,
              invalidationRace.contactMethodId,
            ],
          ],
        );
        await owner.query(
          "delete from app.message_delivery_events where provider_connection_id=$1::uuid",
          [connectionId],
        );
        await owner.query(
          `delete from app.sequence_step_executions
           where sequence_enrollment_id=any($1::uuid[])`,
          [
            [
              matched.enrollmentId,
              bounced.enrollmentId,
              invalidationRace.enrollmentId,
            ],
          ],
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
          `delete from app.enrollment_conversations
           where sequence_enrollment_id=any($1::uuid[])`,
          [
            [
              matched.enrollmentId,
              bounced.enrollmentId,
              invalidationRace.enrollmentId,
            ],
          ],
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
          "delete from app.integration_sync_cursors where provider_connection_id=$1::uuid",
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
          `delete from app.sending_address_ownership
           where sequence_enrollment_id=any($1::uuid[])`,
          [
            [
              matched.enrollmentId,
              bounced.enrollmentId,
              invalidationRace.enrollmentId,
            ],
          ],
        );
        await owner.query(
          "delete from app.sequence_enrollments where id=any($1::uuid[])",
          [
            [
              matched.enrollmentId,
              bounced.enrollmentId,
              invalidationRace.enrollmentId,
            ],
          ],
        );
        await owner.query(
          "delete from app.campaign_memberships where id=any($1::uuid[])",
          [
            [
              matched.membershipId,
              bounced.membershipId,
              invalidationRace.membershipId,
            ],
          ],
        );
        await owner.query(
          "delete from app.campaign_publication_batches where id=any($1::uuid[])",
          [
            [
              matched.publicationId,
              bounced.publicationId,
              invalidationRace.publicationId,
            ],
          ],
        );
        await owner.query(
          "delete from app.candidate_state_events where id=any($1::uuid[])",
          [
            [
              matched.candidateEventId,
              bounced.candidateEventId,
              invalidationRace.candidateEventId,
            ],
          ],
        );
        await owner.query(
          "delete from app.candidacies where id=any($1::uuid[])",
          [
            [
              matched.candidacyId,
              bounced.candidacyId,
              invalidationRace.candidacyId,
            ],
          ],
        );
        await owner.query(
          "delete from app.contact_methods where id=any($1::uuid[])",
          [
            [
              matched.contactMethodId,
              bounced.contactMethodId,
              invalidationRace.contactMethodId,
            ],
          ],
        );
        await owner.query("delete from app.people where id=any($1::uuid[])", [
          [matched.personId, bounced.personId, invalidationRace.personId],
        ]);
        await owner.query(
          "delete from app.provider_campaigns where id=any($1::uuid[])",
          [
            [
              matched.providerCampaignId,
              bounced.providerCampaignId,
              invalidationRace.providerCampaignId,
            ],
          ],
        );
        await owner.query(
          "delete from app.provider_object_mappings where id=any($1::uuid[])",
          [
            [
              matched.providerMappingId,
              bounced.providerMappingId,
              invalidationRace.providerMappingId,
            ],
          ],
        );
        await owner.query(
          "delete from app.campaign_steps where campaign_version_id=any($1::uuid[])",
          [
            [
              matched.campaignVersionId,
              bounced.campaignVersionId,
              invalidationRace.campaignVersionId,
            ],
          ],
        );
        await owner.query(
          "delete from app.campaign_versions where id=any($1::uuid[])",
          [
            [
              matched.campaignVersionId,
              bounced.campaignVersionId,
              invalidationRace.campaignVersionId,
            ],
          ],
        );
        await owner.query(
          "delete from app.campaigns where id=any($1::uuid[])",
          [
            [
              matched.campaignId,
              bounced.campaignId,
              invalidationRace.campaignId,
            ],
          ],
        );
        await owner.query(
          "delete from app.sending_inboxes where id=any($1::uuid[])",
          [[matched.inboxId, bounced.inboxId, invalidationRace.inboxId]],
        );
        await owner.query(
          "delete from app.sending_domains where id=any($1::uuid[])",
          [
            [
              matched.sendingDomainId,
              bounced.sendingDomainId,
              invalidationRace.sendingDomainId,
            ],
          ],
        );
        await owner.query("delete from app.roles where id=any($1::uuid[])", [
          [matched.roleId, bounced.roleId, invalidationRace.roleId],
        ]);
        await owner.query(
          "delete from app.companies where id=any($1::uuid[])",
          [[matched.companyId, bounced.companyId, invalidationRace.companyId]],
        );
        await owner.query("delete from app.members where id=any($1::uuid[])", [
          [matched.memberId, bounced.memberId, invalidationRace.memberId],
        ]);
        await owner.query(
          "delete from app.provider_connections where id=$1::uuid",
          [connectionId],
        );
        await owner.query("reset role");
        await owner.query("delete from auth.users where id=any($1::uuid[])", [
          [matched.authUserId, bounced.authUserId, invalidationRace.authUserId],
        ]);
        await owner.query("commit");
        const residue = await owner.query<{ count: string }>(
          `select (
             (select count(*) from app.webhook_inbox where provider_connection_id=$1::uuid) +
             (select count(*) from app.sending_observations where provider_connection_id=$1::uuid) +
             (select count(*) from app.message_delivery_events where provider_connection_id=$1::uuid) +
             (select count(*) from app.messages where provider_connection_id=$1::uuid) +
             (select count(*) from app.contact_bounce_applications
                where contact_method_id=any($2::uuid[])) +
             (select count(*) from app.sequence_enrollments where id=any($3::uuid[])) +
             (select count(*) from app.campaign_memberships where id=any($4::uuid[])) +
             (select count(*) from app.provider_connections where id=$1::uuid) +
             (select count(*) from auth.users where id=any($5::uuid[]))
           )::text as count`,
          [
            connectionId,
            [
              matched.contactMethodId,
              bounced.contactMethodId,
              invalidationRace.contactMethodId,
            ],
            [
              matched.enrollmentId,
              bounced.enrollmentId,
              invalidationRace.enrollmentId,
            ],
            [
              matched.membershipId,
              bounced.membershipId,
              invalidationRace.membershipId,
            ],
            [
              matched.authUserId,
              bounced.authUserId,
              invalidationRace.authUserId,
            ],
          ],
        );
        assert.equal(residue.rows[0]?.count, "0");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        cleanupFailure = error;
      }
    }
    await Promise.allSettled([
      inspectorConnected ? inspector.end() : undefined,
      racingWorkerConnected ? racingWorker.end() : undefined,
      workerConnected ? worker.end() : undefined,
      connected ? owner.end() : undefined,
    ]);
    try {
      prepared.session.dispose();
    } catch (error) {
      cleanupFailure ??= error;
    }
    await cleanUpWithoutOutranking(
      async () => {
        if (cleanupFailure !== undefined) throw cleanupFailure;
      },
      {
        failureInFlight,
        report: (described) =>
          console.error(
            `Sending webhook integration cleanup failed: ${described}.`,
          ),
      },
    );
  }
}
