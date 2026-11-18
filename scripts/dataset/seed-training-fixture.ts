import { createHash, randomUUID } from "node:crypto";

import type { Client } from "pg";

/**
 * Seeds the disposable local database with what the training dataset export
 * must read side by side (PRO-487): one Company with training use allowed and
 * one denied since, a Crust-era run (profile v4, checklist evidence v6,
 * decision context v2) and two Exa-era runs (profile v5, evidence v7,
 * decision context v3, one per Company). Every row is written through the same
 * doors production uses, as the migration owner: the request, page, persist,
 * judgement and decision doors, the data-use policy door, the calibration draw
 * and the label door. Only the Company, Role, Role Brain and strategy
 * scaffolding is inserted directly, as the Candidate Review verifier does.
 *
 * Each run holds three matches (one approved with a verdict correction, one
 * rejected with a reason, one left undecided) and six hidden rows, so the
 * calibration draw has hidden and undecided samples for each provider. The
 * seed never touches a provider, a credential or a person's real data, and its
 * Member is revoked at the end so the later lanes that need no active Member
 * still pass.
 */

export type SeedProvider = "crust" | "exa";

export interface SeededRun {
  readonly approvedResultId: string;
  readonly company: "allowed" | "denied";
  readonly decisionIds: readonly string[];
  readonly provider: SeedProvider;
  readonly roleId: string;
  readonly runId: string;
  readonly source: "crust_search" | "exa_search";
  readonly strategyVersionId: string;
}

export interface SeedSummary {
  readonly allowedCompanyId: string;
  readonly deniedCompanyId: string;
  readonly labelledSamples: number;
  readonly memberId: string;
  readonly runs: readonly SeededRun[];
  readonly samplesDrawn: number;
}

type Row = Record<string, unknown>;

/**
 * Text and values the seed plants that must reach the audit partition only:
 * the Exa query plan's query, the wording a Member's prompt and notes use to
 * ask for an age and a gender, and the protected requirement's own label and
 * evidence. The seeded check searches every other release file for them.
 */
export const seededProtectedStrings = Object.freeze({
  notes: "Prefer women under 30",
  promptText:
    "Senior engineers who worked at Acme on payments, under 28, female.",
  protectedLabel: "Under 40",
  queryText: "senior engineers who worked at Acme on payments",
});

function seedError(step: string, detail?: string): Error {
  return new Error(
    `Training fixture seed failed at ${step}${detail === undefined ? "" : `: ${detail}`}.`,
  );
}

/** The one value of `column` in the single row a door returned. */
function only<T = string>(
  rows: readonly Row[],
  column: string,
  step: string,
): T {
  const value = rows[0]?.[column];
  if (rows.length !== 1 || value === undefined || value === null) {
    throw seedError(step, `no ${column}`);
  }
  return value as T;
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

const detailKeys = [
  "employer",
  "months",
  "promotions",
  "truncated",
  "growthPctPerYear",
  "growthMeasured",
  "definitionId",
  "years",
  "estimatedAge",
  "graduationYear",
  "companyHeadcount",
  "ageBasis",
  "inferredGender",
  "companyStage",
  "stageMeasured",
  "companyRoundOn",
] as const;

function evidenceDetail(overrides: Record<string, unknown> = {}): Row {
  return {
    ...Object.fromEntries(detailKeys.map((key) => [key, null])),
    ...overrides,
  };
}

/** The checklist evidence envelope each provider's evaluator writes. */
function evidenceEnvelope(
  provider: SeedProvider,
  state: "complete" | "none",
  requirements: readonly Row[],
  closeness: number,
): Row {
  return provider === "exa"
    ? {
        closeness,
        evaluatorVersion: 2,
        judgement: { state },
        profileSchemaVersion: 5,
        provider: "exa",
        requirements,
        schemaVersion: 7,
      }
    : {
        closeness,
        evaluatorVersion: 1,
        judgement: { state },
        requirements,
        schemaVersion: 6,
      };
}

function matchRequirements(
  state: "complete" | "pending",
  employerKey: string,
): readonly Row[] {
  return [
    {
      closeness: 1,
      evidence: evidenceDetail({ ageBasis: "graduation", estimatedAge: 33 }),
      id: "under-40",
      judgement: null,
      status: "pass",
    },
    {
      closeness: 1,
      evidence: evidenceDetail({ employer: employerKey }),
      id: "employer-acme",
      judgement: null,
      status: "pass",
    },
    state === "pending"
      ? {
          closeness: null,
          evidence: evidenceDetail(),
          id: "payments-infra",
          judgement: null,
          status: "pending_judgement",
        }
      : {
          closeness: 1,
          evidence: evidenceDetail(),
          id: "payments-infra",
          judgement: {
            explanation: "Owned the payments platform roadmap.",
            verdict: "met",
          },
          status: "pass",
        },
  ];
}

const signalScores = {
  criteria: [],
  facts: {
    tenure: { averageMonths: null, currentMonths: null, employers: 0 },
    trajectory: { label: "unknown", promotions: 0, spanMonths: null },
  },
  judgementPending: 1,
  schemaVersion: 1,
};

function profileFor(
  provider: SeedProvider,
  tag: string,
  rank: number,
): { contentChecksum: string; linkedin: string; profileJson: Row } {
  const slug = `seed-${tag}-${String(rank)}`;
  const linkedin = `https://www.linkedin.com/in/${slug}`;
  const contentChecksum = sha256Hex(`profile:${slug}`);
  const name = `Seed ${tag.toUpperCase()} ${String(rank)}`;
  if (provider === "exa") {
    return {
      contentChecksum,
      linkedin,
      profileJson: {
        currentCompanyName: "Northwind Analytics",
        currentEmployment: [
          {
            employerName: "Northwind Analytics",
            endDate: null,
            location: null,
            providerCompanyId: "exa-company-5001",
            startDate: { precision: "month", value: "2022-05" },
            title: "Senior Software Engineer",
          },
        ],
        currentTitle: "Senior Software Engineer",
        exaPersonId: `exa-${slug}`,
        firstName: "Seed",
        fullName: name,
        linkedinUrl: linkedin,
        location: null,
        observedAt: null,
        pastEmployment: [
          {
            employerName: "Contoso Labs",
            endDate: { precision: "month", value: "2022-04" },
            location: null,
            providerCompanyId: "exa-company-5002",
            startDate: { precision: "year", value: "2018" },
            title: "Software Engineer",
          },
        ],
        schemaVersion: 5,
        schools: [
          {
            degree: "BSc Computer Science",
            endYear: 2014,
            name: "University of Leeds",
            startYear: 2010,
          },
        ],
      },
    };
  }
  return {
    contentChecksum,
    linkedin,
    profileJson: {
      currentCompanyName: "Northwind Analytics",
      currentEmployment: [
        {
          companyId: 5001,
          employerName: "Northwind Analytics",
          endDate: null,
          startDate: { precision: "month", value: "2022-05" },
          title: "Senior Software Engineer",
        },
      ],
      currentTitle: "Senior Software Engineer",
      fullName: name,
      headline: "Engineer",
      linkedinUrl: linkedin,
      location: null,
      pastEmployment: [
        {
          companyId: 5002,
          employerName: "Contoso Labs",
          endDate: { precision: "month", value: "2022-04" },
          startDate: { precision: "year", value: "2018" },
          title: "Software Engineer",
        },
      ],
      photoUrl: null,
      schemaVersion: 4,
      schools: [
        {
          degree: "BSc Computer Science",
          endDate: { precision: "year", value: "2014" },
          name: "University of Leeds",
          startDate: { precision: "year", value: "2010" },
        },
      ],
    },
  };
}

const matchCount = 3;
const hiddenCount = 6;

/** The rows one scan page persists: three matches, then six hidden rows. */
function pageRows(provider: SeedProvider, tag: string): Row[] {
  const rows: Row[] = [];
  for (let rank = 1; rank <= matchCount + hiddenCount; rank += 1) {
    const { contentChecksum, linkedin, profileJson } = profileFor(
      provider,
      tag,
      rank,
    );
    const isMatch = rank <= matchCount;
    const slug = `seed-${tag}-${String(rank)}`;
    rows.push({
      band: isMatch ? "match" : "hidden",
      checklistEvidence: evidenceEnvelope(
        provider,
        "none",
        isMatch ? matchRequirements("pending", "Acme") : [],
        isMatch ? 1 : 0,
      ),
      contentChecksum,
      currentCompanyName: "Northwind Analytics",
      currentTitle: "Senior Software Engineer",
      firstName: "Seed",
      fullName: `Seed ${tag.toUpperCase()} ${String(rank)}`,
      headline: null,
      lastName: String(rank),
      linkedinUrl: linkedin,
      matchRank: isMatch ? rank : null,
      matchScore: isMatch ? 60 : 0,
      photoUrl: null,
      profileJson,
      providerPersonId: `${provider}-${slug}`,
      providerRank: rank,
      signalScores: isMatch ? signalScores : { criteria: [], schemaVersion: 1 },
    });
  }
  return rows;
}

function specFor(provider: SeedProvider): Row {
  const ranking = [
    {
      companyIds: null,
      kind: "judgement",
      max: null,
      min: null,
      signal: null,
      text: "Seems ambitious",
      values: null,
      weight: "medium",
    },
  ];
  const employerRule =
    provider === "exa"
      ? {
          companyIds: ["exa-company-9001"],
          kind: "employer",
          quantifier: "any",
          values: ["Acme"],
        }
      : {
          companyIds: [1],
          kind: "employer",
          quantifier: "any",
          values: ["Acme"],
        };
  const requirements = [
    {
      allowance: { max: null, min: null },
      id: "employer-acme",
      label: "Worked at Acme",
      origin: "agent",
      rule: employerRule,
    },
    {
      allowance: { max: null, min: null },
      id: "payments-infra",
      label: "Worked on payments infrastructure",
      origin: "agent",
      rule: {
        kind: "judgement",
        text: "has worked on payments infrastructure",
      },
    },
    {
      allowance: { max: 2, min: null },
      id: "under-40",
      label: seededProtectedStrings.protectedLabel,
      origin: "member",
      rule: { kind: "estimated_age", max: 40, min: null },
    },
  ];
  const notes = {
    answers: [],
    assumptions: [seededProtectedStrings.notes],
  };
  return provider === "exa"
    ? {
        definitions: [],
        kind: "checklist",
        notes,
        queryPlan: queryPlan(),
        ranking,
        requirements,
        schemaVersion: 2,
      }
    : {
        definitions: [],
        filters: [],
        kind: "checklist",
        notes,
        ranking,
        requirements,
        schemaVersion: 1,
        sort: "stable",
      };
}

function queryPlan(): Row {
  return {
    schemaVersion: 1,
    variants: [
      {
        numResults: 25,
        query: seededProtectedStrings.queryText,
      },
    ],
  };
}

function decisionContext(provider: SeedProvider, ordinal: number): Row {
  if (provider === "exa" && ordinal === 3) {
    // The third decision of an Exa run was a confirmed agent batch, so the
    // export meets a version 5 context whose view is `agent_batch`.
    return {
      band: "match",
      cardOrdinal: ordinal,
      cardsShown: matchCount,
      conversationId: randomUUID(),
      dialogOpenMs: null,
      dwellMs: null,
      firstReasonCode: "too_senior",
      promptVersionId: randomUUID(),
      proposedActionId: randomUUID(),
      schemaVersion: 5,
      source: "agent_proposal",
      toolCallId: randomUUID(),
      turnId: randomUUID(),
      view: "agent_batch",
    };
  }
  if (provider === "exa" && ordinal === 2) {
    // The second decision of an Exa run was made in the pack side panel, so the
    // export meets a version 5 context beside the chat's version 3.
    return {
      band: "match",
      cardOrdinal: ordinal,
      cardsShown: matchCount,
      conversationId: randomUUID(),
      dialogOpenMs: 2100,
      dwellMs: 9000,
      firstReasonCode: "strong_trajectory",
      promptVersionId: randomUUID(),
      proposedActionId: null,
      schemaVersion: 5,
      source: "member",
      toolCallId: randomUUID(),
      turnId: randomUUID(),
      view: "pack_panel",
    };
  }
  if (provider === "exa") {
    return {
      band: "match",
      cardOrdinal: ordinal,
      cardsShown: matchCount,
      dialogOpenMs: 2100,
      dwellMs: 9000,
      firstReasonCode: "strong_trajectory",
      promptVersionId: randomUUID(),
      schemaVersion: 3,
      turnId: randomUUID(),
      view: "chat",
    };
  }
  return {
    band: "match",
    company: null,
    dialogOpenMs: 2100,
    dwellMs: 9000,
    firstReasonCode: "strong_trajectory",
    ordinalOnPage: ordinal,
    page: 1,
    pageSize: 25,
    review: "undecided",
    schemaVersion: 2,
    score: "80_plus",
    tier: "1",
    view: "table",
  };
}

interface Scaffold {
  readonly auth: string;
  readonly companyId: string;
  readonly member: string;
  readonly roleId: string;
  readonly strategyId: string;
  readonly versionId: string;
}

async function query(
  client: Client,
  step: string,
  text: string,
  values: readonly unknown[] = [],
): Promise<Row[]> {
  try {
    return (await client.query(text, [...values])).rows as Row[];
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code: unknown }).code)
        : "unknown";
    throw seedError(step, `database error ${code}`);
  }
}

async function insertScaffold(
  client: Client,
  member: string,
  auth: string,
  companyId: string,
  provider: SeedProvider,
  tag: string,
): Promise<Scaffold> {
  const roleId = randomUUID();
  const brain = randomUUID();
  const brainVersion = randomUUID();
  const strategyId = randomUUID();
  const versionId = randomUUID();
  const step = `scaffold ${tag}`;
  await query(
    client,
    step,
    "insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values($1,$2,$3,'active','UTC',$4)",
    [roleId, companyId, `Training fixture ${tag}`, member],
  );
  await query(
    client,
    step,
    "insert into app.role_brains(id,role_id) values($1,$2)",
    [brain, roleId],
  );
  await query(
    client,
    step,
    "insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id) values($1,$2,1,'human_edit',1,$3,'{}',$4)",
    [brainVersion, brain, sha256Hex(`brain:${tag}`), member],
  );
  await query(
    client,
    step,
    "update app.role_brains set current_version_id=$2,latest_approved_version_id=$2 where id=$1",
    [brain, brainVersion],
  );
  await query(
    client,
    step,
    "insert into app.strategies(id,role_id) values($1,$2)",
    [strategyId, roleId],
  );
  await query(
    client,
    step,
    `insert into app.strategy_versions(id,strategy_id,version_number,source,role_brain_version_id,filters_json,filters_display_text,criteria_display_text,change_reason,created_by_member_id,prompt_text,query_plan_json)
     values($1,$2,1,'human_edit',$3,$4::jsonb,'Employer Acme plus payments infra judgement','One judgement preference','Training fixture seed',$5,$6,$7::jsonb)`,
    [
      versionId,
      strategyId,
      brainVersion,
      JSON.stringify(specFor(provider)),
      member,
      provider === "exa" ? seededProtectedStrings.promptText : null,
      provider === "exa" ? JSON.stringify(queryPlan()) : null,
    ],
  );
  await query(
    client,
    step,
    "update app.strategies set current_version_id=$2,latest_approved_version_id=$2 where id=$1",
    [strategyId, versionId],
  );
  return { auth, companyId, member, roleId, strategyId, versionId };
}

async function recordPolicy(
  client: Client,
  scaffold: { auth: string; member: string },
  companyId: string,
  trainingUse: "allowed" | "denied",
): Promise<void> {
  const lock = await query(
    client,
    "policy lock",
    "select lock_version::text as lock_version from app.companies where id=$1",
    [companyId],
  );
  const rows = await query(
    client,
    `policy ${trainingUse}`,
    `select outcome from private.record_company_data_use_policy(
       $1,$2,$3,$4::bigint,$5,'onboarding_clause',null,
       pg_catalog.transaction_timestamp(),null,$6,$7)`,
    [
      scaffold.member,
      scaffold.auth,
      companyId,
      only(lock, "lock_version", "policy lock"),
      trainingUse,
      randomUUID(),
      randomUUID(),
    ],
  );
  if (only(rows, "outcome", `policy ${trainingUse}`) !== "recorded") {
    throw seedError(`policy ${trainingUse}`, String(rows[0]?.outcome));
  }
}

/**
 * Requests a run, walks its one scan page through the page doors, completes it
 * into judgement, settles the judge's verdicts and finalises it.
 */
async function runScan(
  client: Client,
  scaffold: Scaffold,
  provider: SeedProvider,
  tag: string,
): Promise<{ runId: string }> {
  const step = `run ${tag}`;
  const source = provider === "exa" ? "exa_search" : "crust_search";
  const request = await query(
    client,
    `${step} request`,
    `select outcome, run_id::text as run_id, job_id::text as job_id
     from private.request_sourcing_run(
       $1,$2,$3,$4,null,100,null,$5,$6,$7,$8,null,current_date,$9,$10,null,null)`,
    [
      scaffold.member,
      scaffold.auth,
      scaffold.roleId,
      scaffold.versionId,
      `training-fixture-${tag}-${randomUUID()}`,
      randomUUID(),
      provider === "exa" ? 25 : 50,
      provider === "exa" ? null : 250_000,
      scaffold.strategyId,
      source,
    ],
  );
  if (request[0]?.outcome !== "created") {
    throw seedError(`${step} request`, String(request[0]?.outcome));
  }
  const runId = only(request, "run_id", `${step} request`);
  const jobId = only(request, "job_id", `${step} request`);

  const claimDoor =
    provider === "exa"
      ? "private.claim_sourcing_run_page_v2"
      : "private.claim_sourcing_run_page";
  const claim = await query(
    client,
    `${step} claim`,
    `select outcome, page_id::text as page_id, claim_token::text as claim_token
     from ${claimDoor}($1::uuid, 1)`,
    [jobId],
  );
  if (claim[0]?.outcome !== "page") {
    throw seedError(`${step} claim`, String(claim[0]?.outcome));
  }
  const pageId = only(claim, "page_id", `${step} claim`);
  const token = only(claim, "claim_token", `${step} claim`);

  const dispatched = await query(
    client,
    `${step} dispatch`,
    "select outcome from private.mark_sourcing_run_page_dispatched($1::uuid,$2::uuid,$3::uuid)",
    [jobId, token, pageId],
  );
  if (dispatched[0]?.outcome !== "dispatched") {
    throw seedError(`${step} dispatch`, String(dispatched[0]?.outcome));
  }

  const rows = JSON.stringify(pageRows(provider, tag));
  const persisted =
    provider === "exa"
      ? await (async () => {
          const connection = await query(
            client,
            `${step} connection`,
            "select private.ensure_global_provider_connection_id('exa')::text as id",
          );
          return query(
            client,
            `${step} persist`,
            "select outcome, persisted_count from private.persist_sourcing_run_chunk($1::uuid,$2::uuid,$3::jsonb,$4::uuid)",
            [jobId, token, rows, only(connection, "id", `${step} connection`)],
          );
        })()
      : await query(
          client,
          `${step} persist`,
          "select outcome, persisted_count from private.persist_sourcing_run_chunk($1::uuid,$2::uuid,$3::jsonb)",
          [jobId, token, rows],
        );
  if (
    persisted[0]?.outcome !== "persisted" ||
    persisted[0]?.persisted_count !== matchCount + hiddenCount
  ) {
    throw seedError(`${step} persist`, String(persisted[0]?.outcome));
  }

  const passCounts = JSON.stringify([
    { id: "employer-acme", passedCount: matchCount },
    { id: "payments-infra", passedCount: 0 },
    { id: "under-40", passedCount: matchCount },
  ]);
  const settled =
    provider === "exa"
      ? await query(
          client,
          `${step} settle`,
          `select outcome from private.settle_sourcing_run_page(
             $1::uuid,$2::uuid,$3::uuid,'persisted',$4,null,null,'more_available',null,null,$5::jsonb,97000,0)`,
          [jobId, token, pageId, matchCount + hiddenCount, passCounts],
        )
      : await query(
          client,
          `${step} settle`,
          `select outcome from private.settle_sourcing_run_page(
             $1::uuid,$2::uuid,$3::uuid,'persisted',$4,1500,null,'provider_exhausted',40,null,$5::jsonb)`,
          [jobId, token, pageId, matchCount + hiddenCount, passCounts],
        );
  if (settled[0]?.outcome !== "persisted") {
    throw seedError(`${step} settle`, String(settled[0]?.outcome));
  }

  const stop = await query(
    client,
    `${step} stop`,
    `select outcome, stop_reason, claim_token::text as claim_token
     from ${claimDoor}($1::uuid, 2)`,
    [jobId],
  );
  if (stop[0]?.outcome !== "stop") {
    throw seedError(`${step} stop`, String(stop[0]?.outcome));
  }
  const completed = await query(
    client,
    `${step} complete`,
    "select outcome from private.complete_sourcing_run($1::uuid,$2::uuid,$3,0,null,$4)",
    [
      jobId,
      only(stop, "claim_token", `${step} stop`),
      matchCount + hiddenCount,
      only(stop, "stop_reason", `${step} stop`),
    ],
  );
  if (completed[0]?.outcome !== "evaluating") {
    throw seedError(`${step} complete`, String(completed[0]?.outcome));
  }

  await judge(client, runId, provider, step);
  return { runId };
}

/** The evaluation job's three doors: begin, one judged batch, finalise. */
async function judge(
  client: Client,
  runId: string,
  provider: SeedProvider,
  step: string,
): Promise<void> {
  const evaluation = await query(
    client,
    `${step} evaluation job`,
    "select id::text as id from app.job_runs where job_type='evaluate-sourcing-run-v1' and subject_id=$1",
    [runId],
  );
  const jobId = only(evaluation, "id", `${step} evaluation job`);
  await query(
    client,
    `${step} begin evaluation`,
    "select outcome from private.begin_sourcing_run_evaluation($1::uuid)",
    [jobId],
  );
  const batch = await query(
    client,
    `${step} begin batch`,
    "select ai_run_id::text as ai_run_id, claim_token::text as claim_token, criteria_json from private.begin_sourcing_judgement_batch($1::uuid, 0)",
    [jobId],
  );
  const aiRunId = only(batch, "ai_run_id", `${step} begin batch`);
  const batchToken = only(batch, "claim_token", `${step} begin batch`);
  const criteria = batch[0]?.criteria_json;
  if (!Array.isArray(criteria) || criteria.length === 0) {
    throw seedError(`${step} begin batch`, "no criteria");
  }
  const judged = criteria.map((entry: Row) => ({
    contribution: entry.role === "requirement" ? 0 : 100,
    id: String(entry.strategyCriterionId),
  }));

  const results = await query(
    client,
    `${step} results`,
    "select id::text as id, provider_rank from app.sourcing_run_results where sourcing_run_id=$1 and eligibility='awaiting_judgement' order by provider_rank",
    [runId],
  );
  if (results.length !== matchCount) {
    throw seedError(`${step} results`, `${String(results.length)} awaiting`);
  }
  const verdicts = results.map((result) => ({
    assessments: judged.map(({ contribution, id }) => ({
      explanation: "Judged against the profile.",
      outcome: "matched",
      scoreContribution: contribution,
      strategyCriterionId: id,
    })),
    band: "match",
    checklistEvidenceJson: evidenceEnvelope(
      provider,
      "complete",
      matchRequirements("complete", "Acme"),
      1,
    ),
    resultId: String(result.id),
    score: 85,
    tier: 1,
  }));
  const settled = await query(
    client,
    `${step} settle batch`,
    `select outcome, scored_count from private.settle_sourcing_judgement_batch(
       $1::uuid,0,$2::uuid,$3::uuid,$4::jsonb,$5::jsonb,null,false,900,400,0)`,
    [
      jobId,
      aiRunId,
      batchToken,
      JSON.stringify(verdicts),
      JSON.stringify({
        expectedCount: matchCount,
        invalidCount: 0,
        missingCount: 0,
        reasons: {},
        validCount: matchCount,
      }),
    ],
  );
  if (
    settled[0]?.outcome !== "settled" ||
    settled[0]?.scored_count !== matchCount
  ) {
    throw seedError(`${step} settle batch`, String(settled[0]?.outcome));
  }
  const finalized = await query(
    client,
    `${step} finalize`,
    "select outcome from private.finalize_sourcing_run_evaluation($1::uuid)",
    [jobId],
  );
  if (finalized[0]?.outcome !== "completed") {
    throw seedError(`${step} finalize`, String(finalized[0]?.outcome));
  }
}

interface DecidedRun {
  readonly approvedResultId: string;
  readonly decisionIds: readonly string[];
}

/** Approve the first match with a verdict correction, reject the second. */
async function decide(
  client: Client,
  scaffold: Scaffold,
  runId: string,
  provider: SeedProvider,
  tag: string,
): Promise<DecidedRun> {
  const step = `decide ${tag}`;
  const matches = await query(
    client,
    `${step} matches`,
    `select result.id::text as result_id, result.candidacy_id::text as candidacy_id,
            result.profile_snapshot_id::text as snapshot_id,
            candidacy.lock_version::text as lock_version,
            result.review_disposition::text as disposition
     from app.sourcing_run_results result
     join app.candidacies candidacy on candidacy.id = result.candidacy_id
     where result.sourcing_run_id = $1 and result.band = 'match'
       and result.eligibility = 'eligible'
     order by result.provider_rank`,
    [runId],
  );
  if (matches.length !== matchCount) {
    throw seedError(`${step} matches`, `${String(matches.length)} eligible`);
  }
  const [first, second, third] = matches;
  if (first === undefined || second === undefined || third === undefined) {
    throw seedError(`${step} matches`, "too few");
  }
  const common = (row: Row) => [
    scaffold.member,
    scaffold.auth,
    scaffold.roleId,
    runId,
    row.result_id,
    row.candidacy_id,
    row.snapshot_id,
    scaffold.versionId,
    row.lock_version,
    row.disposition,
    randomUUID(),
    randomUUID(),
  ];

  const judged = await query(
    client,
    `${step} criterion`,
    `select criterion.id::text as id
     from app.criterion_evaluations criterion
     join app.candidate_evaluations evaluation on evaluation.id = criterion.candidate_evaluation_id
     where evaluation.sourcing_run_result_id = $1
     order by criterion.id
     limit 1`,
    [first.result_id],
  );
  const corrections = JSON.stringify([
    {
      criterionEvaluationId: only(judged, "id", `${step} criterion`),
      humanVerdict: "not",
      note: "The profile shows adjacent work only.",
    },
  ]);

  const approved = await query(
    client,
    `${step} approve`,
    `select outcome from private.approve_reviewed_candidate(
       $1,$2,$3,$4,$5,$6,$7,$8,$9::bigint,$10,$11,$12,
       $13::jsonb,array['strong_trajectory'],2,null,$14::jsonb)`,
    [
      ...common(first),
      JSON.stringify(decisionContext(provider, 1)),
      corrections,
    ],
  );
  if (approved[0]?.outcome !== "approved") {
    throw seedError(`${step} approve`, String(approved[0]?.outcome));
  }
  const rejected = await query(
    client,
    `${step} reject`,
    `select outcome from private.reject_reviewed_candidate(
       $1,$2,$3,$4,$5,$6,$7,$8,$9::bigint,$10,$11,$12,
       $13::jsonb,null,$14::jsonb,null)`,
    [
      ...common(second),
      JSON.stringify(
        ["too_senior", "wrong_industry"].map((code) => ({
          catalogVersion: 1,
          code,
          itemId: null,
          kind: "standard",
          versionId: null,
        })),
      ),
      JSON.stringify(decisionContext(provider, 2)),
    ],
  );
  if (rejected[0]?.outcome !== "rejected") {
    throw seedError(`${step} reject`, String(rejected[0]?.outcome));
  }
  const decided = [first.result_id, second.result_id];
  if (provider === "exa") {
    const batchRejected = await query(
      client,
      `${step} batch reject`,
      `select outcome from private.reject_reviewed_candidate(
         $1,$2,$3,$4,$5,$6,$7,$8,$9::bigint,$10,$11,$12,
         'standard','too_senior',1,null,null,null,$13::jsonb,null)`,
      [...common(third), JSON.stringify(decisionContext(provider, 3))],
    );
    if (batchRejected[0]?.outcome !== "rejected") {
      throw seedError(
        `${step} batch reject`,
        String(batchRejected[0]?.outcome),
      );
    }
    decided.push(third.result_id);
  }
  const decisions = await query(
    client,
    `${step} decisions`,
    "select id::text as id from app.review_actions where sourcing_run_result_id = any($1::uuid[]) and action in ('approve','reject') order by id",
    [decided],
  );
  return {
    approvedResultId: String(first.result_id),
    decisionIds: decisions.map((row) => String(row.id)),
  };
}

async function labelOneHiddenSample(
  client: Client,
  scaffold: Scaffold,
  runId: string,
  tag: string,
): Promise<number> {
  const step = `label ${tag}`;
  const samples = await query(
    client,
    `${step} sample`,
    `select id::text as id from app.sourcing_label_samples
     where sourcing_run_id = $1 and sample_kind = 'hidden_random'
     order by id limit 1`,
    [runId],
  );
  if (samples.length === 0) return 0;
  const criteria = await query(
    client,
    `${step} criteria`,
    "select id::text as id from app.strategy_criteria where strategy_version_id = $1 order by id",
    [scaffold.versionId],
  );
  const verdicts = JSON.stringify(
    criteria.map((row) => ({
      strategyCriterionId: String(row.id),
      verdict: "met",
    })),
  );
  const labelled = await query(
    client,
    `${step} label`,
    `select outcome from private.label_sourcing_sample(
       $1,$2,$3,$4,$5,$6::jsonb,true,'Reads as a fit for the Role.',$7,$8)`,
    [
      scaffold.member,
      scaffold.auth,
      scaffold.roleId,
      only(samples, "id", `${step} sample`),
      scaffold.versionId,
      verdicts,
      randomUUID(),
      randomUUID(),
    ],
  );
  if (labelled[0]?.outcome !== "labelled") {
    throw seedError(`${step} label`, String(labelled[0]?.outcome));
  }
  return 1;
}

async function inTransaction<T>(
  client: Client,
  step: string,
  operation: () => Promise<T>,
): Promise<T> {
  await client.query("begin");
  try {
    await client.query("set local role provena_migrator");
    const result = await operation();
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    if (
      error instanceof Error &&
      error.message.startsWith("Training fixture")
    ) {
      throw error;
    }
    throw seedError(step, "unexpected failure");
  }
}

/**
 * The Crust token-rate gate spaces page claims across the whole database, so a
 * second seed within its window is told to wait. The whole run transaction
 * rolls back on that answer, so it is retried from the start after a pause.
 */
async function withCrustGateRetry<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      const waiting =
        error instanceof Error && /claim: waiting\.$/u.test(error.message);
      if (!waiting || attempt >= 30) throw error;
      await new Promise<void>((resolve) => setTimeout(resolve, 5_000));
    }
  }
}

export async function seedTrainingFixture(
  client: Client,
): Promise<SeedSummary> {
  const auth = randomUUID();
  const member = randomUUID();
  const allowedCompanyId = randomUUID();
  const deniedCompanyId = randomUUID();

  await client.query("begin");
  try {
    await client.query("insert into auth.users(id) values($1)", [auth]);
    await client.query("set local role provena_migrator");
    await client.query(
      "insert into app.members(id,auth_user_id,email,display_name) values($1,$2,$3,'Training fixture')",
      [member, auth, `${member}@example.test`],
    );
    for (const [id, name] of [
      [allowedCompanyId, "Training fixture allowed"],
      [deniedCompanyId, "Training fixture denied"],
    ] as const) {
      await client.query(
        "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1,$2,$3,'UTC',$4)",
        [id, name, `training-fixture-${id}`, member],
      );
    }
    await client.query("commit");
  } catch {
    await client.query("rollback").catch(() => undefined);
    throw seedError("members and companies");
  }
  const actor = { auth, member };

  // A person is identified by profile URL across runs, so a rerun on a stack
  // that still holds an earlier seed must not reuse one: that would put one
  // person in two Roles and the split rules would drop a decision.
  const nonce = randomUUID().slice(0, 8);
  const plan = [
    {
      company: "allowed",
      companyId: allowedCompanyId,
      provider: "crust",
      tag: `ca-${nonce}`,
    },
    {
      company: "allowed",
      companyId: allowedCompanyId,
      provider: "exa",
      tag: `ea-${nonce}`,
    },
    {
      company: "denied",
      companyId: deniedCompanyId,
      provider: "exa",
      tag: `eb-${nonce}`,
    },
  ] as const;
  const scaffolds = new Map<string, Scaffold>();
  const runs: SeededRun[] = [];
  // Inside the try: from here on, whatever fails must still revoke the Member.
  try {
    await inTransaction(client, "policies", async () => {
      await recordPolicy(client, actor, allowedCompanyId, "allowed");
      await recordPolicy(client, actor, deniedCompanyId, "denied");
    });
    for (const entry of plan) {
      const scaffold = await inTransaction(
        client,
        `scaffold ${entry.tag}`,
        () =>
          insertScaffold(
            client,
            member,
            auth,
            entry.companyId,
            entry.provider,
            entry.tag,
          ),
      );
      scaffolds.set(entry.tag, scaffold);
      const { runId } = await withCrustGateRetry(() =>
        inTransaction(client, `run ${entry.tag}`, () =>
          runScan(client, scaffold, entry.provider, entry.tag),
        ),
      );
      const decided = await inTransaction(client, `decide ${entry.tag}`, () =>
        decide(client, scaffold, runId, entry.provider, entry.tag),
      );
      runs.push({
        approvedResultId: decided.approvedResultId,
        company: entry.company,
        decisionIds: decided.decisionIds,
        provider: entry.provider,
        roleId: scaffold.roleId,
        runId,
        source: entry.provider === "exa" ? "exa_search" : "crust_search",
        strategyVersionId: scaffold.versionId,
      });
    }

    const drawn = await inTransaction(client, "draw samples", async () =>
      query(
        client,
        "draw samples",
        "select runs_drawn, samples_drawn from private.draw_sourcing_label_samples(50, 5, pg_catalog.clock_timestamp())",
      ),
    );
    const samplesDrawn = Number(drawn[0]?.samples_drawn ?? 0);
    if (samplesDrawn < 1) throw seedError("draw samples", "none drawn");

    let labelledSamples = 0;
    for (const entry of plan) {
      if (entry.company !== "allowed") continue;
      const scaffold = scaffolds.get(entry.tag);
      const run = runs.find(
        (candidate) => candidate.roleId === scaffold?.roleId,
      );
      if (scaffold === undefined || run === undefined) {
        throw seedError("label samples", "missing run");
      }
      labelledSamples += await inTransaction(client, `label ${entry.tag}`, () =>
        labelOneHiddenSample(client, scaffold, run.runId, entry.tag),
      );
    }

    return Object.freeze({
      allowedCompanyId,
      deniedCompanyId,
      labelledSamples,
      memberId: member,
      runs: Object.freeze(runs),
      samplesDrawn,
    });
  } finally {
    await revokeSeedMember(client, member);
  }
}

/** The seed's Member must not stay active for the lanes that follow. */
export async function revokeSeedMember(
  client: Client,
  member: string,
): Promise<void> {
  await client.query("begin");
  try {
    await client.query("set local role provena_migrator");
    await client.query(
      "update app.members set status='revoked',revoked_at=now() where id=$1",
      [member],
    );
    await client.query("commit");
  } catch {
    await client.query("rollback").catch(() => undefined);
    throw seedError("member revocation");
  }
}
