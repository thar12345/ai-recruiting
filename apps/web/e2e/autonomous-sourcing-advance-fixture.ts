// Fixtures for the pause notice, Resume and Run next cycle now. A Role the cron
// paused, its results and its Members' decisions have no SQL producer a browser
// test can call: the cron is a worker no story runs, and a decision is made by a
// Member through the review page, which these stories are not about. So they are
// written as the migrator, the way autonomous-sourcing-review-fixture.ts writes
// judged people and supabase/tests/337_autonomous_sourcing_advance.test.sql writes
// the same rows. What a story presses (Resume, Run next cycle now) is never
// written here: the fixture only reads what the doors stored.
//
// One Company serves every call in a worker and each call adds four Roles to it.
// Results, judgements, decisions, settings and audit rows are history a test must
// not remove, and local and CI databases are rebuilt by `pnpm local:setup`.

import type { Client } from "pg";

import { switchOn } from "./autonomous-sourcing-cycle-fixture";
import {
  insertCompany,
  insertRole,
  withMigrator,
  type AutonomousSourcingRole,
} from "./autonomous-sourcing-fixture";
import { insertReviewRole } from "./autonomous-sourcing-review-fixture";

let sharedCompany:
  Promise<Readonly<{ companyId: string; companyName: string }>> | undefined;

const judgePromptVersionId = "a7000000-0000-4000-8000-000000000001";

export type AutonomousSourcingAdvanceKind =
  /** Paused as queue_full by 151 results waiting, which a Member can resume. */
  | "queueFull"
  /** Paused because its Role Brain is not approved, which only an approval clears. */
  | "brain"
  /** Paused as low_approval, which a Member can resume, over a cycle that is fully decided. */
  | "lowApproval"
  /** An ended cycle and nine decisions since: one short of a batch. */
  | "runNow"
  /** An ended cycle of 100 results with 79 decided. */
  | "waiting";

export type AutonomousSourcingAdvanceEvidence = Readonly<{
  auditActions: readonly string[];
  idempotencyRecords: number;
  lockVersion: number;
  override: string;
  pauseReason: string | null;
}>;

/**
 * `total` people the Role's newest cycle judged maybe, set-based, the first `decided`
 * of them already rejected by the Member. They are the same rows insertJudgedPerson
 * writes, a hundred at a time.
 */
async function insertPeople(
  owner: Client,
  memberId: string,
  roleId: string,
  label: string,
  total: number,
  decided: number,
): Promise<void> {
  const readings = JSON.stringify([
    {
      evidence: "Led card payment systems.",
      modelReading: "met",
      reading: "met",
      stableKey: "must_have:1",
    },
    {
      evidence: null,
      modelReading: "cant_tell",
      reading: "cant_tell",
      stableKey: "must_have:2",
    },
  ]);
  await owner.query(
    `with context as (
       select cycle_row.id as cycle_id, cycle_row.role_brain_version_id as version_id,
         search_row.id as search_id, search_row.target_company_id as target_id,
         (select coalesce(max(batch_row.batch_index), -1)
            from app.autonomous_sourcing_judgement_batches as batch_row
           where batch_row.cycle_id = cycle_row.id) as base_index
       from app.autonomous_sourcing_cycles as cycle_row
       join app.autonomous_sourcing_searches as search_row
         on search_row.cycle_id = cycle_row.id
       where cycle_row.role_id = $1::uuid
       order by cycle_row.cycle_number desc limit 1),
     nums as (
       select series.n, pg_catalog.gen_random_uuid() as person_id,
         pg_catalog.gen_random_uuid() as snapshot_id,
         pg_catalog.gen_random_uuid() as result_id,
         pg_catalog.gen_random_uuid() as batch_id,
         pg_catalog.gen_random_uuid() as judgement_id
       from pg_catalog.generate_series(1, $3::integer) as series(n)),
     people_in as (
       insert into app.people (id, full_name)
       select nums.person_id, 'Advance ' || $2::text || ' ' || nums.n::text from nums
       returning id),
     snapshots_in as (
       insert into app.person_profile_snapshots (
         id, person_id, profile_schema_version, full_name, profile_json,
         content_checksum, observed_at
       ) select nums.snapshot_id, nums.person_id, 5,
           'Advance ' || $2::text || ' ' || nums.n::text,
           pg_catalog.jsonb_build_object('schemaVersion', 5,
             'profileText', 'Led card payment systems.'),
           'advance-' || nums.person_id::text, pg_catalog.now()
         from nums returning id),
     results_in as (
       insert into app.autonomous_sourcing_results (
         id, role_id, person_id, profile_snapshot_id, first_cycle_id, search_id,
         target_company_id, status
       ) select nums.result_id, $1::uuid, nums.person_id, nums.snapshot_id,
           context.cycle_id, context.search_id, context.target_id,
           case when nums.n <= $4::integer then 'rejected' else 'queued' end
         from nums cross join context returning id),
     batches_in as (
       insert into app.autonomous_sourcing_judgement_batches (
         id, role_id, cycle_id, batch_index, status, result_ids, attempt_count, settled_at
       ) select nums.batch_id, $1::uuid, context.cycle_id, context.base_index + nums.n,
           'persisted', array[nums.result_id], 1, pg_catalog.now()
         from nums cross join context returning id),
     judgements_in as (
       insert into app.autonomous_sourcing_judgements (
         id, role_id, result_id, cycle_id, batch_id, attempt, status, verdict,
         model_verdict, must_have_readings_json, anti_patterns_json, reason,
         prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version,
         seniority_fit
       ) select nums.judgement_id, $1::uuid, nums.result_id, context.cycle_id,
           nums.batch_id, 1, 'judged', 'maybe', 'maybe', $6::jsonb, '[]'::jsonb,
           'Runs payment systems, but the profile does not say who they led.',
           $7::uuid, context.version_id, nums.snapshot_id, 1, 'unknown'
         from nums cross join context returning id)
     insert into app.autonomous_sourcing_review_decisions (
       role_id, result_id, person_id, cycle_id, decision, quick_picks, judge_verdict,
       decided_by_member_id, judgement_id
     ) select $1::uuid, nums.result_id, nums.person_id, context.cycle_id, 'rejected',
         array['wrong_level'], 'maybe', $5::uuid, nums.judgement_id
       from nums cross join context where nums.n <= $4::integer`,
    [roleId, label, total, decided, memberId, readings, judgePromptVersionId],
  );
  // The engine pins the judge prompt on a cycle before it judges anything.
  await owner.query(
    `update app.autonomous_sourcing_cycles
        set judgement_prompt_version_id = $2::uuid
      where id = (
          select cycle_row.id from app.autonomous_sourcing_cycles as cycle_row
           where cycle_row.role_id = $1::uuid
           order by cycle_row.cycle_number desc limit 1)
        and judgement_prompt_version_id is null`,
    [roleId, judgePromptVersionId],
  );
}

async function storePause(
  owner: Client,
  roleId: string,
  reason: string,
): Promise<void> {
  await owner.query(
    `update app.autonomous_sourcing_settings
        set pause_reason = $2::text, paused_at = pg_catalog.now(),
            lock_version = lock_version + 1
      where role_id = $1::uuid`,
    [roleId, reason],
  );
}

/**
 * One Role of the shared Company in the state a story needs. A story creates only
 * its own Role, because every active Role of every story shows on the one list the
 * other autonomous sourcing stories open.
 */
export async function createAutonomousSourcingAdvanceRole(
  memberId: string,
  kind: AutonomousSourcingAdvanceKind,
): Promise<AutonomousSourcingRole> {
  return withMigrator(async (owner) => {
    sharedCompany ??= insertCompany(owner, memberId, true);
    const company = await sharedCompany.catch((error: unknown) => {
      sharedCompany = undefined;
      throw error;
    });
    if (kind === "brain") {
      const brainRole = await insertRole(
        owner,
        memberId,
        company.companyId,
        "Advance Brain Role",
        "active",
        "unapproved",
      );
      await switchOn(owner, memberId, brainRole.roleId);
      await storePause(owner, brainRole.roleId, "role_brain_not_approved");
      return brainRole;
    }
    const shapes = {
      lowApproval: ["Advance Low Approval Role", 20, 20],
      queueFull: ["Advance Queue Full Role", 151, 0],
      runNow: ["Advance Run Now Role", 12, 9],
      waiting: ["Advance Waiting Role", 100, 79],
    } as const;
    const [label, total, decided] = shapes[kind];
    const created = await insertReviewRole(owner, memberId, company, label, []);
    await switchOn(owner, memberId, created.roleId);
    await insertPeople(owner, memberId, created.roleId, label, total, decided);
    if (kind === "queueFull") {
      await storePause(owner, created.roleId, "queue_full");
    }
    if (kind === "lowApproval") {
      await storePause(owner, created.roleId, "low_approval");
    }
    return created;
  });
}

/** The Member rejects `count` more of the results still waiting in the Role's newest cycle. */
export async function rejectWaitingResults(
  roleId: string,
  memberId: string,
  count: number,
): Promise<void> {
  await withMigrator(async (owner) => {
    await owner.query(
      `with picked as (
         select result_row.id as result_id, result_row.person_id,
           judgement_row.id as judgement_id, judgement_row.cycle_id
         from app.autonomous_sourcing_results as result_row
         join app.autonomous_sourcing_judgements as judgement_row
           on judgement_row.result_id = result_row.id and judgement_row.status = 'judged'
         where result_row.role_id = $1::uuid and result_row.status = 'queued'
         order by result_row.id limit $3::integer),
       decided as (
         insert into app.autonomous_sourcing_review_decisions (
           role_id, result_id, person_id, cycle_id, decision, quick_picks,
           judge_verdict, decided_by_member_id, judgement_id
         ) select $1::uuid, picked.result_id, picked.person_id, picked.cycle_id,
             'rejected', array['wrong_level'], 'maybe', $2::uuid, picked.judgement_id
           from picked returning result_id)
       update app.autonomous_sourcing_results set status = 'rejected'
        where id in (select result_id from decided)`,
      [roleId, memberId, count],
    );
  });
}

export async function readAutonomousSourcingAdvanceEvidence(
  roleId: string,
): Promise<AutonomousSourcingAdvanceEvidence> {
  return withMigrator(async (owner) => {
    const settings = await owner.query<{
      lockVersion: string;
      override: string;
      pauseReason: string | null;
    }>(
      `select lock_version::text as "lockVersion", pause_reason as "pauseReason",
         coalesce(pause_override_reason, '-') || ':'
           || coalesce(pause_override_cycle_number::text, '-') as override
       from app.autonomous_sourcing_settings where role_id = $1::uuid`,
      [roleId],
    );
    const audit = await owner.query<{ action: string }>(
      `select action from app.audit_events
        where resource_id = $1::uuid and resource_type = 'role'
        order by occurred_at, recorded_at`,
      [roleId],
    );
    const idempotency = await owner.query<{ count: string }>(
      `select count(*)::text as count from app.idempotency_records
        where scope = $1::text`,
      [`autonomous_sourcing.resume:${roleId}`],
    );
    const row = settings.rows[0];
    if (row === undefined) throw new Error("The Role has no settings row");
    return Object.freeze({
      auditActions: Object.freeze(audit.rows.map((entry) => entry.action)),
      idempotencyRecords: Number(idempotency.rows[0]?.count ?? "0"),
      lockVersion: Number(row.lockVersion),
      override: row.override,
      pauseReason: row.pauseReason,
    });
  });
}
