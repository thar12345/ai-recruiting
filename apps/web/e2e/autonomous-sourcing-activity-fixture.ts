// Fixtures for the Activity page. What a cycle cost, the rows that cost sits in, and the
// spend outside cycles have no SQL producer a browser test can call: the paid doors are
// worker doors no story runs. So they are written as the migrator, the way the worker's
// doors leave them and supabase/tests/339_autonomous_sourcing_activity.test.sql writes
// the same rows, always so that a cycle's search and agent costs add up to its stored
// cost, which the page refuses to show otherwise. What a story presses (Save cap) is
// never written here: the fixture only reads what the cap door stored.
//
// One Company serves every call in a worker, and each call adds one Role to it. Cycles,
// results, decisions, settings and audit rows are history a test must not remove, and
// local and CI databases are rebuilt by `pnpm local:setup`.

import { randomUUID } from "node:crypto";

import type { Client } from "pg";

import { rejectWaitingResults } from "./autonomous-sourcing-advance-fixture";
import {
  insertQueuedTarget,
  switchOn,
  targetCompaniesPromptId,
} from "./autonomous-sourcing-cycle-fixture";
import {
  insertCompany,
  insertRole,
  withMigrator,
  type AutonomousSourcingRole,
} from "./autonomous-sourcing-fixture";
import { insertReviewRole } from "./autonomous-sourcing-review-fixture";

let sharedCompany:
  Promise<Readonly<{ companyId: string; companyName: string }>> | undefined;

export type AutonomousSourcingActivityKind =
  /** One cycle whose search and agent costs are all known, with two people shown and one decided. */
  | "spend"
  /** One cycle whose search cost and agent cost were never reported or calculated. */
  | "unknown"
  /** Spend this month outside cycles: a target list build and a Member company check. */
  | "outside"
  /** An ended cycle that spent 5 dollars, so a cap of 1 dollar is below its spend. */
  | "cap"
  /** Switched on, with no cycle yet. */
  | "empty";

export type AutonomousSourcingActivityEvidence = Readonly<{
  auditActions: readonly string[];
  idempotencyRecords: number;
  lockVersion: number;
  monthlyCapMicroUsd: string | null;
  pauseReason: string | null;
}>;

/** An AI run as the doors store one: calculated with a cost, or settled with no calculated cost. */
async function insertAiRun(
  owner: Client,
  capability: string,
  key: string,
  status: "calculated" | "unknown",
  costMicroUsd: number | null,
): Promise<string> {
  const runId = randomUUID();
  await owner.query(
    `insert into app.ai_runs (
       id, capability, prompt_version_id, provider, model, status, idempotency_key,
       input_manifest_json, started_at, completed_at, cost_calculation_status,
       cost_micro_usd, cost_minor
     ) select $1::uuid, $2::text, prompt_row.id, 'openai', 'fixture-model',
         case when $4::text = 'unknown' then 'failed'::app.work_status
           else 'succeeded'::app.work_status end,
         $3::text, '{"schemaVersion": 1}'::jsonb, pg_catalog.now(), pg_catalog.now(),
         $4::text, $5::bigint,
         case when $5::bigint is null then 0
           else pg_catalog.ceil($5::bigint::numeric / 10000)::bigint end
       from app.ai_prompt_versions as prompt_row
       where prompt_row.capability = $2::text
       order by (prompt_row.activated_at is not null and prompt_row.retired_at is null) desc,
         prompt_row.created_at limit 1`,
    [runId, capability, key, status, costMicroUsd],
  );
  return runId;
}

/**
 * The Role's one completed cycle with its counts and its cost written the way the doors
 * write them: the cycle's search is settled for the given cost, its persona row holds the
 * agent cost, and the cycle row holds their sum.
 */
async function insertCycleSpend(
  owner: Client,
  roleId: string,
  input: Readonly<{
    agentCostMicroUsd: number;
    agentRun: "calculated" | "unknown";
    searchCostMicroUsd: number;
    searchCostReported: boolean;
    counts: Readonly<{
      companiesPlanned: number;
      judged: number;
      profilesFound: number;
      queued: number;
      searches: number;
    }>;
  }>,
): Promise<void> {
  const cycle = await owner.query<{
    cycleId: string;
    searchId: string;
    targetId: string;
    versionId: string;
  }>(
    `select cycle_row.id as "cycleId", search_row.id as "searchId",
       search_row.target_company_id as "targetId",
       search_row.persona_version_id as "versionId"
     from app.autonomous_sourcing_cycles as cycle_row
     join app.autonomous_sourcing_searches as search_row on search_row.cycle_id = cycle_row.id
     where cycle_row.role_id = $1::uuid
     order by cycle_row.cycle_number desc limit 1`,
    [roleId],
  );
  const row = cycle.rows[0];
  if (row === undefined) throw new Error("The Role has no cycle with a search");
  await owner.query(
    `update app.autonomous_sourcing_searches set
       status = 'persisted', query_text = 'Staff Engineer London', num_results = 5,
       dispatched_at = pg_catalog.now(), settled_at = pg_catalog.now(),
       returned_count = $3::integer,
       drop_counts_json = '{"quarantined": 0, "employer": 0, "title": 0, "location": 0, "experience": 0, "tenure": 0, "suppressed": 0, "pipeline": 0, "duplicate": 0, "identityConflict": 0, "redactedProfile": 0}'::jsonb,
       cost_micro_usd = $2::bigint, cost_reported = $4::boolean
     where id = $1::uuid`,
    [
      row.searchId,
      input.searchCostMicroUsd,
      input.counts.profilesFound,
      input.searchCostReported,
    ],
  );
  const personaId = randomUUID();
  const runId = await insertAiRun(
    owner,
    "autonomous_sourcing_persona",
    `autonomous-sourcing-persona:${personaId}:1`,
    input.agentRun,
    input.agentRun === "calculated" ? input.agentCostMicroUsd : null,
  );
  await owner.query(
    `insert into app.autonomous_sourcing_cycle_personas (
       id, role_id, cycle_id, target_company_id, rank, status, persona_version_id,
       attempt_count, last_ai_run_id, cost_micro_usd, settled_at
     ) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 1, 'ready', $5::uuid, 1,
       $6::uuid, $7::bigint, pg_catalog.now())`,
    [
      personaId,
      roleId,
      row.cycleId,
      row.targetId,
      row.versionId,
      runId,
      input.agentCostMicroUsd,
    ],
  );
  await owner.query(
    `update app.autonomous_sourcing_cycles set
       companies_planned = $2::integer, searches_count = $3::integer,
       profiles_found = $4::integer, judged_count = $5::integer,
       queued_count = $6::integer, cost_micro_usd = $7::bigint
     where id = $1::uuid`,
    [
      row.cycleId,
      input.counts.companiesPlanned,
      input.counts.searches,
      input.counts.profilesFound,
      input.counts.judged,
      input.counts.queued,
      input.searchCostMicroUsd + input.agentCostMicroUsd,
    ],
  );
}

/** This month's company list build with a calculated agent cost, and one Member company check. */
async function insertOutsideSpend(
  owner: Client,
  companyId: string,
  roleId: string,
): Promise<void> {
  const jobRunId = randomUUID();
  const buildId = randomUUID();
  await owner.query(
    `insert into app.job_runs (
       id, job_type, workload_lane, subject_type, subject_id, status,
       attempt_number, idempotency_key, input_json, correlation_id, completed_at
     ) values ($1::uuid, 'fixture-activity-job', 'bulk', 'activity_fixture',
       $2::uuid, 'succeeded'::app.work_status, 1, $1::text, '{}'::jsonb, $3::uuid,
       pg_catalog.now())`,
    [jobRunId, buildId, randomUUID()],
  );
  const runId = await insertAiRun(
    owner,
    "autonomous_sourcing_target_companies",
    `autonomous-sourcing-target-list:${buildId}`,
    "calculated",
    25_000,
  );
  await owner.query(
    `insert into app.autonomous_sourcing_target_list_builds (
       id, role_id, trigger_kind, role_brain_version_id, company_brain_version_id,
       job_run_id, status, ai_cost_micro_usd, prompt_version_id, ai_run_id, completed_at
     ) select $1::uuid, $2::uuid, 'inputs_changed', brain_row.latest_approved_version_id,
         (select company_brain_row.current_version_id from app.company_brains as company_brain_row
           where company_brain_row.company_id = $3::uuid),
         $4::uuid, 'completed', 25000, $5::uuid, $6::uuid, pg_catalog.now()
       from app.role_brains as brain_row where brain_row.role_id = $2::uuid`,
    [buildId, roleId, companyId, jobRunId, targetCompaniesPromptId, runId],
  );
  const version = await owner.query<{ versionId: string }>(
    `select latest_approved_version_id as "versionId"
       from app.role_brains where role_id = $1::uuid`,
    [roleId],
  );
  const versionId = version.rows[0]?.versionId;
  if (versionId === undefined)
    throw new Error("The Role has no approved Brain");
  const targetId = await insertQueuedTarget(
    owner,
    roleId,
    "Checked Synthetic",
    "checked.example.test",
    9,
    versionId,
  );
  await owner.query(
    `insert into app.autonomous_sourcing_company_lookups (
       role_id, cycle_id, target_company_id, query_text, status, cost_micro_usd,
       cost_reported, settled_at
     ) values ($1::uuid, null, $2::uuid, 'Checked Synthetic', 'resolved', 9000, true,
       pg_catalog.now())`,
    [roleId, targetId],
  );
}

/**
 * One Role of the shared Company in the state a story needs. A story creates only its own
 * Role, because every active Role of every story shows on the one list the other
 * autonomous sourcing stories open.
 */
export async function createAutonomousSourcingActivityRole(
  memberId: string,
  kind: AutonomousSourcingActivityKind,
): Promise<AutonomousSourcingRole> {
  const created = await withMigrator(async (owner) => {
    sharedCompany ??= insertCompany(owner, memberId, true);
    const company = await sharedCompany.catch((error: unknown) => {
      sharedCompany = undefined;
      throw error;
    });
    if (kind === "empty") {
      const empty = await insertRole(
        owner,
        memberId,
        company.companyId,
        "Activity Empty Role",
        "active",
        "approved",
      );
      await switchOn(owner, memberId, empty.roleId);
      return empty;
    }
    const people =
      kind === "spend"
        ? ([
            { judgedMinutesAgo: 5, name: "Alex Spend One", verdict: "strong" },
            { judgedMinutesAgo: 4, name: "Blake Spend Two", verdict: "maybe" },
          ] as const)
        : [];
    const reviewRole = await insertReviewRole(
      owner,
      memberId,
      company,
      `Activity ${kind} Role`,
      people,
    );
    await switchOn(owner, memberId, reviewRole.roleId);
    if (kind === "spend") {
      await insertCycleSpend(owner, reviewRole.roleId, {
        agentCostMicroUsd: 70_000,
        agentRun: "calculated",
        counts: {
          companiesPlanned: 4,
          judged: 2,
          profilesFound: 30,
          queued: 2,
          searches: 1,
        },
        searchCostMicroUsd: 20_000,
        searchCostReported: true,
      });
    } else if (kind === "unknown") {
      await insertCycleSpend(owner, reviewRole.roleId, {
        agentCostMicroUsd: 100_000,
        agentRun: "unknown",
        counts: {
          companiesPlanned: 3,
          judged: 0,
          profilesFound: 12,
          queued: 0,
          searches: 1,
        },
        searchCostMicroUsd: 14_000,
        searchCostReported: false,
      });
    } else if (kind === "cap") {
      await insertCycleSpend(owner, reviewRole.roleId, {
        agentCostMicroUsd: 0,
        agentRun: "calculated",
        counts: {
          companiesPlanned: 4,
          judged: 0,
          profilesFound: 30,
          queued: 0,
          searches: 1,
        },
        searchCostMicroUsd: 5_000_000,
        searchCostReported: true,
      });
    } else {
      await insertOutsideSpend(owner, company.companyId, reviewRole.roleId);
    }
    return reviewRole;
  });
  // The decision has its own transaction, so it runs once the Role's rows are committed.
  if (kind === "spend") {
    await rejectWaitingResults(created.roleId, memberId, 1);
  }
  return created;
}

const activityActions = new Set([
  "autonomous_sourcing.monthly_cap_changed",
  "autonomous_sourcing.paused",
  "autonomous_sourcing.unpaused",
]);

export async function readAutonomousSourcingActivityEvidence(
  roleId: string,
): Promise<AutonomousSourcingActivityEvidence> {
  return withMigrator(async (owner) => {
    const settings = await owner.query<{
      cap: string | null;
      lockVersion: string;
      pauseReason: string | null;
    }>(
      `select monthly_cap_micro_usd::text as cap, lock_version::text as "lockVersion",
         pause_reason as "pauseReason"
       from app.autonomous_sourcing_settings where role_id = $1::uuid`,
      [roleId],
    );
    const audit = await owner.query<{ action: string }>(
      `select action from app.audit_events
        where resource_id = $1::uuid and resource_type = 'role'
        order by occurred_at, recorded_at,
          case when action = 'autonomous_sourcing.monthly_cap_changed' then 0 else 1 end`,
      [roleId],
    );
    const idempotency = await owner.query<{ count: string }>(
      `select count(*)::text as count from app.idempotency_records where scope = $1::text`,
      [`autonomous_sourcing.monthly_cap:${roleId}`],
    );
    const row = settings.rows[0];
    if (row === undefined) throw new Error("The Role has no settings row");
    return Object.freeze({
      auditActions: Object.freeze(
        audit.rows
          .map((entry) => entry.action)
          .filter((action) => activityActions.has(action)),
      ),
      idempotencyRecords: Number(idempotency.rows[0]?.count ?? "0"),
      lockVersion: Number(row.lockVersion),
      monthlyCapMicroUsd: row.cap,
      pauseReason: row.pauseReason,
    });
  });
}
