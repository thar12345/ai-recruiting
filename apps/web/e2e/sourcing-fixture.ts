import { createHash, randomUUID } from "node:crypto";

import { Client } from "pg";
import {
  evaluateSourcingChecklist,
  requirementPassCountsForPage,
  scoreSourcingRunRows,
  type CompanyFactsView,
} from "@provena/application";
import {
  isSourcingChecklistAnySpec,
  isSourcingChecklistSpec,
  sourcingProfileV3Schema,
  sourcingProfileV4Schema,
  sourcingSearchSpecSchema,
} from "@provena/contracts";
import type { RoleBrainCoverage, RoleBrainSection } from "@provena/domain";
import { z } from "zod";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";
import { createStoredRoleFixture } from "./roles-dashboard-fixture";
import {
  runSourcingScoringRepairBridge,
  type SourcingEvaluationOptions,
} from "./sourcing-worker-bridge";

/**
 * PRO-252 (F2). A Role with an approved Role Brain and a stored sourcing
 * strategy, written directly against PostgreSQL: nothing yet creates a
 * strategy root, so a browser fixture that needs one writes it the way
 * `outreach-fixture.ts` writes sequence rows for the slice it does not own.
 *
 * `createStoredRoleFixture` already gives an active Company and Role with an
 * unapproved Role Brain root; this file only adds what F2 owns -- the
 * approval and the strategy itself.
 */

const fixtureFailureMessage = "Synthetic sourcing fixture setup failed.";
const reviewPublicationFootprintSchema = z
  .object({
    batches: z.number().int().nonnegative(),
    candidacies: z.array(
      z.object({ fullName: z.string(), state: z.string() }).strict(),
    ),
    memberships: z.array(
      z
        .object({
          fullName: z.string(),
          membershipId: z.uuid(),
          batchId: z.uuid(),
          campaignVersionId: z.uuid(),
          batchCampaignVersionId: z.uuid(),
          status: z.string(),
        })
        .strict(),
    ),
    publicationOutbox: z.array(
      z
        .object({
          aggregateId: z.uuid(),
          payloadKeys: z.array(z.string()),
          recordId: z.uuid(),
          candidacyId: z.null(),
        })
        .strict(),
    ),
    reviewResults: z.array(
      z
        .object({
          fullName: z.string(),
          disposition: z.enum([
            "pending",
            "approved",
            "rejected",
            "skipped",
            "not_reviewable",
          ]),
        })
        .strict(),
    ),
    transitions: z.array(
      z
        .object({
          fullName: z.string(),
          toState: z.literal("published"),
          sourceType: z.string(),
          sourceId: z.uuid(),
          membershipId: z.uuid(),
        })
        .strict(),
    ),
  })
  .strict();

export async function readCandidateApprovalFootprint(roleId: string) {
  return withOwnerClient(
    "provena-e2e-candidate-approval-footprint",
    async (client) => {
      const result = await client.query<{
        reviewActions: number;
        approvalFeedback: number;
        ready: number;
        memberships: number;
        enrichmentOutbox: number;
      }>(
        `select
      (select count(*)::int from app.review_actions ra join app.sourcing_run_results rr on rr.id=ra.sourcing_run_result_id where rr.role_id=$1) "reviewActions",
      (select count(*)::int from app.feedback_events where role_id=$1 and kind='cpl_approval') "approvalFeedback",
      (select count(*)::int from app.candidacies where role_id=$1 and current_pipeline_state='cpl_approved') ready,
      (select count(*)::int from app.campaign_memberships where role_id=$1) memberships,
      (select count(*)::int from app.outbox_events where event_type='provena/publication.enrich.requested.v1' and payload_json->>'roleId'=$1::text) "enrichmentOutbox"`,
        [roleId],
      );
      const row = result.rows[0];
      if (!row) throw new Error(fixtureFailureMessage);
      return row;
    },
  );
}

/** The newest approval reason on the Role, with the review action and the
 * decision context it is linked to. Null when nothing was approved. */
export async function readNewestApprovalFeedback(roleId: string) {
  return withOwnerClient(
    "provena-e2e-newest-approval-feedback",
    async (client) => {
      const result = await client.query<{
        reasonCode: string;
        reasonText: string | null;
        snapshot: unknown;
        linked: boolean;
        context: unknown;
      }>(
        `select fe.reason_code "reasonCode", fe.reason_text "reasonText",
                fe.structured_feedback_json snapshot,
                (ra.feedback_event_id = fe.id and ra.action = 'approve'
                  and fe.source_id = ra.id) linked,
                ra.decision_context_json context
         from app.feedback_events fe
         join app.review_actions ra on ra.id = fe.source_id
         where fe.role_id = $1::uuid and fe.kind = 'cpl_approval'
         order by fe.recorded_at desc, fe.id desc
         limit 1`,
        [roleId],
      );
      return result.rows[0] ?? null;
    },
  );
}

/** PRO-518. The newest rejection feedback event of the Role: its code and
 * text columns, the stored snapshot and whether its review action links it. */
export async function readNewestRejectionFeedback(roleId: string) {
  return withOwnerClient(
    "provena-e2e-newest-rejection-feedback",
    async (client) => {
      const result = await client.query<{
        reasonCode: string;
        reasonText: string | null;
        snapshot: {
          schemaVersion: number;
          sourceKind: string;
          sourceText: string;
          note: string | null;
          reasons: readonly { kind: string; code: string | null }[];
        };
        linked: boolean;
      }>(
        `select fe.reason_code "reasonCode", fe.reason_text "reasonText",
                fe.structured_feedback_json snapshot,
                (ra.feedback_event_id = fe.id and ra.action = 'reject'
                  and fe.source_id = ra.id) linked
         from app.feedback_events fe
         join app.review_actions ra on ra.id = fe.source_id
         where fe.role_id = $1::uuid and fe.kind = 'cpl_rejection'
         order by fe.recorded_at desc, fe.id desc
         limit 1`,
        [roleId],
      );
      return result.rows[0] ?? null;
    },
  );
}

/** The presentation context each decision on the Role stored, oldest first.
 * Null for a decision recorded without one. */
export async function readCandidateDecisionContexts(
  roleId: string,
): Promise<readonly unknown[]> {
  return withOwnerClient(
    "provena-e2e-candidate-decision-contexts",
    async (client) => {
      const result = await client.query<{ context: unknown }>(
        `select ra.decision_context_json as context
         from app.review_actions ra
         join app.sourcing_run_results rr on rr.id = ra.sourcing_run_result_id
         where rr.role_id = $1::uuid
         order by ra.recorded_at, ra.id`,
        [roleId],
      );
      return result.rows.map((row) => row.context);
    },
  );
}

/** The verdict corrections each decision on the Role stored, oldest first:
 * the judge's outcome, the Member's verdict and note, and whether the row
 * belongs to the decision's own review action and Member. */
export async function readCriterionVerdictCorrections(roleId: string) {
  return withOwnerClient(
    "provena-e2e-criterion-verdict-corrections",
    async (client) => {
      const result = await client.query<{
        judgeOutcome: string;
        humanVerdict: string;
        note: string | null;
        action: string;
        requirementKey: string;
        sameDecision: boolean;
      }>(
        `select corr.judge_outcome "judgeOutcome", corr.human_verdict "humanVerdict", corr.note,
                ra.action::text action, sc.criterion_key "requirementKey",
                (corr.actor_member_id = ra.actor_member_id
                  and corr.occurred_at = ra.occurred_at) "sameDecision"
         from app.criterion_verdict_corrections corr
         join app.review_actions ra on ra.id = corr.review_action_id
         join app.sourcing_run_results rr on rr.id = ra.sourcing_run_result_id
         join app.strategy_criteria sc on sc.id = corr.strategy_criterion_id
         where rr.role_id = $1::uuid
         order by corr.recorded_at, corr.id`,
        [roleId],
      );
      return result.rows;
    },
  );
}

/**
 * Read back the review-to-publication seam without treating Sourcing's own
 * jobs or outbox rows as publication effects. The payload projection exposes
 * keys and identifiers only, so this assertion cannot print candidate data.
 */
export async function readReviewPublicationFootprint(roleId: string) {
  return withOwnerClient(
    "provena-e2e-review-publication-footprint",
    async (client) => {
      const result = await client.query<{
        batches: number;
        candidacies: unknown;
        memberships: unknown;
        publicationOutbox: unknown;
        reviewResults: unknown;
        transitions: unknown;
      }>(
        `select
          (select count(*)::int
             from app.campaign_publication_batches as batch
             join app.campaigns as campaign on campaign.id=batch.campaign_id
            where campaign.role_id=$1::uuid) batches,
          (select coalesce(jsonb_agg(jsonb_build_object(
                    'fullName',person.full_name,
                    'state',candidacy.current_pipeline_state
                  ) order by person.full_name),'[]'::jsonb)
             from app.candidacies as candidacy
             join app.people as person on person.id=candidacy.person_id
            where candidacy.role_id=$1::uuid) candidacies,
          (select coalesce(jsonb_agg(jsonb_build_object(
                    'fullName',person.full_name,
                    'membershipId',membership.id,
                    'batchId',membership.publication_batch_id,
                    'campaignVersionId',membership.campaign_version_id,
                    'batchCampaignVersionId',batch.campaign_version_id,
                    'status',membership.status
                  ) order by person.full_name),'[]'::jsonb)
             from app.campaign_memberships as membership
             join app.people as person on person.id=membership.person_id
             join app.campaign_publication_batches as batch
               on batch.id=membership.publication_batch_id
            where membership.role_id=$1::uuid) memberships,
          (select coalesce(jsonb_agg(jsonb_build_object(
                    'aggregateId',event_row.aggregate_id,
                    'payloadKeys',(select jsonb_agg(key order by key)
                                     from jsonb_object_keys(event_row.payload_json) key),
                    'recordId',event_row.payload_json->>'recordId',
                    'candidacyId',event_row.payload_json->'candidacyId'
                  ) order by event_row.id),'[]'::jsonb)
             from app.outbox_events as event_row
            where event_row.event_type='provena/publication.enrich.requested.v1'
              and event_row.payload_json->>'roleId'=$1::text) "publicationOutbox",
          (select coalesce(jsonb_agg(jsonb_build_object(
                    'fullName',person.full_name,
                    'disposition',result_row.review_disposition
                  ) order by person.full_name),'[]'::jsonb)
             from app.sourcing_run_results as result_row
             join app.people as person on person.id=result_row.person_id
            where result_row.role_id=$1::uuid) "reviewResults",
          (select coalesce(jsonb_agg(jsonb_build_object(
                    'fullName',person.full_name,
                    'toState',state_event.to_state,
                    'sourceType',state_event.source_type,
                    'sourceId',state_event.source_id,
                    'membershipId',membership.id
                  ) order by person.full_name),'[]'::jsonb)
             from app.candidate_state_events as state_event
             join app.candidacies as candidacy on candidacy.id=state_event.candidacy_id
             join app.people as person on person.id=candidacy.person_id
             left join app.campaign_memberships as membership
               on membership.id=state_event.source_id
            where state_event.role_id=$1::uuid
              and state_event.to_state='published') transitions`,
        [roleId],
      );
      const row = result.rows[0];
      if (!row) throw new Error(fixtureFailureMessage);
      const parsed = reviewPublicationFootprintSchema.safeParse(row);
      if (!parsed.success) throw new Error(fixtureFailureMessage);
      return parsed.data;
    },
  );
}

export async function readCandidateRejectionFootprint(roleId: string) {
  return withOwnerClient(
    "provena-e2e-candidate-rejection-footprint",
    async (client) => {
      const result = await client.query<{
        reviewActions: number;
        rejectionFeedback: number;
        rejected: number;
        ready: number;
        memberships: number;
        enrichmentOutbox: number;
        suppressions: number;
      }>(
        `select
      (select count(*)::int from app.review_actions ra join app.sourcing_run_results rr on rr.id=ra.sourcing_run_result_id where rr.role_id=$1) "reviewActions",
      (select count(*)::int from app.feedback_events where role_id=$1 and kind='cpl_rejection') "rejectionFeedback",
      (select count(*)::int from app.candidacies where role_id=$1 and current_pipeline_state='cpl_rejected') rejected,
      (select count(*)::int from app.candidacies where role_id=$1 and current_pipeline_state='cpl_approved') ready,
      (select count(*)::int from app.campaign_memberships where role_id=$1) memberships,
      (select count(*)::int from app.outbox_events where event_type='provena/publication.enrich.requested.v1' and payload_json->>'roleId'=$1::text) "enrichmentOutbox",
      (select count(*)::int from app.company_suppressions cs join app.roles r on r.company_id=cs.company_id where r.id=$1) suppressions`,
        [roleId],
      );
      const row = result.rows[0];
      if (!row) throw new Error(fixtureFailureMessage);
      return row;
    },
  );
}

/**
 * PRO-329 (P-15). A second active Member decides a row through the real
 * protected Approve command while the browser's Member still sees its controls.
 * The approval states the dialog's default tag, as every approval must. The
 * extra Member is revoked straight afterwards so it never counts as active for
 * a later spec; its decision keeps the name it was made under.
 */
export async function decideSourcingResultAsAnotherMember(
  roleId: string,
  fullName: string,
  action: "approve",
): Promise<Readonly<{ actorMemberId: string; displayName: string }>> {
  if (action !== "approve") fail("unsupported decision");
  const displayName = "Second Reviewer";
  const authUserId = randomUUID();
  const memberId = randomUUID();
  return withOwnerClient("provena-e2e-second-reviewer", async (client) => {
    await client.query("begin");
    try {
      await client.query("insert into auth.users (id) values ($1::uuid)", [
        authUserId,
      ]);
      await client.query("set local role provena_migrator");
      await client.query(
        `insert into app.members (id, auth_user_id, email, display_name)
         values ($1::uuid, $2::uuid, $3::extensions.citext, $4::text)`,
        [
          memberId,
          authUserId,
          `second-reviewer-${memberId}@example.test`,
          displayName,
        ],
      );
      await client.query("reset role");
      const target = await client.query<{
        resultId: string;
        runId: string;
        candidacyId: string;
        profileSnapshotId: string;
        strategyVersionId: string;
        lockVersion: string;
      }>(
        `select rr.id "resultId", rr.sourcing_run_id "runId",
                rr.candidacy_id "candidacyId",
                rr.profile_snapshot_id "profileSnapshotId",
                rr.strategy_version_id "strategyVersionId",
                ca.lock_version::text "lockVersion"
           from app.sourcing_run_results rr
           join app.people person on person.id = rr.person_id
           join app.candidacies ca on ca.id = rr.candidacy_id
          where rr.role_id = $1::uuid and person.full_name = $2::text
            and rr.review_disposition = 'pending'`,
        [roleId, fullName],
      );
      const row = target.rows[0];
      if (target.rows.length !== 1 || row === undefined) fail("target");
      // The command is granted to the web runtime role alone; the local owner
      // holds the admin option but not SET, so take it the way pgTAP does.
      await client.query(
        "grant provena_web to current_user with inherit false, set true",
      );
      await client.query("set local role provena_web");
      const decided = await client.query<{ outcome: string }>(
        `select outcome from private.approve_reviewed_candidate(
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7::uuid,
           $8::uuid, $9::bigint, 'pending', $10::uuid, $11::uuid, null::jsonb,
           $12::text[], 2, null::text, null::jsonb)`,
        [
          memberId,
          authUserId,
          roleId,
          row.runId,
          row.resultId,
          row.candidacyId,
          row.profileSnapshotId,
          row.strategyVersionId,
          row.lockVersion,
          randomUUID(),
          randomUUID(),
          ["strong_trajectory"],
        ],
      );
      if (decided.rows[0]?.outcome !== "approved") fail("decision");
      await client.query("reset role");
      await client.query("set local role provena_migrator");
      await client.query(
        `update app.members
            set status = 'revoked'::app.member_status,
                revoked_at = pg_catalog.transaction_timestamp(),
                lock_version = lock_version + 1,
                updated_at = pg_catalog.transaction_timestamp()
          where id = $1::uuid`,
        [memberId],
      );
      await client.query("commit");
      return Object.freeze({ actorMemberId: memberId, displayName });
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    }
  });
}

/** Open Publish's ordinary sequence gate without publishing or calling a provider. */
export async function saveCandidateReviewPublicationSequence(
  roleId: string,
  memberId: string,
): Promise<void> {
  await withOwnerClient(
    "provena-e2e-review-publication-sequence",
    async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        const saved = await owner.query<{ outcome: string }>(
          `select saved.outcome from app.members m
         cross join lateral private.save_campaign_sequence(
           m.id,m.auth_user_id,$1::uuid,0::bigint,null::uuid,
           '[{"dayOffset":0,"subject":"A role to consider","body":"<p>Would you like to hear about this role?</p>"},
             {"dayOffset":3,"subject":null,"body":"<p>Following up on the role.</p>"}]'::jsonb,
           'cpl_edited',null::uuid,null::jsonb,$3::text,$4::uuid
         ) saved where m.id=$2::uuid`,
          [roleId, memberId, randomUUID(), randomUUID()],
        );
        if (saved.rows.length !== 1 || saved.rows[0]?.outcome !== "saved")
          throw new Error(fixtureFailureMessage);
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback");
        throw error;
      }
    },
  );
}

export function fail(cause: unknown): never {
  throw new Error(fixtureFailureMessage, { cause });
}

export async function withOwnerClient<T>(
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

/** Use the real runtime login: the fixture owner may not assume worker roles. */
export async function withWorkerClient<T>(
  applicationName: string,
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const worker = new Client({
    application_name: applicationName,
    connectionString: localWorkerDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });

  try {
    await worker.connect();
    return await operation(worker);
  } finally {
    await worker.end().catch(() => undefined);
  }
}

/** The real `provena_web` login, for F6's web-granted doors. */
// Every Role Overview panel that reads Brain coverage needs every section
// named, even when this fixture supplies no Brain content.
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

export async function ensureApprovedRoleBrain(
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

  const versionId = randomUUID();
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
       'sourcing-fixture-checksum', $4::jsonb, $3::uuid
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

export type SourcingFixture = Readonly<{
  companyId: string;
  companyName: string;
  companySlug: string;
  memberId: string;
  roleId: string;
  roleTitle: string;
}>;

/** An active Role with an approved Role Brain and no strategy yet. */
export async function createSourcingFixture(
  memberId: string,
): Promise<SourcingFixture> {
  const role = await createStoredRoleFixture(memberId);
  const companyId = await withOwnerClient(
    "provena_e2e_sourcing_brain_approve",
    async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        await ensureApprovedRoleBrain(owner, role.roleId, memberId);
        const found = await owner.query<{ companyId: string }>(
          `select company_id as "companyId" from app.roles where id = $1::uuid`,
          [role.roleId],
        );
        await owner.query("commit");
        return found.rows[0]?.companyId;
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        throw error;
      }
    },
  );
  if (companyId === undefined) fail(new Error("Role was not found"));
  return Object.freeze({ ...role, companyId, memberId });
}

/** Reproduces a completed run created before PRO-295 on a still-Draft Role.
 * This isolated upgrade fixture preserves the run, results and search audit;
 * it is separate from the create-to-review acceptance journey. */
export async function markHistoricalCompletedRunDraft(
  roleId: string,
  runId: string,
) {
  return withOwnerClient("provena-e2e-historical-draft-run", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      const run = await owner.query<{ status: string }>(
        `select status::text from app.sourcing_runs where id=$1::uuid and role_id=$2::uuid for update`,
        [runId, roleId],
      );
      if (run.rows[0]?.status !== "completed")
        throw new Error(fixtureFailureMessage);
      const updated = await owner.query(
        `update app.roles set status='draft'::app.role_status, activated_at=null,
          lock_version=lock_version+1 where id=$1::uuid and status='active'::app.role_status`,
        [roleId],
      );
      if (updated.rowCount !== 1) throw new Error(fixtureFailureMessage);
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    }
  });
}

/** Reproduces a Draft created under a Company that never recorded a time
 * zone, which is how Create Role leaves every new Role today. */
export async function makeZonelessDraftRole(roleId: string) {
  return withOwnerClient("provena-e2e-zoneless-draft-role", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      const updated = await owner.query(
        `update app.roles set status='draft'::app.role_status, activated_at=null,
          time_zone=null, lock_version=lock_version+1
          where id=$1::uuid and status='active'::app.role_status`,
        [roleId],
      );
      if (updated.rowCount !== 1) throw new Error(fixtureFailureMessage);
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    }
  });
}

export async function readRoleTimeZone(roleId: string) {
  return withOwnerClient("provena-e2e-read-role-time-zone", async (owner) => {
    const result = await owner.query<{ timeZone: string | null }>(
      `select time_zone as "timeZone" from app.roles where id=$1::uuid`,
      [roleId],
    );
    const row = result.rows[0];
    if (!row) throw new Error(fixtureFailureMessage);
    return row.timeZone;
  });
}

export async function readRoleActivationFootprint(roleId: string) {
  return withOwnerClient(
    "provena-e2e-role-activation-footprint",
    async (owner) => {
      const result = await owner.query<{
        status: string;
        runCount: number;
        activationAudits: number;
        searchJobs: number;
      }>(
        `select r.status::text status,
      (select count(*)::int from app.sourcing_runs sr where sr.role_id=r.id) "runCount",
      (select count(*)::int from app.audit_events ae where ae.resource_id=r.id
        and ae.action='role.activated_for_sourcing') "activationAudits",
      (select count(*)::int from app.job_runs j join app.sourcing_runs sr
        on sr.job_run_id=j.id where sr.role_id=r.id) "searchJobs"
      from app.roles r where r.id=$1::uuid`,
        [roleId],
      );
      const row = result.rows[0];
      if (!row) throw new Error(fixtureFailureMessage);
      return row;
    },
  );
}

/**
 * The Role's stored strategy, standing in for F3's future agent turn: nothing
 * yet creates a strategy root, so the fixture writes it directly. `spec` is
 * the closed `SourcingSearchSpec` shape as plain JSON; the fixture does not
 * import the contracts package so it stays a browser-side dependency edge
 * rather than reaching into product code.
 */
/**
 * PRO-326. The thread a fixture helper acts on: the one named, else the
 * Role's first open thread by number. Every Role migrated into exactly one
 * thread, and the tab opens the Role's first one on its first message, so a
 * spec that never names a thread keeps working unchanged.
 */
async function firstOpenThread(
  owner: Client,
  roleId: string,
  strategyId: string | undefined,
  lock = false,
): Promise<
  Readonly<{ currentVersionId: string | null; id: string }> | undefined
> {
  const found = await owner.query<{
    currentVersionId: string | null;
    id: string;
  }>(
    `select id, current_version_id as "currentVersionId"
     from app.strategies
     where role_id = $1::uuid
       and ($2::uuid is null or id = $2::uuid)
       and archived_at is null
     order by thread_number
     limit 1${lock ? " for update" : ""}`,
    [roleId, strategyId ?? null],
  );
  return found.rows[0];
}

export async function seedSourcingStrategy(
  roleId: string,
  memberId: string,
  spec: unknown,
  filtersDisplayText: string,
  criteriaDisplayText: string,
  strategyIdArgument?: string,
): Promise<Readonly<{ strategyId: string; versionId: string }>> {
  return withOwnerClient(
    "provena_e2e_sourcing_strategy_seed",
    async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        const brain = await owner.query<{ versionId: string | null }>(
          `select current_version_id as "versionId"
         from app.role_brains where role_id = $1::uuid`,
          [roleId],
        );
        const roleBrainVersionId = brain.rows[0]?.versionId;
        if (roleBrainVersionId === undefined || roleBrainVersionId === null) {
          fail(
            new Error("Role Brain must be approved before seeding a strategy"),
          );
        }

        const versionId = randomUUID();
        // The strategy is the Role's blank thread when it has one (the tab
        // opens it on a first message), else a new thread. `current_version_id`
        // starts null because `strategy_versions_strategy_id_fkey` is not
        // deferrable: the version row needs its parent strategy to exist first.
        const existing = await firstOpenThread(
          owner,
          roleId,
          strategyIdArgument,
        );
        let strategyId = existing?.id;
        if (strategyId === undefined) {
          strategyId = randomUUID();
          await owner.query(
            `insert into app.strategies (id, role_id) values ($1::uuid, $2::uuid)`,
            [strategyId, roleId],
          );
        } else if (existing?.currentVersionId !== null) {
          fail(new Error("The thread already has a strategy version"));
        }
        await owner.query(
          `insert into app.strategy_versions (
           id, strategy_id, version_number, source, role_brain_version_id,
           filters_json, filters_display_text, criteria_display_text
         ) values (
           $1::uuid, $2::uuid, 1, 'brain_generated'::app.strategy_version_source,
           $3::uuid, $4::jsonb, $5::text, $6::text
         )`,
          [
            versionId,
            strategyId,
            roleBrainVersionId,
            JSON.stringify(spec),
            filtersDisplayText,
            criteriaDisplayText,
          ],
        );
        await owner.query(
          `update app.strategies set current_version_id = $1::uuid where id = $2::uuid`,
          [versionId, strategyId],
        );
        await owner.query("commit");
        return Object.freeze({ strategyId, versionId });
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * Append a version behind the Member's back, the way another browser tab's
 * save would: locks the root, writes directly into `app.strategy_versions`
 * bypassing `save_sourcing_strategy_edit`, and repoints the current pointer
 * and lock version -- exactly what provokes the tab's own save into a
 * conflict.
 */
export async function appendConcurrentStrategyVersion(
  roleId: string,
  memberId: string,
  spec: unknown,
  filtersDisplayText: string,
  criteriaDisplayText: string,
  changeReason: string,
  strategyId?: string,
): Promise<void> {
  return withOwnerClient(
    "provena_e2e_sourcing_concurrent_edit",
    async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        const strategyRow = await firstOpenThread(
          owner,
          roleId,
          strategyId,
          true,
        );
        if (
          strategyRow === undefined ||
          strategyRow.currentVersionId === null
        ) {
          fail(new Error("No strategy root to race a concurrent edit against"));
        }

        const brain = await owner.query<{ versionId: string | null }>(
          `select current_version_id as "versionId"
         from app.role_brains where role_id = $1::uuid`,
          [roleId],
        );
        const roleBrainVersionId = brain.rows[0]?.versionId;

        const nextNumber = await owner.query<{ next: number }>(
          `select coalesce(max(version_number), 0) + 1 as next
         from app.strategy_versions where strategy_id = $1::uuid`,
          [strategyRow.id],
        );
        const versionId = randomUUID();
        await owner.query(
          `insert into app.strategy_versions (
           id, strategy_id, version_number, parent_version_id, source,
           role_brain_version_id, filters_json, filters_display_text,
           criteria_display_text, change_reason, created_by_member_id
         ) values (
           $1::uuid, $2::uuid, $3::int, $4::uuid, 'human_edit'::app.strategy_version_source,
           $5::uuid, $6::jsonb, $7::text, $8::text, $9::text, $10::uuid
         )`,
          [
            versionId,
            strategyRow.id,
            nextNumber.rows[0]!.next,
            strategyRow.currentVersionId,
            roleBrainVersionId,
            JSON.stringify(spec),
            filtersDisplayText,
            criteriaDisplayText,
            changeReason,
            memberId,
          ],
        );
        await owner.query(
          `update app.strategies
         set current_version_id = $1::uuid, lock_version = lock_version + 1
         where id = $2::uuid`,
          [versionId, strategyRow.id],
        );
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * F5. An active search run against the Role's current strategy version, so
 * the Undo control's `run_active` refusal is exercised against a real
 * `app.sourcing_runs` row rather than an assumption: nothing yet creates one
 * in production (F6), so the fixture writes it directly, the way it writes
 * the strategy root itself.
 */
export async function seedActiveSourcingRun(
  roleId: string,
  memberId: string,
  strategyId?: string,
  /** `queued` is in flight to the archive door's rule (queued within one lease
   * horizon); `running` is an open run whose job holds no lease. */
  status: "queued" | "running" = "running",
): Promise<string> {
  return withOwnerClient("provena_e2e_sourcing_run_seed", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      const strategy = await firstOpenThread(owner, roleId, strategyId);
      const currentVersionId = strategy?.currentVersionId;
      if (
        strategy === undefined ||
        currentVersionId === undefined ||
        currentVersionId === null
      ) {
        fail(new Error("A strategy root is needed before seeding a run"));
      }

      const brain = await owner.query<{ versionId: string | null }>(
        `select current_version_id as "versionId"
         from app.role_brains where role_id = $1::uuid`,
        [roleId],
      );
      const roleBrainVersionId = brain.rows[0]?.versionId;
      if (roleBrainVersionId === undefined || roleBrainVersionId === null) {
        fail(new Error("Role Brain must be approved before seeding a run"));
      }

      const runId = randomUUID();
      const jobId = randomUUID();
      const correlationId = randomUUID();
      await owner.query(
        `insert into app.job_runs (
           id, job_type, workload_lane, subject_type, subject_id, status,
           attempt_number, idempotency_key, input_json, correlation_id
         ) values (
           $1::uuid, 'execute-sourcing-run-v1', 'bulk', 'sourcing_run',
           $2::uuid, $4::app.work_status, 1, $1::text, '{}'::jsonb,
           $3::uuid
         )`,
        [
          jobId,
          runId,
          correlationId,
          status === "queued" ? "pending" : "processing",
        ],
      );
      await owner.query(
        `insert into app.sourcing_runs (
           id, role_id, strategy_id, run_number, source, strategy_version_id,
           role_brain_version_id, requested_batch_size, status,
           requested_by_member_id, job_run_id, correlation_id
         ) values (
           $1::uuid, $2::uuid, $8::uuid,
           coalesce(
             (
               select max(run_number) + 1
               from app.sourcing_runs
               where role_id = $2::uuid
             ),
             1
           ),
           'crust_search'::app.run_source, $3::uuid, $4::uuid, 300,
           $9::app.run_status, $5::uuid, $6::uuid, $7::uuid
         )`,
        [
          runId,
          roleId,
          currentVersionId,
          roleBrainVersionId,
          memberId,
          jobId,
          correlationId,
          strategy.id,
          status,
        ],
      );
      await owner.query("commit");
      return runId;
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      fail(error);
    }
  });
}

async function newestSourcingRunJob(
  owner: Client,
  roleId: string,
): Promise<Readonly<{ jobId: string; runId: string; specJson: unknown }>> {
  const found = await owner.query<{
    jobId: string;
    runId: string;
    specJson: unknown;
  }>(
    `select run_row.job_run_id as "jobId", run_row.id as "runId",
       version_row.filters_json as "specJson"
     from app.sourcing_runs as run_row
     join app.strategy_versions as version_row
       on version_row.id = run_row.strategy_version_id
     where run_row.role_id = $1::uuid
     order by run_row.run_number desc
     limit 1`,
    [roleId],
  );
  const row = found.rows[0];
  if (row === undefined) {
    fail(new Error(`No sourcing run exists yet for Role ${roleId}`));
  }
  return row;
}

export async function readNewestSourcingRunIdentity(
  roleId: string,
): Promise<Readonly<{ jobId: string; runId: string }>> {
  return withOwnerClient("provena_e2e_sourcing_run_identity", async (owner) => {
    const run = await newestSourcingRunJob(owner, roleId);
    return Object.freeze({ jobId: run.jobId, runId: run.runId });
  });
}

/**
 * S4 (PRO-304). The Role's newest chat turn's own job id -- used to settle a
 * turn the real browser action itself created (answering a bundled
 * question), mirroring `readNewestSourcingRunIdentity`'s identical purpose
 * for a Run request the browser posted.
 */
export async function readNewestSourcingChatTurnJob(
  roleId: string,
): Promise<Readonly<{ jobId: string; turnId: string }>> {
  return withOwnerClient(
    "provena_e2e_sourcing_chat_turn_identity",
    async (owner) => {
      const found = await owner.query<{ jobId: string; turnId: string }>(
        `select job_run_id as "jobId", id as "turnId"
         from app.sourcing_chat_turns
         where role_id = $1::uuid
         order by created_at desc
         limit 1`,
        [roleId],
      );
      const row = found.rows[0];
      if (row === undefined) {
        fail(new Error(`No sourcing chat turn exists yet for Role ${roleId}`));
      }
      return Object.freeze(row);
    },
  );
}

/** PRO-467. What an analysis must leave alone on a chat: its pointers, lock
 * and version count. */
export type SourcingStrategyFootprint = Readonly<{
  currentVersionId: string | null;
  latestApprovedVersionId: string | null;
  lockVersion: string;
  versionCount: number;
}>;

export async function readSourcingStrategyFootprint(
  strategyId: string,
): Promise<SourcingStrategyFootprint> {
  return withOwnerClient(
    "provena_e2e_sourcing_strategy_footprint",
    async (owner) => {
      const found = await owner.query<SourcingStrategyFootprint>(
        `select strategy_row.current_version_id as "currentVersionId",
           strategy_row.latest_approved_version_id as "latestApprovedVersionId",
           strategy_row.lock_version::text as "lockVersion",
           (select count(*)::integer from app.strategy_versions as version_row
             where version_row.strategy_id = strategy_row.id) as "versionCount"
         from app.strategies as strategy_row
         where strategy_row.id = $1::uuid`,
        [strategyId],
      );
      const row = found.rows[0];
      if (row === undefined) {
        fail(new Error(`Strategy ${strategyId} does not exist`));
      }
      return Object.freeze(row);
    },
  );
}

/** PRO-467. The kind, status and stored sentence of every turn of a Role,
 * oldest first. */
export async function readSourcingChatTurnKinds(roleId: string): Promise<
  readonly Readonly<{
    kind: string;
    memberMessage: string;
    resultVersionId: string | null;
    status: string;
  }>[]
> {
  return withOwnerClient(
    "provena_e2e_sourcing_chat_turn_kinds",
    async (owner) => {
      const found = await owner.query<{
        kind: string;
        memberMessage: string;
        resultVersionId: string | null;
        status: string;
      }>(
        `select kind, member_message as "memberMessage",
           result_version_id as "resultVersionId", status
         from app.sourcing_chat_turns
         where role_id = $1::uuid
         order by created_at, id`,
        [roleId],
      );
      return Object.freeze(found.rows.map((row) => Object.freeze(row)));
    },
  );
}

/** PRO-467. Each suggestion of a Role's analyses, oldest first, with where it
 * stands and the version it was applied as. */
export async function readSourcingAnalysisSuggestions(roleId: string): Promise<
  readonly Readonly<{
    appliedVersionNumber: number | null;
    kind: string;
    ordinal: number;
    status: string;
  }>[]
> {
  return withOwnerClient(
    "provena_e2e_sourcing_analysis_suggestions",
    async (owner) => {
      const found = await owner.query<{
        appliedVersionNumber: number | null;
        kind: string;
        ordinal: number;
        status: string;
      }>(
        `select suggestion_row.kind, suggestion_row.ordinal,
           suggestion_row.status,
           version_row.version_number as "appliedVersionNumber"
         from app.sourcing_strategy_analysis_suggestions as suggestion_row
         left join app.strategy_versions as version_row
           on version_row.id = suggestion_row.applied_version_id
         where suggestion_row.role_id = $1::uuid
         order by suggestion_row.created_at, suggestion_row.ordinal`,
        [roleId],
      );
      return Object.freeze(found.rows.map((row) => Object.freeze(row)));
    },
  );
}

/** PRO-467. Every version of a chat's strategy, oldest first: how it was made,
 * why, and the requirement labels it holds. */
export async function readSourcingStrategyVersions(strategyId: string): Promise<
  readonly Readonly<{
    changeReason: string | null;
    createdByMemberId: string | null;
    requirementLabels: readonly string[];
    requirementOrigins: readonly string[];
    source: string;
    versionNumber: number;
  }>[]
> {
  return withOwnerClient(
    "provena_e2e_sourcing_strategy_versions",
    async (owner) => {
      const found = await owner.query<{
        changeReason: string | null;
        createdByMemberId: string | null;
        filters: { requirements?: { label: string; origin: string }[] };
        source: string;
        versionNumber: number;
      }>(
        `select version_number as "versionNumber", source::text as source,
           change_reason as "changeReason",
           created_by_member_id as "createdByMemberId",
           filters_json as filters
         from app.strategy_versions
         where strategy_id = $1::uuid
         order by version_number`,
        [strategyId],
      );
      return Object.freeze(
        found.rows.map((row) =>
          Object.freeze({
            changeReason: row.changeReason,
            createdByMemberId: row.createdByMemberId,
            requirementLabels: (row.filters.requirements ?? []).map(
              (requirement) => requirement.label,
            ),
            requirementOrigins: (row.filters.requirements ?? []).map(
              (requirement) => requirement.origin,
            ),
            source: row.source,
            versionNumber: row.versionNumber,
          }),
        ),
      );
    },
  );
}

/**
 * S1 (PRO-300). Whether a Candidacy exists for this Role and full name --
 * a spec uses this to prove a Hidden row never opens one, the way
 * `persist_sourcing_run_chunk`'s own filtered branch intends.
 */
export async function readCandidacyExistsByFullName(
  roleId: string,
  fullName: string,
): Promise<boolean> {
  return withOwnerClient(
    "provena_e2e_sourcing_checklist_candidacy_lookup",
    async (owner) => {
      const result = await owner.query<{ count: number }>(
        `select count(*)::int as count
         from app.candidacies c
         join app.people p on p.id = c.person_id
         where c.role_id = $1::uuid and p.full_name = $2::text`,
        [roleId, fullName],
      );
      return (result.rows[0]?.count ?? 0) > 0;
    },
  );
}

/**
 * S6 (PRO-305). The eligibility a person's newest result row on the Role's
 * newest run carries -- proves a survivor is staged `awaiting_judgement`
 * before the judge runs and `filtered` (with no Candidacy) once it hides
 * them. `null` when the person has no result row at all.
 */
export async function readSourcingResultEligibilityByFullName(
  roleId: string,
  fullName: string,
): Promise<string | null> {
  return withOwnerClient(
    "provena_e2e_sourcing_result_eligibility_lookup",
    async (owner) => {
      const result = await owner.query<{ eligibility: string }>(
        `select rr.eligibility
         from app.sourcing_run_results rr
         join app.sourcing_runs sr on sr.id = rr.sourcing_run_id
         join app.people p on p.id = rr.person_id
         where sr.role_id = $1::uuid and p.full_name = $2::text
         order by sr.run_number desc
         limit 1`,
        [roleId, fullName],
      );
      return result.rows[0]?.eligibility ?? null;
    },
  );
}

/** F7 (PRO-257): one job-history entry in the normalizer's persisted shape
 * (`packages/application/src/sourcing-run-normalizer.ts`) -- dates are
 * already `PartialCalendarDate`, since this fixture builds `profileJson`
 * directly rather than running a raw provider row through the normalizer. */
export type SourcingRunResultFixtureEmploymentEntry = Readonly<{
  companyId?: number | null;
  /** v4 only: the employer's canonical bare domain, whose favicon the
   * experience list draws. Omitted, the entry carries no such key. */
  employerDomain?: string | null;
  employerName: string;
  endDate?: Readonly<{
    precision: "day" | "month" | "year";
    value: string;
  }> | null;
  startDate?: Readonly<{
    precision: "day" | "month" | "year";
    value: string;
  }> | null;
  title: string;
}>;

export type SourcingRunResultFixtureRow = Readonly<{
  currentCompanyName?: string | null;
  currentTitle?: string | null;
  /** F7. Omitted entirely, this row's job history reads as unknown to the
   * scorer -- exactly F6's original fixture shape. */
  employment?: Readonly<{
    current?: readonly SourcingRunResultFixtureEmploymentEntry[];
    past?: readonly SourcingRunResultFixtureEmploymentEntry[];
  }>;
  firstName?: string | null;
  fullName: string;
  headline?: string | null;
  lastName?: string | null;
  linkedinUrl: string;
  location?: string | null;
  photoUrl?: string | null;
  providerRank: number;
  /** 4 is v3's shape plus `collectionEvidence.employmentTruncated: false`:
   * the evaluator reads a requirement no stint passes as Hidden only when it
   * knows the employment history was not cut short. */
  profileSchemaVersion?: 1 | 2 | 3 | 4;
  schools?: readonly Readonly<{
    degree?: string | null;
    degreeTruncated?: boolean;
    description?: string | null;
    descriptionTruncated?: boolean;
    location?: string | null;
    locationTruncated?: boolean;
    name: string;
    startDate?: Readonly<{ precision: "year"; value: string }> | null;
    endDate?: Readonly<{ precision: "year"; value: string }> | null;
  }>[];
}>;

function fixtureChecksum(row: SourcingRunResultFixtureRow): string {
  return createHash("sha256")
    .update(JSON.stringify(fixtureProfileJson(row)))
    .digest("hex");
}

function fixtureProfileJson(
  row: SourcingRunResultFixtureRow,
): Record<string, unknown> {
  const schemaVersion = row.profileSchemaVersion ?? 2;
  const employmentEntry = (entry: SourcingRunResultFixtureEmploymentEntry) => {
    if (entry.employerDomain !== undefined && schemaVersion !== 4) {
      throw new Error(
        "Only a v4 profile fixture can carry an employer domain.",
      );
    }
    return {
      companyId: entry.companyId ?? null,
      ...(entry.employerDomain === undefined
        ? {}
        : { employerDomain: entry.employerDomain }),
      employerName: entry.employerName,
      endDate: entry.endDate ?? null,
      startDate: entry.startDate ?? null,
      title: entry.title,
    };
  };
  const currentEmployment = (row.employment?.current ?? []).map(
    employmentEntry,
  );
  const pastEmployment = (row.employment?.past ?? []).map(employmentEntry);
  const schools = (row.schools ?? []).map((school) => ({
    ...(schemaVersion >= 3
      ? {
          degree: school.degree ?? null,
          degreeTruncated: school.degreeTruncated ?? false,
          description: school.description ?? null,
          descriptionTruncated: school.descriptionTruncated ?? false,
          location: school.location ?? null,
          locationTruncated: school.locationTruncated ?? false,
        }
      : {}),
    name: school.name,
    startDate: school.startDate ?? null,
    endDate: school.endDate ?? null,
  }));
  const profile = {
    currentCompanyName: row.currentCompanyName ?? null,
    currentEmployment,
    currentTitle: row.currentTitle ?? null,
    fullName: row.fullName,
    headline: row.headline ?? null,
    linkedinUrl: row.linkedinUrl,
    pastEmployment,
    schemaVersion,
    location: row.location ?? null,
    photoUrl: row.photoUrl ?? null,
    schools,
    ...(schemaVersion >= 3
      ? {
          collectionEvidence: {
            currentEmployment: {
              invalidWithinLimitCount: 0,
              omittedByLimitCount: 0,
              receivedCount: currentEmployment.length,
            },
            pastEmployment: {
              invalidWithinLimitCount: 0,
              omittedByLimitCount: 0,
              receivedCount: pastEmployment.length,
            },
            schools: {
              invalidWithinLimitCount: 0,
              omittedByLimitCount: 0,
              receivedCount: schools.length,
            },
            ...(schemaVersion === 4 ? { employmentTruncated: false } : {}),
          },
        }
      : {}),
  };
  if (schemaVersion === 3) sourcingProfileV3Schema.parse(profile);
  if (schemaVersion === 4) sourcingProfileV4Schema.parse(profile);
  return profile;
}

function fixtureNormalizedRow(
  row: SourcingRunResultFixtureRow,
): Record<string, unknown> {
  return {
    contentChecksum: fixtureChecksum(row),
    currentCompanyName: row.currentCompanyName ?? null,
    currentTitle: row.currentTitle ?? null,
    firstName: row.firstName ?? null,
    fullName: row.fullName,
    headline: row.headline ?? null,
    lastName: row.lastName ?? null,
    linkedinUrl: row.linkedinUrl,
    photoUrl: row.photoUrl ?? null,
    profileJson: fixtureProfileJson(row),
    providerPersonId: null,
    providerRank: row.providerRank,
  };
}

/**
 * Browser expectations use the same pure, pinned scorer/evaluator as worker
 * settlement. S1 (PRO-300): a checklist spec of either schema version (PRO-491:
 * a LinkedIn import into an Exa chat scores a v2 spec) is banded through the
 * real `evaluateSourcingChecklist`, exactly as `runSourcingRun` branches in
 * production; a legacy spec keeps the F7 code scorer, with `band` and
 * `checklistEvidence` normalized to `null` so `settleQueuedSourcingRun` can
 * spread either shape onto a chunk row the same way.
 */
export function scoreSourcingFixtureRows(
  specInput: unknown,
  rows: readonly SourcingRunResultFixtureRow[],
  companyFacts?: ReadonlyMap<string, CompanyFactsView>,
) {
  const spec = sourcingSearchSpecSchema.parse(specInput);
  const normalizedRows = rows.map((row) => fixtureNormalizedRow(row));
  const inputRows = normalizedRows.map((row) => ({
    profileJson: row.profileJson as Record<string, unknown>,
    providerRank: row.providerRank as number,
  }));
  const asOfDateUtc = new Date().toISOString().slice(0, 10);

  if (isSourcingChecklistAnySpec(spec)) {
    return evaluateSourcingChecklist(spec, inputRows, {
      asOfDateUtc,
      ...(companyFacts === undefined ? {} : { companyFacts }),
    }).map((evaluated) => ({
      band: evaluated.band,
      checklistEvidence: evaluated.checklistEvidence,
      matchRank: evaluated.matchRank,
      matchScore: evaluated.matchScore,
      providerRank: evaluated.providerRank,
      signalScores: evaluated.signalScores,
    }));
  }
  return scoreSourcingRunRows(spec, inputRows, { asOfDateUtc }).map(
    (score) => ({
      band: null,
      checklistEvidence: null,
      matchRank: score.matchRank,
      matchScore: score.matchScore,
      providerRank: score.providerRank,
      signalScores: score.signalScores,
    }),
  );
}

type SourcingFixturePageClaim = Readonly<{
  claimToken: string | null;
  nextEligibleAt: Date | null;
  outcome: string;
  pageId: string | null;
  stopReason: string | null;
}>;

async function claimSourcingFixturePage(
  worker: Client,
  jobId: string,
  ordinal: number,
): Promise<SourcingFixturePageClaim | undefined> {
  for (let wait = 0; wait <= 5; wait += 1) {
    const claimed = await worker.query<SourcingFixturePageClaim>(
      `select outcome, page_id as "pageId", claim_token as "claimToken",
         stop_reason as "stopReason", next_eligible_at as "nextEligibleAt"
       from private.claim_sourcing_run_page($1::uuid, $2::integer)
       limit 1`,
      [jobId, ordinal],
    );
    const claim = claimed.rows[0];
    if (claim?.outcome !== "waiting") return claim;
    if (
      wait === 5 ||
      !(claim.nextEligibleAt instanceof Date) ||
      !Number.isFinite(claim.nextEligibleAt.getTime())
    ) {
      fail(new Error("Sourcing fixture rate admission remained unavailable."));
    }
    // Match the worker's bounded wait policy without clearing shared rate
    // state. A fresh transaction is required after the database's deadline.
    await worker.query("rollback");
    await worker.query(
      `select pg_catalog.pg_sleep(greatest(0,
         extract(epoch from ($1::timestamptz-pg_catalog.clock_timestamp()))
       ))`,
      [claim.nextEligibleAt.toISOString()],
    );
    await worker.query("begin");
  }
  return fail(
    new Error("Sourcing fixture rate admission remained unavailable."),
  );
}

/**
 * F6. Claim the newest run the real Run button just queued, persist its
 * result rows and complete it through the exact worker-only doors
 * `execute-sourcing-run-v1` would call -- there is no worker in the
 * Playwright lane, so this stands in for it the way `settleSourcingChatTurn`
 * stands in for the sourcing chat worker. S2 (PRO-301): a checklist version
 * always queues `execute-sourcing-scan-v1` instead, so a checklist spec
 * settles through the page claim/dispatch/settle doors and the 6-arg
 * `complete_sourcing_run`, as one page holding every fixture row and
 * stopping `pool_exhausted` -- `claim_sourcing_run` now refuses a paged job
 * outright, exactly as it must for a real in-flight scan.
 */
export async function settleQueuedSourcingRun(
  roleId: string,
  rows: readonly SourcingRunResultFixtureRow[],
  companyFacts?: ReadonlyMap<string, CompanyFactsView>,
): Promise<Readonly<{ netNewCount: number; runId: string }>> {
  return withWorkerClient("provena_e2e_sourcing_run_settle", async (worker) => {
    await worker.query("begin");
    try {
      const { jobId, specJson } = await withOwnerClient(
        "provena_e2e_sourcing_run_lookup",
        (owner) => newestSourcingRunJob(owner, roleId),
      );
      const isChecklist = isSourcingChecklistSpec(
        sourcingSearchSpecSchema.parse(specJson),
      );

      // F7 (PRO-257): the real, pure scorer -- not a fixture approximation --
      // ranks every row against the run's own pinned spec before persisting,
      // exactly as `runSourcingRun` does in production. PRO-302 S3: an
      // `employer_definition` requirement additionally needs its employers'
      // company facts, which the browser lane has no worker to fetch --
      // callers pass them in-memory exactly as `ensureCompanyFacts` would
      // have cached them.
      const normalizedRows = rows.map((row) => fixtureNormalizedRow(row));
      const scores = scoreSourcingFixtureRows(specJson, rows, companyFacts);
      const scoreByProviderRank = new Map(
        scores.map((score) => [score.providerRank, score]),
      );
      const scoredRows = normalizedRows.map((row) => {
        const score = scoreByProviderRank.get(row.providerRank as number);
        if (score === undefined) {
          fail(new Error("Sourcing run fixture scorer dropped a row."));
        }
        return {
          ...row,
          band: score.band,
          checklistEvidence: score.checklistEvidence,
          matchRank: score.matchRank,
          matchScore: score.matchScore,
          providerRank: row.providerRank as number,
          signalScores: score.signalScores,
        };
      });
      let claimToken: string;
      let pageId: string | null = null;
      if (isChecklist) {
        const claim = await claimSourcingFixturePage(worker, jobId, 1);
        if (
          claim === undefined ||
          claim.outcome !== "page" ||
          claim.pageId === null ||
          claim.claimToken === null
        ) {
          fail(
            new Error(`Could not claim sourcing scan page for job ${jobId}`),
          );
        }
        claimToken = claim.claimToken;
        pageId = claim.pageId;
        const dispatched = await worker.query<{ outcome: string }>(
          `select outcome
           from private.mark_sourcing_run_page_dispatched($1::uuid, $2::uuid, $3::uuid)`,
          [jobId, claimToken, pageId],
        );
        if (dispatched.rows[0]?.outcome !== "dispatched") {
          fail(
            new Error(
              `Sourcing scan page dispatch refused: ${dispatched.rows[0]?.outcome}`,
            ),
          );
        }
      } else {
        const claimed = await worker.query<{
          claimToken: string;
          outcome: string;
        }>(
          `select outcome, claim_token as "claimToken"
           from private.claim_sourcing_run($1::uuid)
           limit 1`,
          [jobId],
        );
        const claim = claimed.rows[0];
        if (claim === undefined || claim.outcome !== "claimed") {
          fail(new Error(`Could not claim sourcing run job ${jobId}`));
        }
        claimToken = claim.claimToken;
      }

      for (let index = 0; index < scoredRows.length; index += 100) {
        const batch = scoredRows.slice(index, index + 100);
        const persisted = await worker.query<{ outcome: string }>(
          `select outcome
           from private.persist_sourcing_run_chunk(
             $1::uuid, $2::uuid, $3::jsonb
           )`,
          [jobId, claimToken, JSON.stringify(batch)],
        );
        if (persisted.rows[0]?.outcome !== "persisted") {
          fail(
            new Error(
              `Sourcing run chunk refused: ${persisted.rows[0]?.outcome}`,
            ),
          );
        }
      }

      if (isChecklist) {
        const spec = sourcingSearchSpecSchema.parse(specJson);
        const requirementIds = isSourcingChecklistSpec(spec)
          ? spec.requirements.map((requirement) => requirement.id)
          : [];
        const requirementPassCounts = requirementPassCountsForPage(
          requirementIds,
          scoredRows.map((row) => ({
            checklistEvidence: row.checklistEvidence ?? {
              requirements: [],
            },
          })),
        );
        const settled = await worker.query<{ outcome: string }>(
          `select outcome
           from private.settle_sourcing_run_page(
             $1::uuid, $2::uuid, $3::uuid, 'persisted', $4::integer,
             null::bigint, null::text, 'provider_exhausted', $4::integer,
             null::text, $5::jsonb
           )`,
          [
            jobId,
            claimToken,
            pageId,
            rows.length,
            JSON.stringify(requirementPassCounts),
          ],
        );
        if (settled.rows[0]?.outcome !== "persisted") {
          fail(
            new Error(
              `Sourcing scan page settlement refused: ${settled.rows[0]?.outcome}`,
            ),
          );
        }
      }

      const completed = isChecklist
        ? await worker.query<{
            netNewCount: number | null;
            outcome: string;
            runId: string | null;
          }>(
            `select outcome, net_new_count as "netNewCount", run_id as "runId"
             from private.complete_sourcing_run(
               $1::uuid, $2::uuid, $3::integer, 0, null::bigint, 'pool_exhausted'
             )`,
            [jobId, claimToken, rows.length],
          )
        : await worker.query<{
            netNewCount: number | null;
            outcome: string;
            runId: string | null;
          }>(
            `select outcome, net_new_count as "netNewCount", run_id as "runId"
             from private.complete_sourcing_run(
               $1::uuid, $2::uuid, $3::integer, $4::integer, null::bigint
             )`,
            [jobId, claimToken, rows.length, 0],
          );
      const result = completed.rows[0];
      if (
        result === undefined ||
        // F13 (PRO-263): a pinned version with a judgement ranking criterion
        // moves to "evaluating" instead of completing outright -- this
        // helper stops there; `settleSourcingRunEvaluation` finishes it.
        (result.outcome !== "completed" && result.outcome !== "evaluating") ||
        result.runId === null ||
        result.netNewCount === null
      ) {
        fail(new Error(`Sourcing run completion refused: ${result?.outcome}`));
      }
      await worker.query("commit");
      return {
        netNewCount: result.netNewCount,
        runId: result.runId,
        status: result.outcome as "completed" | "evaluating",
      };
    } catch (error) {
      await worker.query("rollback").catch(() => undefined);
      fail(error);
    }
  });
}

/**
 * S2 (PRO-301). Claims and settles exactly one checklist scan page holding
 * `rows`, without completing the run -- proves the action footer's in-progress
 * scan status against real settled counts. The real, pure scorer -- not a
 * fixture approximation -- computes each row's band before persisting, and
 * `requirementPassCountsForPage` derives the same requirement-pass evidence
 * `runSourcingScanPage` would. Returns `"stop"` when the claim itself
 * decided to stop before ever dispatching this ordinal (an earlier page
 * already met the requested match count or exhausted the pool).
 */
export async function settleSourcingScanPage(
  roleId: string,
  ordinal: number,
  rows: readonly SourcingRunResultFixtureRow[],
  creditsUsedMilli: number | null = null,
  // S5a (PRO-303): the opaque provider cursor token itself -- distinct from
  // `cursor_state` below, which only ever says whether one exists.
  // `findMore.available` requires both a non-null cursor and a
  // `more_available` state, so a Find N more test must pass a synthetic
  // token here; every earlier caller only ever exercised `provider_exhausted`
  // pool endings, where the token was never read, so this default keeps them
  // unchanged.
  cursorOut: string | null = null,
): Promise<Readonly<{ outcome: "page" | "stop"; stopReason: string | null }>> {
  return withWorkerClient(
    "provena_e2e_sourcing_scan_page_settle",
    async (worker) => {
      await worker.query("begin");
      try {
        const { jobId, specJson } = await withOwnerClient(
          "provena_e2e_sourcing_scan_page_lookup",
          (owner) => newestSourcingRunJob(owner, roleId),
        );
        const claim = await claimSourcingFixturePage(worker, jobId, ordinal);
        if (claim === undefined) {
          fail(
            new Error(`Could not claim sourcing scan page ${String(ordinal)}`),
          );
        }
        if (claim.outcome === "stop") {
          await worker.query("commit");
          return Object.freeze({
            outcome: "stop" as const,
            stopReason: claim.stopReason,
          });
        }
        if (
          claim.outcome !== "page" ||
          claim.pageId === null ||
          claim.claimToken === null
        ) {
          fail(
            new Error(
              `Unexpected sourcing scan page claim outcome: ${claim.outcome}`,
            ),
          );
        }
        const claimToken = claim.claimToken;
        const pageId = claim.pageId;
        const dispatched = await worker.query<{ outcome: string }>(
          `select outcome
           from private.mark_sourcing_run_page_dispatched($1::uuid, $2::uuid, $3::uuid)`,
          [jobId, claimToken, pageId],
        );
        if (dispatched.rows[0]?.outcome !== "dispatched") {
          fail(
            new Error(
              `Sourcing scan page dispatch refused: ${dispatched.rows[0]?.outcome}`,
            ),
          );
        }

        const normalizedRows = rows.map((row) => fixtureNormalizedRow(row));
        const scores = scoreSourcingFixtureRows(specJson, rows);
        const scoreByProviderRank = new Map(
          scores.map((score) => [score.providerRank, score]),
        );
        const scoredRows = normalizedRows.map((row) => {
          const score = scoreByProviderRank.get(row.providerRank as number);
          if (score === undefined) {
            fail(new Error("Sourcing scan page fixture scorer dropped a row."));
          }
          return {
            ...row,
            band: score.band,
            checklistEvidence: score.checklistEvidence,
            matchRank: score.matchRank,
            matchScore: score.matchScore,
            signalScores: score.signalScores,
          };
        });

        for (let index = 0; index < scoredRows.length; index += 100) {
          const batch = scoredRows.slice(index, index + 100);
          const persisted = await worker.query<{ outcome: string }>(
            `select outcome
             from private.persist_sourcing_run_chunk($1::uuid, $2::uuid, $3::jsonb)`,
            [jobId, claimToken, JSON.stringify(batch)],
          );
          if (persisted.rows[0]?.outcome !== "persisted") {
            fail(
              new Error(
                `Sourcing scan page chunk refused: ${persisted.rows[0]?.outcome}`,
              ),
            );
          }
        }

        const parsedSpec = sourcingSearchSpecSchema.parse(specJson);
        const requirementIds = isSourcingChecklistSpec(parsedSpec)
          ? parsedSpec.requirements.map((requirement) => requirement.id)
          : [];
        const requirementPassCounts = requirementPassCountsForPage(
          requirementIds,
          scoredRows.map((row) => ({
            checklistEvidence: row.checklistEvidence ?? { requirements: [] },
          })),
        );
        const cursorState =
          rows.length < 100 ? "provider_exhausted" : "more_available";
        // Pool total left null (unknown): this fixture proves the "no pool
        // count" branch of the action footer's progress copy, since the
        // provider does not always report one either.
        const settled = await worker.query<{ outcome: string }>(
          `select outcome
           from private.settle_sourcing_run_page(
             $1::uuid, $2::uuid, $3::uuid, 'persisted', $4::integer,
             $5::bigint, $6::text, $7::text, null::integer, null::text,
             $8::jsonb
           )`,
          [
            jobId,
            claimToken,
            pageId,
            rows.length,
            creditsUsedMilli,
            cursorOut,
            cursorState,
            JSON.stringify(requirementPassCounts),
          ],
        );
        if (settled.rows[0]?.outcome !== "persisted") {
          fail(
            new Error(
              `Sourcing scan page settlement refused: ${settled.rows[0]?.outcome}`,
            ),
          );
        }
        await worker.query("commit");
        return Object.freeze({ outcome: "page" as const, stopReason: null });
      } catch (error) {
        await worker.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * S2 (PRO-301). Claims the next page ordinal -- letting the real SQL decide
 * why the scan stops, exactly as `runSourcingScanPage` does -- and completes
 * the run with that computed reason.
 */
export async function finishSourcingScanRun(
  roleId: string,
  nextOrdinal: number,
): Promise<Readonly<{ runId: string; stopReason: string }>> {
  return withWorkerClient(
    "provena_e2e_sourcing_scan_finish",
    async (worker) => {
      await worker.query("begin");
      try {
        const { jobId } = await withOwnerClient(
          "provena_e2e_sourcing_scan_finish_lookup",
          (owner) => newestSourcingRunJob(owner, roleId),
        );
        const claimed = await worker.query<{
          claimToken: string | null;
          outcome: string;
          stopReason: string | null;
        }>(
          `select outcome, claim_token as "claimToken", stop_reason as "stopReason"
           from private.claim_sourcing_run_page($1::uuid, $2::integer)
           limit 1`,
          [jobId, nextOrdinal],
        );
        const claim = claimed.rows[0];
        if (
          claim === undefined ||
          claim.outcome !== "stop" ||
          claim.claimToken === null ||
          claim.stopReason === null
        ) {
          fail(
            new Error(
              `Expected the scan to stop at ordinal ${String(nextOrdinal)}, got ${claim?.outcome}`,
            ),
          );
        }
        const completed = await worker.query<{
          outcome: string;
          runId: string | null;
        }>(
          `select outcome, run_id as "runId"
           from private.complete_sourcing_run(
             $1::uuid, $2::uuid, 0, 0, null::bigint, $3::text
           )`,
          [jobId, claim.claimToken, claim.stopReason],
        );
        const result = completed.rows[0];
        if (result?.outcome !== "completed" || result.runId === null) {
          fail(
            new Error(`Sourcing scan completion refused: ${result?.outcome}`),
          );
        }
        await worker.query("commit");
        return Object.freeze({
          runId: result.runId,
          stopReason: claim.stopReason,
        });
      } catch (error) {
        await worker.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * S5a (PRO-303). Claims the Role's newest pending rescore job, evaluates
 * every batch of its parent run's carried rows against the pinned spec
 * through the real `evaluateSourcingChecklist` -- exactly what
 * `runSourcingChecklistRescoreBatch` (the real application use case) does --
 * and completes it through the same worker-only claim/load/persist/complete
 * doors `rescore-sourcing-run-v1` would call. There is no worker in the
 * Playwright lane, so this stands in for it the way `settleSourcingScanPage`
 * stands in for `execute-sourcing-scan-v1`. Zero provider or company-facts
 * calls are made, matching the real worker's own zero-cost guarantee.
 */
/**
 * Settles the newest rescore through the real worker-only doors. A rescore of a
 * judgement-bearing version stages its survivors for the AI pass, so the
 * database answers `evaluating` instead of `completed`; both are a settled
 * rescore, and the caller settles the evaluation next. `companyFacts` stands
 * in for the cache the real rescore reads through
 * `CompanyFactsStorePort.loadCompanyFacts`; the fixture still makes no
 * provider or company-facts call.
 */
export async function settleSourcingRescore(
  roleId: string,
  companyFacts?: ReadonlyMap<string, CompanyFactsView>,
): Promise<
  Readonly<{
    hiddenCount: number;
    matchCount: number;
    nearMissCount: number;
    notRecheckedCount: number;
    outcome: "completed" | "evaluating";
    runId: string;
  }>
> {
  return withWorkerClient(
    "provena_e2e_sourcing_rescore_settle",
    async (worker) => {
      await worker.query("begin");
      try {
        const { jobId } = await withOwnerClient(
          "provena_e2e_sourcing_rescore_lookup",
          (owner) => newestSourcingRunJob(owner, roleId),
        );
        const claimed = await worker.query<{
          batchCount: number | null;
          claimToken: string | null;
          outcome: string;
          poolAsOfDate: string | null;
          specJson: unknown;
        }>(
          `select outcome, claim_token as "claimToken", batch_count as "batchCount",
           spec_json as "specJson", pool_as_of_date::text as "poolAsOfDate"
         from private.claim_sourcing_rescore($1::uuid)
         limit 1`,
          [jobId],
        );
        const claim = claimed.rows[0];
        if (
          claim === undefined ||
          claim.outcome !== "claimed" ||
          claim.claimToken === null ||
          claim.batchCount === null
        ) {
          fail(new Error(`Sourcing rescore claim refused: ${claim?.outcome}`));
        }
        const claimToken = claim.claimToken;
        const spec = sourcingSearchSpecSchema.parse(claim.specJson);
        if (!isSourcingChecklistSpec(spec)) {
          fail(new Error("A rescore's pinned spec must be a checklist spec."));
        }
        const asOfDateUtc =
          claim.poolAsOfDate ?? new Date().toISOString().slice(0, 10);

        for (
          let batchIndex = 0;
          batchIndex < claim.batchCount;
          batchIndex += 1
        ) {
          const loaded = await worker.query<{
            personId: string;
            profileJson: unknown;
            providerRank: number | null;
            redacted: boolean;
            resultId: string;
          }>(
            `select sourcing_run_result_id as "resultId", person_id as "personId",
             provider_rank as "providerRank", profile_json as "profileJson", redacted
           from private.load_sourcing_rescore_batch($1::uuid, $2::uuid, $3::integer)`,
            [jobId, claimToken, batchIndex],
          );
          const toEvaluate = loaded.rows.filter((row) => !row.redacted);
          const redactedRows = loaded.rows.filter((row) => row.redacted);
          const evaluated =
            toEvaluate.length === 0
              ? []
              : evaluateSourcingChecklist(
                  spec,
                  toEvaluate.map((row) => ({
                    profileJson: row.profileJson as Record<string, unknown>,
                    providerRank: row.providerRank ?? 0,
                  })),
                  {
                    asOfDateUtc,
                    ...(companyFacts === undefined ? {} : { companyFacts }),
                  },
                );
          const evaluatedChunkRows = toEvaluate.map((row, index) => {
            const score = evaluated[index];
            if (score === undefined) {
              fail(
                new Error("Sourcing rescore fixture evaluator dropped a row."),
              );
            }
            return {
              band: score.band,
              checklistEvidence: score.checklistEvidence,
              matchScore: score.matchScore,
              signalScores: score.signalScores,
              sourcingRunResultId: row.resultId,
            };
          });
          const redactedChunkRows = redactedRows.map((row) => ({
            band: null,
            checklistEvidence: null,
            matchScore: null,
            signalScores: null,
            sourcingRunResultId: row.resultId,
          }));
          const requirementPassCounts = requirementPassCountsForPage(
            spec.requirements.map((requirement) => requirement.id),
            evaluated,
          );
          const persisted = await worker.query<{ outcome: string }>(
            `select outcome
           from private.persist_sourcing_rescore_chunk(
             $1::uuid, $2::uuid, $3::integer, $4::jsonb, $5::jsonb
           )`,
            [
              jobId,
              claimToken,
              batchIndex,
              JSON.stringify([...evaluatedChunkRows, ...redactedChunkRows]),
              JSON.stringify(requirementPassCounts),
            ],
          );
          if (persisted.rows[0]?.outcome !== "persisted") {
            fail(
              new Error(
                `Sourcing rescore chunk refused: ${persisted.rows[0]?.outcome}`,
              ),
            );
          }
        }

        const completed = await worker.query<{
          hiddenCount: number | null;
          matchCount: number | null;
          nearMissCount: number | null;
          notRecheckedCount: number | null;
          outcome: string;
          runId: string | null;
        }>(
          `select outcome, run_id as "runId", match_count as "matchCount",
           near_miss_count as "nearMissCount", hidden_count as "hiddenCount",
           not_rechecked_count as "notRecheckedCount"
         from private.complete_sourcing_rescore($1::uuid, $2::uuid)`,
          [jobId, claimToken],
        );
        const result = completed.rows[0];
        if (
          (result?.outcome !== "completed" &&
            result?.outcome !== "evaluating") ||
          result.runId === null ||
          result.matchCount === null ||
          result.nearMissCount === null ||
          result.hiddenCount === null ||
          result.notRecheckedCount === null
        ) {
          fail(
            new Error(
              `Sourcing rescore completion refused: ${result?.outcome}`,
            ),
          );
        }
        await worker.query("commit");
        return Object.freeze({
          hiddenCount: result.hiddenCount,
          matchCount: result.matchCount,
          nearMissCount: result.nearMissCount,
          notRecheckedCount: result.notRecheckedCount,
          outcome: result.outcome,
          runId: result.runId,
        });
      } catch (error) {
        await worker.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/** Settle the exact pending evaluation job through the real provider-free worker. */
export async function settleSourcingRunEvaluation(
  roleId: string,
  options: SourcingEvaluationOptions = {},
): Promise<Readonly<{ runId: string }>> {
  const { jobId, runId } = await withOwnerClient(
    "provena_e2e_sourcing_run_evaluation_lookup",
    async (owner) => {
      const found = await owner.query<{ jobId: string; runId: string }>(
        `select job_row.id as "jobId", run_row.id as "runId"
         from app.sourcing_runs as run_row
         join app.job_runs as job_row
           on job_row.job_type = 'evaluate-sourcing-run-v1'
          and job_row.subject_id = run_row.id
         where run_row.role_id = $1::uuid
           and run_row.status = 'evaluating'
         order by run_row.run_number desc,
           job_row.attempt_number desc,
           job_row.created_at desc,
           job_row.id desc
         limit 1`,
        [roleId],
      );
      const row = found.rows[0];
      if (row === undefined) fail(new Error("Exact evaluation job missing"));
      return row;
    },
  );
  await runSourcingScoringRepairBridge(roleId, runId, jobId, options);
  return { runId };
}

/**
 * F6. Fail the newest run the real Run button just queued, through
 * `private.fail_sourcing_run`, so the card's named failure states are
 * exercised against a real settlement rather than an assumption.
 */
export async function failQueuedSourcingRun(
  roleId: string,
  errorCode: string,
): Promise<void> {
  return withWorkerClient("provena_e2e_sourcing_run_fail", async (worker) => {
    await worker.query("begin");
    try {
      const { jobId } = await withOwnerClient(
        "provena_e2e_sourcing_run_lookup",
        (owner) => newestSourcingRunJob(owner, roleId),
      );
      const claimed = await worker.query<{
        claimToken: string;
        outcome: string;
      }>(
        `select outcome, claim_token as "claimToken"
         from private.claim_sourcing_run($1::uuid)
         limit 1`,
        [jobId],
      );
      const claim = claimed.rows[0];
      if (claim === undefined || claim.outcome !== "claimed") {
        fail(new Error(`Could not claim sourcing run job ${jobId}`));
      }
      const failed = await worker.query<{ outcome: string }>(
        `select outcome
         from private.fail_sourcing_run(
           $1::uuid, $2::uuid, $3::text, null::bigint
         )`,
        [jobId, claim.claimToken, errorCode],
      );
      if (failed.rows[0]?.outcome !== "failed") {
        fail(
          new Error(`Sourcing run failure refused: ${failed.rows[0]?.outcome}`),
        );
      }
      await worker.query("commit");
    } catch (error) {
      await worker.query("rollback").catch(() => undefined);
      fail(error);
    }
  });
}

export type SeededSourcingChatTurn = Readonly<{
  aiRunId: string;
  jobId: string;
  turnId: string;
}>;

/**
 * PRO-253 (F3). A pending chat turn, written directly the way
 * `private.request_sourcing_chat_turn` would have -- the production
 * Playwright lane runs only `next start`, with no worker to answer it, so
 * this and `settleSourcingChatTurn` stand in for the outbox dispatch and the
 * worker's claim and completion.
 */
export async function seedSourcingChatTurn(
  roleId: string,
  companyId: string,
  memberId: string,
  message: string,
  threadId?: string,
): Promise<SeededSourcingChatTurn> {
  return withOwnerClient(
    "provena_e2e_sourcing_chat_turn_seed",
    async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        const brain = await owner.query<{ versionId: string | null }>(
          `select current_version_id as "versionId"
         from app.role_brains where role_id = $1::uuid`,
          [roleId],
        );
        const roleBrainVersionId = brain.rows[0]?.versionId;
        if (roleBrainVersionId === undefined || roleBrainVersionId === null) {
          fail(
            new Error("Role Brain must be approved before seeding a chat turn"),
          );
        }

        // A turn belongs to a thread, and a thread exists before its first
        // turn: seed a blank one when the Role has none.
        let thread = await firstOpenThread(owner, roleId, threadId);
        if (thread === undefined) {
          const openedThreadId = randomUUID();
          await owner.query(
            `insert into app.strategies (id, role_id) values ($1::uuid, $2::uuid)`,
            [openedThreadId, roleId],
          );
          thread = { currentVersionId: null, id: openedThreadId };
        }
        const strategyId = thread.id;
        const baseVersionId = thread.currentVersionId;

        const prompt = await owner.query<{
          id: string;
          model: string;
          provider: string;
        }>(
          `select id, provider, model_default as model
         from app.ai_prompt_versions
         where capability = 'sourcing_chat_turn'
           and activated_at is not null and retired_at is null`,
        );
        const promptRow = prompt.rows[0];
        if (promptRow === undefined) {
          fail(new Error("The sourcing chat turn prompt is not seeded"));
        }

        const turnId = randomUUID();
        const jobId = randomUUID();
        const aiRunId = randomUUID();
        const correlationId = randomUUID();
        const idempotencyKey = randomUUID();

        await owner.query(
          `insert into app.ai_runs (
           id, capability, prompt_version_id, provider, model, status,
           idempotency_key, input_manifest_json
         ) values (
           $1::uuid, 'sourcing_chat_turn', $2::uuid, $3::text, $4::text,
           'pending', $5::text, '{}'::jsonb
         )`,
          [
            aiRunId,
            promptRow.id,
            promptRow.provider,
            promptRow.model,
            idempotencyKey,
          ],
        );
        await owner.query(
          `insert into app.job_runs (
           id, job_type, workload_lane, subject_type, subject_id, status,
           attempt_number, idempotency_key, input_json, correlation_id
         ) values (
           $1::uuid, 'respond-sourcing-chat-v1', 'interactive',
           'sourcing_chat_turn', $2::uuid, 'pending', 1, $3::text,
           '{}'::jsonb, $4::uuid
         )`,
          [jobId, turnId, idempotencyKey, correlationId],
        );
        await owner.query(
          `insert into app.sourcing_chat_turns (
           id, role_id, company_id, strategy_id, member_message, status,
           progress_label, base_version_id, ai_run_id, job_run_id,
           role_brain_version_id, correlation_id, created_by_member_id
         ) values (
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text, 'pending',
           'queued', $6::uuid, $7::uuid, $8::uuid, $9::uuid, $10::uuid, $11::uuid
         )`,
          [
            turnId,
            roleId,
            companyId,
            strategyId,
            message,
            baseVersionId,
            aiRunId,
            jobId,
            roleBrainVersionId,
            correlationId,
            memberId,
          ],
        );
        await owner.query("commit");
        return Object.freeze({ aiRunId, jobId, turnId });
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * Settle a seeded turn through the real worker-only claim and completion
 * doors, as `provena_worker` -- proving the reply and new chips reach the
 * tab through the poller without a reload, using the exact production
 * commands rather than a shortcut write.
 */
export async function settleSourcingChatTurn(
  jobId: string,
  spec: unknown,
  filtersDisplayText: string | null,
  criteriaDisplayText: string | null,
  agentReply: string,
  assumptions: readonly string[] = [],
  preview: unknown = null,
  webSources: unknown = [],
  // S4 (PRO-304). `questions` requires a null `spec` (a bundled clarifying
  // question); `estimate` requires a non-null `spec` (an `estimate_checklist`
  // sample kept beside the saved version) -- mirroring
  // `private.complete_sourcing_chat_turn`'s own 16-arg door, which this now
  // calls directly rather than its 14-arg rolling-compatibility wrapper.
  questions: unknown = null,
  estimate: unknown = null,
): Promise<void> {
  return withWorkerClient(
    "provena_e2e_sourcing_chat_turn_settle",
    async (worker) => {
      await worker.query("begin");
      try {
        const claimed = await worker.query<{
          aiRunId: string;
          claimToken: string;
          outcome: string;
        }>(
          `select outcome, ai_run_id as "aiRunId", claim_token as "claimToken"
         from private.claim_sourcing_chat_turn($1::uuid)
         limit 1`,
          [jobId],
        );
        const claim = claimed.rows[0];
        if (claim === undefined || claim.outcome !== "claimed") {
          fail(new Error(`Could not claim sourcing chat turn job ${jobId}`));
        }
        const completed = await worker.query<{ outcome: string }>(
          `select outcome from private.complete_sourcing_chat_turn(
           $1::uuid, $2::uuid, $3::uuid, $4::jsonb, $5::text, $6::text,
           $7::text, $8::jsonb, '{}'::jsonb, 0, 0, 0, $9::jsonb, $10::jsonb,
           $11::jsonb, $12::jsonb
         )`,
          [
            jobId,
            claim.aiRunId,
            claim.claimToken,
            spec === null ? null : JSON.stringify(spec),
            agentReply,
            filtersDisplayText,
            criteriaDisplayText,
            JSON.stringify(assumptions),
            preview === null ? null : JSON.stringify(preview),
            JSON.stringify(webSources),
            questions === null ? null : JSON.stringify(questions),
            estimate === null ? null : JSON.stringify(estimate),
          ],
        );
        if (
          completed.rows[0] === undefined ||
          !["completed", "unchanged"].includes(completed.rows[0].outcome)
        ) {
          fail(
            new Error(
              `Sourcing chat turn completion refused: ${completed.rows[0]?.outcome}`,
            ),
          );
        }
        await worker.query("commit");
      } catch (error) {
        await worker.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * Fail a seeded turn through the real worker-only claim and fail doors, as
 * `provena_worker`, so the Sourcing tab's six named failure bubbles are
 * proven against production error codes rather than a shortcut write.
 */
export async function failSourcingChatTurn(
  jobId: string,
  errorCode: string,
): Promise<void> {
  return withWorkerClient(
    "provena_e2e_sourcing_chat_turn_fail",
    async (worker) => {
      await worker.query("begin");
      try {
        const claimed = await worker.query<{
          aiRunId: string;
          claimToken: string;
          outcome: string;
        }>(
          `select outcome, ai_run_id as "aiRunId", claim_token as "claimToken"
         from private.claim_sourcing_chat_turn($1::uuid) limit 1`,
          [jobId],
        );
        const claim = claimed.rows[0];
        if (claim === undefined || claim.outcome !== "claimed") {
          fail(new Error(`Could not claim sourcing chat turn job ${jobId}`));
        }
        await worker.query(
          `select outcome from private.fail_sourcing_chat_turn(
           $1::uuid, $2::uuid, $3::uuid, $4::text, false
         )`,
          [jobId, claim.aiRunId, claim.claimToken, errorCode],
        );
        await worker.query("commit");
      } catch (error) {
        await worker.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * PRO-467. Settle an analysis turn through the real worker-only claim and
 * completion doors, as `provena_worker`: the 17-argument door carries the
 * analysis payload, saves no spec and stores the summary as the turn's reply,
 * exactly as the worker completes one. Pass the `claim` of a turn the caller
 * already moved to a progress label to complete it under that claim instead of
 * claiming it again.
 */
export async function settleSourcingAnalysisTurn(
  jobId: string,
  analysis: Readonly<{ summary: string }>,
  claim: SourcingChatTurnLookingUpClaim | null = null,
): Promise<void> {
  return withWorkerClient(
    "provena_e2e_sourcing_analysis_turn_settle",
    async (worker) => {
      await worker.query("begin");
      try {
        let held = claim;
        if (held === null) {
          const claimed = await worker.query<{
            aiRunId: string;
            claimToken: string;
            outcome: string;
          }>(
            `select outcome, ai_run_id as "aiRunId", claim_token as "claimToken"
             from private.claim_sourcing_chat_turn($1::uuid)
             limit 1`,
            [jobId],
          );
          const row = claimed.rows[0];
          if (row === undefined || row.outcome !== "claimed") {
            fail(new Error(`Could not claim sourcing analysis job ${jobId}`));
          }
          held = Object.freeze({
            aiRunId: row.aiRunId,
            claimToken: row.claimToken,
          });
        }
        const completed = await worker.query<{ outcome: string }>(
          `select outcome from private.complete_sourcing_chat_turn(
             $1::uuid, $2::uuid, $3::uuid, null::jsonb, $4::text, null::text,
             null::text, '[]'::jsonb, '{}'::jsonb, 0, 0, 0, null::jsonb,
             '[]'::jsonb, null::jsonb, null::jsonb, $5::jsonb
           )`,
          [
            jobId,
            held.aiRunId,
            held.claimToken,
            analysis.summary,
            JSON.stringify(analysis),
          ],
        );
        // An analysis saves no version, which the door reports as unchanged.
        if (
          completed.rows[0] === undefined ||
          !["completed", "unchanged"].includes(completed.rows[0].outcome)
        ) {
          fail(
            new Error(
              `Sourcing analysis completion refused: ${completed.rows[0]?.outcome}`,
            ),
          );
        }
        await worker.query("commit");
      } catch (error) {
        await worker.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * Dead-letter a seeded turn through the real worker-only door, as
 * `provena_worker`. Unlike every other named failure, `workflow_retries_exhausted`
 * is never a `fail_sourcing_chat_turn` argument -- it is the code that door's
 * own check constraint refuses -- so this exercises the same path
 * `respond-sourcing-chat-v1`'s `onFailure` handler takes on an exhausted job.
 */
export async function deadLetterSourcingChatTurn(jobId: string): Promise<void> {
  return withWorkerClient(
    "provena_e2e_sourcing_chat_turn_dead_letter",
    async (worker) => {
      await worker.query("begin");
      try {
        const settled = await worker.query<{ outcome: string }>(
          `select outcome from private.dead_letter_sourcing_chat_turn($1::uuid)`,
          [jobId],
        );
        if (settled.rows[0]?.outcome !== "dead_lettered") {
          fail(
            new Error(
              `Could not dead-letter sourcing chat turn job ${jobId}: ${settled.rows[0]?.outcome}`,
            ),
          );
        }
        await worker.query("commit");
      } catch (error) {
        await worker.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

export type SourcingChatTurnLookingUpClaim = Readonly<{
  aiRunId: string;
  claimToken: string;
}>;

/**
 * F8 (PRO-258). Claim a seeded turn and record it as `looking_up` with a
 * bounded detail through the real worker-only doors, then leave it
 * processing (no completion) so the tab's thinking bubble renders the
 * label a live tool-loop round would show while resolving a name. Returns
 * the live claim so the caller can settle the same turn afterward through
 * completeClaimedSourcingChatTurn -- a fresh private.claim_sourcing_chat_turn
 * call on an already-claimed, still-leased job answers `busy`, not
 * `claimed`, so this claim cannot be reclaimed by a second door.
 */
export async function markSourcingChatTurnLookingUp(
  jobId: string,
  progressDetail: string,
): Promise<SourcingChatTurnLookingUpClaim> {
  return withWorkerClient(
    "provena_e2e_sourcing_chat_turn_looking_up",
    async (worker) => {
      await worker.query("begin");
      try {
        const claimed = await worker.query<{
          aiRunId: string;
          claimToken: string;
          outcome: string;
        }>(
          `select outcome, ai_run_id as "aiRunId", claim_token as "claimToken"
         from private.claim_sourcing_chat_turn($1::uuid)
         limit 1`,
          [jobId],
        );
        const claim = claimed.rows[0];
        if (claim === undefined || claim.outcome !== "claimed") {
          fail(new Error(`Could not claim sourcing chat turn job ${jobId}`));
        }
        const progress = await worker.query<{ outcome: string }>(
          `select outcome from private.record_sourcing_chat_turn_progress(
           $1::uuid, $2::uuid, 'looking_up'::text, $3::text, 1::int4, 0::int4
         )`,
          [jobId, claim.claimToken, progressDetail],
        );
        if (progress.rows[0]?.outcome !== "recorded") {
          fail(
            new Error(
              `Could not record looking_up progress for job ${jobId}: ${progress.rows[0]?.outcome}`,
            ),
          );
        }
        await worker.query("commit");
        return Object.freeze({
          aiRunId: claim.aiRunId,
          claimToken: claim.claimToken,
        });
      } catch (error) {
        await worker.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * PRO-486. Claims a seeded turn and records `label` as its progress, with no
 * detail, through the real worker-only doors, then leaves it processing. For
 * the labels of the Exa chat (`reading_context`, `looking_up_companies`,
 * `searching_web`, `drafting_proposal`, `answering`). Returns the live claim so
 * the caller can settle the same turn with completeClaimedSourcingChatTurn.
 */
export async function markSourcingChatTurnProgress(
  jobId: string,
  label: string,
): Promise<SourcingChatTurnLookingUpClaim> {
  return withWorkerClient(
    "provena_e2e_sourcing_chat_turn_progress",
    async (worker) => {
      await worker.query("begin");
      try {
        const claimed = await worker.query<{
          aiRunId: string;
          claimToken: string;
          outcome: string;
        }>(
          `select outcome, ai_run_id as "aiRunId", claim_token as "claimToken"
         from private.claim_sourcing_chat_turn($1::uuid)
         limit 1`,
          [jobId],
        );
        const claim = claimed.rows[0];
        if (claim === undefined || claim.outcome !== "claimed") {
          fail(new Error(`Could not claim sourcing chat turn job ${jobId}`));
        }
        const progress = await worker.query<{ outcome: string }>(
          `select outcome from private.record_sourcing_chat_turn_progress(
           $1::uuid, $2::uuid, $3::text, null::text, 1::int4, 0::int4
         )`,
          [jobId, claim.claimToken, label],
        );
        if (progress.rows[0]?.outcome !== "recorded") {
          fail(
            new Error(
              `Could not record ${label} progress for job ${jobId}: ${progress.rows[0]?.outcome}`,
            ),
          );
        }
        await worker.query("commit");
        return Object.freeze({
          aiRunId: claim.aiRunId,
          claimToken: claim.claimToken,
        });
      } catch (error) {
        await worker.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * F9 (PRO-259). Claim a seeded turn and record it as `previewing_people`
 * through the real worker-only doors, then leave it processing (no
 * completion) so the tab's thinking bubble renders the label a live
 * `preview_people` tool round would show. Returns the live claim so the
 * caller can settle the same turn afterward through
 * completeClaimedSourcingChatTurn, following markSourcingChatTurnLookingUp's
 * own shape exactly.
 */
export async function markSourcingChatTurnPreviewing(
  jobId: string,
): Promise<SourcingChatTurnLookingUpClaim> {
  return withWorkerClient(
    "provena_e2e_sourcing_chat_turn_previewing",
    async (worker) => {
      await worker.query("begin");
      try {
        const claimed = await worker.query<{
          aiRunId: string;
          claimToken: string;
          outcome: string;
        }>(
          `select outcome, ai_run_id as "aiRunId", claim_token as "claimToken"
         from private.claim_sourcing_chat_turn($1::uuid)
         limit 1`,
          [jobId],
        );
        const claim = claimed.rows[0];
        if (claim === undefined || claim.outcome !== "claimed") {
          fail(new Error(`Could not claim sourcing chat turn job ${jobId}`));
        }
        const progress = await worker.query<{ outcome: string }>(
          `select outcome from private.record_sourcing_chat_turn_progress(
           $1::uuid, $2::uuid, 'previewing_people'::text, null::text, 1::int4,
           30::int4
         )`,
          [jobId, claim.claimToken],
        );
        if (progress.rows[0]?.outcome !== "recorded") {
          fail(
            new Error(
              `Could not record previewing_people progress for job ${jobId}: ${progress.rows[0]?.outcome}`,
            ),
          );
        }
        await worker.query("commit");
        return Object.freeze({
          aiRunId: claim.aiRunId,
          claimToken: claim.claimToken,
        });
      } catch (error) {
        await worker.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * F10 (PRO-260). Claim a seeded turn and record it as `exploring_values`
 * through the real worker-only doors, then leave it processing (no
 * completion) so the tab's thinking bubble renders the label a live
 * `explore_values` tool round would show. Returns the live claim so the
 * caller can settle the same turn afterward through
 * completeClaimedSourcingChatTurn, following markSourcingChatTurnPreviewing's
 * own shape exactly (no detail, same as previewing_people).
 */
export async function markSourcingChatTurnExploring(
  jobId: string,
): Promise<SourcingChatTurnLookingUpClaim> {
  return withWorkerClient(
    "provena_e2e_sourcing_chat_turn_exploring",
    async (worker) => {
      await worker.query("begin");
      try {
        const claimed = await worker.query<{
          aiRunId: string;
          claimToken: string;
          outcome: string;
        }>(
          `select outcome, ai_run_id as "aiRunId", claim_token as "claimToken"
         from private.claim_sourcing_chat_turn($1::uuid)
         limit 1`,
          [jobId],
        );
        const claim = claimed.rows[0];
        if (claim === undefined || claim.outcome !== "claimed") {
          fail(new Error(`Could not claim sourcing chat turn job ${jobId}`));
        }
        const progress = await worker.query<{ outcome: string }>(
          `select outcome from private.record_sourcing_chat_turn_progress(
           $1::uuid, $2::uuid, 'exploring_values'::text, null::text, 1::int4,
           0::int4
         )`,
          [jobId, claim.claimToken],
        );
        if (progress.rows[0]?.outcome !== "recorded") {
          fail(
            new Error(
              `Could not record exploring_values progress for job ${jobId}: ${progress.rows[0]?.outcome}`,
            ),
          );
        }
        await worker.query("commit");
        return Object.freeze({
          aiRunId: claim.aiRunId,
          claimToken: claim.claimToken,
        });
      } catch (error) {
        await worker.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * F11 (PRO-261). Claim a seeded turn and record it as `finding_companies`
 * through the real worker-only doors, then leave it processing (no
 * completion) so the tab's thinking bubble renders the label a live
 * `find_companies` tool round would show. Returns the live claim so the
 * caller can settle the same turn afterward through
 * completeClaimedSourcingChatTurn, following markSourcingChatTurnExploring's
 * own shape exactly (no detail, 750 milli-credits -- the tool's own ceiling
 * of a 25-row Company Search at 30 milli-credits per returned company).
 */
export async function markSourcingChatTurnFindingCompanies(
  jobId: string,
): Promise<SourcingChatTurnLookingUpClaim> {
  return withWorkerClient(
    "provena_e2e_sourcing_chat_turn_finding_companies",
    async (worker) => {
      await worker.query("begin");
      try {
        const claimed = await worker.query<{
          aiRunId: string;
          claimToken: string;
          outcome: string;
        }>(
          `select outcome, ai_run_id as "aiRunId", claim_token as "claimToken"
         from private.claim_sourcing_chat_turn($1::uuid)
         limit 1`,
          [jobId],
        );
        const claim = claimed.rows[0];
        if (claim === undefined || claim.outcome !== "claimed") {
          fail(new Error(`Could not claim sourcing chat turn job ${jobId}`));
        }
        const progress = await worker.query<{ outcome: string }>(
          `select outcome from private.record_sourcing_chat_turn_progress(
           $1::uuid, $2::uuid, 'finding_companies'::text, null::text, 1::int4,
           750::int4
         )`,
          [jobId, claim.claimToken],
        );
        if (progress.rows[0]?.outcome !== "recorded") {
          fail(
            new Error(
              `Could not record finding_companies progress for job ${jobId}: ${progress.rows[0]?.outcome}`,
            ),
          );
        }
        await worker.query("commit");
        return Object.freeze({
          aiRunId: claim.aiRunId,
          claimToken: claim.claimToken,
        });
      } catch (error) {
        await worker.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * F8 (PRO-258). Complete a turn under a claim the caller already holds
 * (from markSourcingChatTurnLookingUp), rather than re-claiming it --
 * settleSourcingChatTurn's own claim step would answer `busy` against a
 * job whose 180-second lease is still live under a different claim token.
 */
export async function completeClaimedSourcingChatTurn(
  jobId: string,
  claim: SourcingChatTurnLookingUpClaim,
  spec: unknown,
  filtersDisplayText: string | null,
  criteriaDisplayText: string | null,
  agentReply: string,
  assumptions: readonly string[] = [],
  preview: unknown = null,
  webSources: unknown = [],
): Promise<void> {
  return withWorkerClient(
    "provena_e2e_sourcing_chat_turn_complete_claimed",
    async (worker) => {
      await worker.query("begin");
      try {
        const completed = await worker.query<{ outcome: string }>(
          `select outcome from private.complete_sourcing_chat_turn(
           $1::uuid, $2::uuid, $3::uuid, $4::jsonb, $5::text, $6::text,
           $7::text, $8::jsonb, '{}'::jsonb, 0, 0, 0, $9::jsonb, $10::jsonb
         )`,
          [
            jobId,
            claim.aiRunId,
            claim.claimToken,
            spec === null ? null : JSON.stringify(spec),
            agentReply,
            filtersDisplayText,
            criteriaDisplayText,
            JSON.stringify(assumptions),
            preview === null ? null : JSON.stringify(preview),
            JSON.stringify(webSources),
          ],
        );
        if (
          completed.rows[0] === undefined ||
          !["completed", "unchanged"].includes(completed.rows[0].outcome)
        ) {
          fail(
            new Error(
              `Sourcing chat turn completion refused: ${completed.rows[0]?.outcome}`,
            ),
          );
        }
        await worker.query("commit");
      } catch (error) {
        await worker.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

export type SourcingThreadFixture = Readonly<{
  archivedAt: Date | null;
  id: string;
  lockVersion: string;
  threadNumber: number;
  title: string | null;
}>;

/**
 * PRO-327. A second (or later) blank chat on the Role, written the way
 * `private.create_sourcing_chat_thread` leaves one: a bare `app.strategies`
 * row, numbered after the Role's highest by the `before insert` trigger, with
 * no version. The chat selector's own New chat button is exercised through the browser;
 * this seeds the chats a spec needs to start from.
 */
export async function createSourcingChatThread(
  roleId: string,
  title: string | null = null,
): Promise<SourcingThreadFixture> {
  return withOwnerClient("provena_e2e_sourcing_thread_seed", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      const inserted = await owner.query<{ id: string }>(
        `insert into app.strategies (role_id, title)
         values ($1::uuid, $2::text)
         returning id`,
        [roleId, title],
      );
      await owner.query("commit");
      const id = inserted.rows[0]?.id;
      if (id === undefined) fail(new Error("The thread was not created"));
      const threads = await readSourcingThreads(roleId);
      const thread = threads.find((candidate) => candidate.id === id);
      if (thread === undefined) fail(new Error("The thread was not found"));
      return thread;
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      fail(error);
    }
  });
}

/** PRO-327. Every chat of the Role, open and archived, by number. */
export async function readSourcingThreads(
  roleId: string,
): Promise<readonly SourcingThreadFixture[]> {
  return withOwnerClient("provena_e2e_sourcing_thread_read", async (owner) => {
    const found = await owner.query<{
      archivedAt: Date | null;
      id: string;
      lockVersion: string;
      threadNumber: number;
      title: string | null;
    }>(
      `select id, thread_number as "threadNumber", title,
         archived_at as "archivedAt", lock_version::text as "lockVersion"
       from app.strategies
       where role_id = $1::uuid
       order by thread_number`,
      [roleId],
    );
    return Object.freeze(found.rows.map((row) => Object.freeze(row)));
  });
}

/**
 * PRO-327. Another Member's rename landing first, from the browser's point of
 * view: the chat's compare-and-swap lock moves under an open tab.
 */
export async function bumpSourcingThreadLock(
  strategyId: string,
): Promise<void> {
  return withOwnerClient("provena_e2e_sourcing_thread_lock", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      await owner.query(
        `update app.strategies set lock_version = lock_version + 1
         where id = $1::uuid`,
        [strategyId],
      );
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      fail(error);
    }
  });
}

/**
 * PRO-327. A review decision made on a person's shared Candidacy, as the
 * review screen's Approve or Reject leaves it, so a spec can ask what another
 * chat then shows for that person without driving the whole review flow.
 */
export async function setCandidacyPipelineStateByFullName(
  roleId: string,
  fullName: string,
  state: "cpl_approved" | "cpl_rejected",
): Promise<void> {
  return withOwnerClient(
    "provena_e2e_sourcing_candidacy_decision",
    async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        const updated = await owner.query(
          `update app.candidacies as candidacy
           set current_pipeline_state = $3::app.candidate_pipeline_state
           from app.people as person
           where person.id = candidacy.person_id
             and candidacy.role_id = $1::uuid
             and person.full_name = $2::text`,
          [roleId, fullName, state],
        );
        if (updated.rowCount !== 1) {
          fail(new Error("Exactly one Candidacy should have been decided"));
        }
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * PRO-527. A Candidacy published by a campaign, as the publication door
 * leaves it, so a spec can ask what a switch to rejected answers once a
 * Candidacy has moved past the Ready pool without driving a whole campaign.
 */
export async function publishCandidacyByFullName(
  roleId: string,
  fullName: string,
): Promise<void> {
  return withOwnerClient(
    "provena_e2e_sourcing_candidacy_published",
    async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        const updated = await owner.query(
          `update app.candidacies as candidacy
           set current_pipeline_state = 'published'::app.candidate_pipeline_state,
               lock_version = candidacy.lock_version + 1
           from app.people as person
           where person.id = candidacy.person_id
             and candidacy.role_id = $1::uuid
             and person.full_name = $2::text
             and candidacy.current_pipeline_state = 'cpl_approved'`,
          [roleId, fullName],
        );
        if (updated.rowCount !== 1) {
          fail(new Error("Exactly one approved Candidacy should be published"));
        }
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * PRO-527. A person's whole decision history on the Role: the Candidacy's
 * state, every review action oldest first with whether it replaced an earlier
 * one and whether a later one replaced it, the feedback event kinds and the
 * pipeline moves. A switch adds rows and changes none.
 */
export async function readCandidateDecisionChainByFullName(
  roleId: string,
  fullName: string,
): Promise<
  Readonly<{
    actions: readonly Readonly<{
      action: string;
      replacedLater: boolean;
      replacesEarlier: boolean;
    }>[];
    feedback: readonly string[];
    history: string;
    state: string;
  }>
> {
  return withOwnerClient(
    "provena-e2e-candidate-decision-chain",
    async (client) => {
      const result = await client.query<{
        actions: {
          action: string;
          replacedLater: boolean;
          replacesEarlier: boolean;
        }[];
        feedback: string[];
        history: string;
        state: string;
      }>(
        `select candidacy.current_pipeline_state::text state,
          coalesce((select jsonb_agg(jsonb_build_object(
              'action', action_row.action::text,
              'replacedLater', exists (select 1 from app.review_actions later
                where later.supersedes_review_action_id = action_row.id),
              'replacesEarlier', action_row.supersedes_review_action_id is not null)
              order by action_row.recorded_at, action_row.id)
            from app.review_actions action_row
            where action_row.candidacy_id = candidacy.id), '[]'::jsonb) actions,
          coalesce((select array_agg(feedback.kind::text order by feedback.recorded_at, feedback.id)
            from app.feedback_events feedback
            where feedback.candidacy_id = candidacy.id), '{}') feedback,
          coalesce((select string_agg(event.to_state::text, '>' order by event.sequence_number)
            from app.candidate_state_events event
            where event.candidacy_id = candidacy.id), '') history
         from app.candidacies candidacy
         join app.people person on person.id = candidacy.person_id
         where candidacy.role_id = $1::uuid and person.full_name = $2::text`,
        [roleId, fullName],
      );
      const row = result.rows[0];
      if (!row) throw new Error(fixtureFailureMessage);
      return row;
    },
  );
}

/**
 * PRO-327. What the Role holds for a person: how many Candidacies, the
 * state of the one there is, and every result row naming them with the run
 * and chat it belongs to. A duplicate row proves a second chat finding the
 * person added a row but no Candidacy and moved no decision.
 */
export async function readCandidacyFootprintByFullName(
  roleId: string,
  fullName: string,
): Promise<
  Readonly<{
    candidacies: number;
    results: readonly Readonly<{
      eligibility: string;
      runNumber: number;
      strategyId: string;
    }>[];
    state: string | null;
  }>
> {
  return withOwnerClient(
    "provena_e2e_sourcing_candidacy_footprint",
    async (owner) => {
      const candidacies = await owner.query<{ state: string }>(
        `select candidacy.current_pipeline_state::text as state
         from app.candidacies as candidacy
         join app.people as person on person.id = candidacy.person_id
         where candidacy.role_id = $1::uuid and person.full_name = $2::text`,
        [roleId, fullName],
      );
      const results = await owner.query<{
        eligibility: string;
        runNumber: number;
        strategyId: string;
      }>(
        `select result_row.eligibility, run_row.run_number as "runNumber",
           run_row.strategy_id as "strategyId"
         from app.sourcing_run_results as result_row
         join app.sourcing_runs as run_row on run_row.id = result_row.sourcing_run_id
         join app.people as person on person.id = result_row.person_id
         where run_row.role_id = $1::uuid and person.full_name = $2::text
         order by run_row.run_number`,
        [roleId, fullName],
      );
      return Object.freeze({
        candidacies: candidacies.rows.length,
        results: Object.freeze(results.rows.map((row) => Object.freeze(row))),
        state: candidacies.rows[0]?.state ?? null,
      });
    },
  );
}

/**
 * PRO-351. Takes the calibration draw for every completed run that has not
 * had one, through the real worker door and login, as the hourly cron would.
 * The door takes at most 50 runs a call, so it repeats until none is left.
 * Returns the samples drawn. A run is never drawn twice, so a repeat call
 * changes nothing.
 */
export async function drawSourcingLabelSamples(): Promise<number> {
  return withWorkerClient(
    "provena_e2e_sourcing_label_sample_draw",
    async (worker) => {
      let samples = 0;
      for (let call = 0; call < 20; call += 1) {
        const result = await worker.query<{
          runsDrawn: number;
          samplesDrawn: number;
        }>(
          `select runs_drawn as "runsDrawn", samples_drawn as "samplesDrawn"
           from private.draw_sourcing_label_samples(50, 5, pg_catalog.now())`,
        );
        const row = result.rows[0];
        if (row === undefined) {
          fail(new Error("Label sample draw returned no row"));
        }
        samples += row.samplesDrawn;
        if (row.runsDrawn === 0) return samples;
      }
      return fail(new Error("Label sample draw did not settle"));
    },
  );
}

/**
 * PRO-351. One row per sample of the Role: who was sampled, the labels stored
 * for them, and whether the sample's retention follows the 30 day rule once
 * labelled. Names only, so nothing here prints a profile.
 */
export async function readSourcingSampleLabels(roleId: string) {
  return withOwnerClient(
    "provena_e2e_sourcing_sample_label_lookup",
    async (owner) => {
      const result = await owner.query<{
        fullName: string;
        criterionRows: number;
        overallRows: number;
        wouldApprove: boolean | null;
        note: string | null;
        labelled: boolean;
        retainsThirtyDays: boolean | null;
      }>(
        `select person.full_name as "fullName",
           (count(label.id) filter (where label.strategy_criterion_id is not null))::int
             as "criterionRows",
           (count(label.id) filter (where label.strategy_criterion_id is null))::int
             as "overallRows",
           bool_or(label.overall_would_approve)
             filter (where label.strategy_criterion_id is null) as "wouldApprove",
           max(label.note) as note,
           sample.labelled_at is not null as labelled,
           (sample.retain_until = sample.labelled_at + interval '30 days')
             as "retainsThirtyDays"
         from app.sourcing_label_samples as sample
         join app.people as person on person.id = sample.person_id
         left join app.sourcing_sample_labels as label on label.sample_id = sample.id
         where sample.role_id = $1::uuid
         group by sample.id, person.full_name, sample.labelled_at, sample.retain_until
         order by person.full_name`,
        [roleId],
      );
      return result.rows;
    },
  );
}

/**
 * PRO-491. Every label row of the Role's samples, one entry per Member and
 * sample, so a spec can tell two Members' labels apart. Names and counts only.
 */
export async function readSourcingSampleLabelsByMember(roleId: string) {
  return withOwnerClient(
    "provena_e2e_sourcing_sample_labels_by_member",
    async (owner) => {
      const result = await owner.query<{
        actorMemberId: string;
        criterionRows: number;
        fullName: string;
        overallRows: number;
        wouldApprove: boolean | null;
      }>(
        `select label.actor_member_id as "actorMemberId",
           person.full_name as "fullName",
           (count(label.id) filter (where label.strategy_criterion_id is not null))::int
             as "criterionRows",
           (count(label.id) filter (where label.strategy_criterion_id is null))::int
             as "overallRows",
           bool_or(label.overall_would_approve)
             filter (where label.strategy_criterion_id is null) as "wouldApprove"
         from app.sourcing_sample_labels as label
         join app.sourcing_label_samples as sample on sample.id = label.sample_id
         join app.people as person on person.id = sample.person_id
         where sample.role_id = $1::uuid
         group by label.actor_member_id, person.full_name
         order by person.full_name, label.actor_member_id`,
        [roleId],
      );
      return result.rows;
    },
  );
}

/**
 * PRO-491. A second Member labels a sampled person through the real labelling
 * door, as the web runtime would: every judgement criterion `verdict` and the
 * overall answer `wouldApprove`. The Member is created active for the call
 * and revoked after it, so nothing else sees them. Returns the door's outcome
 * and the new Member's id.
 */
export async function labelSourcingSampleAsAnotherMember(
  roleId: string,
  fullName: string,
  label: Readonly<{
    verdict: "met" | "not" | "not_enough_evidence" | "partly";
    wouldApprove: boolean;
  }>,
): Promise<Readonly<{ actorMemberId: string; outcome: string }>> {
  const authUserId = randomUUID();
  const memberId = randomUUID();
  return withOwnerClient("provena-e2e-second-labeller", async (client) => {
    await client.query("begin");
    try {
      await client.query("insert into auth.users (id) values ($1::uuid)", [
        authUserId,
      ]);
      await client.query("set local role provena_migrator");
      await client.query(
        `insert into app.members (id, auth_user_id, email, display_name)
         values ($1::uuid, $2::uuid, $3::extensions.citext, 'Second Labeller')`,
        [memberId, authUserId, `second-labeller-${memberId}@example.test`],
      );
      await client.query("reset role");
      const target = await client.query<{
        sampleId: string;
        strategyVersionId: string;
      }>(
        `select sample.id as "sampleId",
           sample.strategy_version_id as "strategyVersionId"
         from app.sourcing_label_samples as sample
         join app.people as person on person.id = sample.person_id
         where sample.role_id = $1::uuid and person.full_name = $2::text`,
        [roleId, fullName],
      );
      const sample = target.rows[0];
      if (target.rows.length !== 1 || sample === undefined) fail("sample");
      const criteria = await client.query<{ criterionId: string }>(
        `select distinct label.strategy_criterion_id as "criterionId"
         from app.sourcing_sample_labels as label
         where label.strategy_version_id = $1::uuid
           and label.strategy_criterion_id is not null`,
        [sample.strategyVersionId],
      );
      const verdicts = criteria.rows.map((row) => ({
        strategyCriterionId: row.criterionId,
        verdict: label.verdict,
      }));
      // The door is granted to the web runtime role alone; the local owner
      // holds the admin option but not SET, so take it the way pgTAP does.
      await client.query(
        "grant provena_web to current_user with inherit false, set true",
      );
      await client.query("set local role provena_web");
      const labelled = await client.query<{ outcome: string }>(
        `select outcome from private.label_sourcing_sample(
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::jsonb,
           $7::boolean, null::text, $8::uuid, $9::uuid)`,
        [
          memberId,
          authUserId,
          roleId,
          sample.sampleId,
          sample.strategyVersionId,
          JSON.stringify(verdicts),
          label.wouldApprove,
          randomUUID(),
          randomUUID(),
        ],
      );
      await client.query("reset role");
      await client.query("set local role provena_migrator");
      await client.query(
        `update app.members
            set status = 'revoked'::app.member_status,
                revoked_at = pg_catalog.transaction_timestamp(),
                lock_version = lock_version + 1,
                updated_at = pg_catalog.transaction_timestamp()
          where id = $1::uuid`,
        [memberId],
      );
      await client.query("commit");
      return Object.freeze({
        actorMemberId: memberId,
        outcome: labelled.rows[0]?.outcome ?? "none",
      });
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    }
  });
}

/**
 * PRO-351. What the review pipeline holds for the Role: Candidacies, their
 * state events, review actions and every result's eligibility and disposition.
 * A label must leave all of it as it found it.
 */
export async function readSourcingPipelineFootprint(roleId: string) {
  return withOwnerClient(
    "provena_e2e_sourcing_pipeline_footprint",
    async (owner) => {
      const result = await owner.query<{
        candidacies: number;
        stateEvents: number;
        reviewActions: number;
        results: string;
      }>(
        `select
           (select count(*)::int from app.candidacies where role_id = $1::uuid)
             as candidacies,
           (select count(*)::int from app.candidate_state_events where role_id = $1::uuid)
             as "stateEvents",
           (select count(*)::int
              from app.review_actions as action
              join app.sourcing_run_results as result_row
                on result_row.id = action.sourcing_run_result_id
             where result_row.role_id = $1::uuid) as "reviewActions",
           (select coalesce(string_agg(
                     result_row.id::text || ':' || result_row.eligibility || ':'
                       || result_row.review_disposition, ',' order by result_row.id), '')
              from app.sourcing_run_results as result_row
             where result_row.role_id = $1::uuid) as results`,
        [roleId],
      );
      const row = result.rows[0];
      if (row === undefined) fail(new Error("Pipeline footprint missing"));
      return row;
    },
  );
}

/** PRO-351. The names of the people sampled for the Role, A to Z. */
export async function readSourcingSampleNames(
  roleId: string,
): Promise<readonly string[]> {
  return withOwnerClient("provena_e2e_sourcing_sample_names", async (owner) => {
    const result = await owner.query<{ fullName: string }>(
      `select person.full_name as "fullName"
       from app.sourcing_label_samples as sample
       join app.people as person on person.id = sample.person_id
       where sample.role_id = $1::uuid
       order by person.full_name`,
      [roleId],
    );
    return result.rows.map((row) => row.fullName);
  });
}

/** Runs `operation` in one transaction as the migrator, the login that owns
 * the tables: the fixture owner holds no privilege on them itself. */
async function asMigrator<T>(
  owner: Client,
  operation: () => Promise<T>,
): Promise<T> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    const value = await operation();
    await owner.query("commit");
    return value;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/**
 * PRO-351. Redacts the saved profile of the Role's sampled people the way
 * `redact_expired_filtered_profile_snapshots` does once nothing holds them, so
 * the Calibration card is proven against a profile that is gone. `fullName`
 * narrows it to one person.
 */
export async function redactSourcingSampleProfiles(
  roleId: string,
  fullName: string | null = null,
): Promise<number> {
  return withOwnerClient(
    "provena_e2e_sourcing_sample_redaction",
    async (owner) =>
      asMigrator(owner, async () => {
        const result = await owner.query(
          `update app.person_profile_snapshots as snapshot
           set profile_json = '{"redacted":true}'::jsonb,
               profile_redacted_at = pg_catalog.now()
           where snapshot.profile_redacted_at is null
             and snapshot.id in (
               select sample.profile_snapshot_id
               from app.sourcing_label_samples as sample
               join app.people as person on person.id = sample.person_id
               where sample.role_id = $1::uuid
                 and ($2::text is null or person.full_name = $2::text))`,
          [roleId, fullName],
        );
        return result.rowCount ?? 0;
      }),
  );
}

/**
 * PRO-351. An active Company suppression for one sampled person, as an
 * operator's Do Not Contact entry would be.
 */
export async function suppressSourcingSamplePerson(
  roleId: string,
  memberId: string,
  fullName: string,
): Promise<void> {
  return withOwnerClient(
    "provena_e2e_sourcing_sample_suppression",
    async (owner) =>
      asMigrator(owner, async () => {
        const inserted = await owner.query(
          `insert into app.company_suppressions (
             company_id, person_id, reason, source_type,
             created_by_actor_kind, created_by_member_id
           )
           select role_row.company_id, sample.person_id, 'client_dnc',
             'client_list', 'member'::app.actor_kind, $2::uuid
           from app.sourcing_label_samples as sample
           join app.roles as role_row on role_row.id = sample.role_id
           join app.people as person on person.id = sample.person_id
           where sample.role_id = $1::uuid and person.full_name = $3::text
           limit 1`,
          [roleId, memberId, fullName],
        );
        if (inserted.rowCount !== 1) {
          fail(new Error("Suppression not written"));
        }
      }),
  );
}

/**
 * PRO-462. Puts one Company suppression on a LinkedIn profile of the Role's
 * Company, the way a Member's do-not-contact entry does, so an import that
 * names that profile is stopped before any fetch. `slug` is the profile's
 * `/in/<slug>` segment.
 */
export async function suppressLinkedInProfileForRole(
  roleId: string,
  memberId: string,
  displayName: string,
  slug: string,
): Promise<void> {
  await withOwnerClient(
    "provena_e2e_linkedin_import_suppress",
    async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        const company = await owner.query<{ companyId: string }>(
          `select company_id as "companyId" from app.roles where id = $1::uuid`,
          [roleId],
        );
        const companyId = company.rows[0]?.companyId;
        if (companyId === undefined) fail(new Error("Role was not found"));
        const suppressionId = randomUUID();
        await owner.query(
          `insert into app.company_suppressions (
           id, company_id, display_name, reason, source_type,
           created_by_actor_kind, created_by_member_id
         )
         values ($1::uuid, $2::uuid, $3::text, 'client_dnc', 'client_list',
           'member'::app.actor_kind, $4::uuid)`,
          [suppressionId, companyId, displayName, memberId],
        );
        await owner.query(
          `insert into app.company_suppression_identifiers (
           suppression_id, company_id, kind, raw_value, normalized_value
         )
         values ($1::uuid, $2::uuid, 'linkedin_url', $3::text, $3::text)`,
          [suppressionId, companyId, `linkedin.com/in/${slug}`],
        );
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * PRO-462. What the worker is to do with one URL of an import. `imported` is
 * a profile the provider returned; its address and rank come from the claim.
 * `failed` settles the row with the stored failure code, as a provider answer
 * of not found would. `stopped` is a URL the claim door settles itself --
 * a person already on the Role, or a suppressed one -- so the worker makes no
 * call for it.
 */
export type LinkedInImportWorkerScenario =
  | Readonly<{
      kind: "imported";
      row: Omit<SourcingRunResultFixtureRow, "linkedinUrl" | "providerRank">;
    }>
  | Readonly<{ errorCode: string; kind: "failed" }>
  | Readonly<{ kind: "stopped" }>;

/**
 * PRO-462. Settles the Role's newest import the way the Inngest function does,
 * one claim per URL through the real worker login and doors, then claims the
 * stop past the last URL and completes the import. Returns what each claim
 * answered, so a spec can prove which URLs the worker was never asked to
 * fetch, and how the completion ended.
 */
export async function settleLinkedInImport(
  roleId: string,
  scenarios: readonly LinkedInImportWorkerScenario[],
): Promise<
  Readonly<{ claims: readonly string[]; completion: string; runId: string }>
> {
  const { jobId, runId } = await withOwnerClient(
    "provena_e2e_linkedin_import_lookup",
    (owner) => newestSourcingRunJob(owner, roleId),
  );
  return withWorkerClient(
    "provena_e2e_linkedin_import_settle",
    async (worker) => {
      const claims: string[] = [];
      try {
        for (const [index, scenario] of scenarios.entries()) {
          const ordinal = index + 1;
          // The shared Crust pacing gate can hold a row, as it does in
          // production: the function sleeps until the gate's own wake time and
          // claims the same row again.
          let claimed;
          for (let wait = 0; ; wait += 1) {
            claimed = await worker.query<{
              claimToken: string | null;
              importRowId: string | null;
              linkedinUrl: string | null;
              nextEligibleAt: Date | null;
              outcome: string;
              specJson: unknown;
            }>(
              `select outcome, claim_token as "claimToken",
               import_row_id as "importRowId", linkedin_url as "linkedinUrl",
               next_eligible_at as "nextEligibleAt", spec_json as "specJson"
             from private.claim_linkedin_import_row($1::uuid, $2::integer)`,
              [jobId, ordinal],
            );
            const held = claimed.rows[0];
            if (held?.outcome !== "waiting" || held.nextEligibleAt === null) {
              break;
            }
            if (wait >= 5)
              fail(new Error(`Import row ${ordinal} stayed gated`));
            await new Promise((resolve) =>
              setTimeout(
                resolve,
                Math.max(0, held.nextEligibleAt!.getTime() - Date.now()) + 100,
              ),
            );
          }
          const claim = claimed.rows[0];
          if (claim === undefined) {
            fail(new Error(`Could not claim LinkedIn import row ${ordinal}`));
          }
          claims.push(claim.outcome);
          if (claim.outcome !== "row") {
            if (scenario.kind !== "stopped") {
              fail(
                new Error(
                  `LinkedIn import row ${ordinal} was ${claim.outcome}, not claimable`,
                ),
              );
            }
            continue;
          }
          if (
            claim.claimToken === null ||
            claim.importRowId === null ||
            claim.linkedinUrl === null ||
            scenario.kind === "stopped"
          ) {
            fail(new Error(`LinkedIn import row ${ordinal} was claimed`));
          }

          if (scenario.kind === "failed") {
            const settled = await worker.query<{ outcome: string }>(
              `select outcome from private.settle_linkedin_import_row(
               $1::uuid, $2::uuid, $3::uuid, 'failed', $4::text, 1000::bigint,
               null::bigint)`,
              [jobId, claim.claimToken, claim.importRowId, scenario.errorCode],
            );
            if (settled.rows[0]?.outcome !== "settled") {
              fail(new Error(`Failed row ${ordinal} was not settled`));
            }
            continue;
          }

          const fixtureRow: SourcingRunResultFixtureRow = {
            ...scenario.row,
            linkedinUrl: claim.linkedinUrl,
            providerRank: ordinal,
          };
          const [score] = scoreSourcingFixtureRows(claim.specJson, [
            fixtureRow,
          ]);
          if (score === undefined) {
            fail(new Error("The import fixture scorer dropped its row."));
          }
          const scored = {
            ...fixtureNormalizedRow(fixtureRow),
            // The worker floors a Hidden verdict at Near miss; the evidence is
            // kept exactly as the evaluator wrote it.
            band: score.band === "hidden" ? "near_miss" : score.band,
            checklistEvidence: score.checklistEvidence,
            matchRank: ordinal,
            matchScore: score.matchScore,
            signalScores: score.signalScores,
          };
          const persisted = await worker.query<{ outcome: string }>(
            `select outcome
           from private.persist_sourcing_run_chunk($1::uuid, $2::uuid, $3::jsonb)`,
            [jobId, claim.claimToken, JSON.stringify([scored])],
          );
          if (persisted.rows[0]?.outcome !== "persisted") {
            fail(new Error(`Import row ${ordinal} chunk was refused`));
          }
          const settled = await worker.query<{ outcome: string }>(
            `select outcome from private.settle_linkedin_import_row(
             $1::uuid, $2::uuid, $3::uuid, 'imported', null::text,
             1000::bigint, null::bigint)`,
            [jobId, claim.claimToken, claim.importRowId],
          );
          if (settled.rows[0]?.outcome !== "settled") {
            fail(new Error(`Imported row ${ordinal} was not settled`));
          }
        }

        const stop = await worker.query<{
          claimToken: string | null;
          outcome: string;
        }>(
          `select outcome, claim_token as "claimToken"
         from private.claim_linkedin_import_row($1::uuid, $2::integer)`,
          [jobId, scenarios.length + 1],
        );
        const stopClaim = stop.rows[0];
        if (stopClaim?.outcome !== "stop" || stopClaim.claimToken === null) {
          fail(
            new Error(`Unexpected import stop claim: ${stopClaim?.outcome}`),
          );
        }
        const completed = await worker.query<{ outcome: string }>(
          `select outcome from private.complete_linkedin_import($1::uuid, $2::uuid)`,
          [jobId, stopClaim.claimToken],
        );
        return Object.freeze({
          claims: Object.freeze(claims),
          completion: completed.rows[0]?.outcome ?? "none",
          runId,
        });
      } catch (error) {
        fail(error);
      }
    },
  );
}

/**
 * PRO-486. What a settled chat turn of the Exa chat carries: its reply, the
 * envelope's intent and the generative components it renders.
 */
export type SourcingChatTurnV6Settlement = Readonly<{
  agentReply: string;
  /** Closed component shapes, as `sourcingChatComponentsSchema` accepts them. */
  components: readonly unknown[];
  /** Millionths of a dollar the turn spent. */
  costMicroUsd?: number;
  /** A clarify turn's bundle, which stores no spec. */
  questions?: unknown;
  /**
   * A proposal's saved version: the checklist v2 spec with its query plan, and
   * the words the version is stored with. The door writes a real
   * `strategy_versions` row and stamps its id on the turn, so the card has a
   * version to approve.
   */
  proposal?: Readonly<{
    criteriaDisplayText: string;
    filtersDisplayText: string;
    promptText: string;
    spec: unknown;
  }>;
  turnIntent?: "acknowledge" | "answer" | "clarify" | "proposal";
}>;

/**
 * PRO-486. Settles a seeded turn through the real worker-only claim and the
 * 23-argument completion door, as `provena_worker`, storing envelope 6 with its
 * intent, components and cost. Unless the settlement carries a `proposal` it
 * saves no spec, so the chat is not locked and its composer stays open: the
 * turn is an answer, not a proposal.
 */
export async function settleSourcingChatTurnV6(
  jobId: string,
  settlement: SourcingChatTurnV6Settlement,
): Promise<void> {
  return withWorkerClient(
    "provena_e2e_sourcing_chat_turn_settle_v6",
    async (worker) => {
      await worker.query("begin");
      try {
        const claimed = await worker.query<{
          aiRunId: string;
          claimToken: string;
          outcome: string;
        }>(
          `select outcome, ai_run_id as "aiRunId", claim_token as "claimToken"
         from private.claim_sourcing_chat_turn($1::uuid)
         limit 1`,
          [jobId],
        );
        const claim = claimed.rows[0];
        if (claim === undefined || claim.outcome !== "claimed") {
          fail(new Error(`Could not claim sourcing chat turn job ${jobId}`));
        }
        const proposal = settlement.proposal;
        const queryPlan =
          proposal === undefined
            ? null
            : z.object({ queryPlan: z.unknown() }).parse(proposal.spec)
                .queryPlan;
        const completed = await worker.query<{ outcome: string }>(
          `select outcome from private.complete_sourcing_chat_turn(
           $1::uuid, $2::uuid, $3::uuid, $9::jsonb, $4::text, $10::text,
           $11::text, '[]'::jsonb, '{}'::jsonb, 0, 0, 0, null::jsonb,
           '[]'::jsonb, $8::jsonb, null::jsonb, null::jsonb, $5::text, 6,
           $6::jsonb, $12::text, $13::jsonb, $7::bigint
         )`,
          [
            jobId,
            claim.aiRunId,
            claim.claimToken,
            settlement.agentReply,
            settlement.turnIntent ?? "answer",
            JSON.stringify(settlement.components),
            settlement.costMicroUsd ?? 0,
            settlement.questions === undefined
              ? null
              : JSON.stringify(settlement.questions),
            proposal === undefined ? null : JSON.stringify(proposal.spec),
            proposal?.filtersDisplayText ?? null,
            proposal?.criteriaDisplayText ?? null,
            proposal?.promptText ?? null,
            queryPlan === null ? null : JSON.stringify(queryPlan),
          ],
        );
        if (
          completed.rows[0] === undefined ||
          !["completed", "unchanged"].includes(completed.rows[0].outcome)
        ) {
          fail(
            new Error(
              `Sourcing chat turn completion refused: ${completed.rows[0]?.outcome}`,
            ),
          );
        }
        await worker.query("commit");
      } catch (error) {
        await worker.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * PRO-486. A run's lifecycle line in its thread: a system turn with no Member
 * message and one `run_status` component, written the way
 * `private.record_sourcing_system_turn` leaves one. The door itself is fenced
 * by a scan or evaluation job's claim, which the production lane has no worker
 * to hold, so the row is written directly against the run it names.
 */
export async function seedSourcingSystemTurn(
  runId: string,
  steps: readonly Readonly<{ code: string; detailCount: number | null }>[],
): Promise<string> {
  return withOwnerClient("provena_e2e_sourcing_system_turn", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      const components = JSON.stringify([{ kind: "run_status", runId, steps }]);
      const inserted = await owner.query<{ id: string }>(
        `insert into app.sourcing_chat_turns (
           id, role_id, company_id, strategy_id, member_message, agent_reply,
           status, progress_label, kind, role_brain_version_id,
           company_brain_version_id, correlation_id, created_by_member_id,
           completed_at, turn_intent, envelope_version, components_json,
           system_run_id, system_entry_digest
         )
         select gen_random_uuid(), run_row.role_id, role_row.company_id,
           run_row.strategy_id, null, 'Run update.', 'succeeded', 'queued',
           'message', run_row.role_brain_version_id,
           run_row.company_brain_version_id, run_row.correlation_id,
           run_row.requested_by_member_id, now(), 'system', 6, $2::jsonb,
           run_row.id, md5($2::text)
         from app.sourcing_runs as run_row
         join app.roles as role_row on role_row.id = run_row.role_id
         where run_row.id = $1::uuid
         returning id`,
        [runId, components],
      );
      await owner.query("commit");
      const id = inserted.rows[0]?.id;
      if (id === undefined) fail(new Error("The system turn was not written"));
      return id;
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      fail(error);
    }
  });
}

/** PRO-488. A checklist v2 spec with a one-variant query plan, as an agent's
 * proposal carries it: the only kind the Exa chat searches. */
export const exaProposalSpec = Object.freeze({
  definitions: Object.freeze([]),
  kind: "checklist",
  notes: Object.freeze({
    answers: Object.freeze([]),
    assumptions: Object.freeze([]),
  }),
  queryPlan: Object.freeze({
    schemaVersion: 1,
    variants: Object.freeze([
      Object.freeze({ numResults: 10, query: "SDRs in New York" }),
    ]),
  }),
  ranking: Object.freeze([]),
  requirements: Object.freeze([]),
  schemaVersion: 2,
});

export type SourcingProposalTurnSettlement = Readonly<{
  agentReply?: string;
  /** Ranges of `promptText`, in UTF-16 code units. */
  additions: readonly Readonly<{ end: number; start: number }>[];
  promptText: string;
  /** Another v2 spec, to give a later proposal a version of its own. */
  spec?: unknown;
}>;

/**
 * PRO-488. Settles a seeded turn as the agent's proposal: a `proposal`
 * component, a saved checklist v2 version carrying its query plan, and the
 * version's id stamped on the turn, through the real completion door. A later
 * call on the same chat appends the next version, so a spec can show an older
 * card replaced or stale.
 */
export async function completeSourcingProposalTurnV6(
  jobId: string,
  proposal: SourcingProposalTurnSettlement,
): Promise<void> {
  await settleSourcingChatTurnV6(jobId, {
    agentReply: proposal.agentReply ?? "Here is who I would search for.",
    components: [
      {
        additions: proposal.additions,
        assumptions: [],
        kind: "proposal",
        promptText: proposal.promptText,
      },
    ],
    proposal: {
      criteriaDisplayText: "No ranking criteria yet.",
      filtersDisplayText: "Search plan",
      promptText: proposal.promptText,
      spec: proposal.spec ?? exaProposalSpec,
    },
    turnIntent: "proposal",
  });
}

/**
 * PRO-488. Seeds a pending turn on the Role's chat and settles it as a
 * proposal, returning the version it saved. The chat's first call opens the
 * blank thread the turn belongs to.
 */
export async function seedSourcingProposal(
  fixture: Readonly<{ companyId: string; memberId: string; roleId: string }>,
  proposal: SourcingProposalTurnSettlement,
  memberMessage = "Find SDRs",
  /** The chat the proposal belongs to; the Role's first chat by default. */
  threadId?: string,
): Promise<Readonly<{ strategyId: string; versionId: string }>> {
  const turn = await seedSourcingChatTurn(
    fixture.roleId,
    fixture.companyId,
    fixture.memberId,
    memberMessage,
    threadId,
  );
  await completeSourcingProposalTurnV6(turn.jobId, proposal);
  const turns = await readSourcingChatTurnKinds(fixture.roleId);
  const versionId = turns.at(-1)?.resultVersionId;
  const thread = (await readSourcingThreads(fixture.roleId)).find(
    (candidate) => threadId === undefined || candidate.id === threadId,
  );
  if (versionId === undefined || versionId === null || thread === undefined) {
    fail(new Error("The proposal did not save a version"));
  }
  return Object.freeze({ strategyId: thread.id, versionId });
}

/** PRO-488. A search run as the Exa chat stores one, written directly against
 * the thread's current version: the production lane has no worker to run it. */
export type ExaSourcingRunSeed = Readonly<{
  /** Micro-dollars the run has spent, and its cap. */
  costCapMicroUsd?: number;
  costMicroUsd?: number;
  failureCode?: string;
  /** What the run left for a continuation: `{ cursor, state }`. */
  providerCursor?: unknown;
  /**
   * How many people the run stored awaiting the judge with no evaluation yet,
   * which is what a scoring repair finds to do. The chat's version must carry
   * a judgement criterion for the repair to enqueue the judge. The run's search job is then a
   * succeeded one, because the search finished before its scoring failed.
   */
  unevaluatedResults?: number;
  /** The run searched the chat's current version. */
  status:
    "cancelled" | "completed" | "evaluating" | "failed" | "queued" | "running";
  stopReason?: "credit_cap" | "page_cap" | "pool_exhausted" | "target_reached";
  strategyId?: string;
}>;

export async function seedExaSourcingRun(
  roleId: string,
  memberId: string,
  seed: ExaSourcingRunSeed,
): Promise<string> {
  return withOwnerClient("provena_e2e_exa_sourcing_run_seed", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      const strategy = await firstOpenThread(owner, roleId, seed.strategyId);
      const currentVersionId = strategy?.currentVersionId;
      if (
        strategy === undefined ||
        currentVersionId === undefined ||
        currentVersionId === null
      ) {
        fail(new Error("A saved proposal is needed before seeding a run"));
      }
      const brain = await owner.query<{ versionId: string | null }>(
        `select current_version_id as "versionId"
         from app.role_brains where role_id = $1::uuid`,
        [roleId],
      );
      const roleBrainVersionId = brain.rows[0]?.versionId;
      if (roleBrainVersionId === undefined || roleBrainVersionId === null) {
        fail(new Error("Role Brain must be approved before seeding a run"));
      }

      const runId = randomUUID();
      const jobId = randomUUID();
      const correlationId = randomUUID();
      const terminal = ["completed", "failed", "cancelled"].includes(
        seed.status,
      );
      await owner.query(
        `insert into app.job_runs (
           id, job_type, workload_lane, subject_type, subject_id, status,
           attempt_number, idempotency_key, input_json, correlation_id,
           completed_at
         ) values (
           $1::uuid, 'execute-sourcing-scan-v1', 'bulk', 'sourcing_run',
           $2::uuid, $4::app.work_status, 1, $1::text, '{}'::jsonb, $3::uuid,
           case when $5::boolean then now() else null end
         )`,
        [
          jobId,
          runId,
          correlationId,
          terminal
            ? seed.status === "failed" &&
              seed.failureCode !== "sourcing_scoring_incomplete"
              ? "failed"
              : seed.status === "cancelled"
                ? "cancelled"
                : "succeeded"
            : seed.status === "queued"
              ? "pending"
              : "processing",
          terminal,
        ],
      );
      await owner.query(
        `insert into app.sourcing_runs (
           id, role_id, strategy_id, run_number, source, strategy_version_id,
           role_brain_version_id, requested_batch_size, status,
           requested_by_member_id, job_run_id, correlation_id,
           requested_match_count, page_size, cost_micro_usd,
           cost_cap_micro_usd, query_variant_cap, stop_reason, failure_code,
           completed_at, provider_cursor_json
         ) values (
           $1::uuid, $2::uuid, $8::uuid,
           coalesce(
             (select max(run_number) + 1 from app.sourcing_runs
               where role_id = $2::uuid),
             1
           ),
           'exa_search'::app.run_source, $3::uuid, $4::uuid, 100,
           $9::app.run_status, $5::uuid, $6::uuid, $7::uuid,
           50, 100, $10::bigint, $11::bigint, 5, $12::text, $13::text,
           case when $14::boolean then now() else null end, $15::jsonb
         )`,
        [
          runId,
          roleId,
          currentVersionId,
          roleBrainVersionId,
          memberId,
          jobId,
          correlationId,
          strategy.id,
          seed.status,
          seed.costMicroUsd ?? 0,
          seed.costCapMicroUsd ?? 2_500_000,
          seed.stopReason ?? null,
          seed.failureCode ?? null,
          terminal,
          seed.providerCursor === undefined
            ? null
            : JSON.stringify(seed.providerCursor),
        ],
      );
      for (let index = 0; index < (seed.unevaluatedResults ?? 0); index += 1) {
        await insertUnevaluatedResult(owner, {
          index,
          roleId,
          runId,
          strategyVersionId: currentVersionId,
        });
      }
      await owner.query("commit");
      return runId;
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      fail(error);
    }
  });
}

/** One person a run stored for the judge and nothing has evaluated. */
async function insertUnevaluatedResult(
  owner: Client,
  input: Readonly<{
    index: number;
    roleId: string;
    runId: string;
    strategyVersionId: string;
  }>,
): Promise<void> {
  const fullName = `Unevaluated Candidate ${String(input.index + 1).padStart(3, "0")}`;
  const person = await owner.query<{ id: string }>(
    `insert into app.people (full_name) values ($1::text) returning id`,
    [fullName],
  );
  const personId = person.rows[0]?.id;
  if (personId === undefined) fail(new Error("The person was not written"));
  const snapshot = await owner.query<{ id: string }>(
    `insert into app.person_profile_snapshots (
       person_id, profile_schema_version, full_name, profile_json,
       content_checksum, observed_at
     ) values ($1::uuid, 4, $2::text, $3::jsonb, md5($2::text), now())
     returning id`,
    [personId, fullName, JSON.stringify({ fullName })],
  );
  const snapshotId = snapshot.rows[0]?.id;
  if (snapshotId === undefined) fail(new Error("The snapshot was not written"));
  await owner.query(
    `insert into app.sourcing_run_results (
       sourcing_run_id, role_id, strategy_version_id, person_id,
       profile_snapshot_id, is_net_new, eligibility, signal_scores_json,
       band, match_rank, review_disposition, code_checklist_evidence_json
     ) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, true,
       'awaiting_judgement', '{}'::jsonb, 'match', $6::integer,
       'not_reviewable', '{}'::jsonb)`,
    [
      input.runId,
      input.roleId,
      input.strategyVersionId,
      personId,
      snapshotId,
      input.index + 1,
    ],
  );
}

/** PRO-488. The audit actions the Role's search run has recorded. */
export async function readSourcingRunAuditActions(
  runId: string,
): Promise<readonly string[]> {
  return withOwnerClient("provena_e2e_run_audit_actions", async (owner) => {
    const found = await owner.query<{ action: string }>(
      `select action from app.audit_events
       where resource_type = 'sourcing_run' and resource_id = $1::uuid
       order by occurred_at, id`,
      [runId],
    );
    return found.rows.map((row) => row.action);
  });
}

/** PRO-488. The newest search run of the Role: which provider ran it, what it
 * may spend and how it stands. */
export async function readNewestSourcingRunFacts(roleId: string): Promise<
  Readonly<{
    costCapMicroUsd: string | null;
    id: string;
    requestedMatchCount: number | null;
    source: string;
    status: string;
    strategyVersionId: string;
  }>
> {
  return withOwnerClient("provena_e2e_newest_run_facts", async (owner) => {
    const found = await owner.query<{
      costCapMicroUsd: string | null;
      id: string;
      requestedMatchCount: number | null;
      source: string;
      status: string;
      strategyVersionId: string;
    }>(
      `select id, source::text as source, status::text as status,
         cost_cap_micro_usd::text as "costCapMicroUsd",
         requested_match_count::integer as "requestedMatchCount",
         strategy_version_id as "strategyVersionId"
       from app.sourcing_runs
       where role_id = $1::uuid
       order by run_number desc
       limit 1`,
      [roleId],
    );
    const row = found.rows[0];
    if (row === undefined) {
      fail(new Error(`No sourcing run exists yet for Role ${roleId}`));
    }
    return Object.freeze(row);
  });
}

/** PRO-488. How many search runs the Role has: what a refused Approve must
 * leave unchanged. */
export async function countSourcingRuns(roleId: string): Promise<number> {
  return withOwnerClient("provena_e2e_sourcing_run_count", async (owner) => {
    const found = await owner.query<{ count: number }>(
      `select count(*)::integer as count from app.sourcing_runs
       where role_id = $1::uuid`,
      [roleId],
    );
    return found.rows[0]?.count ?? 0;
  });
}

/**
 * PRO-488. Withdraws the Role Brain's approval after a proposal was made, so
 * Approve meets the refusal an unapproved Brain gives.
 */
export async function withdrawRoleBrainApproval(roleId: string): Promise<void> {
  return withOwnerClient(
    "provena_e2e_withdraw_brain_approval",
    async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        const updated = await owner.query(
          `update app.role_brains set latest_approved_version_id = null
         where role_id = $1::uuid and latest_approved_version_id is not null`,
          [roleId],
        );
        if (updated.rowCount !== 1)
          fail(new Error("No Brain approval to withdraw"));
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * PRO-488. Approves the chat's current version the way the approval door
 * leaves the pointer, for a story that needs an approved version without the
 * search the Approve button would start.
 */
export async function approveCurrentSourcingVersion(
  strategyId: string,
): Promise<void> {
  return withOwnerClient(
    "provena_e2e_approve_current_version",
    async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        const updated = await owner.query(
          `update app.strategies
         set latest_approved_version_id = current_version_id,
           lock_version = lock_version + 1
         where id = $1::uuid and current_version_id is not null`,
          [strategyId],
        );
        if (updated.rowCount !== 1) fail(new Error("No version to approve"));
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * PRO-488. A seeded search finishing while the page is open, the way the
 * worker's settlement leaves it: the run and its job complete together, so the
 * poll has something to bring in.
 */
export async function finishSeededExaSourcingRun(
  runId: string,
  finish: Readonly<{
    costMicroUsd: number;
    providerCursor?: unknown;
    stopReason: "credit_cap" | "page_cap" | "pool_exhausted" | "target_reached";
  }>,
): Promise<void> {
  return withOwnerClient("provena_e2e_finish_exa_run", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      await owner.query(
        `update app.job_runs set status = 'succeeded'::app.work_status,
           completed_at = now()
         where id = (select job_run_id from app.sourcing_runs where id = $1::uuid)`,
        [runId],
      );
      const updated = await owner.query(
        `update app.sourcing_runs
         set status = 'completed'::app.run_status, completed_at = now(),
           cost_micro_usd = $2::bigint, stop_reason = $3::text,
           provider_cursor_json = $4::jsonb
         where id = $1::uuid`,
        [
          runId,
          finish.costMicroUsd,
          finish.stopReason,
          finish.providerCursor === undefined
            ? null
            : JSON.stringify(finish.providerCursor),
        ],
      );
      if (updated.rowCount !== 1) fail(new Error("No run to finish"));
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      fail(error);
    }
  });
}

/** PRO-488. How many judge jobs a search run has: a repair that was requested
 * leaves one. */
export async function countEvaluationJobs(runId: string): Promise<number> {
  return withOwnerClient("provena_e2e_evaluation_job_count", async (owner) => {
    const found = await owner.query<{ count: number }>(
      `select count(*)::integer as count from app.job_runs
       where job_type = 'evaluate-sourcing-run-v1'
         and subject_type = 'sourcing_run' and subject_id = $1::uuid`,
      [runId],
    );
    return found.rows[0]?.count ?? 0;
  });
}

/**
 * PRO-506. A running search spending more while the page is open, the way each
 * Exa page leaves it: only the run's spend moves, so the poll has a figure to
 * show in place and nothing for the route to render again.
 */
export async function setExaRunSpend(
  runId: string,
  costMicroUsd: number,
): Promise<void> {
  return withOwnerClient("provena_e2e_exa_run_spend", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      const updated = await owner.query(
        `update app.sourcing_runs set cost_micro_usd = $2::bigint
         where id = $1::uuid`,
        [runId, costMicroUsd],
      );
      if (updated.rowCount !== 1) fail(new Error("No run to update"));
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      fail(error);
    }
  });
}

/**
 * PRO-506. Records another progress label for a turn this process already
 * claimed with markSourcingChatTurnProgress, through the same worker-only door,
 * so the turn moves from one step to the next while the page is open.
 */
export async function recordSourcingChatTurnProgress(
  jobId: string,
  claim: SourcingChatTurnLookingUpClaim,
  label: string,
): Promise<void> {
  return withWorkerClient(
    "provena_e2e_sourcing_chat_turn_next_progress",
    async (worker) => {
      await worker.query("begin");
      try {
        const progress = await worker.query<{ outcome: string }>(
          `select outcome from private.record_sourcing_chat_turn_progress(
           $1::uuid, $2::uuid, $3::text, null::text, 1::int4, 0::int4
         )`,
          [jobId, claim.claimToken, label],
        );
        if (progress.rows[0]?.outcome !== "recorded") {
          fail(
            new Error(
              `Could not record ${label} progress for job ${jobId}: ${progress.rows[0]?.outcome}`,
            ),
          );
        }
        await worker.query("commit");
      } catch (error) {
        await worker.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}
