// Fixtures for a Role's learnings. The decisions a learning cites, and a version
// the learning agent wrote, have no SQL producer a browser test can call (the
// agent's door does not exist yet), so they are written as the migrator, the way
// supabase/tests/332_autonomous_sourcing_learnings.test.sql writes them. The
// Member's own saves are never written here: a story presses Add, Save or
// Delete, and the fixture only reads what the door stored. The one exception is
// `writeCompetingLearningsVersion`, which stands in for a second Member's save
// that lands while the first has the page open.
//
// One Company serves every call in a worker and each call adds a new Role to it.
// Versions, lines, dismissals, audit and idempotency rows are history a test must
// not remove, and local and CI databases are rebuilt by `pnpm local:setup`.

import { randomUUID } from "node:crypto";

import type { Client } from "pg";

import {
  insertCompany,
  withMigrator,
  type AutonomousSourcingRole,
} from "./autonomous-sourcing-fixture";
import {
  insertReviewRole,
  type AutonomousSourcingReviewRole,
} from "./autonomous-sourcing-review-fixture";

let sharedCompany:
  Promise<Readonly<{ companyId: string; companyName: string }>> | undefined;

/** The three lines the agent wrote, each citing the decisions named by its index. */
export const agentLearningTexts = [
  "Prefers a platform background",
  "Avoids frequent job changes",
  "Likes people who have been on call",
] as const;

export type AutonomousSourcingLearningsRole = AutonomousSourcingRole;

export type AutonomousSourcingLearningsRoleKind = "empty" | "agent" | "full";

export type AutonomousSourcingLearningsEvidence = Readonly<{
  auditCounts: readonly Readonly<{
    added: number;
    deleted: number;
    edited: number;
    lineCount: number;
  }>[];
  dismissals: readonly string[];
  lines: readonly Readonly<{
    citations: number;
    editedFrom: boolean;
    hasAuthor: boolean;
    ordinal: number;
    origin: string;
    text: string;
  }>[];
  lockVersion: number | null;
  versions: readonly Readonly<{ number: number; source: string }>[];
}>;

async function insertAgentVersion(
  owner: Client,
  input: Readonly<{
    cited: readonly (readonly string[])[];
    memberId: string;
    roleId: string;
    texts: readonly string[];
  }>,
): Promise<string> {
  const versionId = randomUUID();
  const runId = randomUUID();
  await owner.query(
    `insert into app.ai_runs (
       id, capability, prompt_version_id, provider, model, status,
       idempotency_key, input_manifest_json, completed_at
     ) select $1::uuid, 'autonomous_sourcing_learnings', prompt_row.id,
         prompt_row.provider, prompt_row.model_default, 'succeeded',
         $2::text, '{}'::jsonb, pg_catalog.now()
       from app.ai_prompt_versions as prompt_row
       order by prompt_row.created_at, prompt_row.id
       limit 1`,
    [runId, `learnings-fixture-${runId}`],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_learning_versions (
       id, role_id, version_number, source, policy_version_id,
       role_brain_version_id, ai_run_id, line_count
     ) select $1::uuid, $2::uuid, 1, 'agent', policy_row.id,
         brain_row.latest_approved_version_id, $3::uuid, $4::smallint
       from app.role_brains as brain_row,
         lateral (select id from app.autonomous_sourcing_policy_versions
           order by version_number desc limit 1) as policy_row
       where brain_row.role_id = $2::uuid`,
    [versionId, input.roleId, runId, input.texts.length],
  );
  for (const [index, text] of input.texts.entries()) {
    const lineId = randomUUID();
    await owner.query(
      `insert into app.autonomous_sourcing_learning_lines (
         id, role_id, learnings_version_id, ordinal, stable_key, display_text,
         origin_kind
       ) values ($1::uuid, $2::uuid, $3::uuid, $4::smallint, $5::text, $6::text, 'agent')`,
      [lineId, input.roleId, versionId, index, `agent:${index + 1}`, text],
    );
    for (const decisionId of input.cited[index] ?? []) {
      await owner.query(
        `insert into app.autonomous_sourcing_learning_line_decisions (
           line_id, role_id, decision_id
         ) values ($1::uuid, $2::uuid, $3::uuid)`,
        [lineId, input.roleId, decisionId],
      );
    }
  }
  await owner.query(
    `insert into app.autonomous_sourcing_learnings (
       role_id, current_version_id, lock_version
     ) values ($1::uuid, $2::uuid, 1)`,
    [input.roleId, versionId],
  );
  return versionId;
}

/** A Member's rejection of a result, optionally changing their mind about an earlier one. */
async function insertRejection(
  owner: Client,
  input: Readonly<{
    memberId: string;
    note: string | null;
    picks: readonly string[];
    resultId: string;
    supersedes: string | null;
  }>,
): Promise<string> {
  const decided = await owner.query<{ id: string }>(
    `insert into app.autonomous_sourcing_review_decisions (
       role_id, result_id, person_id, cycle_id, decision, quick_picks, note,
       judge_verdict, supersedes_decision_id, decided_by_member_id, judgement_id
     ) select result_row.role_id, result_row.id, result_row.person_id,
         judgement_row.cycle_id, 'rejected', $2::text[], $3::text,
         judgement_row.verdict, $4::uuid, $5::uuid, judgement_row.id
       from app.autonomous_sourcing_results as result_row
       join app.autonomous_sourcing_judgements as judgement_row
         on judgement_row.result_id = result_row.id
       where result_row.id = $1::uuid
       returning id::text as id`,
    [input.resultId, input.picks, input.note, input.supersedes, input.memberId],
  );
  const id = decided.rows[0]?.id;
  if (id === undefined) throw new Error("The rejection was not stored");
  return id;
}

/**
 * A Role with an agent version of three lines. The first line cites a rejection
 * the Member later changed their mind about, the second a rejection with a note,
 * and the third two rejections.
 */
async function insertAgentRole(
  owner: Client,
  memberId: string,
  company: Readonly<{ companyId: string }>,
  label: string,
  suffix: string,
): Promise<AutonomousSourcingReviewRole> {
  const role = await insertReviewRole(owner, memberId, company, label, [
    { judgedMinutesAgo: 40, name: `Learn Lee ${suffix}`, verdict: "strong" },
    { judgedMinutesAgo: 30, name: `Learn Lou ${suffix}`, verdict: "maybe" },
    { judgedMinutesAgo: 20, name: `Learn Lin ${suffix}`, verdict: "strong" },
  ]);
  const [lee, lou, lin] = role.people;
  if (lee === undefined || lou === undefined || lin === undefined) {
    throw new Error("The Role has no people");
  }
  const first = await insertRejection(owner, {
    memberId,
    note: null,
    picks: ["wrong_level"],
    resultId: lee.resultId,
    supersedes: null,
  });
  const second = await insertRejection(owner, {
    memberId,
    note: "Wrong city entirely",
    picks: ["location"],
    resultId: lou.resultId,
    supersedes: null,
  });
  const third = await insertRejection(owner, {
    memberId,
    note: null,
    picks: ["job_hopper", "wrong_background"],
    resultId: lin.resultId,
    supersedes: null,
  });
  const later = await insertRejection(owner, {
    memberId,
    note: null,
    picks: ["wrong_company_type"],
    resultId: lee.resultId,
    supersedes: first,
  });
  await insertAgentVersion(owner, {
    cited: [[second], [first], [third, later]],
    memberId,
    roleId: role.roleId,
    texts: agentLearningTexts,
  });
  return role;
}

async function insertEmptyRole(
  owner: Client,
  memberId: string,
  company: Readonly<{ companyId: string }>,
  label: string,
): Promise<AutonomousSourcingReviewRole> {
  return insertReviewRole(owner, memberId, company, label, []);
}

/**
 * One new Role of the shared Company in the state a story needs: with no
 * learnings, with an agent version of three lines citing decisions, or with a
 * version of fifteen lines, which is the limit. A story asks for only the Roles it
 * uses, because every active Role is listed on the autonomous sourcing home.
 */
export async function createAutonomousSourcingLearningsRole(
  memberId: string,
  kind: AutonomousSourcingLearningsRoleKind,
): Promise<AutonomousSourcingLearningsRole> {
  return withMigrator(async (owner) => {
    sharedCompany ??= insertCompany(owner, memberId, true);
    const company = await sharedCompany.catch((error: unknown) => {
      sharedCompany = undefined;
      throw error;
    });
    const suffix = randomUUID().slice(0, 8);
    if (kind === "agent") {
      return insertAgentRole(
        owner,
        memberId,
        company,
        "Learnings Agent Role",
        suffix,
      );
    }
    const role = await insertEmptyRole(
      owner,
      memberId,
      company,
      kind === "full" ? "Learnings Full Role" : "Learnings Empty Role",
    );
    if (kind === "full") {
      await insertAgentVersion(owner, {
        cited: [],
        memberId,
        roleId: role.roleId,
        texts: Array.from(
          { length: 15 },
          (_, index) => `Agent learning number ${index + 1}`,
        ),
      });
    }
    return role;
  });
}

/**
 * Another Member's save of the same list, written while the page is open: a new
 * version that keeps every line and adds one, and the pointer moved on. A save
 * from the version the page shows is stale after it.
 */
export async function writeCompetingLearningsVersion(
  roleId: string,
  memberId: string,
  addedText: string,
): Promise<void> {
  await withMigrator(async (owner) => {
    const current = await owner.query<{ id: string; number: number }>(
      `select pointer_row.current_version_id::text as id,
          version_row.version_number as number
         from app.autonomous_sourcing_learnings as pointer_row
         join app.autonomous_sourcing_learning_versions as version_row
           on version_row.id = pointer_row.current_version_id
        where pointer_row.role_id = $1::uuid`,
      [roleId],
    );
    const parent = current.rows[0];
    if (parent === undefined) throw new Error("The Role has no learnings");
    const versionId = randomUUID();
    await owner.query(
      `insert into app.autonomous_sourcing_learning_versions (
         id, role_id, version_number, parent_version_id, source, policy_version_id,
         created_by_member_id, line_count
       ) select $1::uuid, $2::uuid, $3::integer + 1, $4::uuid, 'human_edit',
           policy_row.id, $5::uuid, parent_row.line_count + 1
         from app.autonomous_sourcing_learning_versions as parent_row,
           lateral (select id from app.autonomous_sourcing_policy_versions
             order by version_number desc limit 1) as policy_row
         where parent_row.id = $4::uuid`,
      [versionId, roleId, parent.number, parent.id, memberId],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_learning_lines (
         role_id, learnings_version_id, ordinal, stable_key, display_text,
         origin_kind, edited_from_line_id, created_by_member_id
       ) select role_id, $1::uuid, ordinal, stable_key, display_text, origin_kind,
           edited_from_line_id, created_by_member_id
         from app.autonomous_sourcing_learning_lines
         where learnings_version_id = $2::uuid`,
      [versionId, parent.id],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_learning_lines (
         id, role_id, learnings_version_id, ordinal, stable_key, display_text,
         origin_kind, created_by_member_id
       ) select $3::uuid, $4::uuid, $1::uuid, parent_row.line_count, 'human:' || $3::text,
           $5::text, 'human', $6::uuid
         from app.autonomous_sourcing_learning_versions as parent_row
         where parent_row.id = $2::uuid`,
      [versionId, parent.id, randomUUID(), roleId, addedText, memberId],
    );
    await owner.query(
      `update app.autonomous_sourcing_learnings
          set current_version_id = $2::uuid, lock_version = lock_version + 1
        where role_id = $1::uuid`,
      [roleId, versionId],
    );
  });
}

/** What the doors stored for a Role, read from the tables. */
export async function readAutonomousSourcingLearningsEvidence(
  roleId: string,
): Promise<AutonomousSourcingLearningsEvidence> {
  return withMigrator(async (owner) => {
    const pointer = await owner.query<{ lock: string; id: string }>(
      `select lock_version::text as lock, current_version_id::text as id
         from app.autonomous_sourcing_learnings where role_id = $1::uuid`,
      [roleId],
    );
    const versions = await owner.query<{ number: number; source: string }>(
      `select version_number as number, source
         from app.autonomous_sourcing_learning_versions
        where role_id = $1::uuid order by version_number`,
      [roleId],
    );
    const current = pointer.rows[0];
    const lines = await owner.query<{
      citations: string;
      edited_from: boolean;
      has_author: boolean;
      ordinal: number;
      origin: string;
      text: string;
    }>(
      `select line_row.ordinal, line_row.display_text as text,
          line_row.origin_kind as origin,
          line_row.created_by_member_id is not null as has_author,
          line_row.edited_from_line_id is not null as edited_from,
          (select pg_catalog.count(*) from app.autonomous_sourcing_learning_line_decisions as link_row
            where link_row.line_id = line_row.id)::text as citations
         from app.autonomous_sourcing_learning_lines as line_row
        where line_row.learnings_version_id = $1::uuid
        order by line_row.ordinal`,
      [current?.id ?? randomUUID()],
    );
    const dismissals = await owner.query<{ text: string }>(
      `select line_row.display_text as text
         from app.autonomous_sourcing_learning_dismissals as dismissal_row
         join app.autonomous_sourcing_learning_lines as line_row
           on line_row.id = dismissal_row.line_id
        where dismissal_row.role_id = $1::uuid
        order by line_row.display_text`,
      [roleId],
    );
    const audits = await owner.query<{
      added: string;
      deleted: string;
      edited: string;
      line_count: string;
    }>(
      `select after_json ->> 'addedCount' as added, after_json ->> 'deletedCount' as deleted,
          after_json ->> 'editedCount' as edited, after_json ->> 'lineCount' as line_count
         from app.audit_events
        where action = 'autonomous_sourcing.learnings_edited'
          and after_json ->> 'roleId' = $1::text
        order by occurred_at, recorded_at`,
      [roleId],
    );
    return Object.freeze({
      auditCounts: Object.freeze(
        audits.rows.map((row) =>
          Object.freeze({
            added: Number(row.added),
            deleted: Number(row.deleted),
            edited: Number(row.edited),
            lineCount: Number(row.line_count),
          }),
        ),
      ),
      dismissals: Object.freeze(dismissals.rows.map((row) => row.text)),
      lines: Object.freeze(
        lines.rows.map((row) =>
          Object.freeze({
            citations: Number(row.citations),
            editedFrom: row.edited_from,
            hasAuthor: row.has_author,
            ordinal: row.ordinal,
            origin: row.origin,
            text: row.text,
          }),
        ),
      ),
      lockVersion: current === undefined ? null : Number(current.lock),
      versions: Object.freeze(
        versions.rows.map((row) =>
          Object.freeze({ number: row.number, source: row.source }),
        ),
      ),
    });
  });
}
