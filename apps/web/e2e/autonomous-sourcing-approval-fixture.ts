// A Role whose companies the Members have already decided on, for the Companies
// stories that show each company's approval. The people a search found, the judge's
// answers, the candidacies an approval makes and the decisions have no SQL producer
// a browser test can call as the web runtime, so they are written as the migrator,
// the way autonomous-sourcing-review-fixture.ts writes the judged results and
// supabase/tests/335_autonomous_sourcing_approval_learning.test.sql writes the
// decisions through the doors. The rows are what the doors would have stored.
//
// Each call adds a new Company and one Role to it. Results, decisions and
// candidacies are history a test must not remove, and local and CI databases are
// rebuilt by `pnpm local:setup`.

import { randomUUID } from "node:crypto";

import type { Client } from "pg";

import {
  insertAgentPersona,
  insertCycle,
  insertQueuedTarget,
  switchOn,
} from "./autonomous-sourcing-cycle-fixture";
import {
  insertCompany,
  insertRole,
  withMigrator,
  type AutonomousSourcingRole,
} from "./autonomous-sourcing-fixture";
import { insertJudgedPerson } from "./autonomous-sourcing-review-fixture";

export type AutonomousSourcingApprovalFixture = Readonly<{
  /** The companies the page must show, in the order the planner takes them. */
  names: Readonly<{
    dropped: string;
    liked: string;
    pinnedBelowBar: string;
    untried: string;
  }>;
  role: AutonomousSourcingRole;
}>;

type CompanyDecisions = Readonly<{
  approved: number;
  rejected: number;
}>;

async function insertDecidedCompany(
  owner: Client,
  input: Readonly<{
    cycleId: string;
    decisions: CompanyDecisions;
    memberId: string;
    name: string;
    ordinal: number;
    roleBrainVersionId: string;
    roleId: string;
  }>,
): Promise<string> {
  const targetId = await insertQueuedTarget(
    owner,
    input.roleId,
    input.name,
    `${input.name.slice(0, 3).toLowerCase()}.example.test`,
    input.ordinal,
    input.roleBrainVersionId,
  );
  const provider = await owner.query<{ providerId: string }>(
    `select provider_company_id as "providerId"
       from app.autonomous_sourcing_target_companies where id = $1::uuid`,
    [targetId],
  );
  const personaId = await insertAgentPersona(owner, {
    cycleId: input.cycleId,
    providerCompanyId: provider.rows[0]?.providerId ?? "",
    roleId: input.roleId,
    targetId,
    titles: ["Staff Engineer"],
    versionId: input.roleBrainVersionId,
    versionNumber: 1,
  });
  const total = input.decisions.approved + input.decisions.rejected;
  const searchId = randomUUID();
  await owner.query(
    `insert into app.autonomous_sourcing_searches (
       id, role_id, cycle_id, target_company_id, persona_version_id, status,
       profiles_found, query_text, dispatched_at, settled_at, cost_reported,
       returned_count, drop_counts_json
     ) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 'persisted', $6::int,
       'Staff Engineer at ' || $7::text, pg_catalog.now(), pg_catalog.now(), true,
       $6::int,
       '{"quarantined":0,"employer":0,"title":0,"location":0,"experience":0,"tenure":0,"suppressed":0,"pipeline":0,"duplicate":0,"identityConflict":0,"redactedProfile":0}'::jsonb)`,
    [
      searchId,
      input.roleId,
      input.cycleId,
      targetId,
      personaId,
      total,
      input.name,
    ],
  );
  const companyId = await owner.query<{ companyId: string }>(
    `select company_id as "companyId" from app.roles where id = $1::uuid`,
    [input.roleId],
  );
  for (let index = 0; index < total; index += 1) {
    const approved = index < input.decisions.approved;
    const person = await insertJudgedPerson(owner, {
      cycleId: input.cycleId,
      fullName: `Reviewed Person ${randomUUID().slice(0, 8)}`,
      judgedMinutesAgo: index + 1,
      roleBrainVersionId: input.roleBrainVersionId,
      roleId: input.roleId,
      searchId,
      targetCompanyId: targetId,
      verdict: "strong",
    });
    let candidacyId: string | null = null;
    if (approved) {
      candidacyId = randomUUID();
      const eventId = randomUUID();
      await owner.query(
        `insert into app.candidacies (
           id, role_id, person_id, current_state_event_id, surfaced_at, origin
         ) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, pg_catalog.now(),
           'autonomous_sourcing')`,
        [candidacyId, input.roleId, person.personId, eventId],
      );
      await owner.query(
        `insert into app.candidate_state_events (
           id, candidacy_id, sequence_number, role_id, company_id, from_state,
           to_state, actor_kind, source_type, occurred_at
         ) values ($1::uuid, $2::uuid, 1, $3::uuid, $4::uuid, null,
           'surfaced'::app.candidate_pipeline_state, 'system'::app.actor_kind,
           'approval-fixture', pg_catalog.now())`,
        [eventId, candidacyId, input.roleId, companyId.rows[0]?.companyId],
      );
    }
    await owner.query(
      `insert into app.autonomous_sourcing_review_decisions (
         role_id, result_id, person_id, cycle_id, decision, quick_picks,
         judge_verdict, candidacy_id, decided_by_member_id, judgement_id
       ) select $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text, $6::text[],
           'strong', $7::uuid, $8::uuid, judgement_row.id
         from app.autonomous_sourcing_judgements as judgement_row
         where judgement_row.result_id = $2::uuid`,
      [
        input.roleId,
        person.resultId,
        person.personId,
        input.cycleId,
        approved ? "approved" : "rejected",
        approved ? [] : ["wrong_level"],
        candidacyId,
        input.memberId,
      ],
    );
  }
  return targetId;
}

/**
 * One switched-on Role with a finished cycle and four companies the Members have
 * decided on: one they like (3 of 8 approved), one the planner dropped for low approval
 * (0 of 12), one a Member pinned although it is below the bar (0 of 10), and one nobody
 * has decided on. The page shows them in the planner's order: the pinned one first,
 * then by smoothed approval, so the company nobody has decided on comes before the one
 * they like, and the dropped one comes last.
 */
export async function createAutonomousSourcingApprovalFixture(
  memberId: string,
): Promise<AutonomousSourcingApprovalFixture> {
  return withMigrator(async (owner) => {
    await owner.query("set constraints all deferred");
    const company = await insertCompany(owner, memberId, true);
    const role = await insertRole(
      owner,
      memberId,
      company.companyId,
      "Approval List Role",
      "active",
      "approved",
    );
    await switchOn(owner, memberId, role.roleId);
    const cycleId = await insertCycle(
      owner,
      memberId,
      role.roleId,
      "completed",
      0,
    );
    const version = await owner.query<{ versionId: string }>(
      `select latest_approved_version_id as "versionId"
         from app.role_brains where role_id = $1::uuid`,
      [role.roleId],
    );
    const roleBrainVersionId = version.rows[0]?.versionId;
    if (roleBrainVersionId === undefined)
      throw new Error("The Role has no approved Brain");
    const names = Object.freeze({
      dropped: "Mulberry Synthetic",
      liked: "Larch Synthetic",
      pinnedBelowBar: "Poplar Synthetic",
      untried: "Willow Synthetic",
    });
    const common = {
      cycleId,
      memberId,
      roleBrainVersionId,
      roleId: role.roleId,
    };
    await insertDecidedCompany(owner, {
      ...common,
      decisions: { approved: 3, rejected: 5 },
      name: names.liked,
      ordinal: 1,
    });
    const droppedId = await insertDecidedCompany(owner, {
      ...common,
      decisions: { approved: 0, rejected: 12 },
      name: names.dropped,
      ordinal: 2,
    });
    await owner.query(
      `update app.autonomous_sourcing_target_companies
          set status = 'dropped', status_reason = 'low_approval'
        where id = $1::uuid`,
      [droppedId],
    );
    const pinnedId = await insertDecidedCompany(owner, {
      ...common,
      decisions: { approved: 0, rejected: 10 },
      name: names.pinnedBelowBar,
      ordinal: 3,
    });
    await owner.query(
      `update app.autonomous_sourcing_target_companies
          set pinned = true, pinned_at = pg_catalog.now(),
              pinned_by_member_id = $2::uuid
        where id = $1::uuid`,
      [pinnedId, memberId],
    );
    await insertQueuedTarget(
      owner,
      role.roleId,
      names.untried,
      "wil.example.test",
      4,
      roleBrainVersionId,
    );
    return Object.freeze({ names, role });
  });
}
