import { fork } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";

import { projectCrustCapabilityDiscoveryObservation } from "@provena/application";
import { FakeCrustCapabilityDiscovery } from "@provena/testkit/crust-capability-discovery-fake";

import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";
import type { CampaignMembershipStatus } from "@provena/domain";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";
import {
  appendConcurrentSequenceVersion,
  createOutreachFixture,
  createSyntheticProviderCampaign,
  markSequenceClientReviewed,
  type OutreachFixtureState,
} from "./outreach-fixture";

type MembersFixturePerson = Readonly<{
  name: string;
  status: CampaignMembershipStatus;
  batch?: number;
}>;

async function withMembersFixtureOwner<T>(
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const owner = new Client({
    application_name: "provena_e2e_members_fixture",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query("set constraints all deferred");
    const result = await operation(owner);
    await owner.query("commit");
    return result;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error(
      `Synthetic Members fixture failed${error instanceof Error ? `: ${error.message}` : ""}`,
      { cause: error },
    );
  } finally {
    await owner.end().catch(() => undefined);
  }
}

async function withMembersFixtureAdmin<T>(
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const admin = new Client({
    application_name: "provena_e2e_members_restore",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await admin.connect();
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    await admin.query("set local role provena_migrator");
    await admin.query("set constraints all deferred");
    const result = await operation(admin);
    await admin.query("commit");
    return result;
  } catch (error) {
    await admin.query("rollback").catch(() => undefined);
    throw new Error("Synthetic Members restoration failed", { cause: error });
  } finally {
    await admin.end().catch(() => undefined);
  }
}

/** Use the real runtime login: the fixture owner may not assume worker roles. */
async function withMembersFixtureWorker<T>(
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const worker = new Client({
    application_name: "provena_e2e_members_worker",
    connectionString: localWorkerDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await worker.connect();
    await worker.query("begin");
    const result = await operation(worker);
    await worker.query("commit");
    return result;
  } catch (error) {
    await worker.query("rollback").catch(() => undefined);
    throw new Error(
      `Synthetic Members worker failed${error instanceof Error ? `: ${error.message}` : ""}`,
      { cause: error },
    );
  } finally {
    await worker.end().catch(() => undefined);
  }
}

/** Synthetic local rows only. History uses the protected legal transitions and is never deleted. */
export async function createMembersFixture(
  memberId: string,
  people: readonly MembersFixturePerson[],
  options: Readonly<{
    archived?: boolean;
    reviewed?: boolean;
    brainApproved?: boolean;
    sequence?: boolean;
    sequenceSteps?: Parameters<typeof appendConcurrentSequenceVersion>[2];
    launched?: boolean;
    paused?: boolean;
    excludedName?: string;
    readyNames?: readonly string[];
    /** Ready candidates whose stored origin is the autonomous engine's. */
    autonomousReadyNames?: readonly string[];
    /**
     * The Role's sending state. `ready` gives it a warmed mailbox; `warming`
     * gives it a domain still warming and no mailbox that can send, which is
     * the state Publish has to work in (requirements: publishing runs
     * enrichment, and sending starts at Launch).
     */
    sending?: OutreachFixtureState;
  }> = {},
) {
  const fixture = await createOutreachFixture(
    options.sending ?? "ready",
    memberId,
    {
      approveRoleBrain: options.brainApproved ?? true,
    },
  );
  if (options.sequence !== false) {
    await appendConcurrentSequenceVersion(
      fixture.roleId,
      memberId,
      options.sequenceSteps,
    );
    if (options.reviewed !== false && options.brainApproved !== false)
      await markSequenceClientReviewed(fixture.roleId, memberId);
  }
  const result = await withMembersFixtureOwner(async (owner) => {
    const campaign = await owner.query<{
      id: string;
      current_version_id: string;
    }>(
      "select id, current_version_id from app.campaigns where role_id=$1::uuid",
      [fixture.roleId],
    );
    const current = campaign.rows[0];
    if (current === undefined) throw new Error("Synthetic campaign missing");
    async function candidate(name: string, ready: boolean) {
      const personId = randomUUID();
      await owner.query(
        "insert into app.people(id,full_name,current_title,current_company_name) values($1::uuid,$2,'Engineer','Synthetic Company')",
        [personId, name],
      );
      const opened = await owner.query<{ candidacy_id: string }>(
        "select candidacy_id from private.open_candidacy($1::uuid,$2::uuid,'system',null,null,null,null,'publication_fixture',null,now(),null,null)",
        [fixture.roleId, personId],
      );
      const candidacyId = opened.rows[0]?.candidacy_id;
      if (candidacyId === undefined)
        throw new Error("Synthetic candidacy missing");
      if (ready)
        await owner.query(
          "select private.transition_candidate($1::uuid,'cpl_approved','member',$2::uuid,null,null,null,'review_action',null,null,null,now(),null,null,null)",
          [candidacyId, memberId],
        );
      return { personId, candidacyId };
    }
    const candidates = [];
    for (const person of people)
      candidates.push({
        ...person,
        ...(await candidate(person.name, true)),
        membershipId: randomUUID(),
      });
    const excluded =
      options.excludedName === undefined
        ? null
        : await candidate(options.excludedName, false);
    for (const readyName of options.readyNames ?? [])
      await candidate(readyName, true);
    for (const autonomousName of options.autonomousReadyNames ?? []) {
      const autonomous = await candidate(autonomousName, true);
      await owner.query(
        "update app.candidacies set origin='autonomous_sourcing' where id=$1::uuid",
        [autonomous.candidacyId],
      );
    }
    const batchSlots = [
      ...new Set(candidates.map((person) => person.batch ?? 0)),
    ];
    const batches: string[] = [];
    for (const slot of batchSlots) {
      const batchId = randomUUID();
      batches.push(batchId);
      const batchPeople = candidates.filter(
        (person) => (person.batch ?? 0) === slot,
      );
      const exclusions = {
        schemaVersion: 1,
        excluded:
          excluded === null || slot !== Math.max(...batchSlots)
            ? []
            : [
                {
                  candidacyId: excluded.candidacyId,
                  reason: "not_in_ready_pool",
                },
              ],
      };
      await owner.query(
        "insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash,excluded_json) values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,now()-interval '7 minutes'+$6::integer*interval '1 minute',private.campaign_publication_request_hash($7::uuid[]),$8::jsonb)",
        [
          batchId,
          current.id,
          current.current_version_id,
          memberId,
          randomUUID(),
          slot,
          batchPeople.map((person) => person.candidacyId),
          JSON.stringify(exclusions),
        ],
      );
      for (const person of batchPeople) {
        const contactId = ["email_eligible", "enrolled", "completed"].includes(
          person.status,
        )
          ? randomUUID()
          : null;
        if (contactId !== null)
          await owner.query(
            "insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,verification_status,verified_at,first_seen_at,last_seen_at) values($1::uuid,$2::uuid,'email','personal','synthetic-member@example.test','synthetic-member@example.test','verified',now(),now(),now())",
            [contactId, person.personId],
          );
        await owner.query(
          "insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,selected_contact_method_id,published_at,linkedin_only_at,blocked_reason) values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::app.campaign_member_status,$9::uuid,now()-interval '6 minutes',case when $8='linkedin_only' then now() end,case when $8='blocked' then 'suppressed' end)",
          [
            person.membershipId,
            current.id,
            current.current_version_id,
            batchId,
            person.candidacyId,
            fixture.roleId,
            person.personId,
            person.status,
            contactId,
          ],
        );
        await owner.query(
          "select private.transition_candidate($1::uuid,'published','member',$2::uuid,null,null,null,'campaign_membership',$3::uuid,null,null,now(),null,null,null)",
          [person.candidacyId, memberId, person.membershipId],
        );
      }
    }
    if (options.launched || options.paused) {
      await createSyntheticProviderCampaign(
        owner,
        fixture.roleId,
        memberId,
        options.paused ? "paused" : "launched",
      );
      await owner.query(
        "update app.campaigns set status=$2::app.campaign_status,launched_version_id=current_version_id,launched_at=now() where id=$1::uuid",
        [current.id, options.paused ? "paused" : "launched"],
      );
    }
    if (options.archived)
      await owner.query(
        "update app.roles set status='archived',archived_at=now() where id=$1::uuid",
        [fixture.roleId],
      );
    return {
      batches,
      membershipIds: candidates.map((person) => person.membershipId),
    };
  });
  return { ...fixture, ...result };
}

/** Observation fixtures, not delivery: each address and execution belongs to this Role. */
export async function seedMemberSendingObservationEvidence(
  roleId: string,
): Promise<void> {
  await withMembersFixtureOwner(async (owner) => {
    await owner.query(
      `update app.contact_methods contact
       set value='synthetic-'||membership.id::text||'@example.test',
           normalized_value='synthetic-'||membership.id::text||'@example.test'
       from app.campaign_memberships membership
       where membership.role_id=$1::uuid and contact.id=membership.selected_contact_method_id`,
      [roleId],
    );
    await owner.query(
      `insert into app.sending_address_ownership(
         sending_inbox_id,company_id,normalized_email,person_id,
         provider_campaign_id,sequence_enrollment_id,claimed_at)
       select enrollment.sending_inbox_id,enrollment.company_id,contact.normalized_value,
         enrollment.person_id,provider.id,enrollment.id,enrollment.enrolled_at
       from app.sequence_enrollments enrollment
       join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
       join app.contact_methods contact on contact.id=enrollment.contact_method_id
       join app.provider_campaigns provider on provider.campaign_id=membership.campaign_id
         and provider.sending_inbox_id=enrollment.sending_inbox_id and provider.retired_at is null
       where membership.role_id=$1::uuid`,
      [roleId],
    );
    await owner.query(
      `insert into app.sequence_step_executions(
         sequence_enrollment_id,campaign_version_id,provider_connection_id,
         channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
       select enrollment.id,enrollment.campaign_version_id,enrollment.provider_connection_id,
         'email',enrollment.candidacy_id,step.id,'scheduled',
         enrollment.enrolled_at+step.position*interval '1 hour',1
       from app.sequence_enrollments enrollment
       join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
       join app.campaign_steps step on step.campaign_version_id=enrollment.campaign_version_id
       where membership.role_id=$1::uuid`,
      [roleId],
    );
  });
}

/** Runs the real worker-only reducers; never updates a displayed status directly. */
export async function applySyntheticMemberSendingObservation(
  roleId: string,
  membershipId: string,
  event: "first_send" | "final_send" | "reply",
): Promise<void> {
  const row = await withMembersFixtureOwner(async (owner) => {
    const scope = await owner.query<{
      enrollment_id: string;
      version_id: string;
      execution_id: string;
      occurred_at: Date;
      provider_connection_id: string;
      provider_campaign_id: string;
      campaign_external_id: string;
      lead_email: string;
      mailbox_address: string;
    }>(
      `select enrollment.id as enrollment_id,enrollment.campaign_version_id as version_id,
         execution.id as execution_id,execution.scheduled_for as occurred_at,
         enrollment.provider_connection_id,provider.id as provider_campaign_id,
         mapping.external_id as campaign_external_id,contact.normalized_value as lead_email,
         inbox.email::text as mailbox_address
       from app.sequence_enrollments enrollment
       join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
       join app.sequence_step_executions execution on execution.sequence_enrollment_id=enrollment.id
       join app.campaign_steps step on step.id=execution.campaign_step_id
       join app.contact_methods contact on contact.id=enrollment.contact_method_id
       join app.sending_inboxes inbox on inbox.id=enrollment.sending_inbox_id
       join app.provider_campaigns provider on provider.campaign_id=membership.campaign_id
         and provider.sending_inbox_id=inbox.id and provider.retired_at is null
       join app.provider_object_mappings mapping on mapping.id=provider.provider_mapping_id
       where membership.role_id=$1::uuid and membership.id=$2::uuid and step.position=$3`,
      [roleId, membershipId, event === "final_send" ? 2 : 1],
    );
    const row = scope.rows[0];
    if (row === undefined || scope.rows.length !== 1)
      throw new Error("Synthetic observation requires exactly one execution");
    return row;
  });
  await withMembersFixtureWorker(async (worker) => {
    const correlationId = randomUUID();
    const externalId = `synthetic-${event}-${row.execution_id}`;
    const evidenceHash = createHash("sha256").update(externalId).digest("hex");
    const occurredAt =
      event === "reply"
        ? new Date(row.occurred_at.getTime() + 2 * 60 * 60_000)
        : row.occurred_at;
    const body = "Synthetic observation copy.";
    const subject = "Synthetic observation subject";
    const recorded = await worker.query<{ observation_id: string }>(
      `select observation_id from private.record_sending_observation(
         $1::uuid,$2::text,'reconcile',null,'email',$3::text,$4::timestamptz,
         $4::timestamptz,$5::text,$6::uuid,null,$7::uuid,null,
         $8::text,$9::text,$10::text,$6::uuid,
         $11::text,null,$12::text,$13::boolean,$14::text,$15::text,$13::boolean)`,
      [
        row.provider_connection_id,
        event === "reply" ? "reply" : "send",
        externalId,
        occurredAt,
        evidenceHash,
        row.enrollment_id,
        correlationId,
        row.campaign_external_id,
        row.mailbox_address,
        row.lead_email,
        event === "reply" ? externalId : null,
        event === "reply" ? body : null,
        event === "reply" ? false : null,
        event === "reply" ? subject : null,
        event === "reply" ? row.lead_email : null,
      ],
    );
    const observationId = recorded.rows[0]?.observation_id;
    if (observationId === undefined)
      throw new Error("Synthetic observation was not recorded");
    if (event === "reply") {
      const reply = await worker.query<{ outcome: string }>(
        `select outcome from private.record_reply(
           $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$1::uuid,
           $7::text,null,$8::text,false,$9::text,$10::timestamptz,false,null,$11::uuid,$5::text)`,
        [
          row.enrollment_id,
          observationId,
          row.provider_connection_id,
          row.provider_campaign_id,
          row.lead_email,
          row.mailbox_address,
          externalId,
          body,
          subject,
          occurredAt,
          correlationId,
        ],
      );
      if (reply.rows[0]?.outcome !== "recorded")
        throw new Error("Synthetic reply was not applied");
      return;
    }
    const sent = await worker.query<{ outcome: string; message_id: string }>(
      `select outcome,message_id from private.record_send_confirmed(
         $1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::timestamptz,null,$7::uuid)`,
      [
        row.enrollment_id,
        observationId,
        externalId,
        body,
        subject,
        occurredAt,
        correlationId,
      ],
    );
    const messageId = sent.rows[0]?.message_id;
    if (sent.rows[0]?.outcome !== "recorded" || messageId === undefined)
      throw new Error("Synthetic send was not applied");
    const attributed = await worker.query<{ outcome: string }>(
      `select outcome from private.settle_sending_observation_attribution(
         $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::text,now())`,
      [
        observationId,
        row.execution_id,
        row.version_id,
        messageId,
        externalId,
        body,
        subject,
      ],
    );
    if (attributed.rows[0]?.outcome !== "settled")
      throw new Error("Synthetic send attribution was not applied");
  });
}

/** Synthetic lead-scoped readback through the real claim/dispatch/settlement fence. */
export async function confirmSyntheticMemberSendingControl(
  roleId: string,
  membershipId: string,
  kind: "stop" | "resume",
  cause: "manual" | "mailbox_unusable" | "reply",
): Promise<void> {
  const transitionId = await withMembersFixtureOwner(async (owner) => {
    const pending = await owner.query<{ id: string }>(
      `select id from app.enrollment_control_transitions
       where role_id=$1::uuid and campaign_membership_id=$2::uuid
         and kind=$3::text and cause=$4::text and state='pending'`,
      [roleId, membershipId, kind, cause],
    );
    const transitionId = pending.rows[0]?.id;
    if (transitionId === undefined || pending.rows.length !== 1)
      throw new Error(`Synthetic ${kind} requires exactly one pending control`);
    return transitionId;
  });
  await withMembersFixtureWorker(async (worker) => {
    const claimToken = randomUUID();
    const claimed = await worker.query<{
      outcome: string;
      control_generation: string;
      provider_campaign_id: string;
    }>(
      `select outcome,control_generation,provider_campaign_id
       from private.claim_enrollment_control_request(
         $1::uuid,'synthetic-browser-observation',$2::uuid,$3::uuid,120)`,
      [transitionId, claimToken, randomUUID()],
    );
    const claim = claimed.rows[0];
    if (claim?.outcome !== "claimed")
      throw new Error(`Synthetic ${kind} was not claimed`);
    const dispatched = await worker.query<{ outcome: string }>(
      `select private.mark_enrollment_control_request_dispatched(
         $1::uuid,$2::uuid) as outcome`,
      [transitionId, claimToken],
    );
    if (dispatched.rows[0]?.outcome !== "dispatched")
      throw new Error(`Synthetic ${kind} dispatch was not recorded`);
    const readback =
      kind === "stop"
        ? `select outcome from private.record_enrollment_stopped(
             $1::uuid,$2::uuid,$3::bigint,pg_catalog.jsonb_build_object(
               'providerCampaignId',$4::uuid,'scope','lead',
               'observedAt',pg_catalog.clock_timestamp(),'leadInterestStatus',-1))`
        : `select outcome from private.record_enrollment_resumed(
             $1::uuid,$2::uuid,$3::bigint,pg_catalog.jsonb_build_object(
               'providerCampaignId',$4::uuid,'scope','lead',
               'observedAt',pg_catalog.clock_timestamp(),
               'leadState','active','leadInterestStatus',null))`;
    const settled = await worker.query<{ outcome: string }>(readback, [
      transitionId,
      claimToken,
      claim.control_generation,
      claim.provider_campaign_id,
    ]);
    if (settled.rows[0]?.outcome !== (kind === "stop" ? "stopped" : "resumed"))
      throw new Error(`Synthetic ${kind} readback was not confirmed`);
  });
}

/** Reply tests use the same protected Stop settlement as a Member's manual Stop. */
export async function confirmSyntheticMemberReplyStop(
  roleId: string,
  membershipId: string,
): Promise<void> {
  await confirmSyntheticMemberSendingControl(
    roleId,
    membershipId,
    "stop",
    "reply",
  );
}

export async function seedMemberSendingEnrollments(
  roleId: string,
  rows: readonly Readonly<{
    membershipId: string;
    state: "active" | "paused" | "completed_no_response" | "replied";
    holds?: readonly ("mailbox_unusable" | "mailbox_health" | "manual")[];
  }>[],
): Promise<void> {
  await withMembersFixtureOwner(async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      for (const [index, row] of rows.entries()) {
        const scope = await owner.query<{
          campaign_version_id: string;
          candidacy_id: string;
          company_id: string;
          contact_method_id: string;
          person_id: string;
          provider_connection_id: string;
          sending_inbox_id: string;
        }>(
          `select membership.campaign_version_id, membership.candidacy_id,
                  membership.person_id, membership.selected_contact_method_id as contact_method_id,
                  campaign.company_id, inbox.id as sending_inbox_id,
                  provider.provider_connection_id
             from app.campaign_memberships as membership
             join app.campaigns as campaign on campaign.id=membership.campaign_id
             join app.provider_campaigns as provider on provider.campaign_id=campaign.id
              and provider.retired_at is null
             join app.sending_inboxes as inbox on inbox.id=provider.sending_inbox_id
            where campaign.role_id=$1::uuid and membership.id=$2::uuid
            order by provider.created_at,provider.id limit 1`,
          [roleId, row.membershipId],
        );
        const item = scope.rows[0];
        if (item === undefined || item.contact_method_id === null)
          throw new Error("Synthetic Sending enrollment prerequisites missing");
        await owner.query(
          `update app.people set first_name='Synthetic',last_name=$2::text
            where id=$1::uuid`,
          [item.person_id, `Candidate ${String(index + 1)}`],
        );
        const enrollmentId = randomUUID();
        await owner.query(
          `insert into app.sequence_enrollments(
             id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,
             channel,contact_method_id,status,provider_connection_id,company_id,
             sending_inbox_id,enrolled_at,paused_at,completed_at,idempotency_key
           ) values(
             $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,'email',$6::uuid,
             $7::app.sequence_status,$8::uuid,$9::uuid,$10::uuid,
             now()-interval '2 days',
             case when $7='paused' then now()-interval '1 hour' end,
             case when $7 in ('completed_no_response','replied','bounced','suppressed','stopped','failed')
               then now()-interval '1 hour' end,
             $11::text
           )`,
          [
            enrollmentId,
            row.membershipId,
            item.campaign_version_id,
            item.candidacy_id,
            item.person_id,
            item.contact_method_id,
            row.state,
            item.provider_connection_id,
            item.company_id,
            item.sending_inbox_id,
            `pub11:${enrollmentId}`,
          ],
        );
        for (const cause of row.holds ?? [])
          await owner.query(
            `insert into app.enrollment_holds(
               sequence_enrollment_id,company_id,campaign_membership_id,cause,
               applied_by_actor_kind
             ) values($1::uuid,$2::uuid,$3::uuid,$4::text,'system')`,
            [enrollmentId, item.company_id, row.membershipId, cause],
          );
      }
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw new Error("Synthetic Sending member fixture failed", {
        cause: error,
      });
    }
  });
}

/** Model a previously launched mailbox whose current warm-up is no longer ready. */
export async function seedMemberMailboxUnusable(roleId: string): Promise<void> {
  await withMembersFixtureOwner(async (owner) => {
    const changed = await owner.query(
      `update app.sending_inboxes inbox set warmup_status='warming'
       from app.provider_campaigns provider
       where provider.role_id=$1::uuid and provider.sending_inbox_id=inbox.id
         and provider.retired_at is null and inbox.retired_at is null`,
      [roleId],
    );
    if (changed.rowCount !== 1)
      throw new Error("Synthetic unusable mailbox prerequisites missing");
  });
}

/** Make the fixture satisfy the exact global Instantly readiness checked by M13. */
export async function makeMemberResumeRuntimeReady(
  roleId: string,
): Promise<void> {
  await withMembersFixtureOwner(async (owner) => {
    const scope = await owner.query<{
      connection_id: string;
      created_by_member_id: string;
      provider_campaign_id: string;
      sending_inbox_id: string;
    }>(
      `select provider.id as provider_campaign_id,
              provider.provider_connection_id as connection_id,
              campaign.created_by_member_id,
              provider.sending_inbox_id
         from app.campaigns campaign
         join app.provider_campaigns provider on provider.campaign_id=campaign.id
          and provider.retired_at is null
        where campaign.role_id=$1::uuid
        order by provider.created_at,provider.id limit 1`,
      [roleId],
    );
    const row = scope.rows[0];
    if (row === undefined)
      throw new Error("Synthetic Sending resume prerequisites missing");
    const globalConnection = await owner.query<{ id: string }>(
      `insert into app.provider_connections(
         provider,scope_type,scope_key,company_id,display_name,status,
         config_json,capabilities_json,connected_at,last_health_check_at,
         created_by_member_id
       ) values(
         'instantly','global','global',null,'Synthetic global Instantly',
         'connected','{}'::jsonb,'{}'::jsonb,now(),now(),$1::uuid
       ) on conflict(provider,scope_type,scope_key) do update set
         status='connected',connected_at=coalesce(app.provider_connections.connected_at,now()),
         last_health_check_at=now(),last_error_code=null,revoked_at=null
       returning id`,
      [row.created_by_member_id],
    );
    const connectionId = globalConnection.rows[0]?.id;
    if (connectionId === undefined)
      throw new Error("Synthetic global Instantly connection missing");
    await owner.query(
      `update app.provider_object_mappings
          set provider_connection_id=$2::uuid
        where internal_type='provider_campaign' and internal_id=$1::uuid`,
      [row.provider_campaign_id, connectionId],
    );
    await owner.query(
      `update app.provider_campaigns
          set provider_connection_id=$2::uuid,launch_state='live',
              desired_state='active',observed_state='active',last_reconciled_at=now()
        where id=$1::uuid`,
      [row.provider_campaign_id, connectionId],
    );
    await owner.query(
      `update app.sending_inboxes
          set provider_connection_id=$2::uuid,warmup_enabled=true,
              warmup_status='ready',warmup_started_at=now()-interval '30 days',
              warmup_health_score=100,health_status='healthy',halted_at=null,
              halt_reason=null,halt_rate=null,halt_window_sent_count=null,
              halt_evidence_hash=null
        where id=$1::uuid`,
      [row.sending_inbox_id, connectionId],
    );
  });
}

export async function seedMailboxHealthHalt(roleId: string): Promise<void> {
  await withMembersFixtureOwner(async (owner) => {
    const result = await owner.query(
      `update app.sending_inboxes inbox set
         halted_at=now(),halt_reason='bounce_rate',halt_rate=0.1,
         halt_window_sent_count=10,halt_evidence_hash=repeat('a',64)
       from app.sending_domains domain,app.provider_campaigns provider
       where domain.id=inbox.sending_domain_id and domain.role_id=$1::uuid
         and provider.sending_inbox_id=inbox.id and provider.retired_at is null
         and inbox.retired_at is null`,
      [roleId],
    );
    if (result.rowCount !== 1)
      throw new Error("Synthetic mailbox health halt prerequisites missing");
  });
}

export async function readMemberSendingControlState(
  membershipId: string,
): Promise<Readonly<{ controlKind: string | null; status: string }>> {
  return withMembersFixtureOwner(async (owner) => {
    const result = await owner.query<{
      control_kind: string | null;
      status: string;
    }>(
      `select enrollment.status::text as status,control.kind::text as control_kind
         from app.sequence_enrollments enrollment
         left join lateral(
           select candidate.kind from app.enrollment_control_transitions candidate
            where candidate.sequence_enrollment_id=enrollment.id
            order by candidate.control_generation desc,candidate.id desc limit 1
         ) control on true
        where enrollment.campaign_membership_id=$1::uuid
        order by enrollment.created_at desc,enrollment.id desc limit 1`,
      [membershipId],
    );
    const row = result.rows[0];
    if (row === undefined)
      throw new Error("Synthetic Sending enrollment state missing");
    return { controlKind: row.control_kind, status: row.status };
  });
}

export async function readMembersDismissals(
  batchId: string,
): Promise<readonly string[]> {
  return withMembersFixtureOwner(async (owner) => {
    const result = await owner.query<{ member_id: string }>(
      "select member_id from app.campaign_batch_dismissals where batch_id=$1::uuid order by member_id",
      [batchId],
    );
    return result.rows.map((row) => row.member_id);
  });
}

/** What the protected command actually committed, read back independently of the screen. */
export async function readPublishedMemberships(
  roleId: string,
): Promise<readonly Readonly<{ fullName: string; batchId: string }>[]> {
  return withMembersFixtureOwner(async (owner) => {
    const result = await owner.query<{
      full_name: string;
      publication_batch_id: string;
    }>(
      `select people.full_name, memberships.publication_batch_id
         from app.campaign_memberships as memberships
         join app.people as people on people.id = memberships.person_id
        where memberships.role_id = $1::uuid
        order by people.full_name`,
      [roleId],
    );
    return result.rows.map((row) => ({
      fullName: row.full_name,
      batchId: row.publication_batch_id,
    }));
  });
}

/** The status the protected command actually gave each published membership. */
export async function readPublishedMembershipStatuses(
  roleId: string,
): Promise<readonly Readonly<{ fullName: string; status: string }>[]> {
  return withMembersFixtureOwner(async (owner) => {
    const result = await owner.query<{ full_name: string; status: string }>(
      `select people.full_name, memberships.status::text as status
         from app.campaign_memberships as memberships
         join app.people as people on people.id = memberships.person_id
        where memberships.role_id = $1::uuid
        order by people.full_name`,
      [roleId],
    );
    return result.rows.map((row) => ({
      fullName: row.full_name,
      status: row.status,
    }));
  });
}

/**
 * The campaign row itself, so a case about publishing into a launched campaign
 * can show the launch was left alone rather than only that no error appeared.
 */
export async function readCampaignLaunchState(roleId: string): Promise<
  Readonly<{
    status: string;
    launchedVersionId: string | null;
    launchedAt: string | null;
  }>
> {
  return withMembersFixtureOwner(async (owner) => {
    const result = await owner.query<{
      status: string;
      launched_version_id: string | null;
      launched_at: Date | null;
    }>(
      "select status::text as status, launched_version_id, launched_at from app.campaigns where role_id=$1::uuid",
      [roleId],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("Synthetic campaign missing");
    return {
      status: row.status,
      launchedVersionId: row.launched_version_id,
      launchedAt:
        row.launched_at === null ? null : row.launched_at.toISOString(),
    };
  });
}

/**
 * A publication that lands while someone's dialog is open, through the same
 * protected command the route calls rather than through fabricated rows.
 *
 * It runs as the session's own Member because a second actor needs a second
 * synthetic auth identity, and `already_published` does not depend on who
 * published first. What this reproduces is the race the dialog cannot see: the
 * pool it read is stale by the time its own locked command runs.
 */
export async function publishWhileDialogOpen(
  roleId: string,
  memberId: string,
  authUserId: string,
  fullName: string,
): Promise<void> {
  await withMembersFixtureOwner(async (owner) => {
    const candidacy = await owner.query<{ id: string }>(
      `select candidacies.id
         from app.candidacies as candidacies
         join app.people as people on people.id = candidacies.person_id
        where candidacies.role_id = $1::uuid and people.full_name = $2`,
      [roleId, fullName],
    );
    const id = candidacy.rows[0]?.id;
    if (id === undefined)
      throw new Error("Synthetic overlapping candidacy missing");
    const result = await owner.query<{ outcome: string }>(
      "select outcome from private.publish_campaign_members($1::uuid,$2::uuid,$3::uuid,$4::uuid[],$5,$6::uuid)",
      [memberId, authUserId, roleId, [id], randomUUID(), randomUUID()],
    );
    const outcome = result.rows[0]?.outcome;
    if (outcome !== "published")
      throw new Error(`Synthetic overlapping publish returned ${outcome}`);
  });
}

/**
 * Withdraw the client sign-off a dialog was opened under, so the next confirm
 * meets the protected command's own refusal rather than a gate the screen
 * already knew about.
 */
export async function clearSequenceClientReview(roleId: string): Promise<void> {
  await withMembersFixtureOwner(async (owner) => {
    await owner.query(
      `update app.campaigns
       set client_reviewed_version_id = null,
           client_reviewed_by_member_id = null,
           client_reviewed_at = null
       where role_id = $1::uuid`,
      [roleId],
    );
  });
}

/** Stands in for the bounce writer: the trigger records a new bounce generation. */
export async function bounceSyntheticMembers(
  roleId: string,
  membershipIds: readonly string[],
): Promise<void> {
  await withMembersFixtureOwner(async (owner) => {
    await owner.query(
      "update app.campaign_memberships set status='blocked',blocked_reason='email_bounced',selected_contact_method_id=null where role_id=$1::uuid and id=any($2::uuid[])",
      [roleId, membershipIds],
    );
  });
}

export async function readBounceAcknowledgements(
  roleId: string,
): Promise<readonly Readonly<{ membershipId: string; memberId: string }>[]> {
  return withMembersFixtureOwner(async (owner) => {
    const rows = await owner.query<{
      membership_id: string;
      member_id: string;
    }>(
      "select acknowledgement.campaign_membership_id as membership_id, acknowledgement.acknowledged_by_member_id as member_id from app.campaign_bounce_acknowledgements as acknowledgement join app.campaign_memberships as membership on membership.id=acknowledgement.campaign_membership_id where membership.role_id=$1::uuid order by 1",
      [roleId],
    );
    return rows.rows.map((row) => ({
      membershipId: row.membership_id,
      memberId: row.member_id,
    }));
  });
}

export async function settlePendingMembers(roleId: string): Promise<void> {
  await withMembersFixtureOwner(async (owner) => {
    await owner.query(
      "update app.campaign_memberships set status='linkedin_only',linkedin_only_at=now(),enrichment_completed_at=now() where role_id=$1::uuid and status='pending_enrichment'",
      [roleId],
    );
  });
}

/** Apply the real Company suppression command after the browser read its pool. */
export async function suppressCandidateWhileDialogOpen(
  roleId: string,
  memberId: string,
  authUserId: string,
  fullName: string,
): Promise<void> {
  await withMembersFixtureOwner(async (owner) => {
    const selected = await owner.query<{
      company_id: string;
      person_id: string;
    }>(
      `select role_row.company_id, candidacy.person_id
         from app.roles as role_row
         join app.candidacies as candidacy on candidacy.role_id = role_row.id
         join app.people as person on person.id = candidacy.person_id
        where role_row.id = $1::uuid and person.full_name = $2`,
      [roleId, fullName],
    );
    const target = selected.rows[0];
    if (selected.rows.length !== 1 || target === undefined)
      throw new Error("Synthetic suppression target missing");
    const profileUrl = `https://www.linkedin.com/in/${target.person_id}`;
    const normalizedUrl = `linkedin.com/in/${target.person_id}`;
    await owner.query(
      `insert into app.person_identifiers (
         person_id, kind, raw_value, normalized_value, is_primary,
         first_seen_at, last_seen_at
       )
       select $1::uuid, 'linkedin_url', $2, $3, true, now(), now()
       where not exists (
         select 1 from app.person_identifiers
          where person_id = $1::uuid and kind = 'linkedin_url'
       )`,
      [target.person_id, profileUrl, normalizedUrl],
    );
    const result = await owner.query<{ outcome: string }>(
      `select outcome from private.apply_company_suppression(
         $1::uuid, $2::uuid, $3::uuid, $4, 'client_dnc',
         'publish_acceptance_fixture', $5::jsonb, now(), $6::uuid
       )`,
      [
        memberId,
        authUserId,
        target.company_id,
        fullName,
        JSON.stringify([
          {
            kind: "linkedin_url",
            rawValue: profileUrl,
            normalizedValue: normalizedUrl,
          },
        ]),
        randomUUID(),
      ],
    );
    if (result.rows[0]?.outcome !== "created")
      throw new Error(
        `Synthetic suppression returned ${result.rows[0]?.outcome}`,
      );
  });
}

export async function readEnrichmentIntentFootprint(roleId: string): Promise<
  Readonly<{
    attempts: number;
    outboxEvents: number;
    workItems: number;
  }>
> {
  return withMembersFixtureOwner(async (owner) => {
    const result = await owner.query<{
      attempts: number;
      outbox_events: number;
      work_items: number;
    }>(
      `select
         (select count(*)::integer
            from app.enrichment_attempts as attempt
            join app.campaign_memberships as membership
              on membership.id = attempt.campaign_membership_id
           where membership.role_id = $1::uuid) as attempts,
         (select count(*)::integer
            from app.outbox_events as event_row
            join app.campaign_publication_batches as batch
              on batch.id = event_row.aggregate_id
           where batch.campaign_id = campaign.id
             and event_row.event_type =
               'provena/publication.enrich.requested.v1') as outbox_events,
         (select count(*)::integer
            from app.enrichment_work_items as work
            join app.campaign_publication_batches as batch
              on batch.id = work.publication_batch_id
           where batch.campaign_id = campaign.id) as work_items
       from app.campaigns as campaign
       where campaign.role_id = $1::uuid`,
      [roleId],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("Synthetic campaign missing");
    return {
      attempts: row.attempts,
      outboxEvents: row.outbox_events,
      workItems: row.work_items,
    };
  });
}

/** Existing synthetic control history is retained; only a change is a new effect. */
export async function readInstantlyProviderEffectCount(): Promise<number> {
  return withMembersFixtureOwner(async (owner) => {
    const result = await owner.query<{ total: number }>(
      `select count(*)::integer as total from app.idempotency_records
       where scope = 'provider_effect:instantly'`,
    );
    const total = result.rows[0]?.total;
    if (total === undefined)
      throw new Error("Synthetic provider effect count unavailable");
    return total;
  });
}

export async function readSendingIntentFootprint(roleId: string): Promise<
  Readonly<{
    controlRequests: number;
    providerCampaigns: number;
    providerEffects: number;
    providerTransitions: number;
    releaseBatches: number;
    sendingOutboxEvents: number;
    sequenceEnrollments: number;
  }>
> {
  return withMembersFixtureOwner(async (owner) => {
    const result = await owner.query<{
      control_requests: number;
      provider_campaigns: number;
      provider_effects: number;
      provider_transitions: number;
      sending_outbox_events: number;
      sequence_enrollments: number;
    }>(
      `select
         (select count(*)::integer
            from app.provider_campaign_control_requests as request_row
            join app.provider_campaigns as provider_campaign
              on provider_campaign.id = request_row.provider_campaign_id
           where provider_campaign.role_id = $1::uuid) as control_requests,
         (select count(*)::integer from app.provider_campaigns
           where role_id = $1::uuid) as provider_campaigns,
         (select count(*)::integer from app.idempotency_records
           where scope = 'provider_effect:instantly') as provider_effects,
         (select count(*)::integer from app.provider_campaign_transitions
           where role_id = $1::uuid) as provider_transitions,
         (select count(*)::integer from app.outbox_events
           where payload_json ->> 'roleId' = $1::text
             and event_type <> 'provena/publication.enrich.requested.v1')
           as sending_outbox_events,
         (select count(*)::integer
            from app.sequence_enrollments as enrollment
            join app.campaign_memberships as membership
              on membership.id = enrollment.campaign_membership_id
           where membership.role_id = $1::uuid) as sequence_enrollments`,
      [roleId],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("Synthetic campaign missing");
    const releaseTable = await owner.query<{ exists: boolean }>(
      "select to_regclass('app.send_release_batches') is not null as exists",
    );
    let releaseBatches = 0;
    if (releaseTable.rows[0]?.exists === true) {
      const releases = await owner.query<{ total: number }>(
        `select count(*)::integer as total
           from app.send_release_batches as release_batch
           join app.campaigns as campaign
             on campaign.id = release_batch.campaign_id
          where campaign.role_id = $1::uuid`,
        [roleId],
      );
      releaseBatches = releases.rows[0]?.total ?? 0;
    }
    return {
      controlRequests: row.control_requests,
      providerCampaigns: row.provider_campaigns,
      providerEffects: row.provider_effects,
      providerTransitions: row.provider_transitions,
      releaseBatches,
      sendingOutboxEvents: row.sending_outbox_events,
      sequenceEnrollments: row.sequence_enrollments,
    };
  });
}

type SyntheticGlobalRow = Readonly<Record<string, unknown>>;

export type SyntheticEnrichmentGlobalSnapshot = Readonly<{
  connection: SyntheticGlobalRow | null;
  gate: SyntheticGlobalRow | null;
  tokenGate: SyntheticGlobalRow | null;
  policy: SyntheticGlobalRow | null;
}>;

export async function snapshotSyntheticEnrichmentGlobals(): Promise<SyntheticEnrichmentGlobalSnapshot> {
  return withMembersFixtureOwner(async (owner) => {
    const result = await owner.query<{
      connection: SyntheticGlobalRow | null;
      gate: SyntheticGlobalRow | null;
      tokenGate: SyntheticGlobalRow | null;
      policy: SyntheticGlobalRow | null;
    }>(
      `select
         (select to_jsonb(connection_row) from app.provider_connections as connection_row
           where provider = 'crust' and scope_type = 'global' and scope_key = 'global')
           as connection,
         (select to_jsonb(gate_row) from app.enrichment_call_gate as gate_row
           where singleton) as gate,
         (select to_jsonb(token_gate_row) from app.crust_token_rate_gate as token_gate_row
           where singleton) as "tokenGate",
         (select to_jsonb(policy_row) from app.enrichment_policy as policy_row
           where singleton) as policy`,
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("Synthetic global snapshot missing");
    return {
      connection: row.connection,
      gate: row.gate,
      tokenGate: row.tokenGate,
      policy: row.policy,
    };
  });
}

export async function seedSyntheticPreviousEnrichmentGlobals(
  state: "mutated" | "previous" = "previous",
): Promise<void> {
  const previous = state === "previous";
  await withMembersFixtureOwner(async (owner) => {
    await owner.query(
      `insert into app.provider_connections (
         provider, scope_type, scope_key, display_name, status,
         connected_at, last_health_check_at, last_error_code,
         config_json, capabilities_json
       ) values (
         'crust', 'global', 'global', $1, 'degraded',
         null, $2::timestamptz, 'provider_unavailable',
         $3::jsonb, $4::jsonb
       )
       on conflict (provider, scope_type, scope_key) do update set
         display_name = excluded.display_name,
         status = excluded.status,
         connected_at = excluded.connected_at,
         last_health_check_at = excluded.last_health_check_at,
         last_error_code = excluded.last_error_code,
         config_json = excluded.config_json,
         capabilities_json = excluded.capabilities_json`,
      [
        previous ? "Synthetic previous state" : "Synthetic mutated state",
        previous ? "2026-01-02T03:04:05Z" : "2026-02-03T04:05:06Z",
        JSON.stringify({
          [previous ? "syntheticPrevious" : "syntheticMutated"]: true,
        }),
        JSON.stringify({ [previous ? "previous" : "mutated"]: true }),
      ],
    );
    await owner.query(
      `update app.enrichment_call_gate
          set next_allowed_at = $1::timestamptz,
              cooldown_until = $2::timestamptz
        where singleton`,
      previous
        ? ["2026-01-02T03:04:05Z", "2026-01-02T03:05:05Z"]
        : ["2026-02-03T04:05:06Z", "2026-02-03T04:06:06Z"],
    );
    await owner.query(
      `insert into app.crust_token_rate_gate(singleton,next_allowed_at,cooldown_until)
       values(true,$1::timestamptz,$2::timestamptz)
       on conflict(singleton) do update set
         next_allowed_at=excluded.next_allowed_at,cooldown_until=excluded.cooldown_until`,
      previous
        ? ["2026-01-02T03:04:05Z", "2026-01-02T03:05:05Z"]
        : ["2026-02-03T04:05:06Z", "2026-02-03T04:06:06Z"],
    );
    await owner.query(
      `update app.enrichment_policy
          set pending_slow_after_minutes = $1::integer,
              updated_at = $2::timestamptz
        where singleton`,
      previous ? [17, "2026-01-02T03:04:05Z"] : [19, "2026-02-03T04:05:06Z"],
    );
  });
}

/** A successful later probe updates account health but must not resume a halted batch. */
export async function markSyntheticEnrichmentConnectionHealthy(): Promise<void> {
  await withMembersFixtureOwner(async (owner) => {
    const result = await owner.query(
      `update app.provider_connections
          set status = 'connected', last_health_check_at = now(),
              last_error_code = null
        where provider = 'crust' and scope_type = 'global' and scope_key = 'global'`,
    );
    if (result.rowCount !== 1)
      throw new Error("Synthetic Crust connection missing");
  });
}

export async function restoreSyntheticEnrichmentGlobals(
  snapshot: SyntheticEnrichmentGlobalSnapshot,
  roleId: string | null,
): Promise<void> {
  await withMembersFixtureAdmin(async (owner) => {
    if (roleId !== null) {
      const references = await owner.query<{
        attempt_ids: string[];
        contact_ids: string[];
      }>(
        `select
           coalesce(array_agg(distinct attempt.id) filter (where attempt.id is not null), '{}')
             as attempt_ids,
           coalesce(array_agg(distinct contact.id) filter (where contact.id is not null), '{}')
             as contact_ids
         from app.campaign_memberships as membership
         left join app.enrichment_attempts as attempt
           on attempt.campaign_membership_id = membership.id
         left join app.contact_methods as contact
           on contact.person_id = membership.person_id
          and (contact.id = membership.selected_contact_method_id
            or contact.id = attempt.contact_method_id)
        where membership.role_id = $1::uuid`,
        [roleId],
      );
      const attemptIds = references.rows[0]?.attempt_ids ?? [];
      const contactIds = references.rows[0]?.contact_ids ?? [];
      await owner.query(
        `delete from app.idempotency_records
          where scope = 'provider_effect:crust'
            and resource_type = 'enrichment_attempt'
            and resource_id = any($1::uuid[])`,
        [attemptIds],
      );
      await owner.query(
        `delete from app.enrichment_attempts as attempt
          using app.campaign_memberships as membership
          where attempt.campaign_membership_id = membership.id
            and membership.role_id = $1::uuid`,
        [roleId],
      );
      await owner.query(
        `delete from app.enrichment_work_items as work
          using app.campaign_memberships as membership
          where work.campaign_membership_id = membership.id
            and membership.role_id = $1::uuid`,
        [roleId],
      );
      await owner.query(
        "delete from app.campaign_memberships where role_id = $1::uuid",
        [roleId],
      );
      await owner.query(
        "delete from app.contact_methods where id = any($1::uuid[])",
        [contactIds],
      );
    }
    await owner.query(
      "delete from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global'",
    );
    if (snapshot.connection !== null)
      await owner.query(
        `insert into app.provider_connections
         select (jsonb_populate_record(null::app.provider_connections, $1::jsonb)).*`,
        [JSON.stringify(snapshot.connection)],
      );
    await owner.query("delete from app.enrichment_call_gate where singleton");
    if (snapshot.gate !== null)
      await owner.query(
        `insert into app.enrichment_call_gate
         select (jsonb_populate_record(null::app.enrichment_call_gate, $1::jsonb)).*`,
        [JSON.stringify(snapshot.gate)],
      );
    await owner.query("delete from app.crust_token_rate_gate where singleton");
    if (snapshot.tokenGate !== null)
      await owner.query(
        `insert into app.crust_token_rate_gate
         select (jsonb_populate_record(null::app.crust_token_rate_gate, $1::jsonb)).*`,
        [JSON.stringify(snapshot.tokenGate)],
      );
    await owner.query("delete from app.enrichment_policy where singleton");
    if (snapshot.policy !== null)
      await owner.query(
        `insert into app.enrichment_policy
         select (jsonb_populate_record(null::app.enrichment_policy, $1::jsonb)).*`,
        [JSON.stringify(snapshot.policy)],
      );
  });
  const restored = await snapshotSyntheticEnrichmentGlobals();
  if (JSON.stringify(restored) !== JSON.stringify(snapshot))
    throw new Error("Synthetic global restoration did not match its snapshot");
}

export type SyntheticEnrichmentScenario =
  "eligible" | "halt" | "interrupted" | "malformed" | "miss" | "reuse";

export type SyntheticEnrichmentSettlement = Readonly<{
  childFunctionId: "enrich-campaign-member-v1";
  childEnvelopeMatched: true;
  contactProviderRequestsAfterRun: number;
  contactProviderRequestsBeforeRun: number;
  discoveryProviderRequests: 0;
  dispatcherFunctionId: "dispatch-outbox-v1";
  generation: number;
  memberAttemptsAfterRun: number;
  memberStatusAfterRun: string;
  parentAcknowledged: number;
  parentEnvelopeMatched: true;
  parentFunctionId: "enrich-publication-v1";
  recoveryWiringMatched: true;
}>;

type PendingEnrichmentIntent = Readonly<{
  batchId: string;
  generation: number;
  membershipId: string;
  membershipIds: readonly string[];
  personId: string;
  parentEnvelope: unknown;
  profileUrl: string;
  requestPublished: boolean;
  requestOutboxId: string;
}>;

async function preparePendingEnrichmentIntent(
  roleId: string,
  targetName?: string,
): Promise<PendingEnrichmentIntent> {
  return withMembersFixtureOwner(async (owner) => {
    const selected = await owner.query<{
      batch_id: string;
      enrichment_generation: number;
      membership_id: string;
      parent_envelope: unknown;
      person_id: string;
      request_published: boolean;
      request_outbox_id: string;
    }>(
      `select batch.id as batch_id,
         batch.enrichment_generation::integer as enrichment_generation,
         membership.id as membership_id, membership.person_id,
         event_row.payload_json as parent_envelope,
         event_row.published_at is not null as request_published,
         event_row.id as request_outbox_id
       from app.campaigns as campaign
       join app.campaign_publication_batches as batch
         on batch.campaign_id = campaign.id
       join app.campaign_memberships as membership
         on membership.publication_batch_id = batch.id
       join app.people as people on people.id = membership.person_id
       join lateral (
         select event_row.id, event_row.payload_json, event_row.published_at
         from app.outbox_events as event_row
         where event_row.aggregate_type = 'campaign_publication_batch'
           and event_row.aggregate_id = batch.id
           and event_row.event_type =
             'provena/publication.enrich.requested.v1'
         order by event_row.created_at desc, event_row.id desc
         limit 1
       ) as event_row on true
       where campaign.role_id = $1::uuid
         and membership.status = 'pending_enrichment'
         and ($2::text is null or people.full_name = $2)
       order by batch.confirmed_at desc, batch.id desc
       limit 1`,
      [roleId, targetName ?? null],
    );
    const intent = selected.rows[0];
    if (selected.rows.length !== 1 || intent === undefined)
      throw new Error("Synthetic pending enrichment intent missing");
    const pendingMemberships = await owner.query<{ membership_id: string }>(
      `select membership.id as membership_id
         from app.campaign_memberships as membership
        where membership.publication_batch_id = $1::uuid
          and membership.status = 'pending_enrichment'
        order by membership.published_at, membership.id`,
      [intent.batch_id],
    );
    const membershipIds = pendingMemberships.rows.map(
      ({ membership_id }) => membership_id,
    );
    if (!membershipIds.includes(intent.membership_id))
      throw new Error("Synthetic target left its pending enrichment batch");
    if (membershipIds[0] !== intent.membership_id)
      throw new Error("Synthetic target is not the earliest pending member");
    const profileUrl = `https://www.linkedin.com/in/${intent.person_id}`;
    await owner.query(
      `insert into app.person_identifiers (
         person_id, kind, raw_value, normalized_value, is_primary,
         first_seen_at, last_seen_at
       )
       select $1::uuid, 'linkedin_url', $2,
         $3, true, now(), now()
       where not exists (
         select 1 from app.person_identifiers
          where person_id = $1::uuid and kind = 'linkedin_url'
       )`,
      [intent.person_id, profileUrl, `linkedin.com/in/${intent.person_id}`],
    );
    const now = new Date();
    const discovery = new FakeCrustCapabilityDiscovery();
    discovery.respondWith("credits", {
      kind: "response",
      status: 200,
      body: { account: { credits: 100 } },
    });
    const observation = projectCrustCapabilityDiscoveryObservation(
      await discovery.discover({
        correlationId: randomUUID(),
        deadline: new Date(now.valueOf() + 10_000),
        tokenLimitRpm: null,
      }),
      now.toISOString(),
    );
    if (observation?.contactObservation.admissionProof == null)
      throw new Error("Synthetic shared Crust observation missing");
    const config = {
      crustAccountObservationV1: observation.accountObservation,
      contactEnrichmentObservationV1: observation.contactObservation,
      contactEnrichmentAdmissionV1:
        observation.contactObservation.admissionProof,
    };
    await owner.query(
      `insert into app.provider_connections (
         provider, scope_type, scope_key, display_name, status,
         connected_at, last_health_check_at, last_error_code,
         config_json, capabilities_json
       ) values (
         'crust', 'global', 'global', 'Synthetic Publish acceptance',
         'connected', now(), now(), null,
         $1::jsonb, '{}'::jsonb
       )
       on conflict (provider, scope_type, scope_key) do update set
         status = excluded.status,
         connected_at = coalesce(app.provider_connections.connected_at, now()),
         last_health_check_at = now(),
         last_error_code = excluded.last_error_code,
         config_json =
           (app.provider_connections.config_json
             - 'contactEnrichmentAdmissionV1'
             - 'contactEnrichmentBillingV1') || excluded.config_json`,
      [JSON.stringify(config)],
    );
    return {
      batchId: intent.batch_id,
      generation: intent.enrichment_generation,
      membershipId: intent.membership_id,
      membershipIds,
      parentEnvelope: intent.parent_envelope,
      personId: intent.person_id,
      profileUrl,
      requestPublished: intent.request_published,
      requestOutboxId: intent.request_outbox_id,
    };
  });
}

export async function agePendingEnrichmentMember(
  roleId: string,
  fullName: string,
  minutes: number,
): Promise<void> {
  await withMembersFixtureAdmin(async (admin) => {
    const result = await admin.query(
      `update app.campaign_memberships as membership
          set published_at = clock_timestamp() - $3::integer * interval '1 minute'
         from app.people as person
        where membership.role_id = $1::uuid
          and membership.person_id = person.id
          and person.full_name = $2
          and membership.status = 'pending_enrichment'`,
      [roleId, fullName, minutes],
    );
    if (result.rowCount !== 1)
      throw new Error("Synthetic pending enrichment member missing");
  });
}

export async function setSyntheticEnrichmentPublicationOrder(
  roleId: string,
  fullNames: readonly string[],
): Promise<void> {
  await withMembersFixtureOwner(async (owner) => {
    for (let index = 0; index < fullNames.length; index += 1) {
      const result = await owner.query(
        `update app.campaign_memberships as membership
            set published_at = timestamptz '2026-09-09 00:00:00+00'
              + $3::integer * interval '1 second'
           from app.people as person
          where membership.role_id = $1::uuid
            and membership.person_id = person.id
            and person.full_name = $2`,
        [roleId, fullNames[index], index],
      );
      if (result.rowCount !== 1)
        throw new Error("Synthetic enrichment member ordering failed");
    }
  });
}

async function waitForEnrichmentCallGate(): Promise<void> {
  const milliseconds = await withMembersFixtureOwner(async (owner) => {
    const result = await owner.query<{ delay_ms: number }>(
      `select greatest(0, ceil(extract(epoch from
         (greatest(next_allowed_at, cooldown_until) - clock_timestamp()))
         * 1000))::integer as delay_ms
       from app.enrichment_call_gate where singleton`,
    );
    return result.rows[0]?.delay_ms ?? 0;
  });
  if (milliseconds > 7_000)
    throw new Error(`Synthetic enrichment gate wait was ${milliseconds}ms`);
  if (milliseconds > 0)
    await new Promise((resolve) => setTimeout(resolve, milliseconds + 25));
}

async function ageSyntheticPriorEnrichmentAttempt(
  membershipId: string,
): Promise<void> {
  await withMembersFixtureAdmin(async (admin) => {
    await admin.query(
      `update app.enrichment_attempts
          set call_admitted_at = clock_timestamp() - interval '61 seconds'
        where campaign_membership_id = $1::uuid
          and status in ('succeeded', 'failed', 'dead_lettered')
          and call_admitted_at is not null`,
      [membershipId],
    );
  });
}

/**
 * Drive the exact persisted Publish intent through the registered generic
 * dispatcher, registered parent and registered child. Every external boundary
 * is an injected recording fake; the Inngest client itself throws on fetch.
 */
type SyntheticRegisteredWorkflow = object;
type SyntheticWorkflowFactory = (
  ...arguments_: unknown[]
) => SyntheticRegisteredWorkflow;
type SyntheticTestRun = Readonly<{ error?: unknown; result?: unknown }>;
type SyntheticMockContext = Readonly<{
  step: Readonly<{ sendEvent: unknown }>;
}>;

export type SyntheticWorkerComposition = Readonly<{
  InngestTestEngine: new (options: {
    function: SyntheticRegisteredWorkflow;
    transformCtx?: (context: unknown) => unknown;
  }) => {
    execute(
      input: Readonly<{ events: readonly unknown[] }>,
    ): Promise<SyntheticTestRun>;
  };
  createChild: SyntheticWorkflowFactory;
  createCheckpointRun: (options: {
    events: readonly unknown[];
    function: SyntheticRegisteredWorkflow;
    transformCtx?: (context: unknown) => unknown;
  }) => { run(): Promise<SyntheticTestRun> };
  createDispatcher: SyntheticWorkflowFactory;
  createParent: SyntheticWorkflowFactory;
  mockCtx: (context: unknown) => SyntheticMockContext;
}>;

function syntheticWorkflowId(workflow: SyntheticRegisteredWorkflow): unknown {
  return Reflect.get(Reflect.get(workflow, "opts"), "id");
}

export async function runSyntheticEnrichmentWorkerInChild(
  roleId: string,
  scenario: SyntheticEnrichmentScenario,
  composition: SyntheticWorkerComposition,
  targetName?: string,
): Promise<SyntheticEnrichmentSettlement> {
  let stage = "load composition";
  const {
    InngestTestEngine,
    createChild,
    createCheckpointRun,
    createDispatcher,
    createParent,
    mockCtx,
  } = composition;
  const [contracts, databasePackage, testkit, environment, inngestModule] =
    await Promise.all([
      import("@provena/contracts"),
      import("@provena/database"),
      import("@provena/testkit"),
      import("../../../scripts/local/environment.js"),
      import("inngest"),
    ]);
  stage = "prepare intent";
  const intent = await preparePendingEnrichmentIntent(roleId, targetName);
  stage = "create worker database";
  const database = databasePackage.createDatabase(
    environment.localWorkerDatabaseUrl,
    { runtime: "worker" },
  );
  const provider = new testkit.FakeContactEnrichmentProvider();
  const discovery = new FakeCrustCapabilityDiscovery();
  const publisher = new testkit.RecordingEventPublisher();
  const requestsBeforeRun = provider.dispatches.length;
  try {
    const client = new inngestModule.Inngest({
      id: "publish-e2e-worker-proof",
      isDev: true,
      fetch: async () => {
        throw new Error("synthetic_workflow_network_forbidden");
      },
    });
    stage = "dispatch parent envelope";
    const dispatcher = createDispatcher(client, database, {
      claimToken: randomUUID,
      now: () => new Date(),
      publisher,
    });
    if (syntheticWorkflowId(dispatcher) !== "dispatch-outbox-v1")
      throw new Error("Unexpected dispatcher registration");
    const dispatched = await new InngestTestEngine({
      function: dispatcher,
    }).execute({
      events: [
        { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    });
    if (dispatched.error !== undefined)
      throw new Error("Registered dispatcher rejected");
    const parentPublications = publisher.published.filter(
      (publication) =>
        publication.eventName === "provena/publication.enrich.requested.v1" &&
        typeof publication.envelope === "object" &&
        publication.envelope !== null &&
        Reflect.get(publication.envelope, "recordId") === intent.batchId,
    );
    const expectedParentPublications = intent.requestPublished ? 0 : 1;
    if (parentPublications.length !== expectedParentPublications)
      throw new Error(
        `Dispatcher published ${parentPublications.length} matching parent envelopes; expected ${expectedParentPublications}`,
      );
    const parentEnvelope =
      contracts.publicationEnrichmentRequestedEnvelopeSchema.parse(
        parentPublications[0]?.envelope ?? intent.parentEnvelope,
      );
    if (
      parentEnvelope.outboxEventId !== intent.requestOutboxId ||
      parentEnvelope.recordId !== intent.batchId ||
      parentEnvelope.roleId !== roleId
    )
      throw new Error("Parent envelope association changed");

    stage = "run registered parent";
    const childEvents = new Map<string, unknown>();
    const recordChildEvent = async (event: unknown) => {
      const eventId =
        typeof event === "object" && event !== null
          ? Reflect.get(event, "id")
          : null;
      if (typeof eventId !== "string")
        throw new Error("Synthetic child event had no id");
      const existing = childEvents.get(eventId);
      if (
        existing !== undefined &&
        JSON.stringify(existing) !== JSON.stringify(event)
      )
        throw new Error("Synthetic child event identity changed");
      childEvents.set(eventId, event);
      return { ids: [eventId] };
    };
    const parent = createParent(client, database, discovery);
    if (syntheticWorkflowId(parent) !== "enrich-publication-v1")
      throw new Error("Unexpected parent registration");
    const parentRun = await createCheckpointRun({
      events: [
        {
          name: "provena/publication.enrich.requested.v1",
          data: parentEnvelope,
        },
      ],
      function: parent,
      transformCtx: (context) => {
        const mocked = mockCtx(context);
        (
          mocked.step.sendEvent as unknown as {
            mockImplementation(
              implementation: (
                id: unknown,
                event: unknown,
              ) => Promise<{ ids: string[] }>,
            ): void;
          }
        ).mockImplementation(async (_id: unknown, event: unknown) =>
          recordChildEvent(event),
        );
        return mocked;
      },
    }).run();
    if (parentRun.error !== undefined)
      throw new Error("Registered parent rejected");
    const parentSummary = parentRun.result as
      Record<string, unknown> | undefined;
    const childMembershipIds = [...childEvents.values()]
      .map((event) =>
        typeof event === "object" && event !== null
          ? Reflect.get(event, "data")
          : null,
      )
      .map((data) =>
        typeof data === "object" && data !== null
          ? Reflect.get(data, "membershipId")
          : null,
      )
      .filter(
        (membershipId): membershipId is string =>
          membershipId !== null && typeof membershipId === "string",
      )
      .sort();
    if (
      parentSummary?.outcome !== "completed" ||
      parentSummary.acknowledged !== intent.membershipIds.length ||
      JSON.stringify(childMembershipIds) !==
        JSON.stringify([...intent.membershipIds].sort())
    )
      throw new Error(
        `Registered parent fan-out changed summary=${JSON.stringify(parentSummary)} children=${JSON.stringify(childMembershipIds)}`,
      );
    const childTransport = [...childEvents.values()].find((event) => {
      const data =
        typeof event === "object" && event !== null
          ? Reflect.get(event, "data")
          : null;
      return (
        typeof data === "object" &&
        data !== null &&
        Reflect.get(data, "membershipId") === intent.membershipId
      );
    });
    const childEvent = contracts.campaignMemberEnrichmentRequestedSchema.parse(
      typeof childTransport === "object" && childTransport !== null
        ? Reflect.get(childTransport, "data")
        : null,
    );
    if (
      childEvent.membershipId !== intent.membershipId ||
      childEvent.requestOutboxId !== intent.requestOutboxId ||
      childEvent.generation !== intent.generation ||
      childEvent.deliveryOrdinal !== 0
    )
      throw new Error("Child envelope association changed");
    const recovery = await withMembersFixtureOwner(async (owner) => {
      const result = await owner.query<{
        acknowledged: boolean;
        delivery_ordinal: number;
        membership_id: string;
        request_outbox_id: string;
      }>(
        `select dispatch_acknowledged_at is not null as acknowledged,
           delivery_ordinal::integer, campaign_membership_id as membership_id,
           request_outbox_id
         from app.enrichment_work_items where id = $1::uuid`,
        [childEvent.workItemId],
      );
      return result.rows[0];
    });
    if (
      recovery?.acknowledged !== true ||
      recovery.delivery_ordinal !== childEvent.deliveryOrdinal ||
      recovery.membership_id !== childEvent.membershipId ||
      recovery.request_outbox_id !== childEvent.requestOutboxId
    )
      throw new Error("Persisted recovery association changed");

    if (scenario === "reuse")
      await withMembersFixtureOwner((owner) =>
        owner.query(
          `insert into app.contact_methods (
             id, person_id, kind, classification, value, normalized_value,
             verification_status, verified_at, first_seen_at, last_seen_at
           ) values (
             $1::uuid, $2::uuid, 'email', 'personal', $3, $3,
             'verified', now(), now(), now()
           )`,
          [
            randomUUID(),
            intent.personId,
            `reused-${intent.personId}@example.test`,
          ],
        ),
      );
    provider.respondWith(
      scenario === "miss"
        ? {
            kind: "response",
            status: 200,
            body: [
              {
                matched_on: intent.profileUrl,
                match_type: "professional_network_profile_url",
                matches: [
                  {
                    confidence_score: 1,
                    person_data: { contact: { personal_emails: [] } },
                  },
                ],
              },
            ],
          }
        : scenario === "halt"
          ? {
              kind: "response",
              status: 403,
              body: { error: { type: "permission_error" } },
            }
          : scenario === "malformed"
            ? { kind: "response", status: 200, body: {} }
            : {
                kind: "response",
                status: 200,
                headers: { "x-credits-used": "1" },
                body: [
                  {
                    matched_on: intent.profileUrl,
                    match_type: "professional_network_profile_url",
                    matches: [
                      {
                        confidence_score: 1,
                        person_data: {
                          contact: {
                            personal_emails: [
                              {
                                email: `synthetic-${intent.personId}@example.test`,
                                status: "deliverable",
                              },
                            ],
                          },
                        },
                      },
                    ],
                  },
                ],
              },
    );

    if (intent.generation > 0)
      await ageSyntheticPriorEnrichmentAttempt(intent.membershipId);
    await waitForEnrichmentCallGate();
    stage = "run registered child";
    const interruptedStore = {
      ...database,
      async completeEnrichmentAttempt(command: unknown) {
        await Reflect.apply(database.completeEnrichmentAttempt, database, [
          command,
        ]);
        throw new Error("synthetic_completion_acknowledgement_lost");
      },
    };
    const child = createChild(
      client,
      scenario === "interrupted" ? interruptedStore : database,
      provider,
    );
    if (syntheticWorkflowId(child) !== "enrich-campaign-member-v1")
      throw new Error("Unexpected child registration");
    const childRun = await new InngestTestEngine({ function: child }).execute({
      events: [
        {
          name: contracts.campaignMemberEnrichmentRequestedEventName,
          data: childEvent,
        },
      ],
    });
    if (scenario === "interrupted" && childRun.error === undefined)
      throw new Error("Interrupted child unexpectedly acknowledged completion");
    if (scenario !== "interrupted" && childRun.error !== undefined)
      throw new Error("Registered child rejected");
    const resumedRun =
      scenario === "interrupted"
        ? await new InngestTestEngine({
            function: createChild(client, database, provider),
          }).execute({
            events: [
              {
                name: contracts.campaignMemberEnrichmentRequestedEventName,
                data: childEvent,
              },
            ],
          })
        : childRun;
    if (resumedRun.error !== undefined)
      throw new Error("Registered child resume rejected");
    const childSummary = resumedRun.result as
      Record<string, unknown> | undefined;
    if (
      childSummary?.outcome !== "settled" &&
      childSummary?.outcome !== "resolved"
    )
      throw new Error("Registered child did not settle");
    const safeHistory = JSON.stringify([
      dispatched.result,
      parentRun.result,
      resumedRun.result,
    ]);
    if (
      /linkedin[.]com|@example[.]test|personal_emails|profileUrl|claimToken|permitId|x-credits-used/u.test(
        safeHistory,
      )
    )
      throw new Error("Workflow history contained sensitive provider data");
    if (discovery.dispatches.length !== 0)
      throw new Error("Current admission proof unexpectedly probed discovery");
    const persisted = await withMembersFixtureOwner(async (owner) => {
      const result = await owner.query<{ attempts: number; status: string }>(
        `select membership.status::text as status,
           count(attempt.id)::integer as attempts
         from app.campaign_memberships as membership
         left join app.enrichment_attempts as attempt
           on attempt.campaign_membership_id = membership.id
        where membership.id = $1::uuid
        group by membership.status`,
        [intent.membershipId],
      );
      return result.rows[0];
    });
    if (persisted === undefined)
      throw new Error("Persisted enrichment member result missing");
    return {
      childEnvelopeMatched: true,
      childFunctionId: "enrich-campaign-member-v1",
      contactProviderRequestsAfterRun: provider.dispatches.length,
      contactProviderRequestsBeforeRun: requestsBeforeRun,
      discoveryProviderRequests: 0,
      dispatcherFunctionId: "dispatch-outbox-v1",
      generation: intent.generation,
      memberAttemptsAfterRun: persisted.attempts,
      memberStatusAfterRun: persisted.status,
      parentAcknowledged: parentSummary.acknowledged,
      parentEnvelopeMatched: true,
      parentFunctionId: "enrich-publication-v1",
      recoveryWiringMatched: true,
    };
  } catch (error) {
    throw new Error(
      `${stage}: ${error instanceof Error ? error.message : "unknown failure"}`,
    );
  } finally {
    await database.close().catch(() => undefined);
  }
}

const maximumWorkerDiagnosticLength = 2_000;

export function sanitizeSyntheticWorkerDiagnostic(
  value: unknown,
  maximumLength = maximumWorkerDiagnosticLength,
): string {
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/gu, "?")
    .replace(/https?:\/\/[^\s]+/giu, "[redacted-url]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/giu, "[redacted-email]")
    .replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/giu,
      "[redacted-id]",
    )
    .replace(
      /\b(authorization|key|password|secret|token)\s*[:=]\s*[^\s,;]+/giu,
      "$1=[redacted]",
    )
    .slice(0, maximumLength);
}

function isSyntheticSettlement(
  value: unknown,
): value is SyntheticEnrichmentSettlement & { kind: "settled" } {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const result = value as Record<string, unknown>;
  return (
    Object.keys(result).sort().join(",") ===
      "childEnvelopeMatched,childFunctionId,contactProviderRequestsAfterRun,contactProviderRequestsBeforeRun,discoveryProviderRequests,dispatcherFunctionId,generation,kind,memberAttemptsAfterRun,memberStatusAfterRun,parentAcknowledged,parentEnvelopeMatched,parentFunctionId,recoveryWiringMatched" &&
    result.kind === "settled" &&
    result.childEnvelopeMatched === true &&
    result.childFunctionId === "enrich-campaign-member-v1" &&
    result.contactProviderRequestsBeforeRun === 0 &&
    (result.contactProviderRequestsAfterRun === 0 ||
      result.contactProviderRequestsAfterRun === 1) &&
    result.discoveryProviderRequests === 0 &&
    result.dispatcherFunctionId === "dispatch-outbox-v1" &&
    Number.isSafeInteger(result.generation) &&
    Number(result.generation) >= 0 &&
    Number.isSafeInteger(result.memberAttemptsAfterRun) &&
    Number(result.memberAttemptsAfterRun) >= 0 &&
    typeof result.memberStatusAfterRun === "string" &&
    Number.isSafeInteger(result.parentAcknowledged) &&
    Number(result.parentAcknowledged) >= 1 &&
    result.parentEnvelopeMatched === true &&
    result.parentFunctionId === "enrich-publication-v1" &&
    result.recoveryWiringMatched === true
  );
}

function syntheticWorkerFailureMessage(value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return null;
  const result = value as Record<string, unknown>;
  return result.kind === "error" &&
    typeof result.message === "string" &&
    result.message.length > 0 &&
    result.message.length <= 500
    ? result.message
    : null;
}

export type SyntheticWorkerProcessFixtureMode =
  | "exit-code"
  | "large-streams"
  | "malformed-ipc"
  | "missing-ipc"
  | "signal"
  | "timeout-late-write";

const streamCaptureLength = 4_000;
const processTerminationGraceMs = 750;

function runSyntheticWorkerChild(
  request: Readonly<Record<string, unknown>>,
  timeoutMs: number,
): Promise<SyntheticEnrichmentSettlement> {
  return new Promise((resolve, reject) => {
    const fixturePath = path.resolve(
      path.dirname(__filename),
      "outreach-enrichment-worker-fixture.ts",
    );
    const childEnvironment = providerFreeTestEnvironment();
    delete childEnvironment.FORCE_COLOR;
    delete childEnvironment.NO_COLOR;
    const waitsForFixtureReady = request.mode === "timeout-late-write";
    const child = fork(fixturePath, [], {
      cwd: path.resolve(path.dirname(fixturePath), "../../.."),
      env: childEnvironment,
      execArgv: ["--conditions=react-server", "--import", "tsx"],
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    let finished = false;
    let settlement:
      (SyntheticEnrichmentSettlement & { kind: "settled" }) | undefined;
    let ipcFailure: string | null = null;
    let detail = "none";
    let stdout = "";
    let stderr = "";
    let exitCode: number | null = null;
    let exitSignal: NodeJS.Signals | null = null;
    let exited = false;
    let cleaned = false;
    let terminateTimer: ReturnType<typeof setTimeout> | null = null;
    let killTimer: ReturnType<typeof setTimeout> | null = null;
    const append = (current: string, chunk: unknown) =>
      `${current}${String(chunk)}`.slice(0, streamCaptureLength);
    const stdoutData = (chunk: unknown) => {
      stdout = append(stdout, chunk);
    };
    const stderrData = (chunk: unknown) => {
      stderr = append(stderr, chunk);
    };
    child.stdout?.on("data", stdoutData);
    child.stderr?.on("data", stderrData);
    let timeout: ReturnType<typeof setTimeout> | null = null;
    const armTimeout = () => {
      if (timeout !== null) return;
      timeout = setTimeout(() => {
        ipcFailure = `timeout after ${timeoutMs}ms`;
        requestTermination("timeout", 0);
      }, timeoutMs);
    };
    if (!waitsForFixtureReady) armTimeout();
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (timeout !== null) clearTimeout(timeout);
      if (terminateTimer !== null) clearTimeout(terminateTimer);
      if (killTimer !== null) clearTimeout(killTimer);
      child.off("error", childError);
      child.off("exit", childExit);
      child.off("close", childClose);
      child.off("message", receive);
      child.stdout?.off("data", stdoutData);
      child.stderr?.off("data", stderrData);
    };
    function diagnosticMessage(): string {
      const fields = [
        `exitCode=${exitCode === null ? "null" : String(exitCode)}`,
        `signal=${exitSignal ?? "null"}`,
        `ipc=${sanitizeSyntheticWorkerDiagnostic(ipcFailure ?? "none", 500)}`,
        `detail=${sanitizeSyntheticWorkerDiagnostic(detail, 500)}`,
        `stdout=${sanitizeSyntheticWorkerDiagnostic(stdout || "[empty]", 1_000)}`,
        `stderr=${sanitizeSyntheticWorkerDiagnostic(stderr || "[empty]", 1_000)}`,
      ];
      return `Synthetic enrichment worker failed: ${fields.join("; ")}`;
    }
    function requestTermination(reason: string, delayMs: number): void {
      if (finished || exited || terminateTimer !== null || killTimer !== null)
        return;
      if (detail === "none") detail = reason;
      terminateTimer = setTimeout(() => {
        terminateTimer = null;
        if (finished || exited) return;
        child.kill("SIGTERM");
        killTimer = setTimeout(() => {
          killTimer = null;
          if (!finished && !exited) child.kill("SIGKILL");
        }, processTerminationGraceMs);
      }, delayMs);
    }
    function finishAfterClose(): void {
      if (finished) return;
      finished = true;
      cleanup();
      if (
        exitCode === 0 &&
        exitSignal === null &&
        settlement !== undefined &&
        ipcFailure === null
      ) {
        resolve({
          childEnvelopeMatched: settlement.childEnvelopeMatched,
          childFunctionId: settlement.childFunctionId,
          contactProviderRequestsAfterRun:
            settlement.contactProviderRequestsAfterRun,
          contactProviderRequestsBeforeRun:
            settlement.contactProviderRequestsBeforeRun,
          discoveryProviderRequests: settlement.discoveryProviderRequests,
          dispatcherFunctionId: settlement.dispatcherFunctionId,
          generation: settlement.generation,
          memberAttemptsAfterRun: settlement.memberAttemptsAfterRun,
          memberStatusAfterRun: settlement.memberStatusAfterRun,
          parentAcknowledged: settlement.parentAcknowledged,
          parentEnvelopeMatched: settlement.parentEnvelopeMatched,
          parentFunctionId: settlement.parentFunctionId,
          recoveryWiringMatched: settlement.recoveryWiringMatched,
        });
        return;
      }
      if (ipcFailure === null && settlement === undefined)
        ipcFailure = "missing response";
      reject(new Error(diagnosticMessage()));
    }
    function receive(message: unknown) {
      if (finished || ipcFailure !== null) return;
      if (
        waitsForFixtureReady &&
        typeof message === "object" &&
        message !== null &&
        !Array.isArray(message) &&
        (message as Record<string, unknown>).kind === "fixture-ready"
      ) {
        armTimeout();
        return;
      }
      const failureMessage = syntheticWorkerFailureMessage(message);
      if (failureMessage !== null) {
        ipcFailure = failureMessage;
        requestTermination("child reported an IPC failure", 250);
        return;
      }
      if (!isSyntheticSettlement(message)) {
        ipcFailure = "malformed response";
        requestTermination("malformed IPC response", 250);
        return;
      }
      settlement = message;
      requestTermination("settlement received but child did not exit", 1_000);
    }
    function childError(error: Error) {
      ipcFailure = "process error";
      detail = `${error.name}:${error.message}`;
      requestTermination("child process error", 0);
    }
    function childExit(
      code: number | null,
      signal: NodeJS.Signals | null,
    ): void {
      exited = true;
      exitCode = code;
      exitSignal = signal;
    }
    function childClose(
      code: number | null,
      signal: NodeJS.Signals | null,
    ): void {
      exited = true;
      exitCode = code;
      exitSignal = signal;
      finishAfterClose();
    }
    child.once("error", childError);
    child.once("exit", childExit);
    child.once("close", childClose);
    child.on("message", receive);
    child.send(request, (error) => {
      if (error !== null) {
        ipcFailure = "send failed";
        detail = `${error.name}:${error.message}`;
        requestTermination("IPC send failure", 0);
      }
    });
  });
}

/** Invoke the server-only fake worker without importing its ports into Playwright. */
export function runSyntheticEnrichmentWorker(
  roleId: string,
  scenario: SyntheticEnrichmentScenario,
  targetName?: string,
): Promise<SyntheticEnrichmentSettlement> {
  return runSyntheticWorkerChild(
    { kind: "run", roleId, scenario, targetName },
    30_000,
  );
}

export function runSyntheticWorkerProcessFixture(
  mode: SyntheticWorkerProcessFixtureMode,
): Promise<SyntheticEnrichmentSettlement> {
  return runSyntheticWorkerChild(
    { kind: "fixture", mode },
    mode === "timeout-late-write" ? 75 : 2_000,
  );
}
