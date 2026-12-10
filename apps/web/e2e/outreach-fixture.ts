import { createHash, randomUUID } from "node:crypto";

import { Client } from "pg";
import type {
  CampaignMembershipStatus,
  RoleBrainCoverage,
  RoleBrainSection,
} from "@provena/domain";
import {
  parseCampaignSendingState,
  type CampaignSendingState,
  type CampaignSendingStateQuery,
} from "@provena/application";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../../../scripts/local/environment.js";

/**
 * Synthetic sending infrastructure for the browser tests. The Outreach tab's
 * states are decided entirely by persisted rows, so each state here is a
 * different set of rows behind the same route rather than a different page.
 *
 * The pre-warm-up states write the domain's stored status directly, which is
 * what the provisioning worker will write once it runs: `requested` until the
 * provider accepts the order, `provisioning` once it has, `failed` with a
 * `failure_code` when it refuses. The two failure states carry a CPL-fixable
 * and a Provena-ops code respectively, and the page splits them by who can act.
 *
 * The `live` state also records one sent message from the warmed mailbox, which
 * is what a launched campaign produces and what freezes the person that mailbox
 * sends as.
 *
 * The rows are written directly rather than through the product commands on
 * purpose: publishing candidates, approving a Role Brain and marking a sequence
 * client-reviewed belong to other slices, and this fixture must be able to reach the states they
 * produce without pretending to own them. The client-review columns are set
 * consistently because `campaigns_launch_requires_client_review_check` refuses
 * a launched campaign whose launched version was never reviewed.
 *
 * There is deliberately no teardown. Campaign versions, publication batches and
 * candidate state events carry a before-update-or-delete trigger that refuses
 * both, because they are product history; a test must not be able to remove
 * what production cannot. Every fixture therefore uses a fresh Company and Role
 * so nothing collides - a Role owns at most one domain, so a second fixture on
 * one Role could not be written at all - and the local and CI databases are
 * rebuilt by `pnpm local:setup` rather than by deleting rows here.
 */

export type OutreachFixtureState =
  | "live"
  | "no_domain"
  | "order_failed_cpl"
  | "order_failed_ops"
  | "ordering"
  | "provisioning"
  | "published"
  | "ready"
  | "warming"
  | "warming_stale_sync";

export type OutreachFixture = Readonly<{
  companyId: string;
  companyName: string;
  /** SC9. The Company's stored domain, when the fixture wrote one. */
  companyPrimaryDomain: string | null;
  /** The Company page route, where the register shows the same rows. */
  companySlug: string;
  domainName: string | null;
  /** SC9. The Role's job description address, when it arrived as a URL. */
  jobDescriptionUrl: string | null;
  /**
   * The shipped readiness threshold, read from `app.sending_policy` rather than
   * restated. The gate's copy names the number in force, so a specification
   * asserting a literal would fail the next time the policy row moves - which
   * is a settings change, not a code change.
   */
  minimumHealthScore: number;
  roleId: string;
  warmedInboxEmail: string | null;
  warmingInboxEmail: string | null;
}>;

export async function readCampaignExecutionState(
  roleId: string,
): Promise<Readonly<{ status: string; transitionCount: number }>> {
  return withOwnerClient(
    "provena_browser_campaign_execution_read",
    async (client) => {
      const result = await client.query<{
        status: string;
        transition_count: number;
      }>(
        `select c.status::text as status,
              count(t.id)::integer as transition_count
         from app.campaigns c
         left join app.provider_campaign_transitions t on t.campaign_id = c.id
        where c.role_id = $1::uuid
        group by c.id, c.status`,
        [roleId],
      );
      const row = result.rows[0];
      if (row === undefined) throw new Error("Synthetic campaign missing");
      return Object.freeze({
        status: row.status,
        transitionCount: row.transition_count,
      });
    },
  );
}

export type CampaignLaunchFootprint = Readonly<{
  controlRequests: number;
  launchOutboxEvents: number;
  outboundMessages: number;
  providerCampaigns: number;
  providerEffects: number;
  releaseBatches: number;
  sequenceEnrollments: number;
  status: string;
  transitionCount: number;
}>;

/**
 * Read every durable boundary a browser launch could cross. The launch command
 * is allowed to change only campaign state, the inactive provider-campaign
 * intent rows, its transition ledger and the IDs-only outbox intent. Provider
 * effects, release work and recipient enrollment belong to workers and must
 * remain absent in this provider-free browser lane.
 */
export async function readCampaignLaunchFootprint(
  roleId: string,
): Promise<CampaignLaunchFootprint> {
  return withOwnerClient(
    "provena_browser_campaign_launch_footprint",
    async (owner) => {
      await owner.query("begin transaction read only");
      try {
        await owner.query("set local role provena_migrator");
        const result = await owner.query<{
          control_requests: number;
          launch_outbox_events: number;
          outbound_messages: number;
          provider_campaigns: number;
          provider_effects: number;
          release_batches: number;
          sequence_enrollments: number;
          status: string;
          transition_count: number;
        }>(
          `select campaign.status::text as status,
           (select count(*)::integer
              from app.provider_campaign_transitions as transition
             where transition.campaign_id = campaign.id) as transition_count,
           (select count(*)::integer
              from app.outbox_events as event_row
             where event_row.event_type = 'provena/provider-campaign.launch.requested.v1'
               and event_row.payload_json ->> 'roleId' = $1::text) as launch_outbox_events,
           (select count(*)::integer
              from app.provider_campaigns as provider_campaign
             where provider_campaign.role_id = $1::uuid) as provider_campaigns,
           (select count(*)::integer
              from app.provider_campaign_control_requests as control_request
              join app.provider_campaigns as provider_campaign
                on provider_campaign.id = control_request.provider_campaign_id
             where provider_campaign.role_id = $1::uuid) as control_requests,
           (select count(*)::integer
              from app.send_release_batches as release_batch
             where release_batch.campaign_id = campaign.id) as release_batches,
           (select count(*)::integer
              from app.sequence_enrollments as enrollment
              join app.campaign_memberships as membership
                on membership.id = enrollment.campaign_membership_id
             where membership.role_id = $1::uuid) as sequence_enrollments,
           (select count(*)::integer
              from app.messages as message
             where message.role_id = $1::uuid
               and message.direction = 'outbound') as outbound_messages,
           (select count(*)::integer
              from app.idempotency_records as effect
             where effect.scope = 'provider_effect:instantly') as provider_effects
          from app.campaigns as campaign
         where campaign.role_id = $1::uuid`,
          [roleId],
        );
        await owner.query("commit");
        const row = result.rows[0];
        if (row === undefined) throw new Error("Synthetic campaign missing");
        return Object.freeze({
          controlRequests: row.control_requests,
          launchOutboxEvents: row.launch_outbox_events,
          outboundMessages: row.outbound_messages,
          providerCampaigns: row.provider_campaigns,
          providerEffects: row.provider_effects,
          releaseBatches: row.release_batches,
          sequenceEnrollments: row.sequence_enrollments,
          status: row.status,
          transitionCount: row.transition_count,
        });
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

export type CampaignControlFootprint = Readonly<{
  status: string;
  currentVersionId: string;
  launchedVersionId: string | null;
  clientReviewedVersionId: string | null;
  providerEffects: number;
  outboundMessages: number;
  controlRequests: number;
  controlOutboxEvents: number;
  providers: readonly Readonly<{
    id: string;
    desiredGeneration: number;
    observedGeneration: number | null;
    desiredState: string;
    observedState: string;
    serializedVersionId: string | null;
  }>[];
  transitions: readonly Readonly<{
    kind: string;
    state: string;
    step: string;
    generation: number;
  }>[];
}>;

/** Exercise the same protected read and parser as the page, not table truth alone. */
export async function readCampaignSendingProgress(
  query: CampaignSendingStateQuery,
): Promise<CampaignSendingState> {
  return withOwnerClient("provena_browser_campaign_progress", async (owner) => {
    await owner.query("begin transaction read only");
    try {
      await owner.query("set local role provena_migrator");
      const result = await owner.query<{ value: unknown }>(
        "select private.load_campaign_sending_state_v3($1::uuid,$2::uuid,$3::uuid) as value",
        [query.actorMemberId, query.actorAuthUserId, query.roleId],
      );
      const state = parseCampaignSendingState(result.rows[0]?.value, query);
      if (state.kind !== "available")
        throw new Error("Synthetic campaign progress unavailable");
      await owner.query("commit");
      return state.value;
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      fail(error);
    }
  });
}

/** Separate persisted campaign intent from unchanged provider observations. */
export async function readCampaignControlFootprint(
  roleId: string,
): Promise<CampaignControlFootprint> {
  return withOwnerClient(
    "provena_browser_campaign_control_footprint",
    async (owner) => {
      await owner.query("begin transaction read only");
      try {
        await owner.query("set local role provena_migrator");
        const result = await owner.query<CampaignControlFootprint>(
          `select campaign.status::text as status,
          campaign.current_version_id as "currentVersionId",
          campaign.launched_version_id as "launchedVersionId",
          campaign.client_reviewed_version_id as "clientReviewedVersionId",
          (select count(*)::integer from app.idempotency_records
            where scope='provider_effect:instantly') as "providerEffects",
          (select count(*)::integer from app.messages
            where role_id=$1::uuid and direction='outbound') as "outboundMessages",
          (select count(*)::integer from app.provider_campaign_control_requests request
            join app.provider_campaigns provider on provider.id=request.provider_campaign_id
            where provider.role_id=$1::uuid) as "controlRequests",
          (select count(*)::integer from app.outbox_events event
            join app.provider_campaign_transitions transition on transition.id=event.aggregate_id
            where transition.role_id=$1::uuid and transition.kind in ('pause','resume')
              and event.event_type='provena/provider-command.execute.requested.v1')
            as "controlOutboxEvents",
          (select coalesce(jsonb_agg(jsonb_build_object(
              'id',provider.id,'desiredGeneration',provider.desired_generation,
              'observedGeneration',provider.observed_generation,
              'desiredState',provider.desired_state,'observedState',provider.observed_state,
              'serializedVersionId',provider.serialized_version_id) order by provider.id),'[]'::jsonb)
            from app.provider_campaigns provider
            where provider.role_id=$1::uuid and provider.retired_at is null) as providers,
          (select coalesce(jsonb_agg(jsonb_build_object(
              'kind',transition.kind,'state',transition.state,'step',transition.step,
              'generation',transition.desired_generation)
              order by transition.desired_generation,transition.created_at,transition.id),'[]'::jsonb)
            from app.provider_campaign_transitions transition
            where transition.role_id=$1::uuid) as transitions
         from app.campaigns campaign where campaign.role_id=$1::uuid`,
          [roleId],
        );
        const row = result.rows[0];
        if (row === undefined) throw new Error("Synthetic campaign missing");
        await owner.query("commit");
        return Object.freeze(row);
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

const fixtureFailureMessage = "Synthetic outreach fixture setup failed.";

// An approved pointer unlocks Outreach, but navigating back to Overview also
// loads the full A2 workspace. Its coverage map must name every section even
// when this sending fixture supplies no Brain items.
const emptyRoleBrainCoverage = Object.freeze({
  anti_pattern: "not_covered",
  location_rule: "not_covered",
  must_have: "not_covered",
  nice_to_have: "not_covered",
  salary_band: "not_covered",
  selling_point: "not_covered",
  seniority: "not_covered",
  target_background: "not_covered",
  target_company: "not_covered",
} satisfies Readonly<Record<RoleBrainSection, RoleBrainCoverage>>);
const missingPolicyMessage =
  "app.sending_policy holds no row, so the readiness gate has no threshold.";
const hourInMilliseconds = 3_600_000;

// A fixture failure is a test-authoring bug, so the database's own message is
// worth keeping: without it every schema mistake looks identical.
function fail(cause: unknown): never {
  throw new Error(fixtureFailureMessage, { cause });
}

function hoursAgo(hours: number): Date {
  return new Date(Date.now() - hours * hourInMilliseconds);
}

function minutesAgo(minutes: number): Date {
  return new Date(Date.now() - minutes * 60_000);
}

/**
 * The stored domain status each state stands on. From `warming` onward the
 * mailboxes decide the state, so those share a status and differ in rows.
 */
function domainStatusFor(
  state: Exclude<OutreachFixtureState, "no_domain">,
): "failed" | "provisioning" | "ready" | "requested" | "warming" {
  switch (state) {
    case "ordering":
      return "requested";
    case "provisioning":
      return "provisioning";
    case "order_failed_cpl":
    case "order_failed_ops":
      return "failed";
    case "warming":
    case "warming_stale_sync":
      return "warming";
    case "ready":
    case "published":
    case "live":
      return "ready";
  }
}

async function withOwnerClient<T>(
  applicationName: string,
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    application_name: applicationName,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });

  try {
    await client.connect();
    return await operation(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** Provider-free authority fixture; revocation preserves the append-only audit trail. */
export async function withSyntheticSendingApproval<T>(
  memberId: string,
  operation: () => Promise<T>,
): Promise<T> {
  return withOwnerClient("provena_e2e_sending_approval", async (owner) => {
    await owner.query("set role provena_migrator");
    const previous = await owner.query<{
      id: string;
      config_json: string;
      last_health_check_at: string | null;
      last_error_code: string | null;
    }>(
      `select id,config_json::text,last_health_check_at::text,last_error_code
       from app.provider_connections
       where provider='instantly' and scope_type='global' and scope_key='global'`,
    );
    const connection = previous.rows[0];
    if (!connection) throw new Error("Synthetic sending connection missing");
    const connectionId = connection.id;
    try {
      await owner.query(
        `update app.provider_connections set config_json = config_json ||
         '{"workspace_id":"synthetic-browser-sending"}'::jsonb,
         last_health_check_at=clock_timestamp(),last_error_code=null where id=$1`,
        [connectionId],
      );
      await owner.query("set role provena_release_operator");
      const evidence = await owner.query<{
        value: { outcome: string; evidenceId: string };
      }>(
        `select private.record_sending_release_capability_evidence(
         $1,'synthetic-browser-sending','sha256:'||repeat('a',64),
         array['all_step_and_carry_over_counting','counter_reset_time_zone',
         'reopen_unfinished_positions','same_day_counter_preservation',
         'seven_zero_day_restart','stale_control_fencing','unattended_window_expiry'],
         clock_timestamp(),clock_timestamp()+interval '1 hour',
         $4,$2,$3) as value`,
        [
          connectionId,
          memberId,
          randomUUID(),
          `sha256:${createHash("sha256").update(randomUUID()).digest("hex")}`,
        ],
      );
      if (evidence.rows[0]?.value.outcome !== "recorded")
        throw new Error("Synthetic evidence refused");
      const authorization = await owner.query<{
        value: { outcome: string; authorizationId: string };
      }>(
        `select private.authorize_sending_release($1,$2,'Synthetic browser approval',
         clock_timestamp()-interval '1 minute',clock_timestamp()+interval '30 minutes',$3,$4) as value`,
        [
          evidence.rows[0].value.evidenceId,
          memberId,
          randomUUID(),
          randomUUID(),
        ],
      );
      const receipt = authorization.rows[0]?.value;
      if (receipt?.outcome !== "authorized")
        throw new Error("Synthetic approval refused");
      try {
        return await operation();
      } finally {
        const revoked = await owner.query<{ value: { outcome: string } }>(
          `select private.revoke_sending_release_authorization($1,$2,'Synthetic browser cleanup',$3,$4) as value`,
          [receipt.authorizationId, memberId, randomUUID(), randomUUID()],
        );
        if (revoked.rows[0]?.value.outcome !== "revoked")
          throw new Error("Synthetic revocation refused");
      }
    } finally {
      await owner.query("set role provena_migrator");
      await owner.query(
        `update app.provider_connections set config_json=$2::jsonb,
         last_health_check_at=$3::timestamptz,last_error_code=$4 where id=$1`,
        [
          connectionId,
          connection.config_json,
          connection.last_health_check_at,
          connection.last_error_code,
        ],
      );
    }
  });
}

async function syntheticGlobalSendingConnection(
  owner: Client,
  memberId: string,
  candidateId: string,
): Promise<string> {
  await owner.query(
    `insert into app.provider_connections(id,provider,scope_type,scope_key,
     display_name,status,config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id)
     values($1,'instantly','global','global','Synthetic Instantly sending','connected','{}','{}',now(),now(),$2)
     on conflict(provider,scope_type,scope_key) do nothing`,
    [candidateId, memberId],
  );
  const connection = await owner.query<{ id: string }>(
    "select id from app.provider_connections where provider='instantly' and scope_type='global' and scope_key='global'",
  );
  if (!connection.rows[0])
    throw new Error("Synthetic global connection missing");
  return connection.rows[0].id;
}

/** Synthetic provider readback uses the actual worker-only identity recorder. */
export async function verifySyntheticSendingMailbox(
  owner: Client,
  inboxId: string,
): Promise<void> {
  const inbox = await owner.query<{
    email: string;
    first_name: string;
    last_name: string;
  }>(
    "select email::text,first_name,last_name from app.sending_inboxes where id=$1",
    [inboxId],
  );
  const row = inbox.rows[0];
  if (!row) throw new Error("Synthetic mailbox missing");
  await owner.query("reset role");
  await owner.query(
    "grant provena_worker to postgres with inherit false, set true",
  );
  await owner.query("set local role provena_worker");
  await owner.query("select private.record_sending_inbox_provisioned($1,$2)", [
    inboxId,
    row.email,
  ]);
  await owner.query("set local role provena_migrator");
  const identity = await owner.query<{
    identity_revision: string;
    provider_mapping_id: string;
  }>(
    "select identity_revision::text,provider_mapping_id from app.sending_inboxes where id=$1",
    [inboxId],
  );
  await owner.query("set local role provena_worker");
  const verified = await owner.query<{ status: string }>(
    "select private.record_sending_mailbox_identity_observation($1,$2,$3,$4,$5,$6,clock_timestamp()) as status",
    [
      inboxId,
      identity.rows[0]!.identity_revision,
      identity.rows[0]!.provider_mapping_id,
      row.email,
      row.first_name,
      row.last_name,
    ],
  );
  if (verified.rows[0]?.status !== "verified")
    throw new Error("Synthetic sender identity was not verified");
  await owner.query("set local role provena_migrator");
}

export async function createSyntheticProviderCampaign(
  owner: Client,
  roleId: string,
  memberId: string,
  campaignStatus: "launched" | "paused",
  connectionId: string = randomUUID(),
): Promise<void> {
  const fixture = await owner.query<{
    campaign_id: string;
    company_id: string;
    current_version_id: string;
    sending_inbox_id: string;
  }>(
    `select campaign.id as campaign_id, campaign.company_id,
            campaign.current_version_id, inbox.id as sending_inbox_id
       from app.campaigns as campaign
       join app.sending_domains as domain_row on domain_row.role_id = campaign.role_id
       join app.sending_inboxes as inbox
         on inbox.sending_domain_id = domain_row.id
        and inbox.warmup_status = 'ready'
      where campaign.role_id = $1::uuid
      order by inbox.created_at, inbox.id
      limit 1`,
    [roleId],
  );
  const row = fixture.rows[0];
  if (row === undefined)
    throw new Error("Synthetic provider campaign prerequisites missing");

  const storedConnectionId = await syntheticGlobalSendingConnection(
    owner,
    memberId,
    connectionId,
  );

  await owner.query(
    `update app.sending_inboxes
        set provider_connection_id = $2::uuid
      where id = $1::uuid and provider_connection_id is null`,
    [row.sending_inbox_id, storedConnectionId],
  );

  await verifySyntheticSendingMailbox(owner, row.sending_inbox_id);

  const providerCampaignId = randomUUID();
  const mappingId = randomUUID();
  await owner.query(
    `insert into app.provider_object_mappings (
       id, provider_connection_id, object_type, internal_type, internal_id,
       external_id, metadata_json, first_seen_at, last_synced_at
     ) values (
       $1::uuid, $2::uuid, 'campaign', 'provider_campaign', $3::uuid,
       $4::text, '{}'::jsonb, now(), now()
     )`,
    [
      mappingId,
      storedConnectionId,
      providerCampaignId,
      `synthetic-${providerCampaignId}`,
    ],
  );
  await owner.query(
    `insert into app.provider_campaigns (
       id, campaign_id, role_id, company_id, sending_inbox_id,
       provider_connection_id, provider_mapping_id, launch_state,
       serialized_version_id, serialized_at, desired_state,
       observed_generation, observed_state, last_reconciled_at
     ) values (
       $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
       $6::uuid, $7::uuid, $8::text, $9::uuid, now(), $10::text,
       1, $10::text, now()
     )`,
    [
      providerCampaignId,
      row.campaign_id,
      roleId,
      row.company_id,
      row.sending_inbox_id,
      storedConnectionId,
      mappingId,
      campaignStatus === "paused" ? "paused" : "live",
      row.current_version_id,
      campaignStatus === "paused" ? "paused" : "active",
    ],
  );
}

export type SyntheticProviderPauseEvidence =
  "pausing" | "waiting_for_evidence" | "paused";

/**
 * Move a live synthetic campaign onto the same persisted pause/readback states
 * the production command and worker expose. The route must not turn Provena's
 * pause intent into a provider-stop claim before the final observed state.
 */
export async function setSyntheticProviderPauseEvidence(
  roleId: string,
  evidence: SyntheticProviderPauseEvidence,
): Promise<void> {
  await withOwnerClient(
    "provena_browser_campaign_pause_evidence",
    async (owner) => {
      const target = await owner.query<{
        campaign_id: string;
        company_id: string;
        provider_campaign_id: string;
      }>(
        `select campaign.id::text as campaign_id,
              campaign.company_id::text as company_id,
              provider.id::text as provider_campaign_id
         from app.campaigns campaign
         join app.provider_campaigns provider on provider.campaign_id=campaign.id
        where campaign.role_id=$1::uuid
        order by provider.id
        limit 1`,
        [roleId],
      );
      const row = target.rows[0];
      if (row === undefined)
        throw new Error(
          "Synthetic provider campaign missing for pause evidence",
        );

      const confirmed = evidence === "paused";
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        await owner.query(
          `update app.campaigns set status='paused',lock_version=lock_version+1
          where id=$1::uuid`,
          [row.campaign_id],
        );
        await owner.query(
          `update app.provider_campaigns
            set launch_state=$2::text,desired_state='paused',desired_generation=2,
                observed_generation=$3::bigint,observed_state=$4::text,
                last_reconciled_at=now(),lock_version=lock_version+1
          where id=$1::uuid`,
          [
            row.provider_campaign_id,
            confirmed ? "paused" : "pausing",
            confirmed ? 2 : 1,
            confirmed ? "paused" : "active",
          ],
        );
        await owner.query(
          `insert into app.provider_campaign_transitions(
           provider_campaign_id,campaign_id,role_id,company_id,kind,step,state,
           desired_generation,request_hash,inputs_json,settled_at
         ) values (
           $1::uuid,$2::uuid,$3::uuid,$4::uuid,'pause','pause',$5::text,
           2,repeat('0',64),'{}'::jsonb,
           case when $5::text='done' then now() else null end
         )`,
          [
            row.provider_campaign_id,
            row.campaign_id,
            roleId,
            row.company_id,
            confirmed
              ? "done"
              : evidence === "waiting_for_evidence"
                ? "ambiguous"
                : "running",
          ],
        );
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback");
        throw error;
      }
    },
  );
}

/**
 * Archive a live synthetic Role through the web's own archive command, which
 * makes no provider call and leaves its provider campaigns as they were.
 * `private.archive_role` refuses outreach that can still send, and the live
 * fixture's one member is still enrolled, so that member is first written as
 * `completed`, the state a finished sequence leaves. Its producer is the
 * worker's confirmation of the final send, which needs a send observation and
 * attribution this fixture cannot stage, so that one row is written as the
 * migrator. `supabase/tests/105_final_send_completion.test.sql` produces the
 * same `completed` membership through `private.record_send_confirmed`.
 */
export async function archiveSyntheticOutreachRole(
  roleId: string,
  actor: Readonly<{ authUserId: string; memberId: string }>,
): Promise<void> {
  await withOwnerClient("provena_e2e_archive_finished", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      await owner.query(
        `update app.campaign_memberships set status='completed'
          where role_id=$1::uuid and status='enrolled'`,
        [roleId],
      );
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback");
      throw error;
    }
  });
  const web = new Client({
    application_name: "provena_e2e_archive_role",
    connectionString: localWebDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await web.connect();
    const archived = await web.query<{ outcome: string }>(
      `select outcome from private.archive_role(
         $1::uuid, $2::uuid, $3::uuid, $4::uuid)`,
      [actor.memberId, actor.authUserId, roleId, randomUUID()],
    );
    if (archived.rows[0]?.outcome !== "archived")
      throw new Error("Synthetic Role archive was refused");
  } finally {
    await web.end().catch(() => undefined);
  }
}

/**
 * Record one Instantly campaign status read for each of the Role's provider
 * campaigns through the worker's recovery function, as reconcile-sending does
 * after it reads Instantly. `unavailable` is a read that failed. `readAt` stands
 * in for the worker's clock, so a read that happened earlier can be recorded.
 * Nothing contacts Instantly.
 */
export async function recordSyntheticInstantlyStatusRead(
  roleId: string,
  status: "active" | "completed" | "paused" | "unavailable",
  readAt: Date,
): Promise<void> {
  const failed = status === "unavailable";
  const campaigns = await withOwnerClient(
    "provena_e2e_instantly_status_targets",
    async (owner) =>
      (
        await owner.query<{ external_id: string; id: string }>(
          `select provider.id::text, mapping.external_id
             from app.provider_campaigns provider
             join app.provider_object_mappings mapping
               on mapping.id = provider.provider_mapping_id
            where provider.role_id = $1::uuid
            order by provider.id`,
          [roleId],
        )
      ).rows,
  );
  if (campaigns.length === 0)
    throw new Error("Synthetic provider campaign missing for status read");
  const worker = new Client({
    application_name: "provena_e2e_instantly_status_read",
    connectionString: localWorkerDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await worker.connect();
    for (const campaign of campaigns) {
      const recorded = await worker.query<{ outcome: string }>(
        failed
          ? `select outcome from private.record_provider_campaign_recovery(
               $1::uuid, 'unavailable', $2::text, null, null, null, null,
               null, null, null, $3::timestamptz, $4::uuid)`
          : `select outcome from private.record_provider_campaign_recovery(
               $1::uuid, 'observed', $2::text, $5::text, 10, 30, current_date,
               'UTC', '00:00', '23:59', $3::timestamptz, $4::uuid)`,
        failed
          ? [campaign.id, campaign.external_id, readAt, randomUUID()]
          : [campaign.id, campaign.external_id, readAt, randomUUID(), status],
      );
      if (recorded.rows[0]?.outcome !== (failed ? "deferred" : "observed"))
        throw new Error("Synthetic Instantly status read was not recorded");
    }
  } finally {
    await worker.end().catch(() => undefined);
  }
}

export async function createOutreachFixture(
  state: OutreachFixtureState,
  memberId: string,
  options: Readonly<{
    approveRoleBrain?: boolean;
    /** Give the ready mailbox a stored provider connection without calling it. */
    connectReadyInbox?: boolean;
    /** SC9. Give the Company a stored domain, so the toolbar can insert it. */
    companyPrimaryDomain?: string;
    /** The Role's sending domain in place of the generated one. */
    sendingDomainName?: string;
    /**
     * SC9. Make the Role's job description one that arrived as a URL. Without
     * it the Role has no job description at all, which is the state the
     * toolbar's job-description insert is absent in.
     */
    jobDescriptionUrl?: string;
    researchCompanyBrain?: boolean;
    /** PUB-04. Synthetic published-state operands for the verified-email gate. */
    memberStatuses?: readonly CampaignMembershipStatus[];
    candidateFullName?: string;
  }> = {},
): Promise<OutreachFixture> {
  if (options.memberStatuses !== undefined && state !== "published") {
    fail(new Error("Member status overrides require a published fixture."));
  }
  const approveRoleBrain = options.approveRoleBrain ?? false;
  const connectReadyInbox =
    options.connectReadyInbox ?? ["ready", "published", "live"].includes(state);
  const researchCompanyBrain = options.researchCompanyBrain ?? false;
  const companyPrimaryDomain = options.companyPrimaryDomain ?? null;
  const jobDescriptionUrl = options.jobDescriptionUrl ?? null;
  const jobDescriptionVersionId = randomUUID();
  const roleBrainId = randomUUID();
  const roleBrainVersionId = randomUUID();
  const suffix = randomUUID().slice(0, 8);
  const companyId = randomUUID();
  const roleId = randomUUID();
  const domainId = randomUUID();
  const warmedInboxId = randomUUID();
  const warmingInboxId = randomUUID();
  // app.messages reaches a mailbox through (id, company_id,
  // provider_connection_id), so a mailbox that has sent has to name the
  // connection its mail went out over.
  let connectionId: string = randomUUID();
  const conversationId = randomUUID();
  const messageId = randomUUID();
  let minimumHealthScore: number | null = null;
  const campaignId = randomUUID();
  const versionId = randomUUID();
  const companyName = `Outreach ${suffix}`;
  const companySlug = `outreach-${suffix}`;
  const domainName =
    options.sendingDomainName ??
    `${companySlug.replaceAll("-", "")}careers.example`;
  // Each mailbox is a person, so each carries its own address, the name the
  // recipient sees, and the title the composed closing puts beside it.
  const warmedInboxEmail = `priya@${domainName}`;
  const warmingInboxEmail = `mike@${domainName}`;
  const hasDomain = state !== "no_domain";
  // The provider has the order from provisioning onward; a warm-up clock runs
  // only once a domain is warming; a mailbox can send only from ready onward.
  const providerHasOrder =
    hasDomain &&
    state !== "ordering" &&
    state !== "order_failed_cpl" &&
    state !== "order_failed_ops";
  const warmupStarted = providerHasOrder && state !== "provisioning";
  const hasWarmedInbox =
    state === "ready" || state === "published" || state === "live";
  const isLive = state === "live";
  const isPublished = state === "published" || isLive;
  const failureCode =
    state === "order_failed_cpl"
      ? "domain_unavailable"
      : state === "order_failed_ops"
        ? "payment_failed"
        : null;
  // The sync reports every fifteen minutes; a report three hours old is what
  // the card must date rather than pass off as current.
  const lastHealthSyncAt =
    state === "warming_stale_sync" ? hoursAgo(3) : minutesAgo(5);
  // A published or launched campaign has copy by construction: the launch gate
  // refuses a version with no steps. The earlier states carry none, which is
  // what the Sequence card's "no sequence yet" line is for. The rows are
  // written directly because `private.save_campaign_sequence` also requires an
  // approved Role Brain, and Brain approval belongs to another slice.
  const steps: readonly Readonly<{
    body: string;
    dayOffset: number;
    subject: string | null;
  }>[] = isPublished
    ? [
        {
          body: "<p>Hi {first_name}, Warp is hiring one senior SDR.</p>",
          dayOffset: 0,
          subject: "quick one, {first_name}",
        },
        {
          body: "<p>Floating this back up, {first_name}.</p>",
          dayOffset: 3,
          subject: null,
        },
        {
          body: "<p>Closing the loop before we move forward.</p>",
          dayOffset: 7,
          subject: null,
        },
      ]
    : [];

  await withOwnerClient("provena_e2e_outreach_create", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      await owner.query("set constraints all deferred");

      await owner.query(
        `insert into app.companies (
           id, name, slug, primary_domain, time_zone, created_by_member_id
         )
         values (
           $1::uuid, $2::text, $3::extensions.citext, $4::extensions.citext,
           'America/New_York', $5::uuid
         )`,
        [companyId, companyName, companySlug, companyPrimaryDomain, memberId],
      );
      await owner.query(
        `insert into app.roles (
           id, company_id, title, status, time_zone,
           hiring_manager_name, hiring_manager_email, created_by_member_id
         )
         values (
           $1::uuid, $2::uuid, 'Senior SDR', 'active', 'America/New_York',
           'Sarah Chen', $3::extensions.citext, $4::uuid
         )`,
        [roleId, companyId, `sarah@${domainName}`, memberId],
      );

      // SC9. A job description that arrived as a URL, which is the only shape
      // that leaves an address for the toolbar to insert. Create Role writes
      // this row through its own command; the fixture writes it directly
      // because intake belongs to another slice.
      if (jobDescriptionUrl !== null) {
        await owner.query(
          `insert into app.job_description_versions (
             id, role_id, version_number, source_kind, source_url,
             extracted_text, effective_text, fetch_status, fetched_at,
             content_checksum, created_by_member_id
           )
           values (
             $1::uuid, $2::uuid, 1, 'url', $3::text,
             'One senior SDR.', 'One senior SDR.', 'succeeded'::app.work_status,
             pg_catalog.transaction_timestamp(), 'outreach-fixture-jd-checksum',
             $4::uuid
           )`,
          [jobDescriptionVersionId, roleId, jobDescriptionUrl, memberId],
        );
        await owner.query(
          `update app.roles
           set current_job_description_id = $2::uuid
           where id = $1::uuid`,
          [roleId, jobDescriptionVersionId],
        );
      }

      // `private.save_campaign_sequence` refuses a Role whose Brain nobody
      // approved, and approving one belongs to A2. The rows are written here
      // because the sequence editor cannot be reached at all without them.
      if (approveRoleBrain) {
        await owner.query(
          `insert into app.role_brains (id, role_id)
           values ($1::uuid, $2::uuid)`,
          [roleBrainId, roleId],
        );
        await owner.query(
          `insert into app.role_brain_versions (
             id, role_brain_id, version_number, source, schema_version,
             content_checksum, section_coverage_json, created_by_member_id
           )
           values (
             $1::uuid, $2::uuid, 1, 'human_edit'::app.brain_version_source, 1,
             'outreach-fixture-checksum', $4::jsonb, $3::uuid
           )`,
          [
            roleBrainVersionId,
            roleBrainId,
            memberId,
            JSON.stringify(emptyRoleBrainCoverage),
          ],
        );
        await owner.query(
          `update app.role_brains
           set current_version_id = $2::uuid,
               latest_approved_version_id = $2::uuid
           where id = $1::uuid`,
          [roleBrainId, roleBrainVersionId],
        );
      }

      // `private.request_campaign_copy_draft` refuses a Company whose Brain is
      // still being researched, so a specification that asks for a draft or a
      // redraft needs one that finished. Writing it belongs to A3; these rows
      // stand in for it, through the same helper the drafting seed uses.
      if (researchCompanyBrain) {
        await ensureCompanyBrain(owner, companyId, memberId);
      }

      if (hasDomain) {
        if (connectReadyInbox) {
          connectionId = await syntheticGlobalSendingConnection(
            owner,
            memberId,
            connectionId,
          );
        }

        await owner.query(
          `insert into app.sending_domains (
             id, company_id, role_id, domain_name, status, ordered_at,
             provisioning_started_at, failure_code, created_by_member_id
           )
           values (
             $1::uuid, $2::uuid, $3::uuid, $4::extensions.citext,
             $5::app.domain_status, $6::timestamptz, $7::timestamptz,
             $8::text, $9::uuid
           )`,
          [
            domainId,
            companyId,
            roleId,
            domainName,
            domainStatusFor(state),
            hoursAgo(600),
            providerHasOrder ? hoursAgo(590) : null,
            failureCode,
            memberId,
          ],
        );

        // Mike is always present. Before the domain is warming he is a named
        // mailbox with no clock, which is what the pre-warm-up states show. In
        // the warming state he is the Role's only mailbox, which is what makes
        // nothing sendable; elsewhere he is the second person warming while
        // the first already sends, which is the mixed case the card has to
        // show.
        await owner.query(
          `insert into app.sending_inboxes (
             id, sending_domain_id, company_id, local_part, email,
             first_name, last_name, title,
             warmup_status, warmup_enabled, slow_ramp_enabled,
             warmup_started_at, warmup_health_score, safe_to_send_at,
             health_status, last_health_sync_at
           )
           select
             $1::uuid, $2::uuid, $3::uuid, 'mike', $4::extensions.citext,
             'Mike', 'Delgado', 'Recruiting Lead',
             $5::app.inbox_warmup_status, true, true, $6::timestamptz,
             $7::smallint,
             case
               when $6::timestamptz is null then null
               else private.inbox_safe_to_send_at($6::timestamptz, policy.minimum_warmup_hours)
             end,
             $8::text, $9::timestamptz
           from app.sending_policy as policy
           where policy.id`,
          [
            warmingInboxId,
            domainId,
            companyId,
            warmingInboxEmail,
            warmupStarted ? "warming" : "not_started",
            warmupStarted ? hoursAgo(36) : null,
            warmupStarted ? 61 : null,
            warmupStarted ? "warming" : "unknown",
            warmupStarted ? lastHealthSyncAt : null,
          ],
        );

        if (hasWarmedInbox) {
          await owner.query(
            `insert into app.sending_inboxes (
               id, sending_domain_id, company_id, local_part, email,
               first_name, last_name, title,
               warmup_status, warmup_enabled, slow_ramp_enabled,
               warmup_started_at, warmup_health_score, safe_to_send_at,
               health_status, last_health_sync_at, provider_connection_id
             )
             select
               $1::uuid, $2::uuid, $3::uuid, 'priya', $4::extensions.citext,
               'Priya', 'Nair', 'Talent Partner',
               'ready', true, true, $5::timestamptz, 96,
               private.inbox_safe_to_send_at($5::timestamptz, policy.minimum_warmup_hours),
               'healthy', $6::timestamptz, $7::uuid
             from app.sending_policy as policy
             where policy.id`,
            [
              warmedInboxId,
              domainId,
              companyId,
              warmedInboxEmail,
              hoursAgo(500),
              lastHealthSyncAt,
              connectReadyInbox ? connectionId : null,
            ],
          );
        }

        if (hasWarmedInbox && connectReadyInbox && !isLive) {
          await verifySyntheticSendingMailbox(owner, warmedInboxId);
        }

        // The client-review pointer is not deferrable, so the campaign is
        // written as a draft first, the version next, and only then is the
        // launch recorded. That order is the one the product itself must use.
        await owner.query(
          `insert into app.campaigns (
             id, company_id, role_id, status, current_version_id,
             created_by_member_id
           )
           values ($1::uuid, $2::uuid, $3::uuid, 'draft', $4::uuid, $5::uuid)`,
          [campaignId, companyId, roleId, versionId, memberId],
        );
        await owner.query(
          `insert into app.campaign_versions (
             id, campaign_id, company_id, version_number, schema_version,
             created_by_member_id, origin, content_hash
           )
           values (
             $1::uuid, $2::uuid, $3::uuid, 1, 1, $4::uuid, 'cpl_edited',
             private.campaign_sequence_content_hash($5::jsonb)
           )`,
          [versionId, campaignId, companyId, memberId, JSON.stringify(steps)],
        );
        if (steps.length > 0) {
          await owner.query(
            `insert into app.campaign_steps (
               campaign_version_id, position, day_offset,
               subject_template, body_template, template_variables_json
             )
             select
               $1::uuid,
               (row_number() over (order by (entry.value ->> 'dayOffset')::int))::smallint,
               ((entry.value ->> 'dayOffset')::int)::smallint,
               entry.value ->> 'subject',
               entry.value ->> 'body',
               '[]'::jsonb
             from jsonb_array_elements($2::jsonb) as entry`,
            [versionId, JSON.stringify(steps)],
          );
        }

        if (isLive) {
          await createSyntheticProviderCampaign(
            owner,
            roleId,
            memberId,
            "launched",
            connectionId,
          );
          await owner.query(
            `update app.campaigns
             set status = 'launched',
                 launched_version_id = $2::uuid,
                 launched_at = $3::timestamptz,
                 client_reviewed_version_id = $2::uuid,
                 client_reviewed_by_member_id = $4::uuid,
                 client_reviewed_at = $5::timestamptz
             where id = $1::uuid`,
            [campaignId, versionId, hoursAgo(24), memberId, hoursAgo(30)],
          );
        }
      }

      for (const [memberIndex, memberStatus] of (isPublished
        ? (options.memberStatuses ?? [isLive ? "enrolled" : "email_eligible"])
        : []
      ).entries()) {
        const personId = randomUUID();
        const candidacyId = randomUUID();
        const stateEventId = randomUUID();
        const batchId = randomUUID();
        const membershipId = randomUUID();

        await owner.query(
          `insert into app.people (id, full_name) values ($1::uuid, $2::text)`,
          [personId, options.candidateFullName ?? "Published Fixture Person"],
        );
        await owner.query(
          `insert into app.candidacies (
             id, role_id, person_id, current_pipeline_state,
             current_state_event_id, surfaced_at
           )
           values ($1::uuid, $2::uuid, $3::uuid, 'published', $4::uuid, $5::timestamptz)`,
          [candidacyId, roleId, personId, stateEventId, hoursAgo(72)],
        );

        await owner.query(
          `insert into app.campaign_publication_batches (
             id, campaign_id, campaign_version_id, published_by_member_id,
             idempotency_key, confirmed_at, request_hash
           )
           values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text, $6::timestamptz, private.campaign_publication_request_hash(array[$7::uuid]))`,
          [
            batchId,
            campaignId,
            versionId,
            memberId,
            `e2e-${suffix}-${memberIndex}`,
            hoursAgo(48),
            candidacyId,
          ],
        );
        // A suppressed member can retain a verified email while being
        // ineligible. Exercise that distinction rather than implying every
        // blocked member is missing an address.
        const selectedContactMethodId = [
          "email_eligible",
          "blocked",
          "enrolled",
          "completed",
        ].includes(memberStatus)
          ? randomUUID()
          : null;
        if (selectedContactMethodId !== null) {
          await owner.query(
            `insert into app.contact_methods (id, person_id, kind, classification, value, normalized_value,
               verification_status, verified_at, first_seen_at, last_seen_at)
             values ($1::uuid, $2::uuid, 'email', 'personal', $3::text, $3::text, 'verified', now(), now(), now())`,
            [
              selectedContactMethodId,
              personId,
              `published-${personId}@example.test`,
            ],
          );
        }
        await owner.query(
          `insert into app.campaign_memberships (
             id, campaign_id, campaign_version_id, publication_batch_id,
             candidacy_id, role_id, person_id, status, published_at,
             selected_contact_method_id, linkedin_only_at, blocked_reason
           )
           values (
             $8::uuid, $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid,
             $9::app.campaign_member_status, $7::timestamptz,
             $10::uuid, case when $9::text = 'linkedin_only' then $7::timestamptz end,
             case when $9::text = 'blocked' then 'suppressed' end
           )`,
          [
            campaignId,
            versionId,
            batchId,
            candidacyId,
            roleId,
            personId,
            hoursAgo(48),
            membershipId,
            memberStatus,
            selectedContactMethodId,
          ],
        );

        // A candidacy's history must start at sequence one with `surfaced`
        // and walk legal edges from there, so the fixture writes the real
        // three-step path rather than a single fabricated event.
        const pipeline = [
          { from: null, to: "surfaced" },
          { from: "surfaced", to: "cpl_approved" },
          { from: "cpl_approved", to: "published" },
        ] as const;
        for (const [index, step] of pipeline.entries()) {
          await owner.query(
            `insert into app.candidate_state_events (
               id, candidacy_id, sequence_number, role_id, company_id,
               from_state, to_state, actor_kind, actor_member_id,
               source_type, source_id, occurred_at
             )
             values (
               $1::uuid, $2::uuid, $3::bigint, $4::uuid, $5::uuid,
               $6::app.candidate_pipeline_state,
               $7::app.candidate_pipeline_state,
               'member', $8::uuid, $10::text, $11::uuid, $9::timestamptz
             )`,
            [
              index === pipeline.length - 1 ? stateEventId : randomUUID(),
              candidacyId,
              index + 1,
              roleId,
              companyId,
              step.from,
              step.to,
              memberId,
              hoursAgo(72 - index * 4),
              step.to === "published" ? "campaign_membership" : "e2e_fixture",
              step.to === "published" ? membershipId : null,
            ],
          );
        }

        // A launched campaign has sent, and messages_sender_actor_check
        // reserves sender_sending_inbox_id for provider sends, which is the
        // only way a mailbox is ever recorded as having sent.
        if (isLive) {
          await owner.query(
            `insert into app.conversations (
               id, company_id, role_id, candidacy_id, channel,
               provider_connection_id
             )
             values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'email', $5::uuid)`,
            [conversationId, companyId, roleId, candidacyId, connectionId],
          );
          await owner.query(
            `insert into app.messages (
               id, conversation_id, company_id, role_id, candidacy_id,
               person_id, channel, direction, sender_actor_kind,
               sender_sending_inbox_id, sender_provider_connection_id,
               body_text, provider_connection_id, delivery_status, occurred_at
             )
             values (
               $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid,
               'email', 'outbound', 'provider', $7::uuid, $8::uuid,
               'Opening outreach from the synthetic fixture mailbox',
               $8::uuid, 'sent', $9::timestamptz
             )`,
            [
              messageId,
              conversationId,
              companyId,
              roleId,
              candidacyId,
              personId,
              warmedInboxId,
              connectionId,
              hoursAgo(20),
            ],
          );
        }
      }

      const policy = await owner.query<{ minimumHealthScore: number }>(
        `select policy_row.minimum_health_score as "minimumHealthScore"
         from app.sending_policy as policy_row
         where policy_row.id`,
      );
      minimumHealthScore = policy.rows[0]?.minimumHealthScore ?? null;

      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      fail(error);
    }
  });

  if (minimumHealthScore === null) fail(new Error(missingPolicyMessage));

  return Object.freeze({
    companyId,
    companyName,
    companyPrimaryDomain,
    companySlug,
    domainName: hasDomain ? domainName : null,
    jobDescriptionUrl,
    minimumHealthScore,
    roleId,
    warmedInboxEmail: hasWarmedInbox ? warmedInboxEmail : null,
    warmingInboxEmail: hasDomain ? warmingInboxEmail : null,
  });
}

/**
 * PRD V1-OUT-1 and ADR 0005: the confirmation must append exactly one durable
 * intent, now covering the Role's domain and its mailboxes together. Counting
 * it here is how the browser test proves the outbox row was written without a
 * provider call.
 */
export async function countSetupIntents(companyId: string): Promise<number> {
  return countIntents(
    companyId,
    "provena/role-sending.setup.requested.v1",
    "provena_e2e_outreach_count",
  );
}

/**
 * Adding a mailbox to a domain the Role already has appends its own intent,
 * naming the mailbox rather than the domain. Counted separately from the setup
 * intent so a test cannot mistake one for the other.
 */
export async function countMailboxIntents(companyId: string): Promise<number> {
  return countIntents(
    companyId,
    "provena/role-sending.mailbox.requested.v1",
    "provena_e2e_mailbox_count",
  );
}

async function countIntents(
  companyId: string,
  eventType: string,
  applicationName: string,
): Promise<number> {
  return withOwnerClient(applicationName, async (owner) => {
    // `app.outbox_events` is default-deny with row level security on, so no
    // application role can read it and the count runs as the migrator that owns
    // the table. Read-only because a helper that only counts must not be able
    // to change what the specification is about to assert on.
    await owner.query("begin transaction read only");
    try {
      await owner.query("set local role provena_migrator");
      const result = await owner.query<{ readonly total: string }>(
        `select pg_catalog.count(*)::text as total
         from app.outbox_events as event_row
         where event_row.event_type = $2::text
           and event_row.payload_json ->> 'companyId' = $1::text`,
        [companyId, eventType],
      );
      await owner.query("commit");
      const total = result.rows[0]?.total;
      if (total === undefined) fail(new Error("no count row"));
      return Number.parseInt(total, 10);
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      fail(error);
    }
  });
}

export type StoredSequenceStep = Readonly<{
  body: string;
  dayOffset: number;
  position: number;
  subject: string | null;
}>;

/**
 * The steps of the version a Role's campaign currently points at, straight off
 * the rows. The browser conformance cases compare what a real editor stored
 * against the same table the parse5 sanitiser answers to, and only the stored
 * value can settle that.
 */
export async function readCurrentSequenceSteps(
  roleId: string,
): Promise<readonly StoredSequenceStep[]> {
  return withOwnerClient("provena_e2e_sequence_read", async (owner) => {
    const result = await owner.query<{
      body: string;
      dayOffset: number;
      position: number;
      subject: string | null;
    }>(
      `select
         step_row.body_template as "body",
         step_row.day_offset as "dayOffset",
         step_row.position as "position",
         step_row.subject_template as "subject"
       from app.campaigns as campaign_row
       join app.campaign_steps as step_row
         on step_row.campaign_version_id = campaign_row.current_version_id
       where campaign_row.role_id = $1::uuid
       order by step_row.position`,
      [roleId],
    );
    return Object.freeze(result.rows.map((row) => Object.freeze(row)));
  });
}

/**
 * The rows another CPL's save would have left behind: one more immutable
 * version, the campaign repointed at it, and the lock version moved on. The
 * author is the same synthetic Member the test signs in as, because adding a
 * second Member would outlive the fixture's own teardown; what SC12 turns on
 * is that the editor's stale lock version is refused and names whoever wrote
 * the version now stored.
 */
export async function appendConcurrentSequenceVersion(
  roleId: string,
  memberId: string,
  steps: readonly Readonly<{
    body: string;
    dayOffset: number;
    subject: string | null;
  }>[] = [
    {
      body: "<p>Someone else wrote this.</p>",
      dayOffset: 0,
      subject: "theirs",
    },
    { body: "<p>And this.</p>", dayOffset: 4, subject: null },
  ],
): Promise<void> {
  await withOwnerClient("provena_e2e_sequence_concurrent", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      await owner.query("set constraints all deferred");
      const versionId = randomUUID();
      const campaign = await owner.query<{
        campaignId: string;
        companyId: string;
        next: number;
      }>(
        `select
           campaign_row.id as "campaignId",
           campaign_row.company_id as "companyId",
           (
             select coalesce(pg_catalog.max(version_row.version_number), 0) + 1
             from app.campaign_versions as version_row
             where version_row.campaign_id = campaign_row.id
           ) as "next"
         from app.campaigns as campaign_row
         where campaign_row.role_id = $1::uuid
         for update`,
        [roleId],
      );
      const row = campaign.rows[0];
      if (row === undefined) throw new Error("The Role has no campaign yet.");

      await owner.query(
        `insert into app.campaign_versions (
           id, campaign_id, company_id, version_number, schema_version,
           created_by_member_id, origin, content_hash
         )
         values (
           $1::uuid, $2::uuid, $3::uuid, $4::integer, 1, $5::uuid, 'cpl_edited',
           private.campaign_sequence_content_hash($6::jsonb)
         )`,
        [
          versionId,
          row.campaignId,
          row.companyId,
          row.next,
          memberId,
          JSON.stringify(steps),
        ],
      );
      await owner.query(
        `insert into app.campaign_steps (
           campaign_version_id, position, day_offset,
           subject_template, body_template, template_variables_json
         )
         select
           $1::uuid,
           (row_number() over (order by (entry.value ->> 'dayOffset')::int))::smallint,
           ((entry.value ->> 'dayOffset')::int)::smallint,
           entry.value ->> 'subject',
           entry.value ->> 'body',
           '[]'::jsonb
         from jsonb_array_elements($2::jsonb) as entry`,
        [versionId, JSON.stringify(steps)],
      );
      await owner.query(
        `update app.campaigns
         set current_version_id = $2::uuid,
             lock_version = lock_version + 1,
             client_reviewed_version_id = null,
             client_reviewed_by_member_id = null,
             client_reviewed_at = null
         where id = $1::uuid`,
        [row.campaignId, versionId],
      );
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      fail(error);
    }
  });
}

/**
 * The rows a client sign-off would have left behind: the review pointer aimed
 * at the version the campaign is currently on.
 *
 * Nothing in the product writes this yet -- the tick is CS4 -- so a
 * specification that wants to prove a save clears it has to put it there. It
 * is the pointer alone that matters: the launch gate and the card both read
 * "reviewed" as the reviewed pointer equalling the current one, so a later save
 * clears the tick by no longer matching.
 */
export async function markSequenceClientReviewed(
  roleId: string,
  memberId: string,
): Promise<void> {
  await withOwnerClient("provena_e2e_sequence_reviewed", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      // The attestation goes through the command that owns it rather than
      // through the three columns directly. A fixture may take a shortcut
      // through the interface; it may not take one around the invariant, and
      // a second writer of this pointer would drift from the constraint the
      // command respects. It also means this helper starts failing if the
      // command ever refuses the state a specification is setting up, which is
      // the failure a specification wants to see.
      const reviewed = await owner.query<{ outcome: string }>(
        `select recorded.outcome
         from app.members as member_row
         cross join app.campaigns as campaign_row
         cross join lateral private.set_campaign_client_review(
           member_row.id,
           member_row.auth_user_id,
           campaign_row.role_id,
           null::pg_catalog.int8,
           campaign_row.current_version_id,
           true,
           pg_catalog.gen_random_uuid()
         ) as recorded
         where member_row.id = $2::uuid
           and campaign_row.role_id = $1::uuid
           and campaign_row.current_version_id is not null`,
        [roleId, memberId],
      );
      const outcome = reviewed.rows[0]?.outcome;
      if (outcome === undefined) {
        throw new Error("The Role has no campaign on a version yet.");
      }
      if (outcome !== "reviewed") {
        throw new Error(
          `set_campaign_client_review refused the fixture: ${outcome}.`,
        );
      }
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      fail(error);
    }
  });
}

/**
 * The rows a drafting request leaves behind, so the card's drafting and
 * draft-failed states can be reached without a provider.
 *
 * It writes exactly what `private.request_campaign_copy_draft` writes for a
 * request in flight, and for a failed one differs only in the draft row's own
 * terminal columns -- the status, the error code and the completion time --
 * because those three are the whole of what the card reads. The job and AI runs
 * stay `pending`, which is the state the command itself writes and therefore
 * one the database is known to accept.
 *
 * The Brains are created here when the fixture did not create them: a draft row
 * names the exact Role Brain and Company Brain versions it was written against,
 * and both columns are `not null`.
 */
export async function seedCampaignCopyDraft(
  roleId: string,
  memberId: string,
  outcome: Readonly<{
    errorCode: string | null;
    status: "failed" | "pending";
  }>,
): Promise<void> {
  const draftId = randomUUID();
  const jobRunId = randomUUID();
  const aiRunId = randomUUID();
  const correlationId = randomUUID();

  await withOwnerClient("provena_e2e_campaign_copy_draft", async (owner) => {
    await owner.query("begin");
    try {
      // The same door every other fixture in this file goes through: the
      // connection's own role has no write grant on the product tables, so the
      // seed borrows the migrator's for the length of the transaction.
      await owner.query("set local role provena_migrator");
      const role = await owner.query<{ companyId: string }>(
        `select role_row.company_id as "companyId"
         from app.roles as role_row
         where role_row.id = $1::uuid`,
        [roleId],
      );
      const companyId = role.rows[0]?.companyId;
      if (companyId === undefined) {
        throw new Error("The drafting fixture found no Role to draft for.");
      }

      const roleBrainVersionId = await ensureApprovedRoleBrain(
        owner,
        roleId,
        memberId,
      );
      const companyBrainVersionId = await ensureCompanyBrain(
        owner,
        companyId,
        memberId,
      );

      const prompt = await owner.query<{
        id: string;
        model: string;
        provider: string;
      }>(
        `select prompt_row.id, prompt_row.model_default as "model",
           prompt_row.provider
         from app.ai_prompt_versions as prompt_row
         where prompt_row.capability = 'campaign_copy_generation'
           and prompt_row.activated_at is not null
           and prompt_row.retired_at is null`,
      );
      const promptVersion = prompt.rows[0];
      if (promptVersion === undefined) {
        throw new Error("No active campaign copy prompt version is seeded.");
      }

      const campaign = await owner.query<{ id: string }>(
        `select campaign_row.id
         from app.campaigns as campaign_row
         where campaign_row.role_id = $1::uuid`,
        [roleId],
      );
      let campaignId = campaign.rows[0]?.id;
      if (campaignId === undefined) {
        campaignId = randomUUID();
        await owner.query(
          `insert into app.campaigns (
             id, company_id, role_id, status, created_by_member_id
           )
           values ($1::uuid, $2::uuid, $3::uuid, 'draft', $4::uuid)`,
          [campaignId, companyId, roleId, memberId],
        );
      }

      await owner.query(
        `insert into app.ai_runs (
           id, capability, prompt_version_id, provider, model, status,
           idempotency_key, input_manifest_json
         )
         values (
           $1::uuid, 'campaign_copy_generation', $2::uuid, $3, $4,
           'pending'::app.work_status, $5, '{}'::jsonb
         )`,
        [
          aiRunId,
          promptVersion.id,
          promptVersion.provider,
          promptVersion.model,
          aiRunId,
        ],
      );
      await owner.query(
        `insert into app.job_runs (
           id, job_type, workload_lane, subject_type, subject_id, status,
           attempt_number, idempotency_key, input_json, correlation_id
         )
         values (
           $1::uuid, 'draft-campaign-copy-v1', 'bulk', 'campaign_copy_draft',
           $2::uuid, 'pending'::app.work_status, 1, $1::text, '{}'::jsonb,
           $3::uuid
         )`,
        [jobRunId, draftId, correlationId],
      );

      // `requested_day_offsets` is `smallint[]`; a jsonb literal reaches the
      // column rather than the command's own parameter and fails on type.
      await owner.query(
        `insert into app.campaign_copy_drafts (
           id, campaign_id, role_id, company_id, scope, requested_step_count,
           requested_day_offsets, job_run_id, ai_run_id, role_brain_version_id,
           company_brain_version_id, status, error_code, completed_at,
           trigger_kind, correlation_id, created_by_member_id
         )
         values (
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, 'sequence', 3,
           array[0, 3, 7]::smallint[], $5::uuid, $6::uuid, $7::uuid, $8::uuid,
           $9, $10,
           case when $9 = 'failed' then transaction_timestamp() end,
           'manual', $11::uuid, $12::uuid
         )`,
        [
          draftId,
          campaignId,
          roleId,
          companyId,
          jobRunId,
          aiRunId,
          roleBrainVersionId,
          companyBrainVersionId,
          outcome.status,
          outcome.errorCode,
          correlationId,
          memberId,
        ],
      );
      await owner.query("commit");
    } catch (cause) {
      await owner.query("rollback").catch(() => undefined);
      fail(cause);
    }
  });
}

export type StoredSequenceVersion = Readonly<{
  origin: string;
  restoredFromVersionId: string | null;
  versionNumber: number;
}>;

/**
 * Every version the Role's campaign has, newest first, with the origin each
 * one records and the version a restore says it came from. Restoring appends,
 * so what settles that is the rows: an earlier version still standing where it
 * was, and a new one above it that names it.
 */
export async function readSequenceVersions(
  roleId: string,
): Promise<readonly StoredSequenceVersion[]> {
  return withOwnerClient("provena_e2e_sequence_versions", async (owner) => {
    const result = await owner.query<{
      origin: string;
      restoredFromVersionId: string | null;
      versionNumber: number;
    }>(
      `select
         version_row.origin as "origin",
         version_row.restored_from_version_id as "restoredFromVersionId",
         version_row.version_number as "versionNumber"
       from app.campaigns as campaign_row
       join app.campaign_versions as version_row
         on version_row.campaign_id = campaign_row.id
       where campaign_row.role_id = $1::uuid
       order by version_row.version_number desc`,
      [roleId],
    );
    return Object.freeze(result.rows.map((row) => Object.freeze(row)));
  });
}

async function ensureApprovedRoleBrain(
  owner: Client,
  roleId: string,
  memberId: string,
): Promise<string> {
  const existing = await owner.query<{ versionId: string | null }>(
    `select brain_row.latest_approved_version_id as "versionId"
     from app.role_brains as brain_row
     where brain_row.role_id = $1::uuid`,
    [roleId],
  );
  const found = existing.rows[0]?.versionId;
  if (found !== undefined && found !== null) return found;

  const brainId = existing.rows.length > 0 ? null : randomUUID();
  const versionId = randomUUID();
  if (brainId !== null) {
    await owner.query(
      `insert into app.role_brains (id, role_id) values ($1::uuid, $2::uuid)`,
      [brainId, roleId],
    );
  }
  await owner.query(
    `insert into app.role_brain_versions (
       id, role_brain_id, version_number, source, schema_version,
       content_checksum, section_coverage_json, created_by_member_id
     )
     select
       $1::uuid, brain_row.id,
       coalesce(
         (
           select max(version_row.version_number) + 1
           from app.role_brain_versions as version_row
           where version_row.role_brain_id = brain_row.id
         ),
         1
       ),
       'human_edit'::app.brain_version_source, 1,
       'drafting-fixture-checksum', $4::jsonb, $3::uuid
     from app.role_brains as brain_row
     where brain_row.role_id = $2::uuid`,
    [versionId, roleId, memberId, JSON.stringify(emptyRoleBrainCoverage)],
  );
  await owner.query(
    `update app.role_brains
     set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
     where role_id = $2::uuid`,
    [versionId, roleId],
  );
  return versionId;
}

async function ensureCompanyBrain(
  owner: Client,
  companyId: string,
  memberId: string,
): Promise<string> {
  const existing = await owner.query<{ versionId: string | null }>(
    `select brain_row.current_version_id as "versionId"
     from app.company_brains as brain_row
     where brain_row.company_id = $1::uuid`,
    [companyId],
  );
  const found = existing.rows[0]?.versionId;
  if (found !== undefined && found !== null) return found;

  const brainId = existing.rows.length > 0 ? null : randomUUID();
  const versionId = randomUUID();
  if (brainId !== null) {
    await owner.query(
      `insert into app.company_brains (id, company_id)
       values ($1::uuid, $2::uuid)`,
      [brainId, companyId],
    );
  }
  await owner.query(
    `insert into app.company_brain_versions (
       id, company_brain_id, version_number, source, schema_version,
       content_checksum, section_coverage_json, created_by_member_id
     )
     select
       $1::uuid, brain_row.id,
       coalesce(
         (
           select max(version_row.version_number) + 1
           from app.company_brain_versions as version_row
           where version_row.company_brain_id = brain_row.id
         ),
         1
       ),
       'human_edit'::app.brain_version_source, 1,
       'drafting-fixture-checksum', '{}'::jsonb, $3::uuid
     from app.company_brains as brain_row
     where brain_row.company_id = $2::uuid`,
    [versionId, companyId, memberId],
  );
  await owner.query(
    `update app.company_brains
     set current_version_id = $1::uuid
     where company_id = $2::uuid`,
    [versionId, companyId],
  );
  return versionId;
}

export type StoredCampaignCopyDraft = Readonly<{
  complaints: readonly string[];
  note: string | null;
  scope: string;
  status: string;
  stepPosition: number | null;
  wanted: string | null;
}>;

/**
 * The latest drafting request on a Role, with the complaint it carries. What a
 * redraft is for is that the reason exists before the agent runs, so the
 * specification reads the stored row rather than trusting the screen.
 */
export async function readLatestCampaignCopyDraft(
  roleId: string,
): Promise<StoredCampaignCopyDraft | null> {
  return withOwnerClient(
    "provena_e2e_campaign_copy_draft_read",
    async (owner) => {
      const result = await owner.query<{
        complaints: string[] | null;
        note: string | null;
        scope: string;
        status: string;
        stepPosition: number | null;
        wanted: string | null;
      }>(
        `select
         draft_row.scope as "scope",
         draft_row.status as "status",
         draft_row.base_step_position as "stepPosition",
         feedback_row.reason_text as "note",
         feedback_row.structured_feedback_json ->> 'wantedInstead' as "wanted",
         (
           select array_agg(entry.value #>> '{}' order by entry.ordinality)
           from jsonb_array_elements(
             coalesce(
               feedback_row.structured_feedback_json -> 'complaints',
               '[]'::jsonb
             )
           ) with ordinality as entry(value, ordinality)
         ) as "complaints"
       from app.campaign_copy_drafts as draft_row
       left join app.feedback_events as feedback_row
         on feedback_row.id = draft_row.feedback_event_id
       where draft_row.role_id = $1::uuid
       order by draft_row.created_at desc, draft_row.id desc
       limit 1`,
        [roleId],
      );
      const row = result.rows[0];
      if (row === undefined) return null;
      return Object.freeze({
        complaints: Object.freeze(row.complaints ?? []),
        note: row.note,
        scope: row.scope,
        status: row.status,
        stepPosition: row.stepPosition,
        wanted: row.wanted,
      });
    },
  );
}

export async function readOrderedForwardingDomain(
  roleId: string,
): Promise<string | null> {
  return withOwnerClient("provena_e2e_forwarding_read", async (owner) => {
    const result = await owner.query<{ forwarding_domain: string | null }>(
      `select company_domain.forwarding_domain::text
       from app.sending_domains as domain
       join app.company_sending_domains as company_domain
         on company_domain.id = domain.company_sending_domain_id
       where domain.role_id = $1::uuid and domain.status <> 'retired'`,
      [roleId],
    );
    return result.rows[0]?.forwarding_domain ?? null;
  });
}
