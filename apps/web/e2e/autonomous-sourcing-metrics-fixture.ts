// Fixtures for the review metrics pages. Judgements, samples and Members' decisions
// have no SQL producer a browser test can call at a chosen time, so they are written
// as the migrator, the way supabase/tests/353_autonomous_sourcing_review_metrics.test.sql
// writes them: with the time of each decision and its dwell time, and one decision that
// replaces another. A Company, a Role, a cycle, a search and the judged people come from
// autonomous-sourcing-review-fixture.ts.
//
// The settings version is the seeded one: an operator change writes a new immutable
// version that no story may leave behind, so the settings split is proved in the pgTAP
// suite and the component tests. The judge prompt split uses a second judge prompt
// version written once, never activated, so no cycle is ever judged by it for real.
//
// Every Role is new per call and its title is unique. Decisions, candidacies and
// judgements are history a test must not remove, and local and CI databases are rebuilt
// by `pnpm local:setup`.

import { randomUUID } from "node:crypto";

import type { Client } from "pg";

import { insertCycle } from "./autonomous-sourcing-cycle-fixture";
import {
  insertCompany,
  insertRole,
  withMigrator,
  type AutonomousSourcingRole,
} from "./autonomous-sourcing-fixture";
import {
  insertJudgedPerson,
  insertReviewRole,
  type AutonomousSourcingReviewPerson,
  type AutonomousSourcingReviewRole,
} from "./autonomous-sourcing-review-fixture";

let sharedCompany:
  Promise<Readonly<{ companyId: string; companyName: string }>> | undefined;

const seededPromptVersionId = "a7000000-0000-4000-8000-000000000001";
/** A second judge prompt version, written once and never activated. */
export const secondJudgePromptVersionId =
  "a7000000-0000-4000-8000-000000000660";

export type AutonomousSourcingMetricsFixture = Readonly<{
  /**
   * Twelve results the judge sent to review, six strong and six maybe, and three
   * judge rejections drawn into the sample. Ten of the twelve are decided, six
   * approved, and one decision replaced another. Two of the sample are decided.
   */
  ratesRole: AutonomousSourcingReviewRole;
  /** Four results, three decided and two approved: too few for a rate. */
  fewRole: AutonomousSourcingReviewRole;
  /**
   * Two cycles under two judge prompt versions: three results and two decided in the
   * first, two results and one decided in the second.
   */
  splitRole: AutonomousSourcingReviewRole;
  /** A Role that never ran a cycle. */
  emptyRole: AutonomousSourcingRole;
}>;

export type AutonomousSourcingMetricsEvidence = Readonly<{
  /** Every stored decision, the replaced ones and the sample's included. */
  decisionRows: number;
  /** Results whose current decision is an approval, and a rejection. */
  currentApproved: number;
  currentRejected: number;
}>;

type Decision = "approved" | "rejected";

/** One Member's decision, written with its time and its dwell time. */
async function insertDecision(
  owner: Client,
  memberId: string,
  person: AutonomousSourcingReviewPerson,
  input: Readonly<{
    decision: Decision;
    dwellMs: number | null;
    /** The decision this one replaces. */
    replaces?: string;
    minutesAgo: number;
  }>,
): Promise<string> {
  const decisionId = randomUUID();
  const attribution = await owner.query<{
    cycleId: string;
    judgementId: string;
    personId: string;
    roleId: string;
    rejectSample: boolean;
    verdict: string;
  }>(
    `select judgement_row.cycle_id as "cycleId", judgement_row.id as "judgementId",
       result_row.person_id as "personId", result_row.role_id as "roleId",
       result_row.reject_sample as "rejectSample", judgement_row.verdict
       from app.autonomous_sourcing_results as result_row
       join app.autonomous_sourcing_judgements as judgement_row
         on judgement_row.result_id = result_row.id and judgement_row.status = 'judged'
      where result_row.id = $1::uuid`,
    [person.resultId],
  );
  const found = attribution.rows[0];
  if (found === undefined) throw new Error("The result has no judgement");
  let candidacyId: string | null = null;
  if (input.decision === "approved") {
    const opened = await owner.query<{ candidacyId: string }>(
      `select opened.candidacy_id as "candidacyId"
         from private.open_candidacy(
           $1::uuid, $2::uuid, 'system'::app.actor_kind, null, null, null, null,
           'metrics-fixture', null, pg_catalog.now(), null, null) as opened`,
      [found.roleId, found.personId],
    );
    candidacyId = opened.rows[0]?.candidacyId ?? null;
  }
  await owner.query(
    `insert into app.autonomous_sourcing_review_decisions (
       id, role_id, result_id, person_id, cycle_id, decision, quick_picks, judge_verdict,
       reject_sample, supersedes_decision_id, candidacy_id, decided_by_member_id,
       decided_at, judgement_id, dwell_ms
     ) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::text,
       case when $6::text = 'approved' then array['great_fit']::text[]
         else array['wrong_level']::text[] end,
       $7::text, $8::boolean, $9::uuid, $10::uuid, $11::uuid,
       pg_catalog.now() - pg_catalog.make_interval(mins => $12::integer),
       $13::uuid, $14::integer)`,
    [
      decisionId,
      found.roleId,
      person.resultId,
      found.personId,
      found.cycleId,
      input.decision,
      found.verdict,
      found.rejectSample,
      input.replaces ?? null,
      candidacyId,
      memberId,
      input.minutesAgo,
      found.judgementId,
      input.dwellMs,
    ],
  );
  await owner.query(
    `update app.autonomous_sourcing_results set status = $2::text where id = $1::uuid`,
    [person.resultId, input.decision],
  );
  return decisionId;
}

/** The cycle of a Role drew its sample, and its search was dispatched under the given signals. */
async function markCycleDrawn(
  owner: Client,
  roleId: string,
  signalKinds: readonly string[] | null,
): Promise<void> {
  await owner.query(
    `update app.autonomous_sourcing_cycles
        set reject_sample_drawn_at = pg_catalog.now()
      where role_id = $1::uuid and status = 'completed'`,
    [roleId],
  );
  await owner.query(
    `update app.autonomous_sourcing_searches
        set market_signal_kinds = $2::text[]
      where role_id = $1::uuid`,
    [roleId, signalKinds],
  );
}

function person(
  role: AutonomousSourcingReviewRole,
  verdict: "strong" | "maybe" | "no",
  index: number,
): AutonomousSourcingReviewPerson {
  const found = role.people.filter((entry) => entry.verdict === verdict)[index];
  if (found === undefined) throw new Error("The Role has no such person");
  return found;
}

/** A second judge prompt version, written once, copied from the seeded one and never activated. */
async function ensureSecondJudgePrompt(owner: Client): Promise<void> {
  await owner.query(
    `insert into app.ai_prompt_versions (
       id, capability, version_number, provider, model_default, prompt_template,
       output_schema_json, schema_hash, reasoning_effort
     ) select $2::uuid, prompt_row.capability, 2, prompt_row.provider,
         prompt_row.model_default, 'Review metrics fixture, never active.',
         prompt_row.output_schema_json, prompt_row.schema_hash,
         prompt_row.reasoning_effort
       from app.ai_prompt_versions as prompt_row
      where prompt_row.id = $1::uuid
        and not exists (
          select 1 from app.ai_prompt_versions as existing where existing.id = $2::uuid)`,
    [seededPromptVersionId, secondJudgePromptVersionId],
  );
}

/**
 * The Roles of one Company, each in the state one story needs. Titles and people are
 * new per call, so a story finds its own on a page however many have run before it.
 */
export async function createAutonomousSourcingMetricsFixture(
  memberId: string,
): Promise<AutonomousSourcingMetricsFixture> {
  return withMigrator(async (owner) => {
    sharedCompany ??= insertCompany(owner, memberId, true).then(
      async (created) => {
        // The Companies register lists the first 50 Companies by name, and other stories look for
        // theirs on it, so this one sorts after them rather than among the "Aaa" ones.
        const companyName = `Zzz Metrics ${randomUUID().slice(0, 8)}`;
        await owner.query(
          `update app.companies set name = $2::text where id = $1::uuid`,
          [created.companyId, companyName],
        );
        return Object.freeze({ companyId: created.companyId, companyName });
      },
    );
    const company = await sharedCompany.catch((error: unknown) => {
      sharedCompany = undefined;
      throw error;
    });
    const suffix = randomUUID().slice(0, 8);
    const named = (
      first: string,
      verdict: "strong" | "maybe" | "no",
      judgedMinutesAgo: number,
    ) => ({ judgedMinutesAgo, name: `${first} ${suffix}`, verdict });

    // Twelve queued results and three drawn judge rejections.
    const ratesPeople = [
      ...Array.from({ length: 6 }, (_, index) =>
        named(`Rates Strong ${index + 1}`, "strong", 600 + index),
      ),
      ...Array.from({ length: 6 }, (_, index) =>
        named(`Rates Maybe ${index + 1}`, "maybe", 620 + index),
      ),
      ...Array.from({ length: 3 }, (_, index) =>
        named(`Rates Sample ${index + 1}`, "no", 640 + index),
      ),
    ];
    const ratesRole = await insertReviewRole(
      owner,
      memberId,
      company,
      "Metrics Rates Role",
      ratesPeople,
    );
    await markCycleDrawn(owner, ratesRole.roleId, ["acquired", "layoffs"]);
    // Strong 1 to 6 are approved with dwell times of 1 to 6 seconds. Maybe 1 is approved
    // at 7 seconds and then rejected by a decision with no dwell time, so it counts once,
    // as rejected. Maybe 2 to 4 are rejected at 8, 9 and 10 seconds. Maybe 5 and 6 wait.
    for (let index = 0; index < 6; index += 1) {
      await insertDecision(
        owner,
        memberId,
        person(ratesRole, "strong", index),
        {
          decision: "approved",
          dwellMs: (index + 1) * 1_000,
          minutesAgo: 300 - index,
        },
      );
    }
    const replaced = await insertDecision(
      owner,
      memberId,
      person(ratesRole, "maybe", 0),
      { decision: "approved", dwellMs: 7_000, minutesAgo: 200 },
    );
    await insertDecision(owner, memberId, person(ratesRole, "maybe", 0), {
      decision: "rejected",
      dwellMs: null,
      minutesAgo: 60,
      replaces: replaced,
    });
    for (let index = 1; index <= 3; index += 1) {
      await insertDecision(owner, memberId, person(ratesRole, "maybe", index), {
        decision: "rejected",
        dwellMs: (index + 7) * 1_000,
        minutesAgo: 190 - index,
      });
    }
    // The sample: one approved with a long dwell, one rejected, one waiting. None of it
    // counts in the queue or in the decision time.
    await insertDecision(owner, memberId, person(ratesRole, "no", 0), {
      decision: "approved",
      dwellMs: 3_000_000,
      minutesAgo: 100,
    });
    await insertDecision(owner, memberId, person(ratesRole, "no", 1), {
      decision: "rejected",
      dwellMs: 2_000_000,
      minutesAgo: 90,
    });

    const fewRole = await insertReviewRole(
      owner,
      memberId,
      company,
      "Metrics Few Role",
      [
        named("Few Strong 1", "strong", 600),
        named("Few Strong 2", "strong", 601),
        named("Few Maybe 1", "maybe", 602),
        named("Few Maybe 2", "maybe", 603),
      ],
    );
    await markCycleDrawn(owner, fewRole.roleId, []);
    await insertDecision(owner, memberId, person(fewRole, "strong", 0), {
      decision: "approved",
      dwellMs: 4_000,
      minutesAgo: 50,
    });
    await insertDecision(owner, memberId, person(fewRole, "strong", 1), {
      decision: "approved",
      dwellMs: 5_000,
      minutesAgo: 49,
    });
    await insertDecision(owner, memberId, person(fewRole, "maybe", 0), {
      decision: "rejected",
      dwellMs: 6_000,
      minutesAgo: 48,
    });

    // Two cycles: the first is judged by the seeded judge prompt and the second by a
    // second version, which the cycle pins.
    await ensureSecondJudgePrompt(owner);
    const splitRole = await insertReviewRole(
      owner,
      memberId,
      company,
      "Metrics Split Role",
      [
        named("Split First Strong", "strong", 700),
        named("Split First Maybe 1", "maybe", 701),
        named("Split First Maybe 2", "maybe", 702),
      ],
    );
    await markCycleDrawn(owner, splitRole.roleId, null);
    const first = await owner.query<{
      cycleId: string;
      personaId: string;
      searchId: string;
      targetId: string;
      versionId: string;
    }>(
      `select search_row.cycle_id as "cycleId", search_row.persona_version_id as "personaId",
         search_row.id as "searchId", search_row.target_company_id as "targetId",
         cycle_row.role_brain_version_id as "versionId"
         from app.autonomous_sourcing_searches as search_row
         join app.autonomous_sourcing_cycles as cycle_row on cycle_row.id = search_row.cycle_id
        where search_row.role_id = $1::uuid`,
      [splitRole.roleId],
    );
    const origin = first.rows[0];
    if (origin === undefined) throw new Error("The Role has no search");
    await owner.query(
      `update app.autonomous_sourcing_cycles
          set judgement_prompt_version_id = $2::uuid
        where id = $1::uuid`,
      [origin.cycleId, seededPromptVersionId],
    );
    const secondCycleId = await insertCycle(
      owner,
      memberId,
      splitRole.roleId,
      "completed",
      0,
    );
    await owner.query(
      `update app.autonomous_sourcing_cycles
          set judgement_prompt_version_id = $2::uuid,
              reject_sample_drawn_at = pg_catalog.now()
        where id = $1::uuid`,
      [secondCycleId, secondJudgePromptVersionId],
    );
    const secondSearchId = randomUUID();
    await owner.query(
      `insert into app.autonomous_sourcing_searches (
         id, role_id, cycle_id, target_company_id, persona_version_id
       ) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid)`,
      [
        secondSearchId,
        splitRole.roleId,
        secondCycleId,
        origin.targetId,
        origin.personaId,
      ],
    );
    const secondPeople: AutonomousSourcingReviewPerson[] = [];
    for (const [first_, verdict, minutes] of [
      ["Split Second Strong", "strong", 710],
      ["Split Second Maybe", "maybe", 711],
    ] as const) {
      secondPeople.push(
        await insertJudgedPerson(owner, {
          cycleId: secondCycleId,
          fullName: `${first_} ${suffix}`,
          judgedMinutesAgo: minutes,
          promptVersionId: secondJudgePromptVersionId,
          roleBrainVersionId: origin.versionId,
          roleId: splitRole.roleId,
          searchId: secondSearchId,
          targetCompanyId: origin.targetId,
          verdict,
        }),
      );
    }
    await insertDecision(owner, memberId, person(splitRole, "strong", 0), {
      decision: "approved",
      dwellMs: 4_000,
      minutesAgo: 40,
    });
    await insertDecision(owner, memberId, person(splitRole, "maybe", 0), {
      decision: "rejected",
      dwellMs: 5_000,
      minutesAgo: 39,
    });
    await insertDecision(owner, memberId, secondPeople[0]!, {
      decision: "approved",
      dwellMs: 6_000,
      minutesAgo: 20,
    });

    const emptyRole = await insertRole(
      owner,
      memberId,
      company.companyId,
      "Metrics Empty Role",
      "active",
      "approved",
    );
    return Object.freeze({
      emptyRole,
      fewRole,
      ratesRole,
      splitRole,
    });
  });
}

/** What the tables hold for a Role's decisions, to prove a replaced decision is stored and counted once. */
export async function readAutonomousSourcingMetricsEvidence(
  roleId: string,
): Promise<AutonomousSourcingMetricsEvidence> {
  return withMigrator(async (owner) => {
    const counts = await owner.query<{
      approved: string;
      rejected: string;
      rows: string;
    }>(
      `select count(*)::text as rows,
         (count(*) filter (where decision_row.decision = 'approved'
           and not decision_row.reject_sample and not exists (
             select 1 from app.autonomous_sourcing_review_decisions as later_row
              where later_row.supersedes_decision_id = decision_row.id)))::text as approved,
         (count(*) filter (where decision_row.decision = 'rejected'
           and not decision_row.reject_sample and not exists (
             select 1 from app.autonomous_sourcing_review_decisions as later_row
              where later_row.supersedes_decision_id = decision_row.id)))::text as rejected
         from app.autonomous_sourcing_review_decisions as decision_row
        where decision_row.role_id = $1::uuid`,
      [roleId],
    );
    const row = counts.rows[0];
    return Object.freeze({
      currentApproved: Number(row?.approved ?? "0"),
      currentRejected: Number(row?.rejected ?? "0"),
      decisionRows: Number(row?.rows ?? "0"),
    });
  });
}
