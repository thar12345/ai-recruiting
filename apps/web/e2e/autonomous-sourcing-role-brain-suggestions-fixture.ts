// Fixtures for a Role's Role Brain suggestions. The sweep that raises a suggestion
// is a worker door no story runs, and it reads every due Role in the database, which
// other stories share, so a suggestion and the evidence it cites are written as the
// migrator, the way supabase/tests/338_autonomous_sourcing_role_brain_suggestions.test.sql
// writes them. The decisions the evidence cites are made through the real review
// doors, as a Member makes them, so each carries what the doors copy: the judge's
// verdict, the reject sample mark and the candidacy an approval opens. What a story
// presses (Dismiss, Mark done) is never written here: the fixture only reads what the
// door stored. The exception is `closeSuggestionBehindThePage`, which stands in for a
// second Member's click that lands while the first has the page open.
//
// One Company serves every call in a worker and each call adds a new Role to it, so a
// story asks for only the Roles it uses and the spec archives them when it ends.
// Suggestions, decisions, audit and idempotency rows are history a test must not
// remove, and local and CI databases are rebuilt by `pnpm local:setup`.

import { randomUUID } from "node:crypto";

import type { Client } from "pg";

import {
  insertCompany,
  withMigrator,
  type AutonomousSourcingRole,
} from "./autonomous-sourcing-fixture";
import {
  insertJudgedPerson,
  insertReviewRole,
  type AutonomousSourcingReviewRole,
} from "./autonomous-sourcing-review-fixture";

let sharedCompany:
  Promise<Readonly<{ companyId: string; companyName: string }>> | undefined;

export const mustHaveText = "Five years running payment systems";
/** The note a Member typed on one of the rejections the pick suggestion cites. */
export const rejectionNote = "Moved jobs every year";

export type AutonomousSourcingSuggestionsRoleKind =
  /** Nothing raised and no edit waiting. */
  | "empty"
  /** Five sampled approvals of people the judge read not_met on a must-have. */
  | "mustHave"
  /** Five rejections of strong people who met every must-have, picking job hopper. */
  | "pick"
  /** Both of the above, for the phone-width stories. */
  | "both"
  /** A must-have suggestion raised under a Role Brain version that is no longer approved. */
  | "outOfDate"
  /** A Role Brain edit that waits for approval. */
  | "editPending";

export type AutonomousSourcingSuggestionsEvidence = Readonly<{
  auditActions: readonly string[];
  idempotencyRecords: number;
  suggestions: readonly Readonly<{
    evidenceCount: number;
    kind: string;
    lockVersion: number;
    resolvedByMember: boolean;
    status: string;
    subject: string;
  }>[];
}>;

async function authUserOf(owner: Client, memberId: string): Promise<string> {
  const found = await owner.query<{ id: string }>(
    `select auth_user_id::text as id from app.members where id = $1::uuid`,
    [memberId],
  );
  const id = found.rows[0]?.id;
  if (id === undefined) throw new Error("The Member has no sign-in");
  return id;
}

/** A Member's decision made through the review door, and the id it stored. */
async function decide(
  owner: Client,
  input: Readonly<{
    kind: "approve" | "reject";
    memberId: string;
    note?: string;
    picks?: readonly string[];
    resultId: string;
    roleId: string;
  }>,
): Promise<string> {
  const authUserId = await authUserOf(owner, input.memberId);
  const answered =
    input.kind === "approve"
      ? await owner.query<{ id: string | null; outcome: string }>(
          `select answered.decision_id::text as id, answered.outcome
             from private.approve_autonomous_sourcing_result(
               $1::uuid, $2::uuid, $3::uuid, $4::uuid, null::uuid,
               array[]::text[], null::text, 4200, $5::uuid, $6::uuid) as answered`,
          [
            input.memberId,
            authUserId,
            input.roleId,
            input.resultId,
            randomUUID(),
            randomUUID(),
          ],
        )
      : await owner.query<{ id: string | null; outcome: string }>(
          `select answered.decision_id::text as id, answered.outcome
             from private.reject_autonomous_sourcing_result(
               $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text[], $6::text,
               4200, $7::uuid, $8::uuid) as answered`,
          [
            input.memberId,
            authUserId,
            input.roleId,
            input.resultId,
            input.picks ?? ["job_hopper"],
            input.note ?? null,
            randomUUID(),
            randomUUID(),
          ],
        );
  const row = answered.rows[0];
  if (row?.id === undefined || row.id === null) {
    throw new Error(`The review door refused the decision: ${row?.outcome}`);
  }
  return row.id;
}

async function raise(
  owner: Client,
  input: Readonly<{
    decisionIds: readonly string[];
    kind: "approved_missing_must_have" | "rejected_meeting_all";
    roleId: string;
    subject: string;
  }>,
): Promise<string> {
  const suggestionId = randomUUID();
  await owner.query(
    `insert into app.autonomous_sourcing_role_brain_suggestions (
       id, role_id, kind, subject_key, role_brain_version_id, policy_version_id,
       threshold
     ) select $1::uuid, $2::uuid, $3::text, $4::text,
         brain_row.latest_approved_version_id, policy_row.id,
         policy_row.role_brain_suggestion_min_disagreements
       from app.role_brains as brain_row,
         lateral (select id, role_brain_suggestion_min_disagreements
           from app.autonomous_sourcing_policy_versions
           order by version_number desc limit 1) as policy_row
       where brain_row.role_id = $2::uuid`,
    [suggestionId, input.roleId, input.kind, input.subject],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_role_brain_suggestion_evidence (
       suggestion_id, role_id, decision_id
     ) select $1::uuid, $2::uuid, cited.id
       from pg_catalog.unnest($3::uuid[]) as cited(id)`,
    [suggestionId, input.roleId, input.decisionIds],
  );
  return suggestionId;
}

/** Five people the judge turned away, each drawn into the sample and approved. */
async function raiseMustHaveSuggestion(
  owner: Client,
  memberId: string,
  company: Readonly<{ companyId: string }>,
  label: string,
  suffix: string,
): Promise<AutonomousSourcingReviewRole> {
  const role = await insertReviewRole(
    owner,
    memberId,
    company,
    label,
    Array.from({ length: 5 }, (_unused, index) => ({
      judgedMinutesAgo: 50 - index * 5,
      name: `Sugg Approved ${index + 1} ${suffix}`,
      verdict: "no" as const,
    })),
  );
  const decisions: string[] = [];
  for (const person of role.people) {
    decisions.push(
      await decide(owner, {
        kind: "approve",
        memberId,
        resultId: person.resultId,
        roleId: role.roleId,
      }),
    );
  }
  await raise(owner, {
    decisionIds: decisions,
    kind: "approved_missing_must_have",
    roleId: role.roleId,
    subject: "must_have:1",
  });
  return role;
}

/** Five strong people who met every must-have, rejected for the same pick. */
async function raisePickSuggestion(
  owner: Client,
  memberId: string,
  company: Readonly<{ companyId: string }>,
  label: string,
  suffix: string,
): Promise<AutonomousSourcingReviewRole> {
  const role = await insertReviewRole(
    owner,
    memberId,
    company,
    label,
    Array.from({ length: 5 }, (_unused, index) => ({
      judgedMinutesAgo: 50 - index * 5,
      name: `Sugg Rejected ${index + 1} ${suffix}`,
      verdict: "strong" as const,
    })),
  );
  const decisions: string[] = [];
  for (const [index, person] of role.people.entries()) {
    decisions.push(
      await decide(owner, {
        kind: "reject",
        memberId,
        ...(index === 0 ? { note: rejectionNote } : {}),
        picks: ["job_hopper"],
        resultId: person.resultId,
        roleId: role.roleId,
      }),
    );
  }
  await raise(owner, {
    decisionIds: decisions,
    kind: "rejected_meeting_all",
    roleId: role.roleId,
    subject: "job_hopper",
  });
  return role;
}

/** The Role Brain gains a newer version: current, and approved when `approve` says so. */
async function addBrainVersion(
  owner: Client,
  memberId: string,
  roleId: string,
  approve: boolean,
): Promise<void> {
  const versionId = randomUUID();
  await owner.query(
    `insert into app.role_brain_versions (
       id, role_brain_id, version_number, parent_version_id, source, schema_version,
       content_checksum, section_coverage_json, created_by_member_id,
       seniority_band_json
     ) select $1::uuid, brain_row.id, 2, brain_row.current_version_id,
         'human_edit'::app.brain_version_source, 1,
         'suggestions-fixture-' || $1::text, '{}'::jsonb, $3::uuid,
         parent_version.seniority_band_json
       from app.role_brains as brain_row
       join app.role_brain_versions as parent_version
         on parent_version.id = brain_row.current_version_id
       where brain_row.role_id = $2::uuid`,
    [versionId, roleId, memberId],
  );
  await owner.query(
    `update app.role_brains
        set current_version_id = $1::uuid,
            latest_approved_version_id = case when $3::boolean then $1::uuid
              else latest_approved_version_id end
      where role_id = $2::uuid`,
    [versionId, roleId, approve],
  );
}

/**
 * One new Role of the shared Company in the state a story needs. A story asks for
 * only the Roles it uses, because every active Role is listed on the autonomous
 * sourcing home.
 */
export async function createAutonomousSourcingSuggestionsRole(
  memberId: string,
  kind: AutonomousSourcingSuggestionsRoleKind,
): Promise<AutonomousSourcingRole> {
  return withMigrator(async (owner) => {
    sharedCompany ??= insertCompany(owner, memberId, true);
    const company = await sharedCompany.catch((error: unknown) => {
      sharedCompany = undefined;
      throw error;
    });
    const suffix = randomUUID().slice(0, 8);
    return build(owner, memberId, company, kind, suffix);
  });
}

async function build(
  owner: Client,
  memberId: string,
  company: Readonly<{ companyId: string }>,
  kind: AutonomousSourcingSuggestionsRoleKind,
  suffix: string,
): Promise<AutonomousSourcingRole> {
  switch (kind) {
    case "empty":
    case "editPending": {
      const role = await insertReviewRole(
        owner,
        memberId,
        company,
        "Suggestions Role",
        [],
      );
      if (kind === "editPending") {
        await addBrainVersion(owner, memberId, role.roleId, false);
      }
      return role;
    }
    case "mustHave":
      return raiseMustHaveSuggestion(
        owner,
        memberId,
        company,
        "Suggestions Must-have Role",
        suffix,
      );
    case "pick":
      return raisePickSuggestion(
        owner,
        memberId,
        company,
        "Suggestions Pick Role",
        suffix,
      );
    case "outOfDate": {
      const role = await raiseMustHaveSuggestion(
        owner,
        memberId,
        company,
        "Suggestions Out of Date Role",
        suffix,
      );
      await addBrainVersion(owner, memberId, role.roleId, true);
      return role;
    }
    case "both": {
      const role = await raiseMustHaveSuggestion(
        owner,
        memberId,
        company,
        "Suggestions Both Role",
        suffix,
      );
      const pickPeople = await addRejectedPeople(owner, memberId, role, suffix);
      await raise(owner, {
        decisionIds: pickPeople,
        kind: "rejected_meeting_all",
        roleId: role.roleId,
        subject: "job_hopper",
      });
      return role;
    }
  }
}

/**
 * Five more strong people in a Role's existing cycle, rejected for the same pick, so a
 * Role can hold both kinds of suggestion.
 */
async function addRejectedPeople(
  owner: Client,
  memberId: string,
  role: AutonomousSourcingReviewRole,
  suffix: string,
): Promise<readonly string[]> {
  const cycle = await owner.query<{
    cycleId: string;
    searchId: string;
    targetId: string;
    versionId: string;
  }>(
    `select search_row.cycle_id::text as "cycleId", search_row.id::text as "searchId",
        search_row.target_company_id::text as "targetId",
        brain_row.latest_approved_version_id::text as "versionId"
       from app.autonomous_sourcing_searches as search_row
       join app.role_brains as brain_row on brain_row.role_id = search_row.role_id
      where search_row.role_id = $1::uuid
      limit 1`,
    [role.roleId],
  );
  const found = cycle.rows[0];
  if (found === undefined) throw new Error("The Role has no search");
  const decisions: string[] = [];
  for (let index = 0; index < 5; index += 1) {
    const person = await insertJudgedPerson(owner, {
      cycleId: found.cycleId,
      fullName: `Sugg Rejected ${index + 1} ${suffix}`,
      judgedMinutesAgo: 20 - index,
      roleBrainVersionId: found.versionId,
      roleId: role.roleId,
      searchId: found.searchId,
      targetCompanyId: found.targetId,
      verdict: "strong",
    });
    decisions.push(
      await decide(owner, {
        kind: "reject",
        memberId,
        ...(index === 0 ? { note: rejectionNote } : {}),
        picks: ["job_hopper"],
        resultId: person.resultId,
        roleId: role.roleId,
      }),
    );
  }
  return decisions;
}

/**
 * Another Member's click, written while the page is open: the open suggestion is
 * dismissed behind it. A Dismiss from the page is answered as already resolved after it.
 */
export async function closeSuggestionBehindThePage(
  roleId: string,
  memberId: string,
): Promise<void> {
  await withMigrator(async (owner) => {
    await owner.query(
      `update app.autonomous_sourcing_role_brain_suggestions
          set status = 'dismissed', lock_version = lock_version + 1,
              resolved_at = pg_catalog.now(), resolved_by_member_id = $2::uuid,
              updated_at = pg_catalog.now()
        where role_id = $1::uuid and status = 'open'`,
      [roleId, memberId],
    );
  });
}

export async function readAutonomousSourcingSuggestionsEvidence(
  roleId: string,
): Promise<AutonomousSourcingSuggestionsEvidence> {
  return withMigrator(async (owner) => {
    const suggestions = await owner.query<{
      evidence: string;
      kind: string;
      lock: string;
      resolved_by_member: boolean;
      status: string;
      subject: string;
    }>(
      `select suggestion_row.kind, suggestion_row.subject_key as subject,
          suggestion_row.status, suggestion_row.lock_version::text as lock,
          suggestion_row.resolved_by_member_id is not null as resolved_by_member,
          (select pg_catalog.count(*) from app.autonomous_sourcing_role_brain_suggestion_evidence as evidence_row
            where evidence_row.suggestion_id = suggestion_row.id)::text as evidence
         from app.autonomous_sourcing_role_brain_suggestions as suggestion_row
        where suggestion_row.role_id = $1::uuid
        order by suggestion_row.kind, suggestion_row.subject_key`,
      [roleId],
    );
    const audits = await owner.query<{ action: string }>(
      `select audit_row.action
         from app.audit_events as audit_row
        where audit_row.action like 'autonomous_sourcing.role_brain_suggestion_%'
          and audit_row.after_json ->> 'roleId' = $1::text
        order by audit_row.occurred_at, audit_row.recorded_at`,
      [roleId],
    );
    const records = await owner.query<{ count: string }>(
      `select pg_catalog.count(*)::text as count
         from app.idempotency_records
        where scope like 'autonomous_sourcing.role_brain_suggestion:%'
          and resource_id in (select id from app.autonomous_sourcing_role_brain_suggestions
            where role_id = $1::uuid)`,
      [roleId],
    );
    return Object.freeze({
      auditActions: Object.freeze(audits.rows.map((row) => row.action)),
      idempotencyRecords: Number(records.rows[0]?.count ?? 0),
      suggestions: Object.freeze(
        suggestions.rows.map((row) =>
          Object.freeze({
            evidenceCount: Number(row.evidence),
            kind: row.kind,
            lockVersion: Number(row.lock),
            resolvedByMember: row.resolved_by_member,
            status: row.status,
            subject: row.subject,
          }),
        ),
      ),
    });
  });
}
