// Fixtures for reviewing the autonomous sourcing queue. A Company, a Role, its
// Brains, a cycle, a company's search, the people it found and the judge's answers
// have no SQL producer a browser test can call, so they are written as the
// migrator, the way autonomous-sourcing-cycle-fixture.ts writes the cycle and
// supabase/tests/318_autonomous_sourcing_review.test.sql writes the judged
// results. The decisions are never written here: a story presses Approve or
// Reject, and the fixture only reads what the doors stored.
//
// One Company serves every call in a worker and each call adds new Roles to it.
// Results, judgements, decisions, candidacies and audit rows are history a test
// must not remove, and local and CI databases are rebuilt by `pnpm local:setup`.

import { randomUUID } from "node:crypto";

import type { Client } from "pg";

import {
  insertAgentPersona,
  insertCycle,
  insertQueuedTarget,
} from "./autonomous-sourcing-cycle-fixture";
import {
  insertCompany,
  insertRole,
  withMigrator,
  type AutonomousSourcingRole,
} from "./autonomous-sourcing-fixture";

let sharedCompany:
  Promise<Readonly<{ companyId: string; companyName: string }>> | undefined;

const judgePromptVersionId = "a7000000-0000-4000-8000-000000000001";

export type AutonomousSourcingReviewVerdict = "strong" | "maybe" | "no";

/**
 * What the judge recorded of a person's seniority against the Role Brain version's band, which
 * every fixture Role has as mid to senior. A fit of below or above comes with a verdict of no,
 * which the judgements' check requires.
 */
export type AutonomousSourcingReviewSeniority = Readonly<{
  fit: "below" | "within" | "above" | "unknown";
  level:
    | "junior"
    | "mid"
    | "senior"
    | "lead"
    | "manager"
    | "director"
    | "executive"
    | null;
}>;

export type AutonomousSourcingReviewPerson = Readonly<{
  fullName: string;
  personId: string;
  resultId: string;
  verdict: AutonomousSourcingReviewVerdict;
}>;

export type AutonomousSourcingReviewRole = AutonomousSourcingRole &
  Readonly<{
    /** The company whose search found everyone in the Role. */
    companyName: string;
    people: readonly AutonomousSourcingReviewPerson[];
  }>;

export type AutonomousSourcingReviewFixture = Readonly<{
  /** A maybe judged first and a strong judged after: the queue shows strong first. */
  orderRole: AutonomousSourcingReviewRole;
  /** One strong person, approved by a story. */
  approveRole: AutonomousSourcingReviewRole;
  /** A strong and a maybe person, rejected by a story one after the other. */
  rejectRole: AutonomousSourcingReviewRole;
  /** One strong person, rejected and then approved by a story. */
  changeRole: AutonomousSourcingReviewRole;
  /** One strong person for the phone-width stories. */
  phoneRole: AutonomousSourcingReviewRole;
  /** One strong person, hidden and brought back by excluding and un-excluding the company. */
  excludeRole: AutonomousSourcingReviewRole;
  /**
   * A strong, a maybe and an AI-rejected person drawn into the reject sample, and a
   * judged-no person that was not drawn. A story decides the first two and then
   * approves the AI-rejected one.
   */
  sampleRole: AutonomousSourcingReviewRole;
  /** One AI-rejected person, rejected by a story with a reason. */
  sampleRejectRole: AutonomousSourcingReviewRole;
  /** One AI-rejected person for the phone-width stories. */
  samplePhoneRole: AutonomousSourcingReviewRole;
  /** No judged result at all. */
  emptyRole: AutonomousSourcingReviewRole;
}>;

export type AutonomousSourcingReviewEvidence = Readonly<{
  auditActions: readonly string[];
  /** What the draw marked and what the decide doors copied from it. */
  drawn: Readonly<{
    decisions: readonly Readonly<{
      fullName: string;
      judgeVerdict: string;
      kind: string;
    }>[];
    results: readonly Readonly<{ fullName: string; status: string }>[];
  }>;
  candidacies: readonly Readonly<{
    approveEventSource: string | null;
    fullName: string;
    openEventSource: string | null;
    origin: string;
    state: string;
  }>[];
  campaigns: number;
  campaignMemberships: number;
  decisions: readonly Readonly<{
    dwellRecorded: boolean;
    fullName: string;
    hasCandidacy: boolean;
    kind: string;
    note: string | null;
    quickPicks: readonly string[];
    supersedesAnother: boolean;
  }>[];
  feedbackEvents: number;
  compensationResultIds: readonly string[];
  outboxEvents: number;
  unexpectedOutboxEvents: number;
  resultsShown: number;
  resultStatuses: readonly Readonly<{ fullName: string; status: string }>[];
  reviewActions: number;
}>;

export async function insertJudgedPerson(
  owner: Client,
  input: Readonly<{
    cycleId: string;
    fullName: string;
    judgedMinutesAgo: number;
    roleBrainVersionId: string;
    roleId: string;
    searchId: string;
    targetCompanyId: string;
    verdict: AutonomousSourcingReviewVerdict;
    /** A judged-no person is drawn into the reject sample unless this says otherwise. */
    drawn?: boolean;
    /** The judge prompt version the judgement carries; the seeded one unless this says otherwise. */
    promptVersionId?: string;
    /**
     * What the judge recorded of the person's level. Under a Role Brain version with a band that is
     * a fit of unknown, a person nobody placed, unless this says; under one with no band it is
     * nothing, as before the band, because the judgements' trigger refuses a fit there.
     */
    seniority?: AutonomousSourcingReviewSeniority;
  }>,
): Promise<AutonomousSourcingReviewPerson> {
  const personId = randomUUID();
  const snapshotId = randomUUID();
  const resultId = randomUUID();
  const batchId = randomUUID();
  const profileText = "Led card payment systems. Managed a team of engineers.";
  await owner.query(
    `insert into app.people (id, full_name, current_title, current_company_name)
     values ($1::uuid, $2::text, 'Staff Engineer', 'Acme Payments')`,
    [personId, input.fullName],
  );
  await owner.query(
    `insert into app.person_profile_snapshots (
       id, person_id, profile_schema_version, full_name, current_headline,
       current_title, current_company_name, profile_json, content_checksum, observed_at
     ) values ($1::uuid, $2::uuid, 5, $3::text, 'Builds payment platforms',
       'Staff Engineer', 'Acme Payments', $4::jsonb, $5::text, pg_catalog.now())`,
    [
      snapshotId,
      personId,
      input.fullName,
      JSON.stringify({
        currentCompanyName: "Acme Payments",
        currentEmployment: [
          {
            employerName: "Acme Payments",
            endDate: null,
            location: null,
            providerCompanyId: "acme-payments",
            startDate: { precision: "month", value: "2022-03" },
            title: "Staff Engineer",
          },
        ],
        currentTitle: "Staff Engineer",
        firstName: input.fullName.split(" ")[0],
        fullName: input.fullName,
        headline: "Builds payment platforms",
        linkedinUrl: null,
        location: "London, United Kingdom",
        observedAt: "2026-11-01T00:00:00Z",
        pastEmployment: [],
        profileText,
        schemaVersion: 5,
        schools: [
          {
            degree: "BSc Computer Science",
            endYear: 2014,
            name: "Synthetic University",
            startYear: 2011,
          },
        ],
      }),
      `review-fixture-${personId}`,
    ],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_results (
       id, role_id, person_id, profile_snapshot_id, first_cycle_id, search_id,
       target_company_id, status
     ) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid,
       $7::uuid, 'awaiting_judgement')`,
    [
      resultId,
      input.roleId,
      personId,
      snapshotId,
      input.cycleId,
      input.searchId,
      input.targetCompanyId,
    ],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_judgement_batches (
       id, role_id, cycle_id, batch_index, status, result_ids, attempt_count, settled_at
     ) select $1::uuid, $2::uuid, $3::uuid,
         coalesce(max(batch_row.batch_index), -1) + 1, 'persisted',
         array[$4::uuid], 1, pg_catalog.now()
       from app.autonomous_sourcing_judgement_batches as batch_row
       where batch_row.cycle_id = $3::uuid`,
    [batchId, input.roleId, input.cycleId, resultId],
  );
  const banded = await owner.query<{ banded: boolean }>(
    `select seniority_band_json is not null as banded
       from app.role_brain_versions where id = $1::uuid`,
    [input.roleBrainVersionId],
  );
  const seniorityFit =
    input.seniority?.fit ??
    (banded.rows[0]?.banded === true ? "unknown" : null);
  const readings =
    input.verdict === "strong"
      ? [
          {
            evidence: "Led card payment systems.",
            modelReading: "met",
            reading: "met",
            stableKey: "must_have:1",
          },
          {
            evidence: "Managed a team of engineers.",
            modelReading: "met",
            reading: "met",
            stableKey: "must_have:2",
          },
        ]
      : input.verdict === "maybe"
        ? [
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
          ]
        : [
            {
              evidence: "Managed a team of engineers.",
              modelReading: "not_met",
              reading: "not_met",
              stableKey: "must_have:1",
            },
            {
              evidence: null,
              modelReading: "cant_tell",
              reading: "cant_tell",
              stableKey: "must_have:2",
            },
          ];
  await owner.query(
    `insert into app.autonomous_sourcing_judgements (
       role_id, result_id, cycle_id, batch_id, attempt, status, verdict, model_verdict,
       must_have_readings_json, anti_patterns_json, reason, prompt_version_id,
       role_brain_version_id, profile_snapshot_id, projection_version, created_at,
       seniority_level, seniority_fit
     ) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 1, 'judged', $5::text, $5::text,
       $6::jsonb, '[]'::jsonb, $7::text, $8::uuid, $9::uuid, $10::uuid, 1,
       pg_catalog.now() - pg_catalog.make_interval(mins => $11::integer),
       $12::text, $13::text)`,
    [
      input.roleId,
      resultId,
      input.cycleId,
      batchId,
      input.verdict,
      JSON.stringify(readings),
      input.verdict === "strong"
        ? "Runs payment systems and leads engineers, as the Role asks."
        : input.verdict === "maybe"
          ? "Runs payment systems, but the profile does not say who they led."
          : "Leads engineers, but the profile shows no payment systems work.",
      input.promptVersionId ?? judgePromptVersionId,
      input.roleBrainVersionId,
      snapshotId,
      input.judgedMinutesAgo,
      input.seniority?.level ?? null,
      seniorityFit,
    ],
  );
  // The engine pins the judge prompt on a cycle before it judges anything, and writes each
  // judgement's prompt from that pin, so a cycle with a judgement carries the prompt of it.
  await owner.query(
    `update app.autonomous_sourcing_cycles
        set judgement_prompt_version_id = $2::uuid
      where id = $1::uuid and judgement_prompt_version_id is null`,
    [input.cycleId, input.promptVersionId ?? judgePromptVersionId],
  );
  // The judge's answer decides the status: strong and maybe wait in the queue, and a
  // no is hidden, until the end of the cycle draws it into the reject sample.
  await owner.query(
    `update app.autonomous_sourcing_results
        set status = $2::text, reject_sample = $3::boolean
      where id = $1::uuid`,
    [
      resultId,
      input.verdict === "no" ? "hidden" : "queued",
      input.verdict === "no" && (input.drawn ?? true),
    ],
  );
  return Object.freeze({
    fullName: input.fullName,
    personId,
    resultId,
    verdict: input.verdict,
  });
}

/**
 * A Role of the shared Company with a completed cycle, one company searched, and
 * the given people judged by that cycle. Each person is judged the given number
 * of minutes ago, so the Role's order does not depend on the clock.
 */
export async function insertReviewRole(
  owner: Client,
  memberId: string,
  company: Readonly<{ companyId: string }>,
  label: string,
  people: readonly Readonly<{
    drawn?: boolean;
    judgedMinutesAgo: number;
    name: string;
    seniority?: AutonomousSourcingReviewSeniority;
    verdict: AutonomousSourcingReviewVerdict;
  }>[],
  /** A Role Brain with no band judges nobody against one, as every judgement made before the band was. */
  band: "banded" | "none" = "banded",
): Promise<AutonomousSourcingReviewRole> {
  const created = await insertRole(
    owner,
    memberId,
    company.companyId,
    label,
    "active",
    "approved",
    band,
  );
  const version = await owner.query<{ versionId: string }>(
    `select latest_approved_version_id as "versionId"
       from app.role_brains where role_id = $1::uuid`,
    [created.roleId],
  );
  const versionId = version.rows[0]?.versionId;
  if (versionId === undefined)
    throw new Error("The Role has no approved Brain");
  await owner.query(
    `insert into app.role_brain_items (
       role_brain_version_id, stable_key, section, display_text, ordinal,
       origin_kind, created_by_member_id
     ) values
       ($1::uuid, 'must_have:1', 'must_have', 'Five years running payment systems', 0,
        'human_authored', $2::uuid),
       ($1::uuid, 'must_have:2', 'must_have', 'Has led a team of engineers', 1,
        'human_authored', $2::uuid)`,
    [versionId, memberId],
  );
  const companyName = "Northwind Synthetic";
  const cycleId = await insertCycle(
    owner,
    memberId,
    created.roleId,
    "completed",
    0,
  );
  const targetId = await insertQueuedTarget(
    owner,
    created.roleId,
    companyName,
    "northwind.example.test",
    1,
    versionId,
  );
  const provider = await owner.query<{ providerId: string }>(
    `select provider_company_id as "providerId"
       from app.autonomous_sourcing_target_companies where id = $1::uuid`,
    [targetId],
  );
  const personaId = await insertAgentPersona(owner, {
    cycleId,
    providerCompanyId: provider.rows[0]?.providerId ?? "",
    roleId: created.roleId,
    targetId,
    titles: ["Staff Engineer"],
    versionId,
    versionNumber: 1,
  });
  const searchId = randomUUID();
  await owner.query(
    `insert into app.autonomous_sourcing_searches (
       id, role_id, cycle_id, target_company_id, persona_version_id
     ) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid)`,
    [searchId, created.roleId, cycleId, targetId, personaId],
  );
  const judged: AutonomousSourcingReviewPerson[] = [];
  for (const person of people) {
    judged.push(
      await insertJudgedPerson(owner, {
        cycleId,
        fullName: person.name,
        judgedMinutesAgo: person.judgedMinutesAgo,
        roleBrainVersionId: versionId,
        roleId: created.roleId,
        searchId,
        targetCompanyId: targetId,
        verdict: person.verdict,
        ...(person.drawn === undefined ? {} : { drawn: person.drawn }),
        ...(person.seniority === undefined
          ? {}
          : { seniority: person.seniority }),
      }),
    );
  }
  return Object.freeze({
    ...created,
    companyName,
    people: Object.freeze(judged),
  });
}

/**
 * The Roles of one Company, each in the state one story needs. The people carry
 * a suffix that is new per call, so a story finds its own people on a page and
 * in the tables however many have run before it.
 */
export async function createAutonomousSourcingReviewFixture(
  memberId: string,
): Promise<AutonomousSourcingReviewFixture> {
  return withMigrator(async (owner) => {
    sharedCompany ??= insertCompany(owner, memberId, true);
    const company = await sharedCompany.catch((error: unknown) => {
      sharedCompany = undefined;
      throw error;
    });
    const suffix = randomUUID().slice(0, 8);
    const person = (
      first: string,
      verdict: AutonomousSourcingReviewVerdict,
      judgedMinutesAgo: number,
      drawn?: boolean,
    ) => ({
      ...(drawn === undefined ? {} : { drawn }),
      judgedMinutesAgo,
      name: `${first} ${suffix}`,
      verdict,
    });
    const orderRole = await insertReviewRole(
      owner,
      memberId,
      company,
      "Review Order Role",
      [
        person("Maybe Marlow", "maybe", 120),
        person("Strong Sterling", "strong", 5),
      ],
    );
    const approveRole = await insertReviewRole(
      owner,
      memberId,
      company,
      "Review Approve Role",
      [person("Approve Avery", "strong", 10)],
      "none",
    );
    const rejectRole = await insertReviewRole(
      owner,
      memberId,
      company,
      "Review Reject Role",
      [
        person("Reject Rowan", "strong", 20),
        person("Reject Remy", "maybe", 30),
      ],
    );
    const changeRole = await insertReviewRole(
      owner,
      memberId,
      company,
      "Review Change Role",
      [person("Change Casey", "strong", 10)],
    );
    const phoneRole = await insertReviewRole(
      owner,
      memberId,
      company,
      "Review Phone Role",
      [person("Phone Parker", "strong", 10)],
    );
    const excludeRole = await insertReviewRole(
      owner,
      memberId,
      company,
      "Review Exclude Role",
      [person("Exclude Ellis", "strong", 10)],
    );
    const sampleRole = await insertReviewRole(
      owner,
      memberId,
      company,
      "Review Sample Role",
      [
        person("Sample Sterling", "strong", 30),
        person("Sample Marlow", "maybe", 40),
        person("Sample Quinn", "no", 50),
        person("Sample Hale", "no", 60, false),
      ],
    );
    const sampleRejectRole = await insertReviewRole(
      owner,
      memberId,
      company,
      "Review Sample Reject Role",
      [person("Sample Rhys", "no", 10)],
    );
    const samplePhoneRole = await insertReviewRole(
      owner,
      memberId,
      company,
      "Review Sample Phone Role",
      [person("Sample Pia", "no", 10)],
    );
    const emptyRole = await insertReviewRole(
      owner,
      memberId,
      company,
      "Review Empty Role",
      [],
    );
    return Object.freeze({
      approveRole,
      changeRole,
      emptyRole,
      excludeRole,
      orderRole,
      phoneRole,
      rejectRole,
      sampleRejectRole,
      samplePhoneRole,
      sampleRole,
    });
  });
}

/** What the review doors stored for a Role, read from the tables. */
export async function readAutonomousSourcingReviewEvidence(
  roleId: string,
): Promise<AutonomousSourcingReviewEvidence> {
  return withMigrator(async (owner) => {
    const candidacies = await owner.query<{
      approveEventSource: string | null;
      fullName: string;
      openEventSource: string | null;
      origin: string;
      state: string;
    }>(
      `select person_row.full_name as "fullName", candidacy_row.origin,
         candidacy_row.current_pipeline_state::text as state,
         (select event_row.source_type from app.candidate_state_events as event_row
           where event_row.candidacy_id = candidacy_row.id
             and event_row.sequence_number = 1) as "openEventSource",
         (select event_row.source_type from app.candidate_state_events as event_row
           where event_row.candidacy_id = candidacy_row.id
             and event_row.sequence_number = 2) as "approveEventSource"
       from app.candidacies as candidacy_row
       join app.people as person_row on person_row.id = candidacy_row.person_id
       where candidacy_row.role_id = $1::uuid
       order by person_row.full_name`,
      [roleId],
    );
    const decisions = await owner.query<{
      dwellRecorded: boolean;
      fullName: string;
      hasCandidacy: boolean;
      kind: string;
      note: string | null;
      quickPicks: string[];
      supersedesAnother: boolean;
    }>(
      `select person_row.full_name as "fullName", decision_row.decision as kind,
         decision_row.quick_picks as "quickPicks", decision_row.note,
         (decision_row.candidacy_id is not null) as "hasCandidacy",
         (decision_row.supersedes_decision_id is not null) as "supersedesAnother",
         (decision_row.dwell_ms is not null) as "dwellRecorded"
       from app.autonomous_sourcing_review_decisions as decision_row
       join app.people as person_row on person_row.id = decision_row.person_id
       where decision_row.role_id = $1::uuid
       order by decision_row.decided_at, decision_row.id`,
      [roleId],
    );
    const results = await owner.query<{ fullName: string; status: string }>(
      `select person_row.full_name as "fullName", result_row.status
         from app.autonomous_sourcing_results as result_row
         join app.people as person_row on person_row.id = result_row.person_id
        where result_row.role_id = $1::uuid
        order by person_row.full_name`,
      [roleId],
    );
    const counts = await owner.query<{
      campaignMemberships: string;
      campaigns: string;
      feedbackEvents: string;
      resultsShown: string;
      reviewActions: string;
    }>(
      `select
         (select count(*) from app.campaigns where role_id = $1::uuid)::text
           as campaigns,
         (select count(*) from app.campaign_memberships where role_id = $1::uuid)::text
           as "campaignMemberships",
         (select count(*) from app.feedback_events where role_id = $1::uuid)::text
           as "feedbackEvents",
         (select count(*) from app.autonomous_sourcing_results
           where role_id = $1::uuid and shown_at is not null)::text as "resultsShown",
         (select count(*) from app.review_actions as action_row
           join app.candidacies as candidacy_row
             on candidacy_row.id = action_row.candidacy_id
           where candidacy_row.role_id = $1::uuid)::text as "reviewActions"`,
      [roleId],
    );
    const outbox = await owner.query<{ compensationResultId: string | null }>(
      `select authorized.result_id as "compensationResultId"
       from app.outbox_events as event_row
       left join lateral (
         select result_row.id as result_id
         from app.candidate_compensation_estimates as estimate_row
         join app.autonomous_sourcing_results as result_row
           on result_row.role_id = estimate_row.role_id
          and result_row.person_id = estimate_row.person_id
          and result_row.profile_snapshot_id = estimate_row.profile_snapshot_id
          and result_row.first_cycle_id = estimate_row.autonomous_cycle_id
         join app.roles as role_row on role_row.id = result_row.role_id
         where estimate_row.id = event_row.aggregate_id
           and estimate_row.sourcing_run_id is null
           and result_row.role_id = $1::uuid
           and event_row.aggregate_type = 'candidate_compensation_estimate'
           and event_row.event_type = 'provena/candidate-compensation.estimate.requested.v1'
           and event_row.payload_schema_version = 1
           and event_row.causation_id is null
           and event_row.idempotency_key = 'candidate-compensation:' || estimate_row.id::text
           and event_row.payload_json = pg_catalog.jsonb_build_object(
             'schemaVersion', 1, 'correlationId', event_row.correlation_id,
             'causationId', null, 'outboxEventId', event_row.id,
             'companyId', role_row.company_id, 'roleId', role_row.id,
             'candidacyId', null, 'recordId', estimate_row.id)
       ) as authorized on true
       where event_row.payload_json ->> 'roleId' = $1::text
       order by authorized.result_id, event_row.id`,
      [roleId],
    );
    const drawnResults = await owner.query<{
      fullName: string;
      status: string;
    }>(
      `select person_row.full_name as "fullName", result_row.status
         from app.autonomous_sourcing_results as result_row
         join app.people as person_row on person_row.id = result_row.person_id
        where result_row.role_id = $1::uuid and result_row.reject_sample
        order by person_row.full_name`,
      [roleId],
    );
    const drawnDecisions = await owner.query<{
      fullName: string;
      judgeVerdict: string;
      kind: string;
    }>(
      `select person_row.full_name as "fullName", decision_row.decision as kind,
         decision_row.judge_verdict as "judgeVerdict"
       from app.autonomous_sourcing_review_decisions as decision_row
       join app.people as person_row on person_row.id = decision_row.person_id
       where decision_row.role_id = $1::uuid and decision_row.reject_sample
       order by decision_row.decided_at, decision_row.id`,
      [roleId],
    );
    const audit = await owner.query<{ action: string }>(
      `select audit_row.action from app.audit_events as audit_row
        where audit_row.resource_type = 'autonomous_sourcing_result'
          and audit_row.after_json ->> 'roleId' = $1::text
        order by audit_row.occurred_at, audit_row.recorded_at`,
      [roleId],
    );
    const count = counts.rows[0];
    return Object.freeze({
      auditActions: Object.freeze(audit.rows.map((row) => row.action)),
      campaignMemberships: Number(count?.campaignMemberships ?? "0"),
      campaigns: Number(count?.campaigns ?? "0"),
      candidacies: Object.freeze(
        candidacies.rows.map((row) => Object.freeze(row)),
      ),
      decisions: Object.freeze(
        decisions.rows.map((row) =>
          Object.freeze({ ...row, quickPicks: Object.freeze(row.quickPicks) }),
        ),
      ),
      drawn: Object.freeze({
        decisions: Object.freeze(
          drawnDecisions.rows.map((row) => Object.freeze(row)),
        ),
        results: Object.freeze(
          drawnResults.rows.map((row) => Object.freeze(row)),
        ),
      }),
      feedbackEvents: Number(count?.feedbackEvents ?? "0"),
      compensationResultIds: Object.freeze(
        outbox.rows.flatMap((row) =>
          row.compensationResultId === null ? [] : [row.compensationResultId],
        ),
      ),
      outboxEvents: outbox.rows.length,
      unexpectedOutboxEvents: outbox.rows.filter(
        (row) => row.compensationResultId === null,
      ).length,
      resultStatuses: Object.freeze(
        results.rows.map((row) => Object.freeze(row)),
      ),
      resultsShown: Number(count?.resultsShown ?? "0"),
      reviewActions: Number(count?.reviewActions ?? "0"),
    });
  });
}

export type AutonomousSourcingSeniorityFixture = Readonly<{
  /**
   * Four people the judge placed against the band: a strong one within it, a maybe one of unknown
   * level, and two drawn judged-no people, one above it by title and one below it by work history.
   */
  seniorityRole: AutonomousSourcingReviewRole;
  /** One drawn judged-no person above the band, for the phone-width stories. */
  seniorityPhoneRole: AutonomousSourcingReviewRole;
}>;

/**
 * The two Roles the seniority stories read. They are made apart from the review fixture, so a
 * story that does not read them adds no Role to the list a Company's page is capped at.
 */
export async function createAutonomousSourcingSeniorityFixture(
  memberId: string,
): Promise<AutonomousSourcingSeniorityFixture> {
  return withMigrator(async (owner) => {
    sharedCompany ??= insertCompany(owner, memberId, true);
    const company = await sharedCompany.catch((error: unknown) => {
      sharedCompany = undefined;
      throw error;
    });
    const suffix = randomUUID().slice(0, 8);
    const person = (
      first: string,
      verdict: AutonomousSourcingReviewVerdict,
      judgedMinutesAgo: number,
      seniority: AutonomousSourcingReviewSeniority,
      drawn?: boolean,
    ) => ({
      ...(drawn === undefined ? {} : { drawn }),
      judgedMinutesAgo,
      name: `${first} ${suffix}`,
      seniority,
      verdict,
    });
    const seniorityRole = await insertReviewRole(
      owner,
      memberId,
      company,
      "Review Seniority Role",
      [
        person("Level Lane", "strong", 10, { fit: "within", level: "senior" }),
        person("Level Quinn", "maybe", 20, { fit: "unknown", level: null }),
        person("Level Avery", "no", 40, { fit: "above", level: "lead" }, true),
        person("Level Blake", "no", 30, { fit: "below", level: null }, true),
      ],
    );
    const seniorityPhoneRole = await insertReviewRole(
      owner,
      memberId,
      company,
      "Review Seniority Phone Role",
      [
        person(
          "Level Parker",
          "no",
          10,
          { fit: "above", level: "executive" },
          true,
        ),
      ],
    );
    return Object.freeze({ seniorityPhoneRole, seniorityRole });
  });
}
