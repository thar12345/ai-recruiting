// Fixtures for starting an autonomous sourcing cycle. A Company, a Role, its
// Brains, its switch and a finished cycle have no SQL producer a browser test can
// call, so they are written as the migrator, the way autonomous-sourcing-fixture.ts
// writes the Role and supabase/tests/314_autonomous_sourcing_cycle_targets.test.sql
// writes the same rows. The cycle itself is never written to start it: a story
// presses Start cycle, and the fixture only reads what the request door stored.
// No worker runs in these stories, so `settleCycleWithCompanies` writes what the
// worker would have: its own pgTAP file and unit tests prove the worker doors.
//
// One Company serves every call in a worker and each call adds new Roles to it:
// the Companies page lists 50 Companies by name and these Company names sort
// first, so a Company per story would push other stories' Companies off it.
// Cycles, audit and idempotency rows are history a test must not remove, and
// local and CI databases are rebuilt by `pnpm local:setup`.

import { randomUUID } from "node:crypto";

import type { Client } from "pg";

import {
  insertCompany,
  insertRole,
  withMigrator,
  type AutonomousSourcingRole,
} from "./autonomous-sourcing-fixture";

let sharedCompany:
  Promise<Readonly<{ companyId: string; companyName: string }>> | undefined;

const policyVersionId = "a5000000-0000-4000-8000-000000000001";

export type AutonomousSourcingCycleFixture = Readonly<{
  /** On, with three target companies and nothing else in the way. */
  readyRole: AutonomousSourcingRole;
  /** The Role's switch was never turned on. */
  switchedOffRole: AutonomousSourcingRole;
  /** On, but its approved Role Brain names no company. */
  noTargetsRole: AutonomousSourcingRole;
  /** On, with a cycle this month that left less than one lookup of its cap. */
  cappedRole: AutonomousSourcingRole;
  /** On, with a cycle that is still building its company list. */
  runningRole: AutonomousSourcingRole;
  /** On, ready to start, and given a search by a story after the page loads. */
  searchRole: AutonomousSourcingRole;
}>;

export type AutonomousSourcingCycleEvidence = Readonly<{
  auditActions: readonly string[];
  cycles: readonly Readonly<{
    cycleNumber: number;
    status: string;
    trigger: string;
    pinnedToApprovedBrain: boolean;
    pinnedToPolicy: boolean;
    requestedByMember: boolean;
  }>[];
  idempotencyRecords: number;
  jobRuns: readonly Readonly<{
    jobType: string;
    status: string;
    workloadLane: string;
  }>[];
  outboxEvents: readonly Readonly<{
    eventType: string;
    payloadKeys: readonly string[];
    status: string;
  }>[];
}>;

async function addTargetCompanies(
  owner: Client,
  memberId: string,
  roleId: string,
  names: readonly string[],
): Promise<void> {
  const version = await owner.query<{ versionId: string }>(
    `select latest_approved_version_id as "versionId"
       from app.role_brains where role_id = $1::uuid`,
    [roleId],
  );
  const versionId = version.rows[0]?.versionId;
  if (versionId === undefined)
    throw new Error("The Role has no approved Brain");
  for (const [ordinal, name] of names.entries()) {
    await owner.query(
      `insert into app.role_brain_items (
         role_brain_version_id, stable_key, section, display_text, ordinal,
         origin_kind, created_by_member_id
       ) values ($1::uuid, $2::text, 'target_company', $3::text, $4::integer,
         'human_authored', $5::uuid)`,
      [versionId, `target-${ordinal}`, name, ordinal, memberId],
    );
  }
}

async function switchOn(
  owner: Client,
  memberId: string,
  roleId: string,
): Promise<void> {
  await owner.query(
    `insert into app.autonomous_sourcing_settings (
       role_id, enabled, enabled_changed_by_member_id, enabled_changed_at, lock_version
     ) values ($1::uuid, true, $2::uuid, pg_catalog.now(), 1)`,
    [roleId, memberId],
  );
}

/** A cycle written as the worker would leave it, with its own job run. */
async function insertCycle(
  owner: Client,
  memberId: string,
  roleId: string,
  status: "completed" | "planning",
  costMicroUsd: number,
): Promise<string> {
  const jobRunId = randomUUID();
  const cycleId = randomUUID();
  await owner.query(
    `insert into app.job_runs (
       id, job_type, workload_lane, subject_type, subject_id, status,
       attempt_number, idempotency_key, input_json, correlation_id, completed_at
     ) values (
       $1::uuid, 'fixture-cycle-job', 'bulk', 'autonomous_sourcing_cycle',
       $2::uuid, ($3::text)::app.work_status, 1, $1::text, '{}'::jsonb, $4::uuid,
       case when $3::text = 'succeeded' then pg_catalog.now() end
     )`,
    [
      jobRunId,
      cycleId,
      status === "completed" ? "succeeded" : "pending",
      randomUUID(),
    ],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_cycles (
       id, role_id, cycle_number, status, trigger, policy_version_id,
       role_brain_version_id, job_run_id, cost_micro_usd, requested_by_member_id,
       started_at, completed_at
     ) select $1::uuid, $2::uuid,
         coalesce((select max(cycle_number) + 1 from app.autonomous_sourcing_cycles
           where role_id = $2::uuid), 1),
         $3::text, 'manual', $4::uuid, brain_row.latest_approved_version_id,
         $5::uuid, $6::bigint, $7::uuid, pg_catalog.now(),
         case when $3::text = 'completed' then pg_catalog.now() end
       from app.role_brains as brain_row where brain_row.role_id = $2::uuid`,
    [
      cycleId,
      roleId,
      status,
      policyVersionId,
      jobRunId,
      costMicroUsd,
      memberId,
    ],
  );
  return cycleId;
}

/**
 * Six Roles of one Company, each in the state one story needs. The Role titles
 * are unique per call, and the Company name sorts first on the list page.
 */
export async function createAutonomousSourcingCycleFixture(
  memberId: string,
): Promise<AutonomousSourcingCycleFixture> {
  return withMigrator(async (owner) => {
    sharedCompany ??= insertCompany(owner, memberId, true);
    const company = await sharedCompany.catch((error: unknown) => {
      sharedCompany = undefined;
      throw error;
    });
    const role = async (label: string, targets: readonly string[]) => {
      const created = await insertRole(
        owner,
        memberId,
        company.companyId,
        label,
        "active",
        "approved",
      );
      await addTargetCompanies(owner, memberId, created.roleId, targets);
      return created;
    };
    const readyRole = await role("Cycle Ready Role", [
      "Stripe, payments infrastructure",
      "Quill Data",
      "Northwind Synthetic",
    ]);
    const switchedOffRole = await role("Cycle Off Role", ["Stripe"]);
    const noTargetsRole = await role("Cycle No Targets Role", ["   "]);
    const cappedRole = await role("Cycle Capped Role", ["Stripe"]);
    const runningRole = await role("Cycle Running Role", ["Stripe"]);
    const searchRole = await role("Cycle Search Role", ["Stripe"]);
    for (const switched of [
      readyRole,
      noTargetsRole,
      cappedRole,
      runningRole,
      searchRole,
    ]) {
      await switchOn(owner, memberId, switched.roleId);
    }
    // One lookup (7,000 millionths of a dollar) over a $500 month: 499,995,000 spent.
    await insertCycle(
      owner,
      memberId,
      cappedRole.roleId,
      "completed",
      499_995_000,
    );
    await insertCycle(owner, memberId, runningRole.roleId, "planning", 0);
    return Object.freeze({
      cappedRole,
      noTargetsRole,
      readyRole,
      runningRole,
      searchRole,
      switchedOffRole,
    });
  });
}

/**
 * What the worker would leave once it finished the Role's open cycle: one company
 * the provider identified, one it did not, and the cost of both lookups.
 */
export async function settleCycleWithCompanies(
  roleId: string,
): Promise<Readonly<{ identifiedName: string; identifiedDomain: string }>> {
  return withMigrator(async (owner) => {
    const found = await owner.query<{
      cycleId: string;
      jobRunId: string;
      versionId: string;
    }>(
      `select id as "cycleId", job_run_id as "jobRunId",
         role_brain_version_id as "versionId"
       from app.autonomous_sourcing_cycles
       where role_id = $1::uuid and status not in ('completed', 'failed')`,
      [roleId],
    );
    const cycle = found.rows[0];
    if (cycle === undefined) throw new Error("The Role has no open cycle");
    const identifiedName = "Stripe, Inc.";
    const identifiedDomain = "stripe.com";
    await owner.query(
      `insert into app.autonomous_sourcing_target_companies (
         role_id, name, domain, provider_company_id, source_group, source_text,
         source_key, mentioned_in_role_brain_version_id, rank, status, status_reason
       ) values
         ($1::uuid, $2::text, $3::text, $4::text, 'mentioned',
          'Stripe, payments infrastructure', $5::text, $6::uuid, 1, 'queued', null),
         ($1::uuid, 'Quill Data', null, null, 'mentioned', 'Quill Data',
          $7::text, $6::uuid, 2, 'not_found', 'no_match')`,
      [
        roleId,
        identifiedName,
        identifiedDomain,
        `exa-${randomUUID().slice(0, 8)}`,
        randomUUID().replaceAll("-", "").padEnd(64, "0"),
        cycle.versionId,
        randomUUID().replaceAll("-", "").padEnd(64, "1"),
      ],
    );
    await owner.query(
      `update app.autonomous_sourcing_cycles
          set status = 'completed', completed_at = pg_catalog.now(),
              cost_micro_usd = 14000, started_at = pg_catalog.now()
        where id = $1::uuid`,
      [cycle.cycleId],
    );
    await owner.query(
      `update app.job_runs
          set status = 'succeeded'::app.work_status, completed_at = pg_catalog.now()
        where id = $1::uuid`,
      [cycle.jobRunId],
    );
    return Object.freeze({ identifiedDomain, identifiedName });
  });
}

/**
 * A search run on the Role, as one started elsewhere would leave it, so the
 * Role's cycle is refused while it is active.
 */
export async function seedActiveSearchRun(
  roleId: string,
  memberId: string,
): Promise<void> {
  await withMigrator(async (owner) => {
    const strategyId = randomUUID();
    const versionId = randomUUID();
    const brain = await owner.query<{ versionId: string }>(
      `select current_version_id as "versionId"
         from app.role_brains where role_id = $1::uuid`,
      [roleId],
    );
    const brainVersionId = brain.rows[0]?.versionId;
    if (brainVersionId === undefined) throw new Error("The Role has no Brain");
    await owner.query(
      `insert into app.strategies (id, role_id) values ($1::uuid, $2::uuid)`,
      [strategyId, roleId],
    );
    await owner.query(
      `insert into app.strategy_versions (
         id, strategy_id, version_number, source, role_brain_version_id,
         filters_json, filters_display_text, criteria_display_text
       ) values ($1::uuid, $2::uuid, 1, 'brain_generated'::app.strategy_version_source,
         $3::uuid, '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
         'No filters', 'No ranking criteria')`,
      [versionId, strategyId, brainVersionId],
    );
    await owner.query(
      `update app.strategies set current_version_id = $1::uuid where id = $2::uuid`,
      [versionId, strategyId],
    );
    const runId = randomUUID();
    const jobId = randomUUID();
    const correlationId = randomUUID();
    await owner.query(
      `insert into app.job_runs (
         id, job_type, workload_lane, subject_type, subject_id, status,
         attempt_number, idempotency_key, input_json, correlation_id
       ) values ($1::uuid, 'execute-sourcing-run-v1', 'bulk', 'sourcing_run',
         $2::uuid, 'processing'::app.work_status, 1, $1::text, '{}'::jsonb, $3::uuid)`,
      [jobId, runId, correlationId],
    );
    await owner.query(
      `insert into app.sourcing_runs (
         id, role_id, strategy_id, run_number, source, strategy_version_id,
         role_brain_version_id, requested_batch_size, status,
         requested_by_member_id, job_run_id, correlation_id
       ) values ($1::uuid, $2::uuid, $3::uuid, 1, 'crust_search'::app.run_source,
         $4::uuid, $5::uuid, 300, 'running'::app.run_status, $6::uuid, $7::uuid,
         $8::uuid)`,
      [
        runId,
        roleId,
        strategyId,
        versionId,
        brainVersionId,
        memberId,
        jobId,
        correlationId,
      ],
    );
  });
}

/** What the request door stored for a Role, read from the tables. */
export async function readAutonomousSourcingCycleEvidence(
  roleId: string,
): Promise<AutonomousSourcingCycleEvidence> {
  return withMigrator(async (owner) => {
    const cycles = await owner.query<{
      cycleNumber: number;
      pinnedToApprovedBrain: boolean;
      pinnedToPolicy: boolean;
      requestedByMember: boolean;
      status: string;
      trigger: string;
    }>(
      `select cycle_row.cycle_number as "cycleNumber", cycle_row.status,
         cycle_row.trigger,
         (cycle_row.role_brain_version_id = brain_row.latest_approved_version_id)
           as "pinnedToApprovedBrain",
         (cycle_row.policy_version_id = $2::uuid) as "pinnedToPolicy",
         (cycle_row.requested_by_member_id is not null) as "requestedByMember"
       from app.autonomous_sourcing_cycles as cycle_row
       join app.role_brains as brain_row on brain_row.role_id = cycle_row.role_id
       where cycle_row.role_id = $1::uuid
       order by cycle_row.cycle_number`,
      [roleId, policyVersionId],
    );
    const jobRuns = await owner.query<{
      jobType: string;
      status: string;
      workloadLane: string;
    }>(
      `select job_row.job_type as "jobType", job_row.status::text as status,
         job_row.workload_lane as "workloadLane"
       from app.job_runs as job_row
       join app.autonomous_sourcing_cycles as cycle_row
         on cycle_row.job_run_id = job_row.id
       where cycle_row.role_id = $1::uuid
       order by cycle_row.cycle_number`,
      [roleId],
    );
    const outbox = await owner.query<{
      eventType: string;
      payloadKeys: string[];
      status: string;
    }>(
      `select event_row.event_type as "eventType", event_row.status::text as status,
         array(select key from pg_catalog.jsonb_object_keys(event_row.payload_json) as key
           order by key) as "payloadKeys"
       from app.outbox_events as event_row
       join app.autonomous_sourcing_cycles as cycle_row
         on cycle_row.id = event_row.aggregate_id
       where cycle_row.role_id = $1::uuid
       order by cycle_row.cycle_number`,
      [roleId],
    );
    const audit = await owner.query<{ action: string }>(
      `select audit_row.action from app.audit_events as audit_row
       join app.autonomous_sourcing_cycles as cycle_row
         on cycle_row.id = audit_row.resource_id
       where cycle_row.role_id = $1::uuid
         and audit_row.resource_type = 'autonomous_sourcing_cycle'
       order by audit_row.occurred_at, audit_row.recorded_at`,
      [roleId],
    );
    const idempotency = await owner.query<{ count: string }>(
      `select count(*)::text as count from app.idempotency_records
        where scope = $1::text`,
      [`autonomous_sourcing.cycle:${roleId}`],
    );
    return Object.freeze({
      auditActions: Object.freeze(audit.rows.map((row) => row.action)),
      cycles: Object.freeze(cycles.rows.map((row) => Object.freeze(row))),
      idempotencyRecords: Number(idempotency.rows[0]?.count ?? "0"),
      jobRuns: Object.freeze(jobRuns.rows.map((row) => Object.freeze(row))),
      outboxEvents: Object.freeze(
        outbox.rows.map((row) =>
          Object.freeze({
            ...row,
            payloadKeys: Object.freeze(row.payloadKeys),
          }),
        ),
      ),
    });
  });
}
