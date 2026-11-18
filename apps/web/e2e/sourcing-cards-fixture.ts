import { createHash, randomUUID } from "node:crypto";

import {
  sourcingChecklistEvidenceV7Schema,
  sourcingProfileV5Schema,
  sourcingSearchSpecSchema,
} from "@provena/contracts";

import {
  approveCurrentSourcingVersion,
  fail,
  seedSourcingSystemTurn,
  withOwnerClient,
  withWorkerClient,
} from "./sourcing-fixture";

/**
 * PRO-489. A finished Exa search with candidates to review, written directly
 * through the doors the Exa worker calls, so the chat's candidate cards have a
 * real run to read. The Playwright lane runs no worker: this stands in for
 * `execute-sourcing-scan-v1` the way `settleQueuedSourcingRun` stands in for
 * the Crust one.
 *
 * Bands and evidence are authored here rather than evaluated, because a card
 * only reads what the run stored; the evidence is parsed with the production
 * schema, so a fixture that drifts from it fails when it is built.
 */

const exaQueryPlan = Object.freeze({
  schemaVersion: 1,
  variants: Object.freeze([
    Object.freeze({ numResults: 10, query: "synthetic account executives" }),
    Object.freeze({ numResults: 10, query: "synthetic sales managers" }),
    Object.freeze({ numResults: 10, query: "synthetic revenue leaders" }),
  ]),
});

/** The requirement every card's fit list is about. */
export const cardsRequirementId = "held-the-role";
export const cardsRequirementLabel = "Held the current role for two years";

export const exaChecklistSpec = sourcingSearchSpecSchema.parse({
  kind: "checklist",
  schemaVersion: 2,
  queryPlan: exaQueryPlan,
  ranking: [],
  requirements: [
    {
      id: cardsRequirementId,
      label: cardsRequirementLabel,
      rule: { kind: "role_tenure_months", min: 24, max: null },
      allowance: { min: null, max: null },
      origin: "agent",
    },
  ],
  definitions: [],
  notes: { assumptions: [], answers: [] },
});

/** The second requirement of a judged search: one the code cannot decide, so
 * the judge writes a verdict a Member can disagree with. */
export const cardsJudgedRequirementId = "led-a-team";
export const cardsJudgedRequirementLabel = "Led a team of five sellers";

const exaJudgedChecklistSpec = sourcingSearchSpecSchema.parse({
  ...exaChecklistSpec,
  requirements: [
    ...(exaChecklistSpec as { requirements: readonly unknown[] }).requirements,
    {
      id: cardsJudgedRequirementId,
      label: cardsJudgedRequirementLabel,
      rule: { kind: "judgement", text: "Led a team of at least five sellers" },
      allowance: { min: null, max: null },
      origin: "agent",
    },
  ],
});

export type ExaCardRow = Readonly<{
  band: "match" | "near_miss";
  company?: string;
  location?: string;
  name: string;
  /** An https URL the card draws as the candidate's photo. */
  photoUrl?: string;
  slug: string;
  title?: string;
}>;

/** `count` generated people of one band, named `Prefix 1`, `Prefix 2`, ... */
export function exaCardRows(
  prefix: string,
  band: ExaCardRow["band"],
  count: number,
  from = 1,
): readonly ExaCardRow[] {
  return Array.from({ length: count }, (_, index) => {
    const number = from + index;
    return {
      band,
      name: `${prefix} ${String(number)}`,
      slug: `${prefix.toLowerCase().replaceAll(" ", "-")}-${String(number)}`,
    };
  });
}

const emptyEvidenceDetail = Object.freeze({
  ageBasis: null,
  companyHeadcount: null,
  companyRoundOn: null,
  companyStage: null,
  definitionId: null,
  employer: null,
  estimatedAge: null,
  graduationYear: null,
  growthMeasured: null,
  growthPctPerYear: null,
  inferredGender: null,
  months: null,
  promotions: null,
  stageMeasured: null,
  truncated: null,
  years: null,
});

/** What a generated person carries when their row names no title or location. */
export const exaCardDefaultTitle = "Account Executive";
export const exaCardDefaultLocation = "Synthetic City, Nowhere";

function profileJson(row: ExaCardRow): Record<string, unknown> {
  const company = row.company ?? "Synthetic Exa Employer";
  const title = row.title ?? exaCardDefaultTitle;
  return sourcingProfileV5Schema.parse({
    currentCompanyName: company,
    currentEmployment: [
      {
        employerName: company,
        endDate: null,
        location: null,
        providerCompanyId: `company-${row.slug}`,
        startDate: { precision: "month", value: "2022-01" },
        title,
      },
    ],
    currentTitle: title,
    exaPersonId: `exa-${row.slug}`,
    firstName: row.name.split(" ")[0] ?? null,
    fullName: row.name,
    linkedinUrl: `https://www.linkedin.com/in/${row.slug}`,
    location: row.location ?? exaCardDefaultLocation,
    observedAt: null,
    pastEmployment: [],
    ...(row.photoUrl === undefined ? {} : { photoUrl: row.photoUrl }),
    schemaVersion: 5,
    schools: [
      {
        degree: "BA Economics",
        endYear: 2018,
        name: "Baruch College",
        startYear: 2014,
      },
    ],
  });
}

/** How a run's rows are written: the requirement ids the evidence names, and
 * whether the version carries one only the judge can decide. */
export type ExaRowOptions = Readonly<{
  /** The requirement the code decides; null for a version that carries none. */
  requirementId?: string | null;
  /** Adds a requirement still awaiting the judge to each row's code evidence. */
  judged?: boolean;
}>;

function evidence(
  row: ExaCardRow,
  options: ExaRowOptions,
): Record<string, unknown> {
  const matched = row.band === "match";
  return sourcingChecklistEvidenceV7Schema.parse({
    closeness: matched ? 1 : 0.6,
    evaluatorVersion: 2,
    judgement: { state: "none" },
    profileSchemaVersion: 5,
    provider: "exa",
    requirements: [
      ...(options.requirementId === null
        ? []
        : [
            {
              closeness: matched ? 1 : 0.6,
              evidence: { ...emptyEvidenceDetail, months: matched ? 33 : 18 },
              id: options.requirementId ?? cardsRequirementId,
              judgement: null,
              status: matched ? "pass" : "near",
            },
          ]),
      ...(options.judged === true
        ? [
            {
              closeness: null,
              evidence: emptyEvidenceDetail,
              id: cardsJudgedRequirementId,
              judgement: null,
              status: "pending_judgement",
            },
          ]
        : []),
    ],
    schemaVersion: 7,
  });
}

/** One row as the scan persists it: v5 profile, band, evidence and ranks. */
export function exaScoredRow(
  row: ExaCardRow,
  providerRank: number,
  options: ExaRowOptions = {},
) {
  const profile = profileJson(row);
  return {
    band: row.band,
    checklistEvidence: evidence(row, options),
    contentChecksum: createHash("sha256")
      .update(JSON.stringify(profile))
      .digest("hex"),
    currentCompanyName: row.company ?? "Synthetic Exa Employer",
    currentTitle: row.title ?? exaCardDefaultTitle,
    firstName: row.name.split(" ")[0] ?? null,
    fullName: row.name,
    headline: null,
    lastName: row.name.split(" ").slice(1).join(" ") || null,
    linkedinUrl: `https://www.linkedin.com/in/${row.slug}`,
    matchRank: providerRank,
    matchScore: row.band === "match" ? 90 : 60,
    photoUrl: row.photoUrl ?? null,
    profileJson: profile,
    providerPersonId: `exa-${row.slug}`,
    providerRank,
    signalScores: {
      criteria: [],
      facts: {
        tenure: { averageMonths: null, currentMonths: null, employers: 1 },
        trajectory: { label: "unknown", promotions: 0, spanMonths: null },
      },
      judgementPending: 0,
      schemaVersion: 1,
    },
  };
}

/**
 * The Role's blank (or named) thread gets a current strategy version that is an
 * Exa checklist: its spec is checklist v2 and the version carries the query
 * plan the scan door reads, so the chat is not read as made with the previous
 * search.
 */
export async function seedExaStrategy(
  roleId: string,
  strategyId?: string,
  options: Readonly<{ judged?: boolean }> = {},
): Promise<Readonly<{ strategyId: string; versionId: string }>> {
  return withOwnerClient("provena_e2e_exa_strategy_seed", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      const brain = await owner.query<{ versionId: string | null }>(
        `select current_version_id as "versionId"
         from app.role_brains where role_id = $1::uuid`,
        [roleId],
      );
      const roleBrainVersionId = brain.rows[0]?.versionId;
      if (roleBrainVersionId === undefined || roleBrainVersionId === null) {
        fail(
          new Error("Role Brain must be approved before seeding a strategy"),
        );
      }
      const existing = await owner.query<{
        currentVersionId: string | null;
        id: string;
      }>(
        `select id, current_version_id as "currentVersionId"
         from app.strategies
         where role_id = $1::uuid
           and ($2::uuid is null or id = $2::uuid)
           and archived_at is null
         order by thread_number
         limit 1`,
        [roleId, strategyId ?? null],
      );
      let threadId = existing.rows[0]?.id;
      if (threadId === undefined) {
        threadId = randomUUID();
        await owner.query(
          `insert into app.strategies (id, role_id) values ($1::uuid, $2::uuid)`,
          [threadId, roleId],
        );
      } else if (existing.rows[0]?.currentVersionId !== null) {
        fail(new Error("The thread already has a strategy version"));
      }
      const versionId = randomUUID();
      await owner.query(
        `insert into app.strategy_versions (
           id, strategy_id, version_number, source, role_brain_version_id,
           filters_json, filters_display_text, criteria_display_text,
           prompt_text, query_plan_json
         ) values (
           $1::uuid, $2::uuid, 1, 'brain_generated'::app.strategy_version_source,
           $3::uuid, $4::jsonb, $5::text, $6::text, $7::text, $8::jsonb
         )`,
        [
          versionId,
          threadId,
          roleBrainVersionId,
          JSON.stringify(
            options.judged === true ? exaJudgedChecklistSpec : exaChecklistSpec,
          ),
          "Account executives",
          "Held the current role for two years",
          "Account executives who have held their current role for two years.",
          JSON.stringify(exaQueryPlan),
        ],
      );
      await owner.query(
        `update app.strategies set current_version_id = $1::uuid where id = $2::uuid`,
        [versionId, threadId],
      );
      await owner.query("commit");
      return Object.freeze({ strategyId: threadId, versionId });
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      fail(error);
    }
  });
}

/**
 * Queues an Exa scan run for the thread's current strategy version, exactly as
 * the request door leaves it: a pending `execute-sourcing-scan-v1` job, a queued
 * run with its dollar cap and variant cap, and the pool date. `parentRunId`
 * makes it a continuation of that run.
 */
export async function queueExaScanRun(
  roleId: string,
  memberId: string,
  strategyId: string,
  parentRunId: string | null,
): Promise<string> {
  return withOwnerClient("provena_e2e_exa_run_queue", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      const strategy = await owner.query<{ currentVersionId: string }>(
        `select current_version_id as "currentVersionId"
         from app.strategies where id = $1::uuid and role_id = $2::uuid`,
        [strategyId, roleId],
      );
      const versionId = strategy.rows[0]?.currentVersionId;
      const brain = await owner.query<{ versionId: string | null }>(
        `select current_version_id as "versionId"
         from app.role_brains where role_id = $1::uuid`,
        [roleId],
      );
      const roleBrainVersionId = brain.rows[0]?.versionId;
      if (versionId === undefined || roleBrainVersionId == null) {
        fail(new Error("A strategy and an approved Role Brain are needed"));
      }
      const runId = randomUUID();
      const jobId = randomUUID();
      const correlationId = randomUUID();
      await owner.query(
        `insert into app.job_runs (
           id, job_type, workload_lane, subject_type, subject_id, status,
           attempt_number, idempotency_key, input_json, correlation_id
         ) values (
           $1::uuid, 'execute-sourcing-scan-v1', 'bulk', 'sourcing_run',
           $2::uuid, 'pending'::app.work_status, 1, $1::text, '{}'::jsonb,
           $3::uuid
         )`,
        [jobId, runId, correlationId],
      );
      await owner.query(
        `insert into app.sourcing_runs (
           id, role_id, strategy_id, run_number, source, strategy_version_id,
           role_brain_version_id, requested_batch_size, status,
           provider_cursor_json, requested_by_member_id, job_run_id,
           correlation_id, requested_match_count, page_size, parent_run_id,
           lineage_kind, lineage_root_run_id, pool_as_of_date,
           cost_cap_micro_usd, query_variant_cap
         ) values (
           $1::uuid, $2::uuid, $3::uuid,
           coalesce(
             (select max(run_number) + 1 from app.sourcing_runs
              where role_id = $2::uuid), 1
           ),
           'exa_search'::app.run_source, $4::uuid, $5::uuid, 100,
           'queued'::app.run_status,
           '{"schemaVersion": 1, "variantIndex": 0}'::jsonb, $6::uuid, $7::uuid,
           $8::uuid, 50, 100, $9::uuid,
           case when $9::uuid is null then null else 'continuation' end,
           coalesce(
             (select coalesce(lineage_root_run_id, id) from app.sourcing_runs
              where id = $9::uuid),
             null
           ),
           current_date, 2500000, 3
         )`,
        [
          runId,
          roleId,
          strategyId,
          versionId,
          roleBrainVersionId,
          memberId,
          jobId,
          correlationId,
          parentRunId,
        ],
      );
      await owner.query("commit");
      return runId;
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      fail(error);
    }
  });
}

type ClaimedExaPage = Readonly<{
  claimToken: string | null;
  outcome: string;
  pageId: string | null;
}>;

/** Claims page one, persists every row, settles the page and completes the run
 * through the worker-only doors, as `execute-sourcing-scan-v1` does for a plan
 * whose first variant held the whole pool. */
export type ExaSettlement = ExaRowOptions &
  Readonly<{
    /** Leaves the next query variant for Find more. */
    moreAvailable?: boolean;
  }>;

export async function settleExaScanRun(
  runId: string,
  rows: readonly ExaCardRow[],
  options: ExaSettlement = {},
): Promise<void> {
  const jobId = await withOwnerClient(
    "provena_e2e_exa_run_lookup",
    async (owner) => {
      const found = await owner.query<{ jobId: string }>(
        `select job_run_id as "jobId" from app.sourcing_runs where id = $1::uuid`,
        [runId],
      );
      const id = found.rows[0]?.jobId;
      if (id === undefined) fail(new Error("The Exa run was not queued"));
      return id;
    },
  );
  const scored = rows.map((row, index) =>
    exaScoredRow(row, index + 1, options),
  );

  await withWorkerClient("provena_e2e_exa_run_settle", async (worker) => {
    await worker.query("begin");
    try {
      const claimed = await worker.query<ClaimedExaPage>(
        `select outcome, page_id as "pageId", claim_token as "claimToken"
         from private.claim_sourcing_run_page_v2($1::uuid, 1)
         limit 1`,
        [jobId],
      );
      const claim = claimed.rows[0];
      if (
        claim?.outcome !== "page" ||
        claim.pageId === null ||
        claim.claimToken === null
      ) {
        fail(new Error(`Could not claim the Exa page: ${claim?.outcome}`));
      }
      const dispatched = await worker.query<{ outcome: string }>(
        `select outcome
         from private.mark_sourcing_run_page_dispatched($1::uuid, $2::uuid, $3::uuid)`,
        [jobId, claim.claimToken, claim.pageId],
      );
      if (dispatched.rows[0]?.outcome !== "dispatched") {
        fail(new Error(`Dispatch refused: ${dispatched.rows[0]?.outcome}`));
      }
      const connection = await worker.query<{ id: string }>(
        `select private.ensure_global_provider_connection_id('exa') as id`,
      );
      const connectionId = connection.rows[0]?.id;
      if (connectionId === undefined) fail(new Error("No Exa connection"));
      for (let index = 0; index < scored.length; index += 100) {
        const persisted = await worker.query<{ outcome: string }>(
          `select outcome
           from private.persist_sourcing_run_chunk(
             $1::uuid, $2::uuid, $3::jsonb, $4::uuid
           )`,
          [
            jobId,
            claim.claimToken,
            JSON.stringify(scored.slice(index, index + 100)),
            connectionId,
          ],
        );
        if (persisted.rows[0]?.outcome !== "persisted") {
          fail(new Error(`Chunk refused: ${persisted.rows[0]?.outcome}`));
        }
      }
      const settled = await worker.query<{ outcome: string }>(
        `select outcome
         from private.settle_sourcing_run_page(
           $1::uuid, $2::uuid, $3::uuid, 'persisted', $4::integer,
           null::bigint, $6::text, $7::text, $4::integer,
           null::text,
           $5::jsonb
         )`,
        [
          jobId,
          claim.claimToken,
          claim.pageId,
          rows.length,
          JSON.stringify(
            options.requirementId === null
              ? []
              : [
                  {
                    id: options.requirementId ?? cardsRequirementId,
                    passedCount: rows.filter((row) => row.band === "match")
                      .length,
                  },
                ],
          ),
          options.moreAvailable === true ? "1" : null,
          options.moreAvailable === true
            ? "more_available"
            : "provider_exhausted",
        ],
      );
      if (settled.rows[0]?.outcome !== "persisted") {
        fail(new Error(`Settlement refused: ${settled.rows[0]?.outcome}`));
      }
      const completed = await worker.query<{ outcome: string }>(
        `select outcome
         from private.complete_sourcing_run(
           $1::uuid, $2::uuid, $3::integer, 0, null::bigint, $4::text
         )`,
        [
          jobId,
          claim.claimToken,
          rows.length,
          options.moreAvailable === true ? "target_reached" : "pool_exhausted",
        ],
      );
      const outcome = completed.rows[0]?.outcome;
      if (outcome !== "completed" && outcome !== "evaluating") {
        fail(new Error(`Completion refused: ${outcome}`));
      }
      await worker.query("commit");
    } catch (error) {
      await worker.query("rollback").catch(() => undefined);
      fail(error);
    }
  });
}

export type ExaCardsChat = Readonly<{
  runId: string;
  strategyId: string;
  /** The status turn the cards hang on. */
  turnId: string;
  versionId: string;
}>;

/**
 * A chat with a finished Exa search: its strategy, the completed run holding
 * `rows`, and the run's status turn, which the cards hang on. Pass a
 * `strategyId` to give a thread that already exists its search.
 */
export async function seedExaCardsChat(
  roleId: string,
  memberId: string,
  rows: readonly ExaCardRow[],
  options: ExaSettlement & Readonly<{ strategyId?: string }> = {},
): Promise<ExaCardsChat> {
  const strategy = await seedExaStrategy(roleId, options.strategyId, {
    judged: options.judged === true,
  });
  const runId = await queueExaScanRun(
    roleId,
    memberId,
    strategy.strategyId,
    null,
  );
  // Find more continues a search only on the approved version.
  if (options.moreAvailable === true) {
    await approveCurrentSourcingVersion(strategy.strategyId);
  }
  await settleExaScanRun(runId, rows, options);
  const turnId = await seedSourcingSystemTurn(runId, [
    options.judged === true
      ? { code: "judging", detailCount: rows.length }
      : { code: "done", detailCount: rows.length },
  ]);
  return Object.freeze({
    runId,
    strategyId: strategy.strategyId,
    turnId,
    versionId: strategy.versionId,
  });
}

/**
 * A completed continuation of `parentRunId`, holding `rows`: the newer search a
 * stale page's decisions are refused against (`run_superseded`). It carries no
 * parent rows forward, which a refusal does not read.
 */
export async function seedExaContinuation(
  roleId: string,
  memberId: string,
  strategyId: string,
  parentRunId: string,
  rows: readonly ExaCardRow[],
): Promise<string> {
  const runId = await queueExaScanRun(
    roleId,
    memberId,
    strategyId,
    parentRunId,
  );
  await settleExaScanRun(runId, rows);
  return runId;
}

/** The id of the first requirement the run's pinned version carries, so rows
 * written for a run whose proposal the chat agent made name its own checklist;
 * null when the version carries none. */
export async function readRunRequirementId(
  runId: string,
): Promise<string | null> {
  return withOwnerClient("provena_e2e_run_requirement", async (owner) => {
    const found = await owner.query<{ id: string | null }>(
      `select version_row.filters_json -> 'requirements' -> 0 ->> 'id' as id
       from app.sourcing_runs as run_row
       join app.strategy_versions as version_row
         on version_row.id = run_row.strategy_version_id
       where run_row.id = $1::uuid`,
      [runId],
    );
    if (found.rows.length !== 1) fail(new Error("The run was not found"));
    return found.rows[0]?.id ?? null;
  });
}

/**
 * A refinement of the thread's persona that keeps its requirement id and
 * changes its words, saved as the thread's next version and made current. A
 * search run after it is pinned to this version; one run before it stays
 * pinned to the version it was found under, whose label the new version does
 * not share.
 */
export async function seedExaRefinedVersion(
  roleId: string,
  strategyId: string,
  label: string,
): Promise<string> {
  return withOwnerClient("provena_e2e_exa_refined_version", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      const current = await owner.query<{
        brainVersionId: string;
        filters: Record<string, unknown> & {
          requirements: readonly Record<string, unknown>[];
        };
        versionNumber: number;
      }>(
        `select version_row.role_brain_version_id as "brainVersionId",
           version_row.filters_json as filters,
           version_row.version_number as "versionNumber"
         from app.strategies as strategy_row
         join app.strategy_versions as version_row
           on version_row.id = strategy_row.current_version_id
         where strategy_row.id = $1::uuid and strategy_row.role_id = $2::uuid`,
        [strategyId, roleId],
      );
      const base = current.rows[0];
      if (base === undefined) fail(new Error("The thread has no version"));
      const refined = sourcingSearchSpecSchema.parse({
        ...base.filters,
        requirements: base.filters.requirements.map((requirement) => ({
          ...requirement,
          label,
        })),
      });
      const versionId = randomUUID();
      await owner.query(
        `insert into app.strategy_versions (
           id, strategy_id, version_number, source, role_brain_version_id,
           filters_json, filters_display_text, criteria_display_text,
           prompt_text, query_plan_json
         ) values (
           $1::uuid, $2::uuid, $3::integer,
           'brain_generated'::app.strategy_version_source, $4::uuid,
           $5::jsonb, $6::text, $7::text, $8::text, $9::jsonb
         )`,
        [
          versionId,
          strategyId,
          base.versionNumber + 1,
          base.brainVersionId,
          JSON.stringify(refined),
          "Account executives",
          label,
          `Account executives. ${label}.`,
          JSON.stringify(exaQueryPlan),
        ],
      );
      await owner.query(
        `update app.strategies set current_version_id = $1::uuid where id = $2::uuid`,
        [versionId, strategyId],
      );
      await owner.query("commit");
      return versionId;
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      fail(error);
    }
  });
}

/**
 * Puts a do-not-contact suppression on one person a run holds, the way a
 * Member's list does after the search found them, so a card shown before it
 * is the stale one.
 */
export async function suppressRunResultPerson(
  roleId: string,
  memberId: string,
  fullName: string,
): Promise<void> {
  return withOwnerClient(
    "provena_e2e_run_result_suppression",
    async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        const inserted = await owner.query(
          `insert into app.company_suppressions (
           company_id, person_id, reason, source_type,
           created_by_actor_kind, created_by_member_id
         )
         select role_row.company_id, result_row.person_id, 'client_dnc',
           'client_list', 'member'::app.actor_kind, $2::uuid
         from app.sourcing_run_results as result_row
         join app.roles as role_row on role_row.id = result_row.role_id
         join app.people as person on person.id = result_row.person_id
         where result_row.role_id = $1::uuid and person.full_name = $3::text
         limit 1`,
          [roleId, memberId, fullName],
        );
        if (inserted.rowCount !== 1) fail(new Error("Suppression not written"));
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * A second finished search on a refined persona: a new version of the thread
 * (`label` words the same requirement differently), a run pinned to it that
 * is not a continuation, and its status turn. The earlier search keeps the
 * version it was found under.
 */
export async function seedExaRefinedSearch(
  roleId: string,
  memberId: string,
  strategyId: string,
  label: string,
  rows: readonly ExaCardRow[],
): Promise<ExaCardsChat> {
  const versionId = await seedExaRefinedVersion(roleId, strategyId, label);
  const runId = await queueExaScanRun(roleId, memberId, strategyId, null);
  await settleExaScanRun(runId, rows);
  const turnId = await seedSourcingSystemTurn(runId, [
    { code: "done", detailCount: rows.length },
  ]);
  return Object.freeze({ runId, strategyId, turnId, versionId });
}

/**
 * A second finished search on the thread's current version that is not a
 * continuation: the earlier search's people were not carried into it.
 */
export async function seedExaRepeatSearch(
  roleId: string,
  memberId: string,
  strategyId: string,
  rows: readonly ExaCardRow[],
): Promise<ExaCardsChat> {
  const runId = await queueExaScanRun(roleId, memberId, strategyId, null);
  await settleExaScanRun(runId, rows);
  const turnId = await seedSourcingSystemTurn(runId, [
    { code: "done", detailCount: rows.length },
  ]);
  const version = await withOwnerClient(
    "provena_e2e_exa_repeat_version",
    async (owner) => {
      const found = await owner.query<{ id: string }>(
        `select strategy_version_id as id from app.sourcing_runs where id = $1::uuid`,
        [runId],
      );
      return found.rows[0]?.id;
    },
  );
  if (version === undefined) fail(new Error("The repeat run was not found"));
  return Object.freeze({ runId, strategyId, turnId, versionId: version });
}
