import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { Client } from "pg";

import type {
  SendingCampaignPort,
  SendingLeadSnapshot,
} from "@provena/application";
import { enrollmentControlRequestedEnvelopeSchema } from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../../../scripts/database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../../../scripts/database/local-supabase-topology.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";
import { createReconcileSending } from "../src/inngest/reconcile-sending.js";
import { createStopEnrollment } from "../src/inngest/stop-enrollment.js";

const failureMessage =
  "The local enrollment-control workflow integration check failed.";

type Fixture = {
  authUserId: string;
  campaignId: string;
  campaignVersionId: string;
  candidacyId: string;
  candidateEventId: string;
  companyId: string;
  contactMethodId: string;
  enrollmentId: string;
  inboxId: string;
  memberId: string;
  membershipId: string;
  outboxEventId: string;
  personId: string;
  providerCampaignId: string;
  providerConnectionCreated: boolean;
  providerConnectionId: string;
  providerMappingId: string;
  publicationId: string;
  roleId: string;
  sendingDomainId: string;
  transitionId: string;
};

function fail(): never {
  throw new Error(failureMessage);
}

function fixture(): Fixture {
  const values = Object.fromEntries(
    [
      "authUserId",
      "campaignId",
      "campaignVersionId",
      "candidacyId",
      "candidateEventId",
      "companyId",
      "contactMethodId",
      "enrollmentId",
      "inboxId",
      "memberId",
      "membershipId",
      "outboxEventId",
      "personId",
      "providerCampaignId",
      "providerConnectionId",
      "providerMappingId",
      "publicationId",
      "roleId",
      "sendingDomainId",
      "transitionId",
    ].map((name) => [name, randomUUID()]),
  );
  return { ...values, providerConnectionCreated: false } as Fixture;
}

function inngest(): Inngest {
  return new Inngest({
    id: "enrollment-control-runtime-proof",
    isDev: true,
    fetch: async () => {
      throw new Error("enrollment_control_test_network_forbidden");
    },
  });
}

function provider(input: Fixture) {
  let readable = false;
  let stopCalls = 0;
  let readCalls = 0;
  const stoppedLead: SendingLeadSnapshot = Object.freeze({
    campaignId: `m11-${input.providerCampaignId}`,
    email: `m11-${input.personId}@example.invalid`,
    enrollmentId: input.enrollmentId,
    id: `m11-lead-${input.enrollmentId}`,
    interestStatus: -1,
    lastStep: null,
    rawStatus: 1,
    replyCount: 0,
    status: "unsubscribed",
  });
  const port = {
    provider: "instantly",
    async stopLead() {
      stopCalls += 1;
      return { outcome: "accepted", value: { acknowledged: true } } as const;
    },
    async resumeLead() {
      throw new Error("unexpected_resume");
    },
    async listLeads() {
      readCalls += 1;
      return readable
        ? ({
            outcome: "accepted",
            value: {
              items: [stoppedLead],
              nextCursor: null,
              pagination: "exhausted",
            },
          } as const)
        : ({
            errorCode: "synthetic_read_unavailable",
            kind: "transient",
            outcome: "rejected",
            retryable: true,
          } as const);
    },
  } as unknown as SendingCampaignPort;
  return {
    port,
    makeReadable: () => {
      readable = true;
    },
    stopCalls: () => stopCalls,
    readCalls: () => readCalls,
  };
}

async function insertFixture(owner: Client, input: Fixture): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set constraints all deferred");
    await owner.query("insert into auth.users(id) values($1::uuid)", [
      input.authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members(id,auth_user_id,email,display_name)
       values($1,$2,$3,'M11 workflow integration')`,
      [
        input.memberId,
        input.authUserId,
        `m11-${input.memberId}@example.invalid`,
      ],
    );
    await owner.query(
      `insert into app.companies(id,name,slug,time_zone,created_by_member_id)
       values($1,'M11 workflow integration',$2,'UTC',$3)`,
      [input.companyId, `m11-${input.companyId}`, input.memberId],
    );
    await owner.query(
      `insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
       values($1,$2,'M11 workflow integration','active','UTC',$3)`,
      [input.roleId, input.companyId, input.memberId],
    );
    const existingConnection = await owner.query<{ id: string }>(
      `select id::text from app.provider_connections
       where provider='instantly' and scope_type='global' and scope_key='global'`,
    );
    const connectionId =
      existingConnection.rows[0]?.id ?? input.providerConnectionId;
    if (existingConnection.rows.length === 0) {
      await owner.query(
        `insert into app.provider_connections(id,provider,scope_type,scope_key,
          display_name,status,config_json,capabilities_json,connected_at,
          created_by_member_id)
         values($1,'instantly','global','global','M11 workflow integration',
          'connected','{}','{}',now(),$2)`,
        [connectionId, input.memberId],
      );
      input.providerConnectionCreated = true;
    }
    Object.assign(input, { providerConnectionId: connectionId });
    await owner.query(
      `insert into app.sending_domains(id,company_id,role_id,domain_name,status,
        ordered_at,provisioning_started_at,created_by_member_id)
       values($1,$2,$3,$4,'warming',now()-interval '30 days',
        now()-interval '29 days',$5)`,
      [
        input.sendingDomainId,
        input.companyId,
        input.roleId,
        `m11-${input.sendingDomainId}.example.invalid`,
        input.memberId,
      ],
    );
    await owner.query(
      `insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,
        email,first_name,last_name,title,warmup_status,warmup_enabled,
        warmup_started_at,warmup_health_score,health_status,provider_connection_id)
       values($1,$2,$3,'sender',$4,'M11','Operator','Recruiter','ready',true,
        now()-interval '500 hours',99,'healthy',$5)`,
      [
        input.inboxId,
        input.sendingDomainId,
        input.companyId,
        `sender@m11-${input.sendingDomainId}.example.invalid`,
        connectionId,
      ],
    );
    await owner.query(
      `insert into app.campaigns(id,company_id,role_id,status,created_by_member_id)
       values($1,$2,$3,'draft',$4)`,
      [input.campaignId, input.companyId, input.roleId, input.memberId],
    );
    await owner.query(
      `insert into app.campaign_versions(id,campaign_id,company_id,version_number,
        schema_version,created_by_member_id,origin,content_hash)
       values($1,$2,$3,1,1,$4,'cpl_edited',repeat('a',64))`,
      [
        input.campaignVersionId,
        input.campaignId,
        input.companyId,
        input.memberId,
      ],
    );
    await owner.query(
      `update app.campaigns set current_version_id=$2,client_reviewed_version_id=$2,
        client_reviewed_by_member_id=$3,client_reviewed_at=now(),
        launched_version_id=$2,launched_at=now(),status='launched' where id=$1`,
      [input.campaignId, input.campaignVersionId, input.memberId],
    );
    await owner.query(
      `insert into app.provider_object_mappings(id,provider_connection_id,
        object_type,internal_type,internal_id,external_id,metadata_json,first_seen_at)
       values($1,$2,'campaign','provider_campaign',$3,$4,'{}',now())`,
      [
        input.providerMappingId,
        connectionId,
        input.providerCampaignId,
        `m11-${input.providerCampaignId}`,
      ],
    );
    await owner.query(
      `insert into app.provider_campaigns(id,campaign_id,role_id,company_id,
        sending_inbox_id,provider_connection_id,launch_state,desired_state,
        observed_state,observed_generation,provider_mapping_id)
       values($1,$2,$3,$4,$5,$6,'live','active','active',1,$7)`,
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
    await owner.query("insert into app.people(id,full_name) values($1,$2)", [
      input.personId,
      "M11 Synthetic Person",
    ]);
    await owner.query(
      `insert into app.contact_methods(id,person_id,kind,classification,value,
        normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
       values($1,$2,'email','personal',$3,$3,'verified',now(),now(),now())`,
      [
        input.contactMethodId,
        input.personId,
        `m11-${input.personId}@example.invalid`,
      ],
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
        request_hash) values($1,$2,$3,$4,$5,now(),repeat('b',64))`,
      [
        input.publicationId,
        input.campaignId,
        input.campaignVersionId,
        input.memberId,
        `m11-${input.publicationId}`,
      ],
    );
    await owner.query(
      `insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
        publication_batch_id,candidacy_id,role_id,person_id,published_at,status)
       values($1,$2,$3,$4,$5,$6,$7,now(),'enrolled')`,
      [
        input.membershipId,
        input.campaignId,
        input.campaignVersionId,
        input.publicationId,
        input.candidacyId,
        input.roleId,
        input.personId,
      ],
    );
    await owner.query(
      `insert into app.sequence_enrollments(id,campaign_membership_id,
       campaign_version_id,candidacy_id,person_id,channel,contact_method_id,
       status,provider_connection_id,idempotency_key,company_id,sending_inbox_id)
       values($1,$2,$3,$4,$5,'email',$6,'stopping',$7,$8,$9,$10)`,
      [
        input.enrollmentId,
        input.membershipId,
        input.campaignVersionId,
        input.candidacyId,
        input.personId,
        input.contactMethodId,
        connectionId,
        `m11-${input.enrollmentId}`,
        input.companyId,
        input.inboxId,
      ],
    );
    await owner.query(
      `insert into app.enrollment_control_transitions(id,sequence_enrollment_id,
        provider_campaign_id,campaign_id,role_id,company_id,
        campaign_membership_id,person_id,contact_method_id,kind,cause,
        control_generation,desired_target,request_hash,actor_kind,actor_member_id)
       values($1,$2,$3,$4,$5,$6,$7,$8,$9,'stop','manual',1,'stopped',
        repeat('c',64),'member',$10)`,
      [
        input.transitionId,
        input.enrollmentId,
        input.providerCampaignId,
        input.campaignId,
        input.roleId,
        input.companyId,
        input.membershipId,
        input.personId,
        input.contactMethodId,
        input.memberId,
      ],
    );
    const appended = await owner.query<{ id: string }>(
      "select private.append_enrollment_control_event($1::uuid,$2::uuid)::text as id",
      [input.transitionId, randomUUID()],
    );
    if (appended.rows[0]?.id === undefined) fail();
    Object.assign(input, { outboxEventId: appended.rows[0].id });
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function cleanup(owner: Client, input: Fixture): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role='replica'");
    await owner.query("set local role provena_migrator");
    await owner.query("delete from app.audit_events where member_id=$1::uuid", [
      input.memberId,
    ]);
    await owner.query(
      `delete from app.operator_tasks where dedupe_key in (
        $1::text,$2::text
      )`,
      [
        `enrollment_stop_unconfirmed:${input.transitionId}`,
        `enrollment_control_permanent:${input.transitionId}`,
      ],
    );
    await owner.query(
      "delete from app.enrollment_holds where sequence_enrollment_id=$1::uuid",
      [input.enrollmentId],
    );
    await owner.query(
      "delete from app.enrollment_control_transitions where id=$1::uuid",
      [input.transitionId],
    );
    await owner.query(
      `delete from app.provider_campaign_control_requests
       where subject_kind='enrollment_control_transition'
         and subject_id=$1::uuid`,
      [input.transitionId],
    );
    await owner.query(
      `delete from app.idempotency_records
       where scope='provider_effect:instantly' and idempotency_key=$1`,
      [`v1|instantly_lead_stop|${input.transitionId}`],
    );
    await owner.query("delete from app.outbox_events where id=$1::uuid", [
      input.outboxEventId,
    ]);
    await owner.query(
      "delete from app.sequence_enrollments where id=$1::uuid",
      [input.enrollmentId],
    );
    await owner.query(
      "delete from app.campaign_memberships where id=$1::uuid",
      [input.membershipId],
    );
    await owner.query(
      "delete from app.campaign_publication_batches where id=$1::uuid",
      [input.publicationId],
    );
    await owner.query(
      "delete from app.candidate_state_events where id=$1::uuid",
      [input.candidateEventId],
    );
    await owner.query("delete from app.candidacies where id=$1::uuid", [
      input.candidacyId,
    ]);
    await owner.query("delete from app.contact_methods where id=$1::uuid", [
      input.contactMethodId,
    ]);
    await owner.query("delete from app.people where id=$1::uuid", [
      input.personId,
    ]);
    await owner.query("delete from app.provider_campaigns where id=$1::uuid", [
      input.providerCampaignId,
    ]);
    await owner.query(
      "delete from app.provider_object_mappings where id=$1::uuid",
      [input.providerMappingId],
    );
    await owner.query("delete from app.campaign_versions where id=$1::uuid", [
      input.campaignVersionId,
    ]);
    await owner.query("delete from app.campaigns where id=$1::uuid", [
      input.campaignId,
    ]);
    await owner.query("delete from app.sending_inboxes where id=$1::uuid", [
      input.inboxId,
    ]);
    await owner.query("delete from app.sending_domains where id=$1::uuid", [
      input.sendingDomainId,
    ]);
    if (input.providerConnectionCreated) {
      await owner.query(
        "delete from app.provider_connections where id=$1::uuid",
        [input.providerConnectionId],
      );
    }
    await owner.query("delete from app.strategies where role_id=$1::uuid", [
      input.roleId,
    ]);
    await owner.query("delete from app.roles where id=$1::uuid", [
      input.roleId,
    ]);
    await owner.query("delete from app.companies where id=$1::uuid", [
      input.companyId,
    ]);
    await owner.query("delete from app.members where id=$1::uuid", [
      input.memberId,
    ]);
    await owner.query("reset role");
    await owner.query("delete from auth.users where id=$1::uuid", [
      input.authUserId,
    ]);
    await owner.query("commit");
    const residue = await owner.query<{ count: string }>(
      `select (
        (select count(*) from app.audit_events where member_id=$1::uuid) +
        (select count(*) from app.operator_tasks where dedupe_key=any($2::text[])) +
        (select count(*) from app.enrollment_holds where sequence_enrollment_id=$3::uuid) +
        (select count(*) from app.enrollment_control_transitions where id=$4::uuid) +
        (select count(*) from app.provider_campaign_control_requests
          where subject_kind='enrollment_control_transition' and subject_id=$4::uuid) +
        (select count(*) from app.idempotency_records
          where scope='provider_effect:instantly' and idempotency_key=$8::text) +
        (select count(*) from app.outbox_events where id=$5::uuid) +
        (select count(*) from app.sequence_enrollments where id=$3::uuid) +
        (select count(*) from app.campaign_memberships where id=$6::uuid) +
        (select count(*) from app.campaign_publication_batches where id=$9::uuid) +
        (select count(*) from app.candidate_state_events where id=$10::uuid) +
        (select count(*) from app.candidacies where id=$11::uuid) +
        (select count(*) from app.contact_methods where id=$12::uuid) +
        (select count(*) from app.people where id=$13::uuid) +
        (select count(*) from app.provider_campaigns where id=$14::uuid) +
        (select count(*) from app.provider_object_mappings where id=$15::uuid) +
        (select count(*) from app.campaign_versions where id=$16::uuid) +
        (select count(*) from app.campaigns where id=$17::uuid) +
        (select count(*) from app.sending_inboxes where id=$18::uuid) +
        (select count(*) from app.sending_domains where id=$19::uuid) +
        (select count(*) from app.strategies where role_id=$20::uuid) +
        (select count(*) from app.roles where id=$20::uuid) +
        (select count(*) from app.companies where id=$21::uuid) +
        (select count(*) from app.provider_connections
          where id=$22::uuid and $23::boolean) +
        (select count(*) from app.members where id=$1::uuid) +
        (select count(*) from auth.users where id=$7::uuid)
      )::text as count`,
      [
        input.memberId,
        [
          `enrollment_stop_unconfirmed:${input.transitionId}`,
          `enrollment_control_permanent:${input.transitionId}`,
        ],
        input.enrollmentId,
        input.transitionId,
        input.outboxEventId,
        input.membershipId,
        input.authUserId,
        `v1|instantly_lead_stop|${input.transitionId}`,
        input.publicationId,
        input.candidateEventId,
        input.candidacyId,
        input.contactMethodId,
        input.personId,
        input.providerCampaignId,
        input.providerMappingId,
        input.campaignVersionId,
        input.campaignId,
        input.inboxId,
        input.sendingDomainId,
        input.roleId,
        input.companyId,
        input.providerConnectionId,
        input.providerConnectionCreated,
      ],
    );
    assert.equal(residue.rows[0]?.count, "0");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function envelope(owner: Client, input: Fixture) {
  const result = await owner.query<{
    event_type: string;
    payload_json: unknown;
  }>(
    `select event_type,payload_json from app.outbox_events where id=$1::uuid`,
    [input.outboxEventId],
  );
  assert.equal(
    result.rows[0]?.event_type,
    "provena/enrollment.stop.requested.v1",
  );
  return enrollmentControlRequestedEnvelopeSchema.parse(
    result.rows[0]?.payload_json,
  );
}

async function state(owner: Client, input: Fixture) {
  const result = await owner.query<{
    enrollment_status: string;
    owned_operator_tasks: number;
    request_state: string;
    transition_state: string;
  }>(
    `select enrollment.status::text as enrollment_status,
      request.state as request_state,transition.state as transition_state,
      (select count(*)::integer from app.operator_tasks as task
       where task.dedupe_key in (
         'enrollment_stop_unconfirmed:' || transition.id::text,
         'enrollment_control_permanent:' || transition.id::text
       )) as owned_operator_tasks
     from app.enrollment_control_transitions as transition
     join app.sequence_enrollments as enrollment
       on enrollment.id=transition.sequence_enrollment_id
     join app.provider_campaign_control_requests as request
       on request.id=transition.control_request_id
     where transition.id=$1::uuid`,
    [input.transitionId],
  );
  if (result.rows.length !== 1) fail();
  return result.rows[0]!;
}

export async function verifyEnrollmentControlIntegration(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) fail();
  const input = fixture();
  const owner = new Client({
    application_name: "provena_enrollment_control_integration_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  let worker: Database | undefined;
  let connected = false;
  let inserted = false;
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") fail();
    await owner.connect();
    connected = true;
    worker = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
    await insertFixture(owner, input);
    inserted = true;
    const event = await envelope(owner, input);
    const fake = provider(input);
    const stop = await new InngestTestEngine({
      function: createStopEnrollment(inngest(), worker, fake.port),
    }).execute({
      events: [{ data: event, name: "provena/enrollment.stop.requested.v1" }],
    });
    assert.match(
      String((stop.error as Error | undefined)?.message),
      /enrollment_control_retry/u,
    );
    assert.deepEqual(await state(owner, input), {
      enrollment_status: "stopping",
      owned_operator_tasks: 0,
      request_state: "settled",
      transition_state: "ambiguous",
    });
    assert.equal(fake.stopCalls(), 1);
    assert.equal(fake.readCalls(), 1);

    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      const expired = await owner.query(
        `update app.idempotency_records
         set started_at=pg_catalog.clock_timestamp()-interval '121 seconds'
         where scope='provider_effect:instantly'
           and idempotency_key=$1`,
        [`v1|instantly_lead_stop|${input.transitionId}`],
      );
      if (expired.rowCount !== 1) fail();
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    }

    fake.makeReadable();
    const recovery = await new InngestTestEngine({
      function: createReconcileSending(
        inngest(),
        worker,
        null,
        worker,
        worker,
        fake.port,
      ),
    }).execute({
      events: [
        { data: { cron: "*/5 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    });
    assert.equal(recovery.error, undefined);
    assert.deepEqual(await state(owner, input), {
      enrollment_status: "stopped",
      owned_operator_tasks: 0,
      request_state: "settled",
      transition_state: "done",
    });
    assert.equal(fake.stopCalls(), 1);
    assert.equal(fake.readCalls(), 2);
  } catch (cause) {
    throw new Error(failureMessage, { cause });
  } finally {
    await worker?.close().catch(() => undefined);
    if (connected && inserted) await cleanup(owner, input);
    if (connected) await owner.end().catch(() => undefined);
    prepared.session.dispose();
  }
}
