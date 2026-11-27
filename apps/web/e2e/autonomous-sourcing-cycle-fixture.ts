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
// local and CI databases are rebuilt by `pnpm local:setup`. Persona versions are
// immutable, so the Searches fixture leaves its rows for the same reason.

import { randomUUID } from "node:crypto";

import type { Client } from "pg";

import {
  insertCompany,
  insertRole,
  seedTargetStageFacts,
  withMigrator,
  type AutonomousSourcingRole,
} from "./autonomous-sourcing-fixture";

let sharedCompany:
  Promise<Readonly<{ companyId: string; companyName: string }>> | undefined;

const policyVersionId = "a5000000-0000-4000-8000-000000000001";
// Version 2 of each prompt: the migrations leave it the active row, and version 1 retired.
export const personaPromptId = "a6000000-0000-4000-8000-000000000002";
export const targetCompaniesPromptId = "a8000000-0000-4000-8000-000000000002";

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
  /** On, with a cycle that is searching for people at its companies. */
  searchingRole: AutonomousSourcingRole;
  /** On, with a finished cycle that waited too long for a normal search. */
  searchStoppedRole: AutonomousSourcingRole;
  /** On, with a cycle that is judging the profiles it found. */
  judgingRole: AutonomousSourcingRole;
  /** On, with a finished cycle that ended before the judging step was switched on. */
  judgeUnavailableRole: AutonomousSourcingRole;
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

export async function switchOn(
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
export async function insertCycle(
  owner: Client,
  memberId: string,
  roleId: string,
  status: "completed" | "planning" | "searching" | "judging",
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
 * Ten Roles of one Company, each in the state one story needs. The Role titles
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
    const searchingRole = await role("Cycle Searching Role", ["Stripe"]);
    const searchStoppedRole = await role("Cycle Search Stopped Role", [
      "Stripe",
    ]);
    const judgingRole = await role("Cycle Judging Role", ["Stripe"]);
    const judgeUnavailableRole = await role("Cycle Judge Unavailable Role", [
      "Stripe",
    ]);
    for (const switched of [
      readyRole,
      noTargetsRole,
      cappedRole,
      runningRole,
      searchRole,
      searchingRole,
      searchStoppedRole,
      judgingRole,
      judgeUnavailableRole,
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
    await insertCycle(owner, memberId, searchingRole.roleId, "searching", 0);
    const stopped = await insertCycle(
      owner,
      memberId,
      searchStoppedRole.roleId,
      "completed",
      0,
    );
    await owner.query(
      `update app.autonomous_sourcing_cycles
          set stop_reason = 'sourcing_search_active' where id = $1::uuid`,
      [stopped],
    );
    await insertCycle(owner, memberId, judgingRole.roleId, "judging", 0);
    const unavailable = await insertCycle(
      owner,
      memberId,
      judgeUnavailableRole.roleId,
      "completed",
      0,
    );
    await owner.query(
      `update app.autonomous_sourcing_cycles
          set stop_reason = 'judge_prompt_unavailable' where id = $1::uuid`,
      [unavailable],
    );
    return Object.freeze({
      cappedRole,
      judgeUnavailableRole,
      judgingRole,
      noTargetsRole,
      readyRole,
      runningRole,
      searchRole,
      searchStoppedRole,
      searchingRole,
      switchedOffRole,
    });
  });
}

/**
 * A switched-on Role with target companies whose approved Role Brain has no seniority band, so
 * no cycle can start. It is made only by the story that needs it, because the Autonomous
 * sourcing page lists the first 500 active Roles and every call of the fixture above adds Roles.
 */
export async function createAutonomousSourcingNoBandRoleFixture(
  memberId: string,
): Promise<AutonomousSourcingRole> {
  return withMigrator(async (owner) => {
    sharedCompany ??= insertCompany(owner, memberId, true);
    const company = await sharedCompany.catch((error: unknown) => {
      sharedCompany = undefined;
      throw error;
    });
    const created = await insertRole(
      owner,
      memberId,
      company.companyId,
      "Cycle No Band Role",
      "active",
      "approved",
      "none",
    );
    await addTargetCompanies(owner, memberId, created.roleId, [
      "Stripe",
      "Quill Data",
      "Northwind Synthetic",
    ]);
    await switchOn(owner, memberId, created.roleId);
    return created;
  });
}

/**
 * The source row the cycle claim writes for a mentioned company: its reason is
 * the Role Brain item text, at the item's place in the list (ordinal 1 is the
 * item at position 0). A Role whose Brain has no item there gets one, so the row
 * can point at it.
 */
export async function insertMentionedSource(
  owner: Client,
  input: Readonly<{
    ordinal: number;
    reason: string;
    roleId: string;
    targetId: string;
    versionId: string;
  }>,
): Promise<void> {
  const found = await owner.query<{ id: string }>(
    `select id from app.role_brain_items
      where role_brain_version_id = $1::uuid and section = 'target_company'
        and ordinal = $2::integer - 1`,
    [input.versionId, input.ordinal],
  );
  let itemId = found.rows[0]?.id;
  if (itemId === undefined) {
    itemId = randomUUID();
    await owner.query(
      `insert into app.role_brain_items (
         id, role_brain_version_id, stable_key, section, display_text, ordinal,
         origin_kind, created_by_member_id
       ) select $1::uuid, version_row.id, 'target-fixture-' || $1::text,
           'target_company', $3::text,
           (select coalesce(max(item_row.ordinal), -1) + 1
              from app.role_brain_items as item_row
             where item_row.role_brain_version_id = version_row.id
               and item_row.section = 'target_company'),
           'human_authored', version_row.created_by_member_id
         from app.role_brain_versions as version_row where version_row.id = $2::uuid`,
      [itemId, input.versionId, input.reason],
    );
  }
  await owner.query(
    `insert into app.autonomous_sourcing_target_company_sources (
       role_id, target_company_id, source_group, reason, ordinal, role_brain_item_id
     ) values ($1::uuid, $2::uuid, 'mentioned', $3::text, $4::integer, $5::uuid)`,
    [input.roleId, input.targetId, input.reason, input.ordinal, itemId],
  );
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
    const identifiedProviderId = `exa-${randomUUID().slice(0, 8)}`;
    const inserted = await owner.query<{ id: string; rank: number }>(
      `insert into app.autonomous_sourcing_target_companies (
         role_id, name, domain, provider_company_id, source_group, source_text,
         source_key, mentioned_in_role_brain_version_id, rank, status, status_reason
       ) values
         ($1::uuid, $2::text, $3::text, $4::text, 'mentioned',
          'Stripe, payments infrastructure', $5::text, $6::uuid, 1, 'queued', null),
         ($1::uuid, 'Quill Data', null, null, 'mentioned', 'Quill Data',
          $7::text, $6::uuid, 2, 'not_found', 'no_match')
       returning id, rank`,
      [
        roleId,
        identifiedName,
        identifiedDomain,
        identifiedProviderId,
        randomUUID().replaceAll("-", "").padEnd(64, "0"),
        cycle.versionId,
        randomUUID().replaceAll("-", "").padEnd(64, "1"),
      ],
    );
    await seedTargetStageFacts(owner, identifiedProviderId);
    const reasons = ["Stripe, payments infrastructure", "Quill Data"];
    for (const target of inserted.rows) {
      await insertMentionedSource(owner, {
        ordinal: target.rank,
        reason: reasons[target.rank - 1] ?? "",
        roleId,
        targetId: target.id,
        versionId: cycle.versionId,
      });
    }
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

export type AutonomousSourcingSearchesFixture = Readonly<{
  /**
   * Three completed cycles. The latest reused one company's persona (version 2,
   * written by cycle 2), skipped one for a protected attribute and never reached
   * a third.
   */
  personasRole: AutonomousSourcingRole;
  /** The company whose persona the latest cycle reused, and its sentence parts. */
  readyCompany: Readonly<{
    name: string;
    domain: string;
    titles: readonly string[];
  }>;
  skippedCompanyName: string;
  notReachedCompanyName: string;
  /** A completed cycle that ended because the persona prompt is not switched on. */
  notAvailableRole: AutonomousSourcingRole;
  /** On, with no cycle at all. */
  noCycleRole: AutonomousSourcingRole;
}>;

/**
 * Migrations activate the persona and target company prompts, so a story about the
 * switched-off state turns the active one off for `operation` alone and puts the row back
 * exactly as it was, even when the operation throws. The browser suite runs one
 * worker, so no other story reads the prompt in between. Lifecycle timestamps
 * are one-way for every login, so both writes run with triggers off as the owner.
 */
export async function withPromptInactive<T>(
  promptId: string,
  operation: () => Promise<T>,
): Promise<T> {
  const asOwnerWithoutTriggers = <R>(write: (owner: Client) => Promise<R>) =>
    withMigrator(async (owner) => {
      await owner.query("reset role");
      await owner.query("set local session_replication_role = replica");
      await owner.query("set local role provena_migrator");
      return write(owner);
    });
  const previous = await asOwnerWithoutTriggers(async (owner) => {
    const found = await owner.query<{
      activated_at: string | null;
      retired_at: string | null;
    }>(
      `select activated_at::text as activated_at, retired_at::text as retired_at
         from app.ai_prompt_versions where id = $1::uuid`,
      [promptId],
    );
    const lifecycle = found.rows[0];
    if (lifecycle === undefined) throw new Error("The prompt is not seeded");
    await owner.query(
      `update app.ai_prompt_versions set activated_at = null where id = $1::uuid`,
      [promptId],
    );
    return lifecycle;
  });
  try {
    return await operation();
  } finally {
    await asOwnerWithoutTriggers(async (owner) => {
      await owner.query(
        `update app.ai_prompt_versions
            set activated_at = $2::timestamptz, retired_at = $3::timestamptz
          where id = $1::uuid`,
        [promptId, previous.activated_at, previous.retired_at],
      );
    });
  }
}

async function insertPersonaRun(owner: Client): Promise<string> {
  const runId = randomUUID();
  await owner.query(
    `insert into app.ai_runs (
       id, capability, prompt_version_id, provider, model, status,
       idempotency_key, input_manifest_json, completed_at
     ) values (
       $1::uuid, 'autonomous_sourcing_persona',
       $3::uuid, 'openai', 'gpt-5.6-luna',
       'succeeded'::app.work_status, $2::text, '{}'::jsonb, pg_catalog.now()
     )`,
    [runId, `fixture-persona-${runId}`, personaPromptId],
  );
  return runId;
}

export async function insertQueuedTarget(
  owner: Client,
  roleId: string,
  name: string,
  domain: string,
  rank: number,
  versionId: string,
): Promise<string> {
  const targetId = randomUUID();
  const providerCompanyId = `exa-${randomUUID().slice(0, 8)}`;
  await owner.query(
    `insert into app.autonomous_sourcing_target_companies (
       id, role_id, name, domain, provider_company_id, source_group, source_text,
       source_key, mentioned_in_role_brain_version_id, rank, status
     ) values ($1::uuid, $2::uuid, $3::text, $4::text, $5::text, 'mentioned',
       $3::text, $6::text, $7::uuid, $8::integer, 'queued')`,
    [
      targetId,
      roleId,
      name,
      domain,
      providerCompanyId,
      randomUUID().replaceAll("-", "").padEnd(64, "2"),
      versionId,
      rank,
    ],
  );
  await seedTargetStageFacts(owner, providerCompanyId);
  await insertMentionedSource(owner, {
    ordinal: rank,
    reason: name,
    roleId,
    targetId,
    versionId,
  });
  return targetId;
}

/** An immutable agent persona for a company, written by the given cycle. */
export async function insertAgentPersona(
  owner: Client,
  input: Readonly<{
    cycleId: string;
    providerCompanyId: string;
    roleId: string;
    targetId: string;
    titles: readonly string[];
    versionId: string;
    versionNumber: number;
  }>,
): Promise<string> {
  const personaId = randomUUID();
  const runId = await insertPersonaRun(owner);
  const rationale = "Engineers who run payment systems at scale.";
  await owner.query(
    `insert into app.autonomous_sourcing_persona_versions (
       id, role_id, target_company_id, version_number, origin, schema_version,
       persona_json, rationale, ai_run_id, cycle_id, role_brain_version_id
     ) values ($1::uuid, $2::uuid, $3::uuid, $4::integer, 'agent', 1, $5::jsonb,
       $6::text, $7::uuid, $8::uuid, $9::uuid)`,
    [
      personaId,
      input.roleId,
      input.targetId,
      input.versionNumber,
      JSON.stringify({
        company: {
          providerCompanyId: input.providerCompanyId,
          targetCompanyId: input.targetId,
        },
        education: null,
        employment: "current",
        experienceYears: { max: 12, min: 5 },
        locations: ["London", "Manchester"],
        minTenureMonths: 12,
        rationale,
        schemaVersion: 1,
        sourceGroup: "mentioned",
        titles: input.titles,
      }),
      rationale,
      runId,
      input.cycleId,
      input.versionId,
    ],
  );
  return personaId;
}

/**
 * Three Roles of the shared Company for the Searches stories. The rows are what
 * the worker would leave; its own pgTAP file and unit tests prove the doors.
 */
export async function createAutonomousSourcingSearchesFixture(
  memberId: string,
): Promise<AutonomousSourcingSearchesFixture> {
  return withMigrator(async (owner) => {
    sharedCompany ??= insertCompany(owner, memberId, true);
    const company = await sharedCompany.catch((error: unknown) => {
      sharedCompany = undefined;
      throw error;
    });
    const newRole = async (label: string) => {
      const created = await insertRole(
        owner,
        memberId,
        company.companyId,
        label,
        "active",
        "approved",
      );
      await switchOn(owner, memberId, created.roleId);
      return created;
    };
    const personasRole = await newRole("Searches Personas Role");
    const notAvailableRole = await newRole("Searches Not Available Role");
    const noCycleRole = await newRole("Searches No Cycle Role");

    const version = await owner.query<{ versionId: string }>(
      `select latest_approved_version_id as "versionId"
         from app.role_brains where role_id = $1::uuid`,
      [personasRole.roleId],
    );
    const versionId = version.rows[0]?.versionId;
    if (versionId === undefined)
      throw new Error("The Role has no approved Brain");

    const readyCompany = Object.freeze({
      domain: "northwind.example.test",
      name: "Northwind Synthetic",
      titles: Object.freeze(["Staff Engineer", "Engineering Manager"]),
    });
    const skippedCompanyName = "Quillfeather Analytics";
    const notReachedCompanyName = "Harbor Synthetic";
    const readyId = await insertQueuedTarget(
      owner,
      personasRole.roleId,
      readyCompany.name,
      readyCompany.domain,
      1,
      versionId,
    );
    const skippedId = await insertQueuedTarget(
      owner,
      personasRole.roleId,
      skippedCompanyName,
      "quillfeather.example.test",
      2,
      versionId,
    );
    const notReachedId = await insertQueuedTarget(
      owner,
      personasRole.roleId,
      notReachedCompanyName,
      "harbor.example.test",
      3,
      versionId,
    );
    const providerIds = await owner.query<{ id: string; providerId: string }>(
      `select id, provider_company_id as "providerId"
         from app.autonomous_sourcing_target_companies where role_id = $1::uuid`,
      [personasRole.roleId],
    );
    const providerOf = (id: string) =>
      providerIds.rows.find((row) => row.id === id)?.providerId ?? "";

    const first = await insertCycle(
      owner,
      memberId,
      personasRole.roleId,
      "completed",
      0,
    );
    const second = await insertCycle(
      owner,
      memberId,
      personasRole.roleId,
      "completed",
      0,
    );
    const third = await insertCycle(
      owner,
      memberId,
      personasRole.roleId,
      "completed",
      0,
    );
    await insertAgentPersona(owner, {
      cycleId: first,
      providerCompanyId: providerOf(readyId),
      roleId: personasRole.roleId,
      targetId: readyId,
      titles: ["Software Engineer"],
      versionId,
      versionNumber: 1,
    });
    const reusedPersonaId = await insertAgentPersona(owner, {
      cycleId: second,
      providerCompanyId: providerOf(readyId),
      roleId: personasRole.roleId,
      targetId: readyId,
      titles: readyCompany.titles,
      versionId,
      versionNumber: 2,
    });
    await owner.query(
      `insert into app.autonomous_sourcing_cycle_personas (
         role_id, cycle_id, target_company_id, rank, status, persona_version_id,
         persona_reused, attempt_count, skip_reason, settled_at
       ) values
         ($1::uuid, $2::uuid, $3::uuid, 1, 'ready', $4::uuid, true, 0, null,
          pg_catalog.now()),
         ($1::uuid, $2::uuid, $5::uuid, 2, 'skipped', null, false, 2,
          'protected_attribute', pg_catalog.now()),
         ($1::uuid, $2::uuid, $6::uuid, 3, 'not_reached', null, false, 0, null,
          pg_catalog.now())`,
      [
        personasRole.roleId,
        third,
        readyId,
        reusedPersonaId,
        skippedId,
        notReachedId,
      ],
    );
    await owner.query(
      `update app.autonomous_sourcing_cycles
          set companies_planned = 1, personas_planned_at = pg_catalog.now()
        where id = $1::uuid`,
      [third],
    );

    const stopped = await insertCycle(
      owner,
      memberId,
      notAvailableRole.roleId,
      "completed",
      0,
    );
    await owner.query(
      `update app.autonomous_sourcing_cycles
          set stop_reason = 'persona_prompt_unavailable' where id = $1::uuid`,
      [stopped],
    );
    return Object.freeze({
      noCycleRole,
      notAvailableRole,
      notReachedCompanyName,
      personasRole,
      readyCompany,
      skippedCompanyName,
    });
  });
}

export type AutonomousSourcingCompaniesFixture = Readonly<{
  /** On, with a finished cycle and six companies in every state the list words. */
  listRole: AutonomousSourcingRole;
  /** The listed companies, in the order the page must show them. */
  listedNames: Readonly<{
    excluded: string;
    notIdentified: string;
    notSearched: string;
    pinned: string;
    searched: string;
    waiting: string;
  }>;
  /** Switched off, with a finished cycle that listed two companies. */
  offRole: AutonomousSourcingRole;
  /** Switched off and never run. */
  offEmptyRole: AutonomousSourcingRole;
  /** On, with no cycle yet. */
  noCycleRole: AutonomousSourcingRole;
}>;

type ListedTarget = Readonly<{
  excluded?: boolean;
  name: string;
  ordinal: number;
  pinned?: boolean;
  status: "queued" | "not_found" | "pending_lookup";
}>;

async function insertListedTarget(
  owner: Client,
  roleId: string,
  versionId: string,
  target: ListedTarget,
): Promise<string> {
  const targetId = randomUUID();
  const identified = target.status === "queued";
  await owner.query(
    `insert into app.autonomous_sourcing_target_companies (
       id, role_id, name, domain, provider_company_id, source_group, source_text,
       source_key, mentioned_in_role_brain_version_id, rank, status, status_reason,
       pinned, excluded, pinned_at, removed_at
     ) values ($1::uuid, $2::uuid, $3::text, $4::text, $5::text, 'mentioned',
       $3::text, $6::text, $7::uuid, $8::integer, $9::text, $10::text,
       $11::boolean, $12::boolean,
       case when $11::boolean then now() end,
       case when $12::boolean then now() end)`,
    [
      targetId,
      roleId,
      target.name,
      identified ? `${targetId.slice(0, 8)}.example.test` : null,
      identified ? `exa-${targetId.slice(0, 8)}` : null,
      randomUUID().replaceAll("-", "").padEnd(64, "3"),
      versionId,
      target.ordinal,
      target.status,
      target.status === "not_found" ? "no_match" : null,
      target.pinned ?? false,
      target.excluded ?? false,
    ],
  );
  if (identified) {
    await seedTargetStageFacts(owner, `exa-${targetId.slice(0, 8)}`);
  }
  await insertMentionedSource(owner, {
    ordinal: target.ordinal,
    reason: target.name,
    roleId,
    targetId,
    versionId,
  });
  return targetId;
}

/**
 * Four Roles of the shared Company for the Companies stories. The rows are what
 * the worker would leave; its own pgTAP file and unit tests prove the doors.
 */
export async function createAutonomousSourcingCompaniesFixture(
  memberId: string,
): Promise<AutonomousSourcingCompaniesFixture> {
  return withMigrator(async (owner) => {
    sharedCompany ??= insertCompany(owner, memberId, true);
    const company = await sharedCompany.catch((error: unknown) => {
      sharedCompany = undefined;
      throw error;
    });
    const listedNames = Object.freeze({
      excluded: "Dogwood Synthetic",
      notIdentified: "Cedar Synthetic",
      notSearched: "Birch Synthetic",
      pinned: "Fir Synthetic",
      searched: "Alder Synthetic",
      waiting: "Elm Synthetic",
    });
    const names = [
      listedNames.searched,
      listedNames.notSearched,
      listedNames.notIdentified,
      listedNames.excluded,
      listedNames.waiting,
      listedNames.pinned,
    ];
    const newRole = async (label: string, targets: readonly string[]) => {
      const created = await insertRole(
        owner,
        memberId,
        company.companyId,
        label,
        "active",
        "approved",
      );
      await addTargetCompanies(owner, memberId, created.roleId, targets);
      const version = await owner.query<{ versionId: string }>(
        `select latest_approved_version_id as "versionId"
           from app.role_brains where role_id = $1::uuid`,
        [created.roleId],
      );
      const versionId = version.rows[0]?.versionId;
      if (versionId === undefined)
        throw new Error("The Role has no approved Brain");
      return { role: created, versionId };
    };

    const listed = await newRole("Companies List Role", names);
    await switchOn(owner, memberId, listed.role.roleId);
    const cycleId = await insertCycle(
      owner,
      memberId,
      listed.role.roleId,
      "completed",
      0,
    );
    const targetIds = new Map<string, string>();
    const states: readonly ListedTarget[] = [
      { name: listedNames.searched, ordinal: 1, status: "queued" },
      { name: listedNames.notSearched, ordinal: 2, status: "queued" },
      { name: listedNames.notIdentified, ordinal: 3, status: "not_found" },
      {
        excluded: true,
        name: listedNames.excluded,
        ordinal: 4,
        status: "queued",
      },
      { name: listedNames.waiting, ordinal: 5, status: "pending_lookup" },
      {
        name: listedNames.pinned,
        ordinal: 6,
        pinned: true,
        status: "queued",
      },
    ];
    for (const state of states) {
      targetIds.set(
        state.name,
        await insertListedTarget(
          owner,
          listed.role.roleId,
          listed.versionId,
          state,
        ),
      );
    }
    const searchedId = targetIds.get(listedNames.searched) ?? "";
    const notSearchedId = targetIds.get(listedNames.notSearched) ?? "";
    // A second group lists the unsearched company, so its row names two.
    await owner.query(
      `insert into app.autonomous_sourcing_target_company_sources (
         role_id, target_company_id, source_group, reason, ordinal
       ) values ($1::uuid, $2::uuid, 'recommended',
         'Recommended for payments depth', 1)`,
      [listed.role.roleId, notSearchedId],
    );
    const provider = await owner.query<{ providerId: string }>(
      `select provider_company_id as "providerId"
         from app.autonomous_sourcing_target_companies where id = $1::uuid`,
      [searchedId],
    );
    const personaId = await insertAgentPersona(owner, {
      cycleId,
      providerCompanyId: provider.rows[0]?.providerId ?? "",
      roleId: listed.role.roleId,
      targetId: searchedId,
      titles: ["Staff Engineer"],
      versionId: listed.versionId,
      versionNumber: 1,
    });
    await owner.query(
      `insert into app.autonomous_sourcing_searches (
         role_id, cycle_id, target_company_id, persona_version_id, status,
         profiles_found, query_text, dispatched_at, settled_at, cost_reported,
         returned_count, drop_counts_json
       ) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'persisted', 12,
         'Staff Engineer at Alder Synthetic', pg_catalog.now(), pg_catalog.now(),
         true, 12,
         '{"quarantined":0,"employer":0,"title":0,"location":0,"experience":0,"tenure":0,"suppressed":0,"pipeline":0,"duplicate":0,"identityConflict":0,"redactedProfile":0}'::jsonb)`,
      [listed.role.roleId, cycleId, searchedId, personaId],
    );

    // A Role that is switched off keeps the list its last cycle built. The
    // switch was never written for it, so it reads as off.
    const off = await newRole("Companies Off Role", [
      "Gale Synthetic",
      "Harbor Synthetic",
    ]);
    await insertCycle(owner, memberId, off.role.roleId, "completed", 0);
    await insertListedTarget(owner, off.role.roleId, off.versionId, {
      name: "Gale Synthetic",
      ordinal: 1,
      status: "queued",
    });
    await insertListedTarget(owner, off.role.roleId, off.versionId, {
      name: "Harbor Synthetic",
      ordinal: 2,
      status: "queued",
    });

    const offEmpty = await newRole("Companies Off Empty Role", [
      "Iris Synthetic",
    ]);
    const noCycle = await newRole("Companies No Cycle Role", [
      "Jade Synthetic",
    ]);
    await switchOn(owner, memberId, noCycle.role.roleId);

    return Object.freeze({
      listRole: listed.role,
      listedNames,
      noCycleRole: noCycle.role,
      offEmptyRole: offEmpty.role,
      offRole: off.role,
    });
  });
}

export type AutonomousSourcingCompanyEditsFixture = Readonly<{
  /** On, with a finished cycle and four queued companies, none pinned. */
  pinRole: AutonomousSourcingRole;
  /** The companies of `pinRole`, in the order the page must show them. */
  pinNames: readonly [string, string, string, string];
  /**
   * On, with a cycle that is searching: a search planned and not sent for one
   * company, one already dispatched for another, and a third with none.
   */
  searchRole: AutonomousSourcingRole;
  searchNames: Readonly<{
    dispatched: string;
    planned: string;
    unsearched: string;
  }>;
  /** On, with a finished cycle and two queued companies, for two tabs. */
  conflictRole: AutonomousSourcingRole;
  conflictNames: readonly [string, string];
  /** On, with a finished cycle and three queued companies, for a phone. */
  phoneRole: AutonomousSourcingRole;
  phoneNames: readonly [string, string, string];
}>;

/** One search of a cycle, as the worker would leave it in the given state. */
async function insertSearchFor(
  owner: Client,
  input: Readonly<{
    cycleId: string;
    personaId: string;
    roleId: string;
    status: "planned" | "dispatched";
    targetId: string;
  }>,
): Promise<void> {
  await owner.query(
    `insert into app.autonomous_sourcing_searches (
       role_id, cycle_id, target_company_id, persona_version_id, status,
       query_text, num_results, dispatched_at
     ) select $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text,
         case when $5::text = 'dispatched' then 'Staff Engineer at ' || target_row.name end,
         case when $5::text = 'dispatched' then 12 end,
         case when $5::text = 'dispatched' then pg_catalog.now() end
       from app.autonomous_sourcing_target_companies as target_row
      where target_row.id = $3::uuid`,
    [
      input.roleId,
      input.cycleId,
      input.targetId,
      input.personaId,
      input.status,
    ],
  );
}

type RoleWithListedTargets = Readonly<{
  created: AutonomousSourcingRole;
  cycleId: string;
  targetIds: readonly string[];
  versionId: string;
}>;

/**
 * A Role of a Company that is switched on, with an approved Role Brain naming the
 * given companies, a cycle in the given state and each company listed and queued.
 */
async function insertRoleWithListedTargets(
  owner: Client,
  memberId: string,
  companyId: string,
  label: string,
  names: readonly string[],
  cycle: "completed" | "searching",
): Promise<RoleWithListedTargets> {
  const created = await insertRole(
    owner,
    memberId,
    companyId,
    label,
    "active",
    "approved",
  );
  await addTargetCompanies(owner, memberId, created.roleId, names);
  const version = await owner.query<{ versionId: string }>(
    `select latest_approved_version_id as "versionId"
       from app.role_brains where role_id = $1::uuid`,
    [created.roleId],
  );
  const versionId = version.rows[0]?.versionId;
  if (versionId === undefined)
    throw new Error("The Role has no approved Brain");
  await switchOn(owner, memberId, created.roleId);
  const cycleId = await insertCycle(owner, memberId, created.roleId, cycle, 0);
  const targetIds: string[] = [];
  for (const [index, name] of names.entries()) {
    targetIds.push(
      await insertListedTarget(owner, created.roleId, versionId, {
        name,
        ordinal: index + 1,
        status: "queued",
      }),
    );
  }
  return { created, cycleId, targetIds, versionId };
}

/**
 * Gives the first two companies of a searching Role the state the worker leaves:
 * a ready persona each, a search planned and not yet sent for the first and one
 * already dispatched for the second.
 */
async function seedPlannedAndDispatchedSearches(
  owner: Client,
  role: RoleWithListedTargets,
): Promise<void> {
  await owner.query(
    `update app.autonomous_sourcing_cycles
        set personas_planned_at = pg_catalog.now(),
            searches_planned_at = pg_catalog.now()
      where id = $1::uuid`,
    [role.cycleId],
  );
  for (const [index, status] of (
    ["planned", "dispatched"] as const
  ).entries()) {
    const targetId = role.targetIds[index]!;
    const provider = await owner.query<{ providerId: string }>(
      `select provider_company_id as "providerId"
         from app.autonomous_sourcing_target_companies where id = $1::uuid`,
      [targetId],
    );
    const personaId = await insertAgentPersona(owner, {
      cycleId: role.cycleId,
      providerCompanyId: provider.rows[0]?.providerId ?? "",
      roleId: role.created.roleId,
      targetId,
      titles: ["Staff Engineer"],
      versionId: role.versionId,
      versionNumber: 1,
    });
    await owner.query(
      `insert into app.autonomous_sourcing_cycle_personas (
         role_id, cycle_id, target_company_id, rank, status, persona_version_id,
         settled_at
       ) values ($1::uuid, $2::uuid, $3::uuid, $4::integer, 'ready', $5::uuid,
         pg_catalog.now())`,
      [role.created.roleId, role.cycleId, targetId, index + 1, personaId],
    );
    await insertSearchFor(owner, {
      cycleId: role.cycleId,
      personaId,
      roleId: role.created.roleId,
      status,
      targetId,
    });
  }
}

/**
 * Four Roles of the shared Company for the Companies edit stories. Each story
 * edits its own Role, because an edit changes the list the next story would read.
 * The rows are what the worker would leave; its own pgTAP file proves the doors.
 */
export async function createAutonomousSourcingCompanyEditsFixture(
  memberId: string,
): Promise<AutonomousSourcingCompanyEditsFixture> {
  return withMigrator(async (owner) => {
    sharedCompany ??= insertCompany(owner, memberId, true);
    const company = await sharedCompany.catch((error: unknown) => {
      sharedCompany = undefined;
      throw error;
    });
    const newRole = (
      label: string,
      names: readonly string[],
      cycle: "completed" | "searching",
    ) =>
      insertRoleWithListedTargets(
        owner,
        memberId,
        company.companyId,
        label,
        names,
        cycle,
      );

    const pinNames = [
      "Larch Synthetic",
      "Maple Synthetic",
      "Nettle Synthetic",
      "Olive Synthetic",
    ] as const;
    const pin = await newRole("Edits Pin Role", pinNames, "completed");

    const searchNames = Object.freeze({
      dispatched: "Quince Synthetic",
      planned: "Rowan Synthetic",
      unsearched: "Sumac Synthetic",
    });
    const search = await newRole(
      "Edits Search Role",
      [searchNames.planned, searchNames.dispatched, searchNames.unsearched],
      "searching",
    );
    await seedPlannedAndDispatchedSearches(owner, search);

    const conflictNames = ["Tamarack Synthetic", "Umber Synthetic"] as const;
    const conflict = await newRole(
      "Edits Conflict Role",
      conflictNames,
      "completed",
    );
    const phoneNames = [
      "Vetch Synthetic",
      "Willow Synthetic",
      "Yarrow Synthetic",
    ] as const;
    const phone = await newRole("Edits Phone Role", phoneNames, "completed");

    return Object.freeze({
      conflictNames,
      conflictRole: conflict.created,
      phoneNames,
      phoneRole: phone.created,
      pinNames,
      pinRole: pin.created,
      searchNames,
      searchRole: search.created,
    });
  });
}

export type AutonomousSourcingCompanyEvidence = ReadonlyMap<
  string,
  Readonly<{
    pinned: boolean;
    removed: boolean;
    /** Each search of the company, oldest cycle first. */
    searches: readonly Readonly<{
      costMicroUsd: number;
      failureReason: string | null;
      status: string;
    }>[];
  }>
>;

/** What the database holds for each company of a Role, by name. */
export async function readAutonomousSourcingCompanyEvidence(
  roleId: string,
): Promise<AutonomousSourcingCompanyEvidence> {
  return withMigrator(async (owner) => {
    const rows = await owner.query<{
      name: string;
      pinned: boolean;
      removed: boolean;
      searches: readonly {
        costMicroUsd: number;
        failureReason: string | null;
        status: string;
      }[];
    }>(
      `select target_row.name, target_row.pinned,
              (target_row.excluded and target_row.removed_at is not null) as removed,
              coalesce((
                select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                  'status', search_row.status,
                  'failureReason', search_row.failure_reason,
                  'costMicroUsd', search_row.cost_micro_usd)
                  order by search_row.created_at)
                from app.autonomous_sourcing_searches as search_row
                where search_row.target_company_id = target_row.id), '[]'::jsonb)
                as searches
         from app.autonomous_sourcing_target_companies as target_row
        where target_row.role_id = $1::uuid`,
      [roleId],
    );
    return new Map(
      rows.rows.map((row) => [
        row.name,
        Object.freeze({
          pinned: row.pinned,
          removed: row.removed,
          searches: row.searches,
        }),
      ]),
    );
  });
}

export type AutonomousSourcingExclusionsFixture = Readonly<{
  /** The Company every Role below belongs to; its name is the client exclusion. */
  companyName: string;
  /** The website the Company's client exclusion carries. */
  companyDomain: string;
  /** Ready, with approved Brains and switched off: a story switches it on in the page. */
  switchRole: AutonomousSourcingRole;
  /**
   * On, with a cycle that is searching: a search planned and not sent for one
   * company, one already dispatched for another, and a third with none.
   */
  searchRole: AutonomousSourcingRole;
  searchNames: Readonly<{
    dispatched: string;
    planned: string;
    unsearched: string;
  }>;
  /**
   * On, with a finished cycle and three queued companies. The first starts with
   * the name a story types, so excluding that name covers it and nothing else.
   */
  typedRole: AutonomousSourcingRole;
  typedNames: readonly [string, string, string];
  /** The name and website a story types into the form. */
  typed: Readonly<{ name: string; website: string }>;
  /** On, with a finished cycle and three queued companies, for a phone. */
  phoneRole: AutonomousSourcingRole;
  phoneNames: readonly [string, string, string];
}>;

/**
 * Four Roles of the shared Company for the exclusion stories. Each story edits
 * its own Role, because an exclusion changes the list the next story would read.
 * The Company gets a website so the client exclusion shows one.
 */
export async function createAutonomousSourcingExclusionsFixture(
  memberId: string,
): Promise<AutonomousSourcingExclusionsFixture> {
  return withMigrator(async (owner) => {
    sharedCompany ??= insertCompany(owner, memberId, true);
    const company = await sharedCompany.catch((error: unknown) => {
      sharedCompany = undefined;
      throw error;
    });
    const companyDomain = "autonomous-e2e-client.example.test";
    await owner.query(
      "update app.companies set primary_domain = $2::text where id = $1::uuid",
      [company.companyId, companyDomain],
    );
    const newRole = (
      label: string,
      names: readonly string[],
      cycle: "completed" | "searching",
    ) =>
      insertRoleWithListedTargets(
        owner,
        memberId,
        company.companyId,
        label,
        names,
        cycle,
      );

    const switchRole = await insertRole(
      owner,
      memberId,
      company.companyId,
      "Exclusions Switch Role",
      "active",
      "approved",
    );
    await addTargetCompanies(owner, memberId, switchRole.roleId, [
      "Zephyr Synthetic",
    ]);

    const searchNames = Object.freeze({
      dispatched: "Garnet Synthetic",
      planned: "Hazel Synthetic",
      unsearched: "Indigo Synthetic",
    });
    const search = await newRole(
      "Exclusions Search Role",
      [searchNames.planned, searchNames.dispatched, searchNames.unsearched],
      "searching",
    );
    await seedPlannedAndDispatchedSearches(owner, search);

    const typed = Object.freeze({
      name: "Partner Synthetic",
      website: "partner-synthetic.example.test",
    });
    const typedNames = [
      `${typed.name} Labs`,
      "Jasper Synthetic",
      "Kestrel Synthetic",
    ] as const;
    const typedRole = await newRole(
      "Exclusions Typed Role",
      typedNames,
      "completed",
    );
    const phoneNames = [
      "Lupine Synthetic",
      "Marigold Synthetic",
      "Nutmeg Synthetic",
    ] as const;
    const phone = await newRole(
      "Exclusions Phone Role",
      phoneNames,
      "completed",
    );

    return Object.freeze({
      companyDomain,
      companyName: company.companyName,
      phoneNames,
      phoneRole: phone.created,
      searchNames,
      searchRole: search.created,
      switchRole,
      typed,
      typedNames,
      typedRole: typedRole.created,
    });
  });
}

export type AutonomousSourcingExclusionEvidence = Readonly<{
  /** Each exclusion of the Role, newest last. */
  exclusions: readonly Readonly<{
    displayName: string;
    domain: string | null;
    kind: string;
    lifted: boolean;
    linkedToCompany: boolean;
    note: string | null;
    origin: string;
  }>[];
  /** Lookups written for the Role: switching on and excluding make none. */
  lookups: number;
  /** Whether the Member removed each company, by name; an exclusion never does. */
  removedCompanies: readonly string[];
  /** Each search of each company, by company name. */
  searches: ReadonlyMap<
    string,
    readonly Readonly<{
      costMicroUsd: number;
      failureReason: string | null;
      status: string;
    }>[]
  >;
}>;

/** What the database holds for a Role's exclusions and what they settled. */
export async function readAutonomousSourcingExclusionEvidence(
  roleId: string,
): Promise<AutonomousSourcingExclusionEvidence> {
  return withMigrator(async (owner) => {
    const exclusions = await owner.query<{
      displayName: string;
      domain: string | null;
      kind: string;
      lifted: boolean;
      linkedToCompany: boolean;
      note: string | null;
      origin: string;
    }>(
      `select display_name as "displayName", domain, kind,
              (lifted_at is not null) as lifted,
              (target_company_id is not null) as "linkedToCompany", note, origin
         from app.autonomous_sourcing_exclusions
        where role_id = $1::uuid
        order by (kind = 'client_self') desc, created_at, id`,
      [roleId],
    );
    const lookups = await owner.query<{ count: string }>(
      `select count(*)::text as count
         from app.autonomous_sourcing_company_lookups where role_id = $1::uuid`,
      [roleId],
    );
    const removed = await owner.query<{ name: string }>(
      `select name from app.autonomous_sourcing_target_companies
        where role_id = $1::uuid and (excluded or removed_at is not null)
        order by name`,
      [roleId],
    );
    const searches = await owner.query<{
      cost: string;
      failureReason: string | null;
      name: string;
      status: string;
    }>(
      `select target_row.name, search_row.status,
              search_row.failure_reason as "failureReason",
              search_row.cost_micro_usd::text as cost
         from app.autonomous_sourcing_searches as search_row
         join app.autonomous_sourcing_target_companies as target_row
           on target_row.id = search_row.target_company_id
        where search_row.role_id = $1::uuid
        order by search_row.created_at, search_row.id`,
      [roleId],
    );
    const byName = new Map<
      string,
      { costMicroUsd: number; failureReason: string | null; status: string }[]
    >();
    for (const row of searches.rows) {
      const entry = byName.get(row.name) ?? [];
      entry.push({
        costMicroUsd: Number(row.cost),
        failureReason: row.failureReason,
        status: row.status,
      });
      byName.set(row.name, entry);
    }
    return Object.freeze({
      exclusions: Object.freeze(exclusions.rows),
      lookups: Number(lookups.rows[0]?.count ?? "0"),
      removedCompanies: Object.freeze(removed.rows.map((row) => row.name)),
      searches: byName,
    });
  });
}

export type AutonomousSourcingAddCompanyFixture = Readonly<{
  /**
   * On, with a finished cycle and two queued companies named by the Role Brain.
   * A story adds a company, then settles its check as confirmed.
   */
  confirm: () => Promise<
    Readonly<{ names: readonly [string, string]; role: AutonomousSourcingRole }>
  >;
  /** On, with a finished cycle and one queued company, for a check that finds nothing. */
  notFound: () => Promise<AutonomousSourcingRole>;
  /** On, with a finished cycle and one queued company, for a check a crash interrupted. */
  uncertain: () => Promise<AutonomousSourcingRole>;
  /**
   * On, with a finished cycle: one queued company, one a Member removed and one
   * an exclusion covers, so each refusal has a company to name.
   */
  refusal: () => Promise<
    Readonly<{
      names: Readonly<{ excluded: string; listed: string; removed: string }>;
      role: AutonomousSourcingRole;
    }>
  >;
  /** On and never run: it has no cycle. */
  noCycle: () => Promise<AutonomousSourcingRole>;
  /** On, with a finished cycle and one queued company, for a phone. */
  phone: () => Promise<
    Readonly<{ name: string; role: AutonomousSourcingRole }>
  >;
}>;

/**
 * The Roles of the shared Company for the Add company stories. Each story adds to
 * its own Role, because an added company changes the list the next story would
 * read, and a Role is made only when its story asks for it, because the Roles page
 * lists every Role and the other stories load it. The Roles are on and have the
 * rows the worker would leave; the worker's own doors are driven by
 * `driveMemberConfirmation`, and their pgTAP file proves them.
 */
export function createAutonomousSourcingAddCompanyFixture(
  memberId: string,
): AutonomousSourcingAddCompanyFixture {
  const once = <T>(
    make: (owner: Client, companyId: string) => Promise<T>,
  ): (() => Promise<T>) => {
    let made: Promise<T> | undefined;
    return () =>
      (made ??= withMigrator(async (owner) => {
        sharedCompany ??= insertCompany(owner, memberId, true);
        const company = await sharedCompany.catch((error: unknown) => {
          sharedCompany = undefined;
          throw error;
        });
        return make(owner, company.companyId);
      }));
  };
  const finishedRole = (
    owner: Client,
    companyId: string,
    label: string,
    names: readonly string[],
  ) =>
    insertRoleWithListedTargets(
      owner,
      memberId,
      companyId,
      label,
      names,
      "completed",
    );

  return Object.freeze({
    confirm: once(async (owner, companyId) => {
      const names = ["Opal Synthetic", "Pewter Synthetic"] as const;
      const role = await finishedRole(
        owner,
        companyId,
        "Add Confirm Role",
        names,
      );
      return Object.freeze({ names, role: role.created });
    }),
    notFound: once(async (owner, companyId) => {
      const role = await finishedRole(owner, companyId, "Add Not Found Role", [
        "Quartz Synthetic",
      ]);
      return role.created;
    }),
    uncertain: once(async (owner, companyId) => {
      const role = await finishedRole(owner, companyId, "Add Uncertain Role", [
        "Russet Synthetic",
      ]);
      return role.created;
    }),
    phone: once(async (owner, companyId) => {
      const name = "Sable Synthetic";
      const role = await finishedRole(owner, companyId, "Add Phone Role", [
        name,
      ]);
      return Object.freeze({ name, role: role.created });
    }),
    refusal: once(async (owner, companyId) => {
      const names = Object.freeze({
        excluded: "Teal Excluded Synthetic",
        listed: "Umber Synthetic",
        removed: "Vermilion Synthetic",
      });
      const role = await finishedRole(owner, companyId, "Add Refusal Role", [
        names.listed,
      ]);
      await insertListedTarget(owner, role.created.roleId, role.versionId, {
        excluded: true,
        name: names.removed,
        ordinal: 2,
        status: "queued",
      });
      await owner.query(
        `insert into app.autonomous_sourcing_exclusions (
           role_id, kind, origin, display_name, name_key, created_by_member_id
         ) values ($1::uuid, 'member_added', 'member', $2::text,
           private.autonomous_sourcing_company_name_key($2::text), $3::uuid)`,
        [role.created.roleId, names.excluded, memberId],
      );
      return Object.freeze({ names, role: role.created });
    }),
    noCycle: once(async (owner, companyId) => {
      const role = await insertRole(
        owner,
        memberId,
        companyId,
        "Add No Cycle Role",
        "active",
        "approved",
      );
      await switchOn(owner, memberId, role.roleId);
      return role;
    }),
  });
}

/**
 * What the worker does with a Member's company check, by its real doors, called as
 * the migrator: it claims the job, begins the one lookup, and settles it. `resolved`
 * and `unresolved` are the provider's answer; `interrupted` is a worker that
 * crashed after it began, whose lease lapsed, so the next claim settles the lookup
 * as interrupted and the job ends uncertain. The doors are fenced by the claim
 * they hand out, so a story cannot settle a job it did not claim.
 */
export async function driveMemberConfirmation(
  targetCompanyId: string,
  answer:
    | Readonly<{ kind: "resolved"; name: string; domain: string }>
    | Readonly<{ kind: "unresolved" }>
    | Readonly<{ kind: "interrupted" }>,
): Promise<void> {
  const jobRunId = await withMigrator(async (owner) => {
    const found = await owner.query<{ id: string }>(
      `select id from app.job_runs
        where subject_id = $1::uuid
          and job_type = 'confirm-autonomous-sourcing-target-company-v1'`,
      [targetCompanyId],
    );
    const id = found.rows[0]?.id;
    if (id === undefined) throw new Error("The company has no check job");
    return id;
  });

  const claim = async (owner: Client) => {
    const claimed = await owner.query<{ outcome: string; claim_token: string }>(
      `select outcome, claim_token
         from private.claim_autonomous_sourcing_target_confirmation($1::uuid)`,
      [jobRunId],
    );
    if (claimed.rows[0]?.outcome !== "claimed") {
      throw new Error(`The check was not claimed: ${claimed.rows[0]?.outcome}`);
    }
    return claimed.rows[0].claim_token;
  };
  const begin = async (owner: Client, claimToken: string) => {
    const begun = await owner.query<{ outcome: string; lookup_id: string }>(
      `select outcome, lookup_id
         from private.begin_autonomous_sourcing_target_confirmation(
           $1::uuid, $2::uuid, null)`,
      [jobRunId, claimToken],
    );
    if (begun.rows[0]?.outcome !== "admitted") {
      throw new Error(`The lookup was not begun: ${begun.rows[0]?.outcome}`);
    }
    return begun.rows[0].lookup_id;
  };
  const settle = async (
    owner: Client,
    claimToken: string,
    lookupId: string | null,
    outcome: string | null,
    values: Readonly<{
      domain: string | null;
      name: string | null;
      providerCompanyId: string | null;
      resultCode: string;
    }>,
  ) => {
    const settled = await owner.query<{ outcome: string }>(
      `select outcome from private.settle_autonomous_sourcing_target_confirmation(
         $1::uuid, $2::uuid, $3::uuid, $4::text, $5::text, $6::text, $7::text,
         $8::bigint, $9::boolean, null, $10::text, false)`,
      [
        jobRunId,
        claimToken,
        lookupId,
        outcome,
        values.providerCompanyId,
        values.name,
        values.domain,
        lookupId === null ? null : 7_000,
        lookupId === null ? null : false,
        values.resultCode,
      ],
    );
    if (settled.rows[0]?.outcome !== "settled") {
      throw new Error(`The check was not settled: ${settled.rows[0]?.outcome}`);
    }
  };

  if (answer.kind === "interrupted") {
    await withMigrator(async (owner) => {
      await begin(owner, await claim(owner));
    });
    await withMigrator(async (owner) => {
      await owner.query(
        `update app.job_runs
            set lease_expires_at = pg_catalog.now() - interval '1 second'
          where id = $1::uuid`,
        [jobRunId],
      );
    });
    await withMigrator(async (owner) => {
      await settle(owner, await claim(owner), null, null, {
        domain: null,
        name: null,
        providerCompanyId: null,
        resultCode: "uncertain",
      });
    });
    return;
  }
  await withMigrator(async (owner) => {
    const claimToken = await claim(owner);
    const lookupId = await begin(owner, claimToken);
    await (answer.kind === "resolved"
      ? settle(owner, claimToken, lookupId, "resolved", {
          domain: answer.domain,
          name: answer.name,
          providerCompanyId: `exa-${targetCompanyId.slice(0, 8)}`,
          resultCode: "confirmed",
        })
      : settle(owner, claimToken, lookupId, "unresolved", {
          domain: null,
          name: null,
          providerCompanyId: null,
          resultCode: "not_confirmed",
        }));
  });
}

export type AutonomousSourcingMemberCompanyEvidence = Readonly<{
  /** Each company a Member added to the Role, oldest first. */
  companies: readonly Readonly<{
    domain: string | null;
    id: string;
    name: string;
    sourceReason: string | null;
    status: string;
    statusReason: string | null;
  }>[];
  /** The check jobs of those companies. */
  jobs: readonly Readonly<{
    errorCode: string | null;
    lane: string;
    status: string;
    type: string;
  }>[];
  /** The keys of the outbox events that asked for those checks, sorted. */
  eventKeys: readonly (readonly string[])[];
  /** What the Role's lookups did, with whether each belongs to a cycle. */
  lookups: readonly Readonly<{
    costMicroUsd: number | null;
    hasCycle: boolean;
    status: string;
  }>[];
  /** The audit actions the Member company writes left for the Role, sorted. */
  auditActions: readonly string[];
  /** The idempotency records the adds of the Role left. */
  idempotencyRecords: number;
}>;

/** What adding a company to a Role wrote, for a story to prove and refusals to leave unchanged. */
export async function readAutonomousSourcingMemberCompanyEvidence(
  roleId: string,
): Promise<AutonomousSourcingMemberCompanyEvidence> {
  return withMigrator(async (owner) => {
    const companies = await owner.query<{
      domain: string | null;
      id: string;
      name: string;
      sourceReason: string | null;
      status: string;
      statusReason: string | null;
    }>(
      `select target_row.id, target_row.name, target_row.domain, target_row.status,
              target_row.status_reason as "statusReason",
              source_row.reason as "sourceReason"
         from app.autonomous_sourcing_target_companies as target_row
         left join app.autonomous_sourcing_target_company_sources as source_row
           on source_row.target_company_id = target_row.id
          and source_row.source_group = 'member'
        where target_row.role_id = $1::uuid and target_row.source_group = 'member'
        order by target_row.created_at, target_row.id`,
      [roleId],
    );
    const jobs = await owner.query<{
      errorCode: string | null;
      lane: string;
      status: string;
      type: string;
    }>(
      `select job_row.job_type as type, job_row.workload_lane as lane,
              job_row.status::text as status, job_row.error_code as "errorCode"
         from app.job_runs as job_row
        where job_row.job_type = 'confirm-autonomous-sourcing-target-company-v1'
          and job_row.input_json ->> 'roleId' = $1::text
        order by job_row.created_at, job_row.id`,
      [roleId],
    );
    const events = await owner.query<{ keys: string[] }>(
      `select array(select key_name from pg_catalog.jsonb_object_keys(
                outbox_row.payload_json) as key_name order by key_name) as keys
         from app.outbox_events as outbox_row
        where outbox_row.event_type =
              'provena/autonomous-sourcing-target-company.confirm.requested.v1'
          and outbox_row.payload_json ->> 'roleId' = $1::text
        order by outbox_row.created_at, outbox_row.id`,
      [roleId],
    );
    const lookups = await owner.query<{
      cost: string | null;
      hasCycle: boolean;
      status: string;
    }>(
      `select lookup_row.status, lookup_row.cost_micro_usd::text as cost,
              (lookup_row.cycle_id is not null) as "hasCycle"
         from app.autonomous_sourcing_company_lookups as lookup_row
        where lookup_row.role_id = $1::uuid
        order by lookup_row.created_at, lookup_row.id`,
      [roleId],
    );
    const audit = await owner.query<{ action: string }>(
      `select audit_row.action
         from app.audit_events as audit_row
        where audit_row.action like 'autonomous_sourcing.target_company_%'
          and audit_row.after_json ->> 'roleId' = $1::text
        order by audit_row.action, audit_row.occurred_at`,
      [roleId],
    );
    const idempotency = await owner.query<{ count: string }>(
      `select count(*)::text as count
         from app.idempotency_records
        where scope = 'autonomous_sourcing.target_list:' || $1::text
          and resource_type = 'autonomous_sourcing_target_company'`,
      [roleId],
    );
    return Object.freeze({
      auditActions: Object.freeze(audit.rows.map((row) => row.action)),
      companies: Object.freeze(companies.rows),
      eventKeys: Object.freeze(events.rows.map((row) => row.keys)),
      idempotencyRecords: Number(idempotency.rows[0]?.count ?? "0"),
      jobs: Object.freeze(jobs.rows),
      lookups: Object.freeze(
        lookups.rows.map((row) => ({
          costMicroUsd: row.cost === null ? null : Number(row.cost),
          hasCycle: row.hasCycle,
          status: row.status,
        })),
      ),
    });
  });
}

export const targetListBuildJobType =
  "build-autonomous-sourcing-target-list-v1";

export type AutonomousSourcingTargetListBuildFixture = Readonly<{
  /** Approved and named one company, never switched on and never run: a story switches it on. */
  switchOn: () => Promise<AutonomousSourcingRole>;
  /**
   * On, with a finished cycle and one listed company the Role Brain names. The
   * build the story drives recommends that company again, one other, and a name
   * Exa cannot confirm.
   */
  merge: () => Promise<
    Readonly<{
      names: Readonly<{
        added: string;
        listed: string;
        unconfirmed: string;
      }>;
      role: AutonomousSourcingRole;
    }>
  >;
  /** On, with a finished cycle and one listed company, for two Members pressing Refresh. */
  race: () => Promise<AutonomousSourcingRole>;
  /** On, with no cycle and no company: its build fails and leaves the list empty. */
  failed: () => Promise<AutonomousSourcingRole>;
  /** On, with one company, but its approved Role Brain has no seniority band. */
  noBand: () => Promise<AutonomousSourcingRole>;
  /**
   * On, with a finished cycle and four listed companies: a pinned one, one a
   * Member removed, a plain one and a name the build adds.
   */
  kept: () => Promise<
    Readonly<{
      names: Readonly<{
        added: string;
        pinned: string;
        plain: string;
        removed: string;
      }>;
      role: AutonomousSourcingRole;
    }>
  >;
  /** On, with a finished cycle and one listed company, for the viewport checks. */
  view: () => Promise<Readonly<{ name: string; role: AutonomousSourcingRole }>>;
}>;

/**
 * The Roles of the shared Company for the target list build stories. A Role is
 * made only when its story asks for it, because the Roles page lists every Role
 * and the other stories load it. A switched-on Role is written as the other
 * fixtures write it, with no build: a story asks for the build through the
 * product, and `driveTargetListBuild` plays the worker.
 */
export function createAutonomousSourcingTargetListBuildFixture(
  memberId: string,
): AutonomousSourcingTargetListBuildFixture {
  const once = <T>(
    make: (owner: Client, companyId: string) => Promise<T>,
  ): (() => Promise<T>) => {
    let made: Promise<T> | undefined;
    return () =>
      (made ??= withMigrator(async (owner) => {
        sharedCompany ??= insertCompany(owner, memberId, true);
        const company = await sharedCompany.catch((error: unknown) => {
          sharedCompany = undefined;
          throw error;
        });
        return make(owner, company.companyId);
      }));
  };
  const finishedRole = (
    owner: Client,
    companyId: string,
    label: string,
    names: readonly string[],
  ) =>
    insertRoleWithListedTargets(
      owner,
      memberId,
      companyId,
      label,
      names,
      "completed",
    );

  return Object.freeze({
    switchOn: once(async (owner, companyId) => {
      const role = await insertRole(
        owner,
        memberId,
        companyId,
        "Build Switch On Role",
        "active",
        "approved",
      );
      await addTargetCompanies(owner, memberId, role.roleId, [
        "Aurora Synthetic",
      ]);
      return role;
    }),
    merge: once(async (owner, companyId) => {
      const names = Object.freeze({
        added: "Basalt Synthetic",
        listed: "Aurora Synthetic",
        unconfirmed: "Cinder Phantom",
      });
      const role = await finishedRole(owner, companyId, "Build Merge Role", [
        names.listed,
      ]);
      return Object.freeze({ names, role: role.created });
    }),
    race: once(async (owner, companyId) => {
      const role = await finishedRole(owner, companyId, "Build Race Role", [
        "Dune Synthetic",
      ]);
      return role.created;
    }),
    failed: once(async (owner, companyId) => {
      const role = await insertRole(
        owner,
        memberId,
        companyId,
        "Build Failed Role",
        "active",
        "approved",
      );
      await switchOn(owner, memberId, role.roleId);
      return role;
    }),
    noBand: once(async (owner, companyId) => {
      const role = await insertRole(
        owner,
        memberId,
        companyId,
        "Build No Band Role",
        "active",
        "approved",
        "none",
      );
      await addTargetCompanies(owner, memberId, role.roleId, [
        "Aurora Synthetic",
      ]);
      await switchOn(owner, memberId, role.roleId);
      return role;
    }),
    kept: once(async (owner, companyId) => {
      const names = Object.freeze({
        added: "Garnet Synthetic",
        pinned: "Ember Synthetic",
        plain: "Flint Synthetic",
        removed: "Hazel Synthetic",
      });
      const role = await finishedRole(owner, companyId, "Build Kept Role", [
        names.pinned,
        names.plain,
      ]);
      await owner.query(
        `update app.autonomous_sourcing_target_companies
            set pinned = true, pinned_at = pg_catalog.now()
          where id = $1::uuid`,
        [role.targetIds[0]],
      );
      await insertListedTarget(owner, role.created.roleId, role.versionId, {
        excluded: true,
        name: names.removed,
        ordinal: 3,
        status: "queued",
      });
      return Object.freeze({ names, role: role.created });
    }),
    view: once(async (owner, companyId) => {
      const name = "Indigo Synthetic";
      const role = await finishedRole(owner, companyId, "Build View Role", [
        name,
      ]);
      return Object.freeze({ name, role: role.created });
    }),
  });
}

/** The name, domain and provider identity a listed company has, for a build that recommends it again. */
export async function readListedCompanyIdentity(
  roleId: string,
  name: string,
): Promise<
  Readonly<{ domain: string; name: string; providerCompanyId: string }>
> {
  return withMigrator(async (owner) => {
    const found = await owner.query<{
      domain: string;
      providerCompanyId: string;
    }>(
      `select domain, provider_company_id as "providerCompanyId"
         from app.autonomous_sourcing_target_companies
        where role_id = $1::uuid and name = $2::text`,
      [roleId, name],
    );
    const identity = found.rows[0];
    if (identity === undefined) throw new Error("The company is not listed");
    return Object.freeze({ ...identity, name });
  });
}

export type TargetListBuildAnswer = Readonly<{
  recommended: readonly Readonly<{
    /** What the agent proposed. */
    domain: string;
    name: string;
    reason: string;
    /** What Exa answers for it: the company, or null when it knows no such company. */
    confirmed: Readonly<{
      domain: string;
      name: string;
      providerCompanyId: string;
    }> | null;
  }>[];
}>;

async function claimActiveTargetListBuild(
  roleId: string,
): Promise<Readonly<{ buildId: string; claimToken: string }>> {
  return withMigrator(async (owner) => {
    const found = await owner.query<{ id: string }>(
      `select id from app.autonomous_sourcing_target_list_builds
        where role_id = $1::uuid
          and status in ('queued', 'researching', 'confirming')`,
      [roleId],
    );
    const buildId = found.rows[0]?.id;
    if (buildId === undefined) throw new Error("The Role has no active build");
    const claimed = await owner.query<{ claim_token: string; outcome: string }>(
      `select outcome, claim_token
         from private.claim_autonomous_sourcing_target_list_build($1::uuid)`,
      [buildId],
    );
    if (claimed.rows[0]?.outcome !== "claimed") {
      throw new Error(`The build was not claimed: ${claimed.rows[0]?.outcome}`);
    }
    return Object.freeze({
      buildId,
      claimToken: claimed.rows[0].claim_token,
    });
  });
}

/**
 * What the worker does with a Role's active build, by its real doors, called as
 * the migrator: it claims the build, begins the one agent call, records the
 * synthetic proposals, confirms each recommended company with one lookup the way
 * Exa would answer it, and completes the build. Nothing leaves the database: the
 * answer and the lookups are the story's own. The doors are fenced by the claim
 * they hand out, so a story cannot settle a build it did not claim.
 */
export async function driveTargetListBuild(
  roleId: string,
  answer: TargetListBuildAnswer,
): Promise<void> {
  const { buildId, claimToken } = await claimActiveTargetListBuild(roleId);
  const aiRunId = await withMigrator(async (owner) => {
    const begun = await owner.query<{ ai_run_id: string; outcome: string }>(
      `select outcome, ai_run_id
         from private.begin_autonomous_sourcing_target_list_research(
           $1::uuid, $2::uuid)`,
      [buildId, claimToken],
    );
    if (begun.rows[0]?.outcome !== "admitted") {
      throw new Error(
        `The agent call was not begun: ${begun.rows[0]?.outcome}`,
      );
    }
    return begun.rows[0].ai_run_id;
  });
  await withMigrator(async (owner) => {
    const recorded = await owner.query<{ outcome: string }>(
      `select outcome from private.record_autonomous_sourcing_target_list_proposals(
         $1::uuid, $2::uuid, 'succeeded', $3::jsonb, null, 1200, 800, 20000,
         'calculated')`,
      [
        buildId,
        aiRunId,
        JSON.stringify({
          antiPatternExclusions: [],
          clientAffiliates: [],
          droppedAntiPatterns: [],
          recommended: answer.recommended.map((entry) => ({
            domain: entry.domain,
            name: entry.name,
            reason: entry.reason,
          })),
        }),
      ],
    );
    if (recorded.rows[0]?.outcome !== "recorded") {
      throw new Error(
        `The proposals were not recorded: ${recorded.rows[0]?.outcome}`,
      );
    }
  });
  for (const entry of answer.recommended) {
    await withMigrator(async (owner) => {
      const proposal = await owner.query<{ id: string }>(
        `select id from app.autonomous_sourcing_target_proposals
          where build_id = $1::uuid and kind = 'recommended' and name = $2::text`,
        [buildId, entry.name],
      );
      const proposalId = proposal.rows[0]?.id;
      if (proposalId === undefined) throw new Error("The proposal is missing");
      const begun = await owner.query<{ lookup_id: string; outcome: string }>(
        `select outcome, lookup_id
           from private.begin_autonomous_sourcing_proposal_lookup(
             $1::uuid, $2::uuid, $3::uuid, null)`,
        [buildId, claimToken, proposalId],
      );
      if (begun.rows[0]?.outcome !== "admitted") {
        throw new Error(`The lookup was not begun: ${begun.rows[0]?.outcome}`);
      }
      const settled = await owner.query<{ outcome: string }>(
        `select outcome from private.record_autonomous_sourcing_target_lookup(
           $1::uuid, $2::text, $3::text, $4::text, $5::text, 7000, false, null)`,
        [
          begun.rows[0].lookup_id,
          entry.confirmed === null ? "unresolved" : "resolved",
          entry.confirmed?.providerCompanyId ?? null,
          entry.confirmed?.name ?? null,
          entry.confirmed?.domain ?? null,
        ],
      );
      if (settled.rows[0]?.outcome !== "recorded") {
        throw new Error(
          `The lookup was not recorded: ${settled.rows[0]?.outcome}`,
        );
      }
    });
  }
  await withMigrator(async (owner) => {
    const completed = await owner.query<{ outcome: string }>(
      `select outcome from private.complete_autonomous_sourcing_target_list_build(
         $1::uuid, $2::uuid)`,
      [buildId, claimToken],
    );
    if (completed.rows[0]?.outcome !== "completed") {
      throw new Error(
        `The build was not completed: ${completed.rows[0]?.outcome}`,
      );
    }
  });
}

/**
 * A worker that claims the Role's active build while the target company prompt
 * is switched off for this call alone. The real research door answers
 * `prompt_unavailable` before any run exists, and the worker ends the build
 * with that code, as the build function does.
 */
export async function driveUnavailableTargetListBuild(
  roleId: string,
): Promise<void> {
  const { buildId, claimToken } = await claimActiveTargetListBuild(roleId);
  await withPromptInactive(targetCompaniesPromptId, async () => {
    await withMigrator(async (owner) => {
      const begun = await owner.query<{ outcome: string }>(
        `select outcome
           from private.begin_autonomous_sourcing_target_list_research(
             $1::uuid, $2::uuid)`,
        [buildId, claimToken],
      );
      if (begun.rows[0]?.outcome !== "prompt_unavailable") {
        throw new Error(
          `The research door did not refuse: ${begun.rows[0]?.outcome}`,
        );
      }
      const failed = await owner.query<{ outcome: string }>(
        `select outcome from private.fail_autonomous_sourcing_target_list_build(
           $1::uuid, $2::uuid, 'prompt_unavailable')`,
        [buildId, claimToken],
      );
      if (failed.rows[0]?.outcome !== "failed") {
        throw new Error(`The build was not failed: ${failed.rows[0]?.outcome}`);
      }
    });
  });
}

export type AutonomousSourcingTargetListBuildEvidence = Readonly<{
  auditActions: readonly string[];
  builds: readonly Readonly<{
    aiCostMicroUsd: number;
    cycleStartOutcome: string | null;
    errorCode: string | null;
    openCycleOnFinish: boolean;
    openedCycle: boolean;
    status: string;
    trigger: string;
  }>[];
  jobRuns: readonly Readonly<{
    jobType: string;
    status: string;
    workloadLane: string;
  }>[];
  lookups: number;
  outboxEvents: readonly Readonly<{
    eventType: string;
    payloadKeys: readonly string[];
  }>[];
  /** Each company of the Role by name: its flags and the groups of its sources. */
  targets: readonly Readonly<{
    groups: readonly string[];
    name: string;
    pinned: boolean;
    removed: boolean;
  }>[];
}>;

/** What the builds of a Role wrote, for a story to prove and for refusals to leave unchanged. */
export async function readAutonomousSourcingTargetListBuildEvidence(
  roleId: string,
): Promise<AutonomousSourcingTargetListBuildEvidence> {
  return withMigrator(async (owner) => {
    const builds = await owner.query<{
      aiCostMicroUsd: string;
      cycleStartOutcome: string | null;
      errorCode: string | null;
      openCycleOnFinish: boolean;
      openedCycle: boolean;
      status: string;
      trigger: string;
    }>(
      `select ai_cost_micro_usd::text as "aiCostMicroUsd",
              cycle_start_outcome as "cycleStartOutcome", error_code as "errorCode",
              open_cycle_on_finish as "openCycleOnFinish",
              (opened_cycle_id is not null) as "openedCycle", status,
              trigger_kind as trigger
         from app.autonomous_sourcing_target_list_builds
        where role_id = $1::uuid order by created_at, id`,
      [roleId],
    );
    const jobRuns = await owner.query<{
      jobType: string;
      status: string;
      workloadLane: string;
    }>(
      `select job_row.job_type as "jobType", job_row.status::text as status,
              job_row.workload_lane as "workloadLane"
         from app.job_runs as job_row
         join app.autonomous_sourcing_target_list_builds as build_row
           on build_row.job_run_id = job_row.id
        where build_row.role_id = $1::uuid
        order by build_row.created_at, build_row.id`,
      [roleId],
    );
    const outbox = await owner.query<{
      eventType: string;
      payloadKeys: string[];
    }>(
      `select event_row.event_type as "eventType",
              array(select key from pg_catalog.jsonb_object_keys(event_row.payload_json) as key
                order by key) as "payloadKeys"
         from app.outbox_events as event_row
         join app.autonomous_sourcing_target_list_builds as build_row
           on build_row.id = event_row.aggregate_id
        where build_row.role_id = $1::uuid
        order by build_row.created_at, build_row.id`,
      [roleId],
    );
    const audit = await owner.query<{ action: string }>(
      `select audit_row.action from app.audit_events as audit_row
         join app.autonomous_sourcing_target_list_builds as build_row
           on build_row.id = audit_row.resource_id
        where build_row.role_id = $1::uuid
          and audit_row.resource_type = 'autonomous_sourcing_target_list_build'
        order by audit_row.occurred_at, audit_row.recorded_at`,
      [roleId],
    );
    const lookups = await owner.query<{ count: string }>(
      `select count(*)::text as count
         from app.autonomous_sourcing_company_lookups where role_id = $1::uuid`,
      [roleId],
    );
    const targets = await owner.query<{
      groups: string[];
      name: string;
      pinned: boolean;
      removed: boolean;
    }>(
      `select target_row.name, target_row.pinned,
              (target_row.removed_at is not null) as removed,
              array(select distinct source_row.source_group
                      from app.autonomous_sourcing_target_company_sources as source_row
                     where source_row.target_company_id = target_row.id
                     order by source_row.source_group) as groups
         from app.autonomous_sourcing_target_companies as target_row
        where target_row.role_id = $1::uuid
        order by target_row.name`,
      [roleId],
    );
    return Object.freeze({
      auditActions: Object.freeze(audit.rows.map((row) => row.action)),
      builds: Object.freeze(
        builds.rows.map((row) =>
          Object.freeze({
            ...row,
            aiCostMicroUsd: Number(row.aiCostMicroUsd),
          }),
        ),
      ),
      jobRuns: Object.freeze(jobRuns.rows.map((row) => Object.freeze(row))),
      lookups: Number(lookups.rows[0]?.count ?? "0"),
      outboxEvents: Object.freeze(
        outbox.rows.map((row) =>
          Object.freeze({
            ...row,
            payloadKeys: Object.freeze(row.payloadKeys),
          }),
        ),
      ),
      targets: Object.freeze(
        targets.rows.map((row) =>
          Object.freeze({ ...row, groups: Object.freeze(row.groups) }),
        ),
      ),
    });
  });
}
