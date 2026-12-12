import { randomUUID } from "node:crypto";

import {
  loadSourcingWorkspace,
  loadSourcingRunResultsPage,
  requestSourcingRun,
  saveSourcingChecklistTuning,
  unavailableSourcingProfileJudge,
  type CompanyFactsProviderPort,
  type CompanyHistoryWrite,
  type CompanySnapshotWrite,
  type ExaSourcingRunSearchPort,
  type ExaSourcingRunSearchRow,
  type RequestedSourcingRun,
  type SourcingRunScanCompanyFactsPorts,
} from "@provena/application";
import { createDatabase, type Database } from "@provena/database";
import {
  FakeExaCompanySearch,
  FakeSourcingProfileJudge,
  FakeSourcingRunSearch,
  RecordingEventPublisher,
  sourcingRunFakeAcceptedProfiles,
} from "@provena/testkit";
import { unavailableSourcingRunSearch } from "@provena/application";
import {
  sourcingRunDefaultCreditCapMilli,
  type SourcingRunRequestedMatchCount,
} from "@provena/contracts";
import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../../../scripts/database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../../../scripts/database/local-supabase-topology.js";
import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../../../scripts/local/environment.js";
import {
  reportWorkflowRuntimeChildFailure,
  type WorkflowRuntimeChildStage,
} from "../../../scripts/local/workflow-runtime-diagnostics.js";
import { createOutboxDispatcher } from "../src/inngest/outbox-dispatcher.js";
import { createExecuteSourcingRun } from "../src/inngest/execute-sourcing-run.js";
import { createExecuteSourcingScan } from "../src/inngest/execute-sourcing-scan.js";
import { createEvaluateSourcingRun } from "../src/inngest/evaluate-sourcing-run.js";
import { createRescoreSourcingRun } from "../src/inngest/rescore-sourcing-run.js";

const failureMessage = "The local sourcing run integration check failed.";

interface RunFixture {
  readonly authUserId: string;
  readonly companyId: string;
  readonly memberId: string;
  readonly roleBrainId: string;
  readonly roleBrainVersionId: string;
  readonly roleId: string;
  readonly strategyId: string;
  readonly strategyVersionId: string;
}

function fail(): never {
  throw new Error(failureMessage);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fixture(): RunFixture {
  return Object.freeze({
    authUserId: randomUUID(),
    companyId: randomUUID(),
    memberId: randomUUID(),
    roleBrainId: randomUUID(),
    roleBrainVersionId: randomUUID(),
    roleId: randomUUID(),
    strategyId: randomUUID(),
    strategyVersionId: randomUUID(),
  });
}

// F7 (PRO-257): a company_set criterion on "Notion" scores the fixture's
// second profile (Sam Rivera, provider rank 2, currently at Notion) above
// its first (Jane Doe, provider rank 1, currently at Ramp) -- proving
// stored match_rank reorders away from provider order rather than merely
// carrying it forward.
const canonicalSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Founding Account Executive"]),
    }),
  ]),
  ranking: Object.freeze([
    Object.freeze({
      companyIds: null,
      kind: "signal",
      max: null,
      min: null,
      signal: "company_set",
      text: null,
      values: Object.freeze(["Notion"]),
      weight: "high",
    }),
  ]),
  sort: "stable",
});

async function insertFixture(owner: Client, input: RunFixture): Promise<void> {
  const suffix = input.companyId.replaceAll("-", "");
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users (id) values ($1::uuid)", [
      input.authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members (
         id, auth_user_id, email, display_name, status
       ) values ($1::uuid, $2::uuid, $3::text, 'Synthetic Sourcing Run CPL', 'active')`,
      [
        input.memberId,
        input.authUserId,
        `sourcing-run-${suffix}@example.invalid`,
      ],
    );
    await owner.query(
      `insert into app.companies (
         id, name, slug, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, 'Synthetic Sourcing Run Company', $2::text, 'active', 'UTC', $3::uuid
       )`,
      [input.companyId, `sourcing-run-${suffix}`, input.memberId],
    );
    await owner.query(
      `insert into app.roles (
         id, company_id, title, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 'Synthetic Founding AE Role', 'active', 'UTC', $3::uuid
       )`,
      [input.roleId, input.companyId, input.memberId],
    );
    await owner.query(
      `insert into app.role_brains (id, role_id) values ($1::uuid, $2::uuid)`,
      [input.roleBrainId, input.roleId],
    );
    await owner.query(
      `insert into app.role_brain_versions (
         id, role_brain_id, version_number, source, schema_version,
         content_checksum, section_coverage_json, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 1, 'human_edit', 1, 'synthetic-checksum',
         pg_catalog.jsonb_build_object(
           'must_have', 'covered', 'nice_to_have', 'not_covered',
           'anti_pattern', 'not_covered', 'target_company', 'not_covered',
           'target_background', 'not_covered', 'salary_band', 'not_covered',
           'location_rule', 'not_covered', 'seniority', 'not_covered',
           'selling_point', 'not_covered'
         ), $3::uuid
       )`,
      [input.roleBrainVersionId, input.roleBrainId, input.memberId],
    );
    await owner.query(
      `update app.role_brains
       set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
       where id = $2::uuid`,
      [input.roleBrainVersionId, input.roleBrainId],
    );
    await owner.query(
      `insert into app.strategies (id, role_id) values ($1::uuid, $2::uuid)`,
      [input.strategyId, input.roleId],
    );
    await owner.query(
      `insert into app.strategy_versions (
         id, strategy_id, version_number, source, role_brain_version_id,
         filters_json, filters_display_text, criteria_display_text,
         change_reason, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 1, 'human_edit', $3::uuid, $4::jsonb,
         'Founding Account Executive', 'Company set: Notion (high)',
         'Synthetic integration fixture.', $5::uuid
       )`,
      [
        input.strategyVersionId,
        input.strategyId,
        input.roleBrainVersionId,
        JSON.stringify(canonicalSpec),
        input.memberId,
      ],
    );
    await owner.query(
      `update app.strategies
       set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
       where id = $2::uuid`,
      [input.strategyVersionId, input.strategyId],
    );
    await owner.query(
      `insert into app.strategy_approvals (
         id, strategy_version_id, approved_by_member_id, approved_at
       ) values (
         pg_catalog.gen_random_uuid(), $1::uuid, $2::uuid, pg_catalog.transaction_timestamp()
       )`,
      [input.strategyVersionId, input.memberId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function scanGenericDispatcher(
  worker: Database,
  publisher: RecordingEventPublisher,
) {
  const dispatcher = createOutboxDispatcher(
    new Inngest({ id: "local-sourcing-run-dispatch", isDev: true }),
    worker,
    { claimToken: randomUUID, now: () => new Date(), publisher },
  );
  return new InngestTestEngine({ function: dispatcher }).execute({
    events: [
      { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
    ],
  });
}

async function runWorkerOnce(
  worker: Database,
  search: Parameters<typeof createExecuteSourcingRun>[2],
  envelope: unknown,
) {
  const workerFunction = createExecuteSourcingRun(
    new Inngest({ id: "local-sourcing-run-worker", isDev: true }),
    worker,
    search,
  );
  return new InngestTestEngine({ function: workerFunction }).execute({
    events: [{ data: envelope, name: "provena/sourcing-run.requested.v1" }],
  });
}

/** S2 (PRO-301): a checklist request now dispatches to the paged scan
 * worker instead of `execute-sourcing-run-v1`. `companyFacts` (S3, PRO-302)
 * is undefined for every scenario but `exerciseCompanyFacts`, matching
 * production: a spec with no `employer_definition`/`employer_growth` makes
 * no company-facts call even when the ports are wired in. */
async function runScanWorkerOnce(
  worker: Database,
  search: Parameters<typeof createExecuteSourcingScan>[2],
  envelope: unknown,
  companyFacts?: Parameters<typeof createExecuteSourcingScan>[3],
  exa?: Parameters<typeof createExecuteSourcingScan>[4],
) {
  const workerFunction = createExecuteSourcingScan(
    new Inngest({ id: "local-sourcing-scan-worker", isDev: true }),
    worker,
    search,
    companyFacts,
    exa,
  );
  return new InngestTestEngine({ function: workerFunction }).execute({
    events: [{ data: envelope, name: "provena/sourcing-scan.requested.v1" }],
  });
}

async function runEvaluationWorkerOnce(
  worker: Database,
  judge: Parameters<typeof createEvaluateSourcingRun>[2],
  envelope: unknown,
) {
  const workerFunction = createEvaluateSourcingRun(
    new Inngest({ id: "local-sourcing-run-evaluation-worker", isDev: true }),
    worker,
    judge,
  );
  return new InngestTestEngine({ function: workerFunction }).execute({
    events: [
      {
        data: envelope,
        name: "provena/sourcing-run.evaluation.requested.v1",
      },
    ],
  });
}

/** S5a (PRO-303). `companyFactsStore` (rescore's own zero-provider-call
 * company-facts cache read) is undefined for every scenario here, matching
 * production: a spec with no `employer_definition` requirement or
 * `employer_growth` preference makes no company-facts call even when the
 * port is wired in. */
async function runRescoreWorkerOnce(
  worker: Database,
  envelope: unknown,
  companyFactsStore?: Parameters<typeof createRescoreSourcingRun>[2],
) {
  const workerFunction = createRescoreSourcingRun(
    new Inngest({ id: "local-sourcing-checklist-rescore-worker", isDev: true }),
    worker,
    companyFactsStore,
  );
  return new InngestTestEngine({ function: workerFunction }).execute({
    events: [
      { data: envelope, name: "provena/sourcing-run.rescore.requested.v1" },
    ],
  });
}

async function requestAndDispatch(
  web: Database,
  worker: Database,
  input: RunFixture,
  versionId: string = input.strategyVersionId,
): Promise<Readonly<{ envelope: unknown; run: RequestedSourcingRun }>> {
  const requested = await requestSourcingRun(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    batchSize: 300,
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    poolAsOfDateUtc: new Date().toISOString().slice(0, 10),
    providerQuery: { filters: {}, sorts: [] },
    roleId: input.roleId,
    strategyId: input.strategyId,
    versionId,
    versionLockVersion: null,
  });
  if (!requested.ok || requested.run.wasReplayed) fail();
  const publisher = new RecordingEventPublisher();
  const dispatched = await scanGenericDispatcher(worker, publisher);
  if (dispatched.error !== undefined) fail();
  const publication = publisher.published.find(
    (event) =>
      isRecord(event.envelope) &&
      event.envelope.recordId === requested.run.jobId,
  );
  if (publication === undefined) fail();
  return Object.freeze({ envelope: publication.envelope, run: requested.run });
}

/**
 * Resets the shared account-wide `app.crust_token_rate_gate` singleton, the
 * same reset every `removeFixture` here and in `verify-sourcing-chat-
 * integration.ts` already runs at teardown -- reused mid-run (S3, PRO-302)
 * so a scan's own `'search'` admission never lands inside a still-live
 * spacing window from an earlier scenario's admission. Needs the elevated
 * role every other write to this RLS'd table in this file already takes.
 */
async function resetCrustTokenRateGate(owner: Client): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query("delete from app.crust_token_rate_gate where singleton");
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/** S2 (PRO-301): a checklist version's request always sets both scan
 * operands and always dispatches to `execute-sourcing-scan-v1`, never the
 * legacy single-shot worker `requestAndDispatch` exercises above. */
async function requestAndDispatchChecklist(
  web: Database,
  worker: Database,
  input: RunFixture,
  overrides: Readonly<{
    costCapMicroUsd?: number;
    creditCapMilli?: number;
    parentRunId?: string | null;
    queryVariantCap?: number;
    requestedMatchCount?: SourcingRunRequestedMatchCount;
    /** PRO-485: an Exa run names its dollar budget, not a credit cap. */
    source?: "exa_search";
    versionId?: string;
  }> = {},
): Promise<Readonly<{ envelope: unknown; run: RequestedSourcingRun }>> {
  const exa = overrides.source === "exa_search";
  const requested = await requestSourcingRun(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    batchSize: 100,
    correlationId: randomUUID(),
    ...(exa
      ? {
          source: "exa_search" as const,
          ...(overrides.costCapMicroUsd === undefined
            ? {}
            : { costCapMicroUsd: overrides.costCapMicroUsd }),
          ...(overrides.queryVariantCap === undefined
            ? {}
            : { queryVariantCap: overrides.queryVariantCap }),
        }
      : {
          creditCapMilli:
            overrides.creditCapMilli ?? sourcingRunDefaultCreditCapMilli,
        }),
    idempotencyKey: randomUUID(),
    parentRunId: overrides.parentRunId ?? null,
    poolAsOfDateUtc: new Date().toISOString().slice(0, 10),
    providerQuery: exa ? null : { filters: {}, sorts: [] },
    requestedMatchCount: overrides.requestedMatchCount ?? 50,
    roleId: input.roleId,
    strategyId: input.strategyId,
    versionId: overrides.versionId ?? input.strategyVersionId,
    versionLockVersion: null,
  });
  if (!requested.ok || requested.run.wasReplayed) fail();
  const publisher = new RecordingEventPublisher();
  const dispatched = await scanGenericDispatcher(worker, publisher);
  if (dispatched.error !== undefined) fail();
  const publication = publisher.published.find(
    (event) =>
      isRecord(event.envelope) &&
      event.envelope.recordId === requested.run.jobId,
  );
  if (publication === undefined) fail();
  return Object.freeze({ envelope: publication.envelope, run: requested.run });
}

async function exercise(
  owner: Client,
  web: Database,
  worker: Database,
  input: RunFixture,
): Promise<void> {
  // ---- Happy path: an accepted search persists People, identifiers,
  // snapshots, Candidacies and ranked results, in provider order. ----
  const first = await requestAndDispatch(web, worker, input);
  const search = new FakeSourcingRunSearch("accepted", 1500);
  const completed = await runWorkerOnce(worker, search, first.envelope);
  if (completed.error !== undefined) fail();
  if (search.requests.length !== 1) fail();

  const run = await owner.query<{
    credits_used_milli: string | null;
    net_new_count: number;
    returned_count: number;
    status: string;
  }>(
    `select status, returned_count, net_new_count, credits_used_milli::text
     from app.sourcing_runs where id = $1::uuid`,
    [first.run.runId],
  );
  const runRow = run.rows[0];
  if (
    runRow?.status !== "completed" ||
    runRow.returned_count !== sourcingRunFakeAcceptedProfiles.length ||
    runRow.net_new_count !== sourcingRunFakeAcceptedProfiles.length ||
    runRow.credits_used_milli !== "1500"
  ) {
    fail();
  }

  const results = await owner.query<{
    candidacy_id: string | null;
    eligibility: string;
    match_rank: number;
    match_score: string | null;
    person_id: string;
    provider_rank: number;
  }>(
    `select person_id, candidacy_id, eligibility, provider_rank, match_rank,
       match_score::text
     from app.sourcing_run_results
     where sourcing_run_id = $1::uuid
     order by provider_rank asc`,
    [first.run.runId],
  );
  if (
    results.rows.length !== 2 ||
    results.rows.some(
      (row) => row.eligibility !== "eligible" || row.candidacy_id === null,
    ) ||
    results.rows[0]?.provider_rank !== 1 ||
    results.rows[1]?.provider_rank !== 2
  ) {
    fail();
  }
  // Exercise the production application/repository projection against these
  // persisted results, including exact-run filtering and empty metadata.
  const page = await loadSourcingRunResultsPage(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    roleId: input.roleId,
    strategyId: input.strategyId,
    runId: first.run.runId,
    page: 1,
    pageSize: 25,
    company: "name:notion",
    tier: "all",
    score: "all",
  });
  if (
    !page.ok ||
    page.pagination.totalCount !== 1 ||
    page.rows.length !== 1 ||
    page.rows[0]?.currentCompanyName !== "Notion" ||
    page.run.eligibleCount !== 2 ||
    page.run.scoredCount !== 2 ||
    page.companyOptions.length !== 2
  )
    fail();
  const emptyPage = await loadSourcingRunResultsPage(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    roleId: input.roleId,
    strategyId: input.strategyId,
    runId: first.run.runId,
    page: 99,
    pageSize: 50,
    company: "name:absent",
    tier: "all",
    score: "all",
  });
  if (
    !emptyPage.ok ||
    emptyPage.rows.length !== 0 ||
    emptyPage.pagination.page !== 1 ||
    emptyPage.pagination.totalCount !== 0 ||
    emptyPage.run.eligibleCount !== 2
  )
    fail();
  // F7 (PRO-257): the second profile (Sam Rivera, at Notion) outscores the
  // first (Jane Doe, at Ramp) against the fixture's "Notion" company_set
  // criterion, so match_rank inverts provider order and every score is
  // present -- never null, since the criterion was scorable for both rows.
  const byProviderRank = new Map(
    results.rows.map((row) => [row.provider_rank, row]),
  );
  if (
    byProviderRank.get(1)?.match_rank !== 2 ||
    byProviderRank.get(2)?.match_rank !== 1 ||
    byProviderRank.get(1)?.match_score === null ||
    byProviderRank.get(2)?.match_score === null ||
    Number(byProviderRank.get(2)?.match_score) <=
      Number(byProviderRank.get(1)?.match_score)
  ) {
    fail();
  }

  const candidacies = await owner.query<{ count: string }>(
    `select pg_catalog.count(*)::text as count
     from app.candidacies where role_id = $1::uuid`,
    [input.roleId],
  );
  if (candidacies.rows[0]?.count !== "2") fail();

  // The fake rows nest Jane Doe's photo under `basic_profile`, where a real
  // Search response puts it, so a non-null snapshot and person photo proves
  // the normalizer's read path reaches PostgreSQL; Sam Rivera has none.
  const photos = await owner.query<{
    person_photo_url: string | null;
    provider_rank: number;
    snapshot_photo_url: string | null;
  }>(
    `select result_row.provider_rank,
       snapshot_row.photo_url as snapshot_photo_url,
       person_row.photo_url as person_photo_url
     from app.sourcing_run_results as result_row
     join app.person_profile_snapshots as snapshot_row
       on snapshot_row.id = result_row.profile_snapshot_id
     join app.people as person_row on person_row.id = result_row.person_id
     where result_row.sourcing_run_id = $1::uuid
     order by result_row.provider_rank asc`,
    [first.run.runId],
  );
  if (
    photos.rows.length !== 2 ||
    photos.rows[0]?.snapshot_photo_url !==
      "https://cdn.example.com/fixtures/jane.jpg" ||
    photos.rows[0]?.person_photo_url !==
      "https://cdn.example.com/fixtures/jane.jpg" ||
    photos.rows[1]?.snapshot_photo_url !== null ||
    photos.rows[1]?.person_photo_url !== null
  ) {
    fail();
  }

  const identifiers = await owner.query<{ count: string }>(
    `select pg_catalog.count(*)::text as count
     from app.person_identifiers as identifier_row
     where identifier_row.person_id in (
       select person_id from app.sourcing_run_results
       where sourcing_run_id = $1::uuid
     )`,
    [first.run.runId],
  );
  // Row 1 carries both a provider id and a LinkedIn URL; row 2 carries only
  // a LinkedIn URL -- three identifiers across the two persisted People.
  if (identifiers.rows[0]?.count !== "3") fail();

  // ---- Duplicate delivery of the same event is a no-op. ----
  const replay = await runWorkerOnce(worker, search, first.envelope);
  if (replay.error !== undefined) fail();
  if (search.requests.length !== 1) fail();
  const resultsAfterReplay = await owner.query<{ count: string }>(
    `select pg_catalog.count(*)::text as count
     from app.sourcing_run_results where sourcing_run_id = $1::uuid`,
    [first.run.runId],
  );
  if (resultsAfterReplay.rows[0]?.count !== "2") fail();

  // ---- An ambiguous outcome fails the run, and a redelivery of the SAME
  // claimed job never calls search a second time. ----
  const second = await requestAndDispatch(web, worker, input);
  const ambiguousSearch = new FakeSourcingRunSearch("ambiguous");
  const failedRun = await runWorkerOnce(
    worker,
    ambiguousSearch,
    second.envelope,
  );
  if (failedRun.error !== undefined) fail();
  const settled = await owner.query<{
    failure_code: string | null;
    status: string;
  }>(`select status, failure_code from app.sourcing_runs where id = $1::uuid`, [
    second.run.runId,
  ]);
  if (
    settled.rows[0]?.status !== "failed" ||
    settled.rows[0]?.failure_code !== "sourcing_search_outcome_unknown"
  ) {
    fail();
  }
  const redelivered = await runWorkerOnce(
    worker,
    ambiguousSearch,
    second.envelope,
  );
  if (redelivered.error !== undefined) fail();
  if (ambiguousSearch.requests.length !== 1) fail();

  // ---- Without a configured key, the run settles configuration_unavailable
  // and nothing is spent. ----
  const third = await requestAndDispatch(web, worker, input);
  const unavailableRun = await runWorkerOnce(
    worker,
    unavailableSourcingRunSearch,
    third.envelope,
  );
  if (unavailableRun.error !== undefined) fail();
  const unavailableSettled = await owner.query<{
    credits_used_milli: string | null;
    failure_code: string | null;
    status: string;
  }>(
    `select status, failure_code, credits_used_milli::text
     from app.sourcing_runs where id = $1::uuid`,
    [third.run.runId],
  );
  if (
    unavailableSettled.rows[0]?.status !== "failed" ||
    unavailableSettled.rows[0]?.failure_code !== "configuration_unavailable" ||
    unavailableSettled.rows[0]?.credits_used_milli !== null
  ) {
    fail();
  }
}

// ---------------------------------------------------------------------------
// F13 (PRO-263): judgement scoring
// ---------------------------------------------------------------------------

// A judgement-only ranking criterion, no signal criterion, so a row's
// pre-evaluation match_score is null and match_rank falls back to provider
// order until the judgement pass finishes -- the same shape pgTAP suite 155
// uses to prove the rank rewrite unambiguously.
const judgementSpec = Object.freeze({
  filters: canonicalSpec.filters,
  ranking: Object.freeze([
    Object.freeze({
      companyIds: null,
      kind: "judgement",
      max: null,
      min: null,
      signal: null,
      text: "Has built payments infrastructure",
      values: null,
      weight: "high",
    }),
  ]),
  sort: "stable",
});

// S1 (PRO-300): a checklist version with two requirements -- an "employer"
// predicate targeting Ramp (Jane Doe's current employer) and a "title_held"
// predicate both fixture profiles' current titles satisfy. Both real
// synthetic profiles' `past` employment array is present and complete, so
// their employer requirement is a confident pass/fail rather than
// unverified; the checklist scenario's own third synthetic profile
// (Alex Chen, below) deliberately omits `past` to prove the unverified ->
// Near-miss path without any date-relative predicate, which the unit suite
// (`sourcing-checklist-evaluator.test.ts`) already covers precisely with an
// injected `asOfDateUtc` this end-to-end worker path cannot control.
const checklistSpec = Object.freeze({
  kind: "checklist",
  schemaVersion: 1,
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Account Executive"]),
    }),
  ]),
  // A parameterless preference so every row gets a real matchScore -- a
  // Near-miss row's displayedScore then visibly differs from matchScore
  // (scaled by the evidence's own closeness) rather than trivially matching
  // it because both are null.
  ranking: Object.freeze([
    Object.freeze({
      companyIds: null,
      kind: "signal",
      max: null,
      min: null,
      signal: "tenure_stability",
      text: null,
      values: null,
      weight: "high",
    }),
  ]),
  sort: "stable",
  requirements: Object.freeze([
    Object.freeze({
      id: "ramp-employer",
      label: "Currently at Ramp",
      rule: Object.freeze({
        kind: "employer",
        quantifier: "current",
        companyIds: Object.freeze([5_001_001]),
        values: Object.freeze(["Ramp"]),
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "member",
    }),
    Object.freeze({
      id: "ae-title",
      label: "Title includes Account Executive",
      rule: Object.freeze({
        kind: "title_held",
        values: Object.freeze(["Account Executive"]),
        scope: "current",
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "member",
    }),
  ]),
  definitions: Object.freeze([]),
  notes: Object.freeze({
    assumptions: Object.freeze([]),
    answers: Object.freeze([]),
  }),
});

// A third synthetic profile alongside the shared Jane Doe / Sam Rivera pair:
// currently an Account Executive at a company that is not Ramp, with no
// `past` employment key at all, so the normalizer's own
// `collectionEvidence.employmentTruncated` reads unknown (not confidently
// false) for this row -- the employer requirement above evaluates
// "unverified" rather than "fail" for it, and the title requirement still
// passes, banding it Near-miss.
const checklistThirdProfile = Object.freeze({
  basic_profile: Object.freeze({
    current_title: "Account Executive",
    headline: "AE @ Acme Corp",
    location: "Austin, TX",
    name: "Alex Chen",
  }),
  crustdata_person_id: "crust-fake-3",
  education: Object.freeze({ schools: Object.freeze([]) }),
  experience: Object.freeze({
    employment_details: Object.freeze({
      current: Object.freeze([
        Object.freeze({
          crustdata_company_id: 5_001_099,
          end_date: null,
          name: "Acme Corp",
          start_date: "2024-01-01T00:00:00",
          title: "Account Executive",
        }),
      ]),
      // `past` is intentionally absent -- see the comment above.
    }),
  }),
  professional_network: Object.freeze({}),
  social_handles: Object.freeze({
    professional_network_identifier: Object.freeze({
      profile_url: "https://www.linkedin.com/in/alex-chen-fake",
    }),
  }),
});

/**
 * A whole fresh Role (its own Candidacy-identity space) under the shared
 * fixture Company, pinned to a judgement-only ranking criterion and already
 * approved. `exercise`'s own runs already turned the fake search's two
 * synthetic profiles into Candidacies on the shared fixture Role, so
 * persist_sourcing_run_chunk would mark them "duplicate" rather than
 * "eligible" there; a fresh Role has no Candidacies yet for them, and each
 * of this scenario's three runs below needs its own fresh Role for the same
 * reason -- they all persist the identical two synthetic profiles again.
 */
async function insertJudgementRoleFixture(
  owner: Client,
  input: RunFixture,
  label: string,
): Promise<RunFixture> {
  const roleId = randomUUID();
  const roleBrainId = randomUUID();
  const roleBrainVersionId = randomUUID();
  const strategyId = randomUUID();
  const strategyVersionId = randomUUID();
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.roles (
         id, company_id, title, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, $3::text, 'active', 'UTC', $4::uuid
       )`,
      [
        roleId,
        input.companyId,
        `Synthetic Judgement Role (${label})`,
        input.memberId,
      ],
    );
    await owner.query(
      `insert into app.role_brains (id, role_id) values ($1::uuid, $2::uuid)`,
      [roleBrainId, roleId],
    );
    await owner.query(
      `insert into app.role_brain_versions (
         id, role_brain_id, version_number, source, schema_version,
         content_checksum, section_coverage_json, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 1, 'human_edit', 1, $3::text,
         pg_catalog.jsonb_build_object(
           'must_have', 'covered', 'nice_to_have', 'not_covered',
           'anti_pattern', 'not_covered', 'target_company', 'not_covered',
           'target_background', 'not_covered', 'salary_band', 'not_covered',
           'location_rule', 'not_covered', 'seniority', 'not_covered',
           'selling_point', 'not_covered'
         ), $4::uuid
       )`,
      [
        roleBrainVersionId,
        roleBrainId,
        `synthetic-judgement-checksum-${label}`,
        input.memberId,
      ],
    );
    await owner.query(
      `update app.role_brains
       set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
       where id = $2::uuid`,
      [roleBrainVersionId, roleBrainId],
    );
    await owner.query(
      `insert into app.strategies (id, role_id) values ($1::uuid, $2::uuid)`,
      [strategyId, roleId],
    );
    await owner.query(
      `insert into app.strategy_versions (
         id, strategy_id, version_number, source, role_brain_version_id,
         filters_json, filters_display_text, criteria_display_text,
         change_reason, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 1, 'human_edit', $3::uuid, $4::jsonb,
         'Founding Account Executive',
         'Judgement: has built payments infrastructure (high)',
         'Synthetic F13 integration fixture.', $5::uuid
       )`,
      [
        strategyVersionId,
        strategyId,
        roleBrainVersionId,
        JSON.stringify(judgementSpec),
        input.memberId,
      ],
    );
    await owner.query(
      `update app.strategies
       set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
       where id = $2::uuid`,
      [strategyVersionId, strategyId],
    );
    await owner.query(
      `insert into app.strategy_approvals (
         id, strategy_version_id, approved_by_member_id, approved_at
       ) values (
         pg_catalog.gen_random_uuid(), $1::uuid, $2::uuid, pg_catalog.transaction_timestamp()
       )`,
      [strategyVersionId, input.memberId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
  return Object.freeze({
    authUserId: input.authUserId,
    companyId: input.companyId,
    memberId: input.memberId,
    roleBrainId,
    roleBrainVersionId,
    roleId,
    strategyId,
    strategyVersionId,
  });
}

/**
 * S1 (PRO-300): a fresh Role pinned to `checklistSpec`, following
 * `insertJudgementRoleFixture`'s own shape exactly -- its own
 * Candidacy-identity space for the same reason.
 */
async function insertChecklistRoleFixture(
  owner: Client,
  input: RunFixture,
  spec: unknown = checklistSpec,
): Promise<RunFixture> {
  const roleId = randomUUID();
  const roleBrainId = randomUUID();
  const roleBrainVersionId = randomUUID();
  const strategyId = randomUUID();
  const strategyVersionId = randomUUID();
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.roles (
         id, company_id, title, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 'Synthetic Checklist Role', 'active', 'UTC', $3::uuid
       )`,
      [roleId, input.companyId, input.memberId],
    );
    await owner.query(
      `insert into app.role_brains (id, role_id) values ($1::uuid, $2::uuid)`,
      [roleBrainId, roleId],
    );
    await owner.query(
      `insert into app.role_brain_versions (
         id, role_brain_id, version_number, source, schema_version,
         content_checksum, section_coverage_json, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 1, 'human_edit', 1, 'synthetic-checklist-checksum',
         pg_catalog.jsonb_build_object(
           'must_have', 'covered', 'nice_to_have', 'not_covered',
           'anti_pattern', 'not_covered', 'target_company', 'not_covered',
           'target_background', 'not_covered', 'salary_band', 'not_covered',
           'location_rule', 'not_covered', 'seniority', 'not_covered',
           'selling_point', 'not_covered'
         ), $3::uuid
       )`,
      [roleBrainVersionId, roleBrainId, input.memberId],
    );
    await owner.query(
      `update app.role_brains
       set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
       where id = $2::uuid`,
      [roleBrainVersionId, roleBrainId],
    );
    await owner.query(
      `insert into app.strategies (id, role_id) values ($1::uuid, $2::uuid)`,
      [strategyId, roleId],
    );
    await owner.query(
      `insert into app.strategy_versions (
         id, strategy_id, version_number, source, role_brain_version_id,
         filters_json, filters_display_text, criteria_display_text,
         change_reason, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 1, 'human_edit', $3::uuid, $4::jsonb,
         'Title includes Account Executive',
         'Requirements: currently at Ramp; title includes Account Executive',
         'Synthetic S1 checklist integration fixture.', $5::uuid
       )`,
      [
        strategyVersionId,
        strategyId,
        roleBrainVersionId,
        JSON.stringify(spec),
        input.memberId,
      ],
    );
    await owner.query(
      `update app.strategies
       set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
       where id = $2::uuid`,
      [strategyVersionId, strategyId],
    );
    await owner.query(
      `insert into app.strategy_approvals (
         id, strategy_version_id, approved_by_member_id, approved_at
       ) values (
         pg_catalog.gen_random_uuid(), $1::uuid, $2::uuid, pg_catalog.transaction_timestamp()
       )`,
      [strategyVersionId, input.memberId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
  return Object.freeze({
    authUserId: input.authUserId,
    companyId: input.companyId,
    memberId: input.memberId,
    roleBrainId,
    roleBrainVersionId,
    roleId,
    strategyId,
    strategyVersionId,
  });
}

async function removeChecklistRoleFixture(
  owner: Client,
  scenario: RunFixture,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `delete from app.sourcing_label_samples where role_id = $1::uuid`,
      [scenario.roleId],
    );
    await owner.query(
      `delete from app.candidate_evaluations where role_id = $1::uuid`,
      [scenario.roleId],
    );
    await owner.query(
      `delete from app.sourcing_run_results where role_id = $1::uuid`,
      [scenario.roleId],
    );
    await owner.query(
      `delete from app.candidate_state_events where role_id = $1::uuid`,
      [scenario.roleId],
    );
    await owner.query(`delete from app.candidacies where role_id = $1::uuid`, [
      scenario.roleId,
    ]);
    await owner.query(
      `delete from app.sourcing_chat_turns where role_id = $1::uuid`,
      [scenario.roleId],
    );
    await owner.query(
      `delete from app.outbox_events where aggregate_id in (
         select id from app.sourcing_runs where role_id = $1::uuid
       )`,
      [scenario.roleId],
    );
    await owner.query(
      `delete from app.job_runs where subject_id in (
         select id from app.sourcing_runs where role_id = $1::uuid
       )`,
      [scenario.roleId],
    );
    await owner.query(
      `delete from app.sourcing_run_pages where sourcing_run_id in (
         select id from app.sourcing_runs where role_id = $1::uuid
       )`,
      [scenario.roleId],
    );
    await owner.query(
      `delete from app.sourcing_runs where role_id = $1::uuid`,
      [scenario.roleId],
    );
    await owner.query(
      "delete from app.idempotency_records where scope = $1::text",
      [`sourcing_run:${scenario.roleId}`],
    );
    await owner.query(
      `delete from app.strategy_approvals where strategy_version_id in (
         select id from app.strategy_versions where strategy_id = $1::uuid
       )`,
      [scenario.strategyId],
    );
    await owner.query(
      "delete from app.strategy_versions where strategy_id = $1::uuid",
      [scenario.strategyId],
    );
    await owner.query("delete from app.strategies where id = $1::uuid", [
      scenario.strategyId,
    ]);
    await owner.query(
      "delete from app.role_brain_versions where id = $1::uuid",
      [scenario.roleBrainVersionId],
    );
    await owner.query("delete from app.role_brains where id = $1::uuid", [
      scenario.roleBrainId,
    ]);
    await owner.query("delete from app.roles where id = $1::uuid", [
      scenario.roleId,
    ]);
    await owner.query("reset role");
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function removeJudgementRoleFixture(
  owner: Client,
  scenario: RunFixture,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `delete from app.criterion_evaluations where candidate_evaluation_id in (
         select id from app.candidate_evaluations where role_id = $1::uuid
       )`,
      [scenario.roleId],
    );
    await owner.query(
      `delete from app.candidate_evaluations where role_id = $1::uuid`,
      [scenario.roleId],
    );
    await owner.query(
      `delete from app.sourcing_run_results where role_id = $1::uuid`,
      [scenario.roleId],
    );
    await owner.query(
      `delete from app.candidate_state_events where role_id = $1::uuid`,
      [scenario.roleId],
    );
    await owner.query(`delete from app.candidacies where role_id = $1::uuid`, [
      scenario.roleId,
    ]);
    await owner.query(
      `delete from app.outbox_events where aggregate_id in (
         select id from app.sourcing_runs where role_id = $1::uuid
       )`,
      [scenario.roleId],
    );
    await owner.query(
      `delete from app.sourcing_judgement_batches where run_id in (
         select id from app.sourcing_runs where role_id = $1::uuid
       )`,
      [scenario.roleId],
    );
    await owner.query(
      `delete from app.job_runs where subject_id in (
         select id from app.sourcing_runs where role_id = $1::uuid
       )`,
      [scenario.roleId],
    );
    await owner.query(
      `delete from app.sourcing_runs where role_id = $1::uuid`,
      [scenario.roleId],
    );
    await owner.query(
      "delete from app.idempotency_records where scope = $1::text",
      [`sourcing_run:${scenario.roleId}`],
    );
    await owner.query(
      `delete from app.strategy_approvals where strategy_version_id in (
         select id from app.strategy_versions where strategy_id = $1::uuid
       )`,
      [scenario.strategyId],
    );
    await owner.query(
      `delete from app.strategy_criteria where strategy_version_id in (
         select id from app.strategy_versions where strategy_id = $1::uuid
       )`,
      [scenario.strategyId],
    );
    await owner.query(
      "delete from app.strategy_versions where strategy_id = $1::uuid",
      [scenario.strategyId],
    );
    await owner.query("delete from app.strategies where id = $1::uuid", [
      scenario.strategyId,
    ]);
    await owner.query(
      "delete from app.role_brain_versions where id = $1::uuid",
      [scenario.roleBrainVersionId],
    );
    await owner.query("delete from app.role_brains where id = $1::uuid", [
      scenario.roleBrainId,
    ]);
    await owner.query("delete from app.roles where id = $1::uuid", [
      scenario.roleId,
    ]);
    await owner.query("reset role");
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function evaluationJobId(owner: Client, runId: string): Promise<string> {
  const found = await owner.query<{ id: string }>(
    `select id from app.job_runs
     where job_type = 'evaluate-sourcing-run-v1' and idempotency_key = $1::text`,
    [runId],
  );
  const id = found.rows[0]?.id;
  if (id === undefined) fail();
  return id;
}

async function dispatchEvaluationForRun(
  owner: Client,
  worker: Database,
  runId: string,
): Promise<unknown> {
  const jobId = await evaluationJobId(owner, runId);
  const publisher = new RecordingEventPublisher();
  const dispatched = await scanGenericDispatcher(worker, publisher);
  if (dispatched.error !== undefined) fail();
  const publication = publisher.published.find(
    (event) => isRecord(event.envelope) && event.envelope.recordId === jobId,
  );
  if (publication === undefined) fail();
  return publication.envelope;
}

async function exerciseJudgement(
  owner: Client,
  web: Database,
  worker: Database,
  input: RunFixture,
): Promise<void> {
  // Each of this scenario's three runs persists the fake search's identical
  // two synthetic profiles again; each therefore needs its own fresh Role,
  // exactly like the top-level happy-path Role needs one distinct from
  // `exercise`'s own -- a role already holding a Candidacy for that person
  // marks the row "duplicate" rather than "eligible", and complete_sourcing_run
  // would never see the eligible row a scenario needs to reach "evaluating".
  const happyPathRole = await insertJudgementRoleFixture(
    owner,
    input,
    "happy-path",
  );

  // ---- Happy path: search completes, the run moves to evaluating, and the
  // judgement pass re-orders match_rank once. ----
  const requested = await requestAndDispatch(web, worker, happyPathRole);
  const search = new FakeSourcingRunSearch("accepted", 1500);
  const searched = await runWorkerOnce(worker, search, requested.envelope);
  if (searched.error !== undefined) fail();

  const afterSearch = await owner.query<{ status: string }>(
    `select status from app.sourcing_runs where id = $1::uuid`,
    [requested.run.runId],
  );
  if (afterSearch.rows[0]?.status !== "evaluating") fail();

  const evaluationEnvelope = await dispatchEvaluationForRun(
    owner,
    worker,
    requested.run.runId,
  );

  const judge = new FakeSourcingProfileJudge("succeeded");
  const evaluated = await runEvaluationWorkerOnce(
    worker,
    judge,
    evaluationEnvelope,
  );
  if (evaluated.error !== undefined) fail();
  if (judge.requests.length !== 1) fail();

  const settled = await owner.query<{ status: string }>(
    `select status from app.sourcing_runs where id = $1::uuid`,
    [requested.run.runId],
  );
  if (settled.rows[0]?.status !== "completed") fail();

  const results = await owner.query<{
    match_rank: number;
    provider_rank: number;
    tier: number | null;
  }>(
    `select result_row.provider_rank, result_row.match_rank,
       evaluation_row.tier
     from app.sourcing_run_results as result_row
     left join app.candidate_evaluations as evaluation_row
       on evaluation_row.sourcing_run_result_id = result_row.id
       and evaluation_row.strategy_version_id = result_row.strategy_version_id
     where result_row.sourcing_run_id = $1::uuid
     order by result_row.provider_rank asc`,
    [requested.run.runId],
  );
  // FakeSourcingProfileJudge's default verdict reads "not" for the batch's
  // first ref (provider_rank 1, the fake search's first accepted profile)
  // and "met" for every other -- the second row must now outrank the first.
  const byProviderRank = new Map(
    results.rows.map((row) => [row.provider_rank, row]),
  );
  if (
    byProviderRank.get(1)?.match_rank !== 2 ||
    byProviderRank.get(2)?.match_rank !== 1 ||
    byProviderRank.get(1)?.tier !== 3 ||
    byProviderRank.get(2)?.tier !== 1
  ) {
    fail();
  }

  // ---- Duplicate delivery of the evaluation event is a no-op. ----
  const replay = await runEvaluationWorkerOnce(
    worker,
    judge,
    evaluationEnvelope,
  );
  if (replay.error !== undefined) fail();
  if (judge.requests.length !== 1) fail();

  // ---- A permanently failing batch retains the unscored rows and fails
  // closed. A redelivery cannot buy another provider attempt. ----
  const failedBatchRole = await insertJudgementRoleFixture(
    owner,
    input,
    "failed-batch",
  );
  const second = await requestAndDispatch(web, worker, failedBatchRole);
  const secondSearched = await runWorkerOnce(
    worker,
    new FakeSourcingRunSearch("accepted", 1500),
    second.envelope,
  );
  if (secondSearched.error !== undefined) fail();
  const secondEvaluationEnvelope = await dispatchEvaluationForRun(
    owner,
    worker,
    second.run.runId,
  );
  const failingJudge = new FakeSourcingProfileJudge(
    Object.freeze({
      errorCode: "provider_refused" as const,
      kind: "failure" as const,
      retryable: false,
    }),
  );
  const failedEvaluation = await runEvaluationWorkerOnce(
    worker,
    failingJudge,
    secondEvaluationEnvelope,
  );
  if (failedEvaluation.error !== undefined) fail();
  const secondSettled = await owner.query<{
    failure_code: string | null;
    status: string;
  }>(`select status, failure_code from app.sourcing_runs where id = $1::uuid`, [
    second.run.runId,
  ]);
  if (
    secondSettled.rows[0]?.status !== "failed" ||
    secondSettled.rows[0]?.failure_code !== "sourcing_scoring_incomplete"
  ) {
    fail();
  }
  const incompletePage = await loadSourcingRunResultsPage(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    roleId: failedBatchRole.roleId,
    strategyId: failedBatchRole.strategyId,
    runId: second.run.runId,
    page: 1,
    pageSize: 25,
    company: null,
    tier: "not_fully_scored",
    score: "all",
  });
  if (
    !incompletePage.ok ||
    incompletePage.run.status !== "failed" ||
    incompletePage.run.failureCode !== "sourcing_scoring_incomplete" ||
    incompletePage.pagination.totalCount !== 2 ||
    incompletePage.run.eligibleCount !== 2 ||
    incompletePage.run.scoredCount !== 0 ||
    incompletePage.run.missingCount !== 2 ||
    incompletePage.rows.some(
      (row) => row.fullyScored || row.evaluatedScore !== null,
    )
  )
    fail();
  const failedWorkspace = await loadSourcingWorkspace(
    web,
    {
      actorAuthUserId: input.authUserId,
      actorMemberId: input.memberId,
    },
    failedBatchRole.roleId,
    failedBatchRole.strategyId,
  );
  if (
    !failedWorkspace.ok ||
    failedWorkspace.snapshot.latestRun?.id !== second.run.runId ||
    failedWorkspace.snapshot.latestRun.status !== "failed" ||
    failedWorkspace.snapshot.latestRun.failureCode !==
      "sourcing_scoring_incomplete"
  ) {
    fail();
  }
  const secondResults = await owner.query<{ match_score: string | null }>(
    `select match_score::text from app.sourcing_run_results
     where sourcing_run_id = $1::uuid`,
    [second.run.runId],
  );
  if (secondResults.rows.some((row) => row.match_score !== null)) fail();
  const failedCoverage = await owner.query<{
    eligible_count: number;
    evaluation_count: number;
  }>(
    `select pg_catalog.count(*) filter
       (where result_row.eligibility = 'eligible')::integer as eligible_count,
       pg_catalog.count(evaluation_row.id)::integer as evaluation_count
     from app.sourcing_run_results as result_row
     left join app.candidate_evaluations as evaluation_row
       on evaluation_row.sourcing_run_result_id = result_row.id
     where result_row.sourcing_run_id = $1::uuid`,
    [second.run.runId],
  );
  if (
    failedCoverage.rows[0]?.eligible_count !== 2 ||
    failedCoverage.rows[0]?.evaluation_count !== 0
  ) {
    fail();
  }
  const failedReplay = await runEvaluationWorkerOnce(
    worker,
    failingJudge,
    secondEvaluationEnvelope,
  );
  if (failedReplay.error !== undefined || failingJudge.requests.length !== 1) {
    fail();
  }

  // ---- An unavailable judge (no OPENAI_API_KEY) fails closed too. ----
  const unavailableJudgeRole = await insertJudgementRoleFixture(
    owner,
    input,
    "unavailable-judge",
  );
  const third = await requestAndDispatch(web, worker, unavailableJudgeRole);
  const thirdSearched = await runWorkerOnce(
    worker,
    new FakeSourcingRunSearch("accepted", 1500),
    third.envelope,
  );
  if (thirdSearched.error !== undefined) fail();
  const thirdEvaluationEnvelope = await dispatchEvaluationForRun(
    owner,
    worker,
    third.run.runId,
  );
  const thirdEvaluated = await runEvaluationWorkerOnce(
    worker,
    unavailableSourcingProfileJudge,
    thirdEvaluationEnvelope,
  );
  if (thirdEvaluated.error !== undefined) fail();
  const thirdSettled = await owner.query<{
    failure_code: string | null;
    status: string;
  }>(`select status, failure_code from app.sourcing_runs where id = $1::uuid`, [
    third.run.runId,
  ]);
  if (
    thirdSettled.rows[0]?.status !== "failed" ||
    thirdSettled.rows[0]?.failure_code !== "sourcing_scoring_incomplete"
  ) {
    fail();
  }
  const unavailableCoverage = await owner.query<{
    eligible_count: number;
    evaluation_count: number;
  }>(
    `select pg_catalog.count(*) filter
       (where result_row.eligibility = 'eligible')::integer as eligible_count,
       pg_catalog.count(evaluation_row.id)::integer as evaluation_count
     from app.sourcing_run_results as result_row
     left join app.candidate_evaluations as evaluation_row
       on evaluation_row.sourcing_run_result_id = result_row.id
     where result_row.sourcing_run_id = $1::uuid`,
    [third.run.runId],
  );
  if (
    unavailableCoverage.rows[0]?.eligible_count !== 2 ||
    unavailableCoverage.rows[0]?.evaluation_count !== 0
  ) {
    fail();
  }

  await removeJudgementRoleFixture(owner, happyPathRole);
  await removeJudgementRoleFixture(owner, failedBatchRole);
  await removeJudgementRoleFixture(owner, unavailableJudgeRole);
}

// ---------------------------------------------------------------------------
// S1 (PRO-300): checklist bands, end to end through the real worker
// ---------------------------------------------------------------------------

/**
 * A checklist strategy carries no judgement ranking criterion, so its run
 * completes outright rather than entering "evaluating" -- this proves
 * `persist_sourcing_run_chunk`'s hidden vs. match/near_miss branching, the
 * Candidacy/evaluation projection a freshly opened match/near_miss row gets,
 * and `loadSourcingRunResultsPage`'s band filter and run-wide counts, all
 * through the real `execute-sourcing-scan-v1` worker (S2, PRO-301: a
 * checklist request always scans) and a fake search adapter -- not a direct
 * database call the way pgTAP suite 167 already proves the same functions in
 * isolation. The fake's three profiles are fewer than one page, so the scan
 * stops after its first page on a short-page `pool_exhausted`.
 */
async function exerciseChecklist(
  owner: Client,
  web: Database,
  worker: Database,
  input: RunFixture,
): Promise<void> {
  const role = await insertChecklistRoleFixture(owner, input);
  const requested = await requestAndDispatchChecklist(web, worker, role);
  const search = new FakeSourcingRunSearch(
    Object.freeze({
      kind: "accepted" as const,
      profiles: Object.freeze([
        sourcingRunFakeAcceptedProfiles[0], // Jane Doe: Match
        sourcingRunFakeAcceptedProfiles[1], // Sam Rivera: Hidden
        checklistThirdProfile, // Alex Chen: Near-miss
      ]),
    }),
    1500,
  );
  const searched = await runScanWorkerOnce(worker, search, requested.envelope);
  if (searched.error !== undefined) fail();

  const settled = await owner.query<{ status: string }>(
    `select status from app.sourcing_runs where id = $1::uuid`,
    [requested.run.runId],
  );
  if (settled.rows[0]?.status !== "completed") fail();

  const results = await owner.query<{
    band: string | null;
    candidacy_id: string | null;
    eligibility: string;
    exclusion_reason: string | null;
    match_rank: number | null;
    provider_rank: number;
    review_disposition: string;
  }>(
    `select provider_rank, band, eligibility, exclusion_reason,
       review_disposition, candidacy_id, match_rank
     from app.sourcing_run_results
     where sourcing_run_id = $1::uuid
     order by provider_rank asc`,
    [requested.run.runId],
  );
  const byProviderRank = new Map(
    results.rows.map((row) => [row.provider_rank, row]),
  );
  const janeRow = byProviderRank.get(1);
  const samRow = byProviderRank.get(2);
  const alexRow = byProviderRank.get(3);
  if (
    janeRow?.band !== "match" ||
    janeRow.eligibility !== "eligible" ||
    janeRow.candidacy_id === null ||
    janeRow.match_rank === null
  ) {
    fail();
  }
  if (
    samRow?.band !== "hidden" ||
    samRow.eligibility !== "filtered" ||
    samRow.exclusion_reason !== "checklist_hidden" ||
    samRow.review_disposition !== "not_reviewable" ||
    samRow.candidacy_id !== null ||
    samRow.match_rank !== null
  ) {
    fail();
  }
  if (
    alexRow?.band !== "near_miss" ||
    alexRow.eligibility !== "eligible" ||
    alexRow.candidacy_id === null ||
    alexRow.match_rank === null
  ) {
    fail();
  }

  const evaluations = await owner.query<{
    evaluation_kind: string;
    ranking_reason: string | null;
    sourcing_run_result_id: string;
    tier: number | null;
  }>(
    `select ce.sourcing_run_result_id, ce.evaluation_kind, ce.tier, ce.ranking_reason
     from app.candidate_evaluations ce
     join app.sourcing_run_results rr on rr.id = ce.sourcing_run_result_id
     where rr.sourcing_run_id = $1::uuid`,
    [requested.run.runId],
  );
  if (evaluations.rows.length !== 2) fail();
  const byResultId = new Map(
    evaluations.rows.map((row) => [row.sourcing_run_result_id, row]),
  );
  const janeResultId = await owner.query<{ id: string }>(
    `select id from app.sourcing_run_results
     where sourcing_run_id = $1::uuid and provider_rank = 1`,
    [requested.run.runId],
  );
  const alexResultId = await owner.query<{ id: string }>(
    `select id from app.sourcing_run_results
     where sourcing_run_id = $1::uuid and provider_rank = 3`,
    [requested.run.runId],
  );
  const janeEvaluation = byResultId.get(janeResultId.rows[0]?.id ?? "");
  const alexEvaluation = byResultId.get(alexResultId.rows[0]?.id ?? "");
  if (
    janeEvaluation?.evaluation_kind !== "checklist" ||
    janeEvaluation.tier !== 1 ||
    janeEvaluation.ranking_reason !== "checklist_match" ||
    alexEvaluation?.evaluation_kind !== "checklist" ||
    alexEvaluation.tier !== 2 ||
    alexEvaluation.ranking_reason !== "checklist_near_miss"
  ) {
    fail();
  }

  // The web read layer: run-wide Match/Near-miss/Hidden counts and kind are
  // independent of the visible page, and a Hidden row never reaches it
  // regardless of the requested band.
  const allPage = await loadSourcingRunResultsPage(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    roleId: role.roleId,
    strategyId: role.strategyId,
    runId: requested.run.runId,
    page: 1,
    pageSize: 25,
    company: null,
    tier: "all",
    score: "all",
    band: "all",
  });
  if (
    !allPage.ok ||
    allPage.run.kind !== "checklist" ||
    allPage.run.matchCount !== 1 ||
    allPage.run.nearMissCount !== 1 ||
    allPage.run.hiddenCount !== 1 ||
    allPage.rows.length !== 2 ||
    allPage.rows.some((row) => row.band === null)
  ) {
    fail();
  }

  const nearMissPage = await loadSourcingRunResultsPage(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    roleId: role.roleId,
    strategyId: role.strategyId,
    runId: requested.run.runId,
    page: 1,
    pageSize: 25,
    company: null,
    tier: "all",
    score: "all",
    band: "near_miss",
  });
  if (
    !nearMissPage.ok ||
    nearMissPage.rows.length !== 1 ||
    nearMissPage.rows[0]?.band !== "near_miss" ||
    nearMissPage.rows[0]?.checklistEvidence === null ||
    nearMissPage.rows[0]?.displayedScore === nearMissPage.rows[0]?.matchScore
  ) {
    fail();
  }

  await removeChecklistRoleFixture(owner, role);
}

// ---------------------------------------------------------------------------
// S6 (PRO-305): AI-judged requirements, only on survivors -- through the
// real `execute-sourcing-scan-v1` and `evaluate-sourcing-run-v1` workers
// against an injected `FakeSourcingProfileJudge`, never a real OpenAI call.
// ---------------------------------------------------------------------------

/**
 * One code-checked title requirement (everyone passes) plus one judgement
 * requirement, so a row's final band is driven entirely by the judge's own
 * verdict, and one ranking preference so `saveSourcingChecklistTuning`'s
 * `preference_weight` edit kind has something to tune without touching any
 * requirement a scenario below depends on for banding.
 */
const checklistJudgementSpec = Object.freeze({
  kind: "checklist",
  schemaVersion: 1,
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Account Executive"]),
    }),
  ]),
  ranking: Object.freeze([
    Object.freeze({
      companyIds: null,
      kind: "signal",
      max: null,
      min: null,
      signal: "tenure_stability",
      text: null,
      values: null,
      weight: "medium",
    }),
  ]),
  sort: "stable",
  requirements: Object.freeze([
    Object.freeze({
      id: "ae-title",
      label: "Title includes Account Executive",
      rule: Object.freeze({
        kind: "title_held",
        values: Object.freeze(["Account Executive"]),
        scope: "current",
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "member",
    }),
    Object.freeze({
      id: "payments-infra",
      label: "Has worked on payments infrastructure",
      rule: Object.freeze({
        kind: "judgement",
        text: "has worked on payments infrastructure",
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "member",
    }),
  ]),
  definitions: Object.freeze([]),
  notes: Object.freeze({
    assumptions: Object.freeze([]),
    answers: Object.freeze([]),
  }),
});

/** Every code requirement in `checklistJudgementSpec` refuses no one, so a
 * requirement no profile here can ever satisfy isolates the "zero survivors"
 * scenario from the judgement pass entirely -- no row ever reaches
 * `awaiting_judgement`, so no evaluation job or batch is ever created. */
const checklistNoSurvivorsSpec = Object.freeze({
  ...checklistJudgementSpec,
  requirements: Object.freeze([
    Object.freeze({
      id: "impossible-title",
      label: "Title includes a title nobody holds",
      rule: Object.freeze({
        kind: "title_held",
        values: Object.freeze(["Nobody Holds This Title"]),
        scope: "current",
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "member",
    }),
    checklistJudgementSpec.requirements[1]!,
  ]),
});

// Sam Rivera carries no employment history the title requirement can read,
// so the code requirement hides her before any judge call: only the other
// three profiles are code survivors and reach the batch, as refs p1..p3.
const checklistFourthProfile = Object.freeze({
  ...checklistThirdProfile,
  basic_profile: Object.freeze({
    ...checklistThirdProfile.basic_profile,
    name: "Dana Fox",
  }),
  crustdata_person_id: "crust-fake-4",
  social_handles: Object.freeze({
    professional_network_identifier: Object.freeze({
      profile_url: "https://www.linkedin.com/in/dana-fox-fake",
    }),
  }),
});

const checklistJudgementProfiles = Object.freeze([
  sourcingRunFakeAcceptedProfiles[0]!, // Jane Doe, provider rank 1 -> ref p1
  sourcingRunFakeAcceptedProfiles[1]!, // Sam Rivera, provider rank 2, code-hidden
  checklistThirdProfile, // Alex Chen, provider rank 3 -> ref p2
  checklistFourthProfile, // Dana Fox, provider rank 4 -> ref p3
]);

async function exerciseChecklistJudgement(
  owner: Client,
  web: Database,
  worker: Database,
  input: RunFixture,
): Promise<void> {
  // ---- Bands finalise after the batch: met -> Match, partly -> Near-miss,
  // not -> Hidden. ----
  const bandsRole = await insertChecklistRoleFixture(
    owner,
    input,
    checklistJudgementSpec,
  );
  await resetCrustTokenRateGate(owner);
  const bandsRequested = await requestAndDispatchChecklist(
    web,
    worker,
    bandsRole,
  );
  const bandsSearched = await runScanWorkerOnce(
    worker,
    new FakeSourcingRunSearch(
      Object.freeze({
        kind: "accepted" as const,
        profiles: checklistJudgementProfiles,
      }),
      1500,
    ),
    bandsRequested.envelope,
  );
  if (bandsSearched.error !== undefined) fail();

  const bandsEvaluating = await owner.query<{ status: string }>(
    `select status from app.sourcing_runs where id = $1::uuid`,
    [bandsRequested.run.runId],
  );
  if (bandsEvaluating.rows[0]?.status !== "evaluating") fail();

  const bandsEvaluationEnvelope = await dispatchEvaluationForRun(
    owner,
    worker,
    bandsRequested.run.runId,
  );
  const bandsJudge = new FakeSourcingProfileJudge("succeeded", (ref) =>
    ref === "p1" ? "not" : ref === "p2" ? "met" : "partly",
  );
  const bandsEvaluated = await runEvaluationWorkerOnce(
    worker,
    bandsJudge,
    bandsEvaluationEnvelope,
  );
  if (bandsEvaluated.error !== undefined) fail();
  if (bandsJudge.requests.length !== 1) fail();

  const bandsSettled = await owner.query<{ status: string }>(
    `select status from app.sourcing_runs where id = $1::uuid`,
    [bandsRequested.run.runId],
  );
  if (bandsSettled.rows[0]?.status !== "completed") fail();

  const bandsResults = await owner.query<{
    band: string | null;
    candidacy_id: string | null;
    eligibility: string;
    provider_rank: number;
  }>(
    `select provider_rank, band, eligibility, candidacy_id
     from app.sourcing_run_results
     where sourcing_run_id = $1::uuid
     order by provider_rank asc`,
    [bandsRequested.run.runId],
  );
  const bandsByProviderRank = new Map(
    bandsResults.rows.map((row) => [row.provider_rank, row]),
  );
  if (
    bandsByProviderRank.get(1)?.band !== "hidden" ||
    bandsByProviderRank.get(1)?.eligibility !== "filtered" ||
    bandsByProviderRank.get(1)?.candidacy_id !== null ||
    bandsByProviderRank.get(2)?.band !== "hidden" ||
    bandsByProviderRank.get(2)?.candidacy_id !== null ||
    bandsByProviderRank.get(3)?.band !== "match" ||
    bandsByProviderRank.get(3)?.eligibility !== "eligible" ||
    bandsByProviderRank.get(3)?.candidacy_id === null ||
    bandsByProviderRank.get(4)?.band !== "near_miss" ||
    bandsByProviderRank.get(4)?.eligibility !== "eligible" ||
    bandsByProviderRank.get(4)?.candidacy_id === null
  ) {
    fail();
  }

  // ---- A permanently failing batch fails the run closed: it settles
  // exhausted, the run reads failed with sourcing_scoring_incomplete, and the
  // unjudged survivors stay awaiting_judgement with no Candidacy and no
  // fallback evaluation, their staged code evidence kept for a retry. ----
  const failedRole = await insertChecklistRoleFixture(
    owner,
    input,
    checklistJudgementSpec,
  );
  await resetCrustTokenRateGate(owner);
  const failedRequested = await requestAndDispatchChecklist(
    web,
    worker,
    failedRole,
  );
  const failedSearched = await runScanWorkerOnce(
    worker,
    new FakeSourcingRunSearch(
      Object.freeze({
        kind: "accepted" as const,
        profiles: checklistJudgementProfiles,
      }),
      1500,
    ),
    failedRequested.envelope,
  );
  if (failedSearched.error !== undefined) fail();
  const failedEvaluationEnvelope = await dispatchEvaluationForRun(
    owner,
    worker,
    failedRequested.run.runId,
  );
  const failingJudge = new FakeSourcingProfileJudge(
    Object.freeze({
      errorCode: "provider_refused" as const,
      kind: "failure" as const,
      retryable: false,
    }),
  );
  const failedEvaluated = await runEvaluationWorkerOnce(
    worker,
    failingJudge,
    failedEvaluationEnvelope,
  );
  if (failedEvaluated.error !== undefined) fail();

  const failedSettled = await owner.query<{
    failure_code: string | null;
    status: string;
  }>(`select status, failure_code from app.sourcing_runs where id = $1::uuid`, [
    failedRequested.run.runId,
  ]);
  if (
    failedSettled.rows[0]?.status !== "failed" ||
    failedSettled.rows[0]?.failure_code !== "sourcing_scoring_incomplete"
  ) {
    fail();
  }

  const failedResults = await owner.query<{
    candidacy_id: string | null;
    eligibility: string;
    evaluation_id: string | null;
    has_code_evidence: boolean;
  }>(
    `select rr.eligibility, rr.candidacy_id, ce.id as evaluation_id,
       (rr.code_checklist_evidence_json is not null) as has_code_evidence
     from app.sourcing_run_results rr
     left join app.candidate_evaluations ce on ce.sourcing_run_result_id = rr.id
     where rr.sourcing_run_id = $1::uuid and rr.eligibility <> 'filtered'`,
    [failedRequested.run.runId],
  );
  if (
    failedResults.rows.length !== 3 ||
    failedResults.rows.some(
      (row) =>
        row.eligibility !== "awaiting_judgement" ||
        row.candidacy_id !== null ||
        row.evaluation_id !== null ||
        !row.has_code_evidence,
    )
  ) {
    fail();
  }

  const failedBatches = await owner.query<{ status: string }>(
    `select sjb.status
     from app.sourcing_judgement_batches sjb
     join app.job_runs jr on jr.id = sjb.evaluation_job_id
     where jr.job_type = 'evaluate-sourcing-run-v1'
       and jr.idempotency_key = $1::text`,
    [failedRequested.run.runId],
  );
  if (
    failedBatches.rows.length === 0 ||
    failedBatches.rows.some((row) => row.status !== "exhausted")
  ) {
    fail();
  }

  const failedPage = await loadSourcingRunResultsPage(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    roleId: failedRole.roleId,
    strategyId: failedRole.strategyId,
    runId: failedRequested.run.runId,
    page: 1,
    pageSize: 25,
    company: null,
    tier: "all",
    score: "all",
    band: "all",
  });
  if (
    !failedPage.ok ||
    failedPage.run.status !== "failed" ||
    failedPage.run.failureCode !== "sourcing_scoring_incomplete" ||
    failedPage.run.pendingJudgementCount !== 3 ||
    failedPage.run.missingCount !== 3 ||
    failedPage.run.scoredCount !== 0 ||
    failedPage.rows.length !== 3 ||
    failedPage.rows.some(
      (row) =>
        row.eligibility !== "awaiting_judgement" ||
        row.candidacyId !== null ||
        row.scoringState !== "pending" ||
        row.notFullyScored,
    )
  ) {
    fail();
  }

  // ---- Zero survivors: every row is Hidden by the code requirement alone,
  // so the run completes directly with no evaluation job or batch. ----
  const noSurvivorsRole = await insertChecklistRoleFixture(
    owner,
    input,
    checklistNoSurvivorsSpec,
  );
  await resetCrustTokenRateGate(owner);
  const noSurvivorsRequested = await requestAndDispatchChecklist(
    web,
    worker,
    noSurvivorsRole,
  );
  const noSurvivorsSearched = await runScanWorkerOnce(
    worker,
    new FakeSourcingRunSearch(
      Object.freeze({
        kind: "accepted" as const,
        profiles: checklistJudgementProfiles,
      }),
      1500,
    ),
    noSurvivorsRequested.envelope,
  );
  if (noSurvivorsSearched.error !== undefined) fail();

  const noSurvivorsSettled = await owner.query<{ status: string }>(
    `select status from app.sourcing_runs where id = $1::uuid`,
    [noSurvivorsRequested.run.runId],
  );
  if (noSurvivorsSettled.rows[0]?.status !== "completed") fail();

  const noSurvivorsCoverage = await owner.query<{
    awaiting_count: number;
    batch_count: number;
    job_count: number;
  }>(
    `select
       (select pg_catalog.count(*) from app.sourcing_run_results rr
          where rr.sourcing_run_id = $1::uuid
            and rr.eligibility = 'awaiting_judgement')::integer as awaiting_count,
       (select pg_catalog.count(*) from app.job_runs jr
          where jr.job_type = 'evaluate-sourcing-run-v1'
            and jr.idempotency_key = $1::text)::integer as job_count,
       (select pg_catalog.count(*) from app.sourcing_judgement_batches sjb
          join app.job_runs jr on jr.id = sjb.evaluation_job_id
          where jr.idempotency_key = $1::text)::integer as batch_count`,
    [noSurvivorsRequested.run.runId],
  );
  if (
    noSurvivorsCoverage.rows[0]?.awaiting_count !== 0 ||
    noSurvivorsCoverage.rows[0]?.job_count !== 0 ||
    noSurvivorsCoverage.rows[0]?.batch_count !== 0
  ) {
    fail();
  }

  // ---- A tuning edit on a completed judgement version's newest run
  // requests a rescore, which re-judges every code survivor from scratch --
  // spending a fresh judge call rather than replaying the happy-path run's
  // verdicts above. ----
  const tuning = await saveSourcingChecklistTuning(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    correlationId: randomUUID(),
    edit: Object.freeze({
      kind: "preference_weight" as const,
      criterionKey: "signal|tenure_stability",
      weight: "high" as const,
    }),
    expectedCurrentVersionId: bandsRole.strategyVersionId,
    expectedLockVersion: null,
    idempotencyKey: randomUUID(),
    roleId: bandsRole.roleId,
    strategyId: bandsRole.strategyId,
  });
  if (
    !tuning.ok ||
    tuning.rescoreJobId === null ||
    tuning.rescoreRunId === null
  ) {
    fail();
  }
  const rescoreJobId = tuning.rescoreJobId;
  const rescoreRunId = tuning.rescoreRunId;

  const rescorePublisher = new RecordingEventPublisher();
  const rescoreDispatched = await scanGenericDispatcher(
    worker,
    rescorePublisher,
  );
  if (rescoreDispatched.error !== undefined) fail();
  const rescorePublication = rescorePublisher.published.find(
    (event) =>
      isRecord(event.envelope) && event.envelope.recordId === rescoreJobId,
  );
  if (rescorePublication === undefined) fail();
  const rescored = await runRescoreWorkerOnce(
    worker,
    rescorePublication.envelope,
  );
  if (rescored.error !== undefined) fail();

  const rescoreEvaluating = await owner.query<{ status: string }>(
    `select status from app.sourcing_runs where id = $1::uuid`,
    [rescoreRunId],
  );
  if (rescoreEvaluating.rows[0]?.status !== "evaluating") fail();

  const rescoreEvaluationEnvelope = await dispatchEvaluationForRun(
    owner,
    worker,
    rescoreRunId,
  );
  // Deliberately the inverse of `bandsJudge`'s verdicts above (Jane now
  // "met", Alex now "not", Dana now "met") -- if the rescore merely replayed the original
  // run's evaluation instead of spending a fresh judge call, these bands
  // would come back unchanged.
  const rescoreJudge = new FakeSourcingProfileJudge("succeeded", (ref) =>
    ref === "p2" ? "not" : "met",
  );
  const rescoreEvaluated = await runEvaluationWorkerOnce(
    worker,
    rescoreJudge,
    rescoreEvaluationEnvelope,
  );
  if (rescoreEvaluated.error !== undefined) fail();
  if (rescoreJudge.requests.length !== 1) fail();

  const rescoreSettled = await owner.query<{ status: string }>(
    `select status from app.sourcing_runs where id = $1::uuid`,
    [rescoreRunId],
  );
  if (rescoreSettled.rows[0]?.status !== "completed") fail();

  const rescoreResults = await owner.query<{
    band: string | null;
    provider_rank: number;
  }>(
    `select provider_rank, band from app.sourcing_run_results
     where sourcing_run_id = $1::uuid
     order by provider_rank asc`,
    [rescoreRunId],
  );
  const rescoreByProviderRank = new Map(
    rescoreResults.rows.map((row) => [row.provider_rank, row]),
  );
  if (
    rescoreByProviderRank.get(1)?.band !== "match" ||
    rescoreByProviderRank.get(2)?.band !== "hidden" ||
    rescoreByProviderRank.get(3)?.band !== "hidden" ||
    rescoreByProviderRank.get(4)?.band !== "match"
  ) {
    fail();
  }

  await removeChecklistRoleFixture(owner, bandsRole);
  await removeChecklistRoleFixture(owner, failedRole);
  await removeChecklistRoleFixture(owner, noSurvivorsRole);
}

// ---------------------------------------------------------------------------
// S3 (PRO-302): `employer_definition` wired through the real scan worker and
// the real `company_facts`/`company_headcount_history` doors, against an
// injected fake provider -- never a real Crustdata call.
// ---------------------------------------------------------------------------

/** Jane Doe's own two employers (`sourcing-run-fakes.ts`): current at "Ramp"
 * since 2022-01-01, so a `while_there` definition's growth needs history
 * anchored near that start date and near today; past at "Stripe" (2019-01 to
 * 2021-12). The `any`-quantifier requirement below only needs Ramp to reach
 * closeness 1, but the requirement's `any` quantifier reads every stint, so
 * `collectSnapshotCompanyIds` fetches Stripe too (PRO-324 narrows the fetch to
 * the quantifier's scope; `any` is every employer), and Stripe needs its own
 * registered snapshot and history -- otherwise it would never gain a cached
 * row and would be re-fetched (breaking the "second run makes zero calls"
 * proof) rather than genuinely caching. */
const companyFactsCompanyId = 5_001_001;
const companyFactsPastCompanyId = 5_001_002;

const companyFactsDefinition = Object.freeze({
  id: "high-growth",
  kind: "company_class" as const,
  name: "High-growth",
  predicate: Object.freeze({
    foundedAfter: null,
    measured: "while_there" as const,
    minHeadcountGrowthPctPerYear: 10,
    minTotalRaisedUsd: 0,
    notAcquired: false,
    notPublic: false,
  }),
});

const companyFactsSpec = Object.freeze({
  kind: "checklist",
  schemaVersion: 1,
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Founding Account Executive"]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
  requirements: Object.freeze([
    Object.freeze({
      id: "worked-high-growth",
      label: "Worked at a high-growth company",
      rule: Object.freeze({
        kind: "employer_definition",
        quantifier: "any",
        definitionId: "high-growth",
      }),
      allowance: Object.freeze({ min: 10, max: null }),
      origin: "member",
    }),
  ]),
  definitions: Object.freeze([companyFactsDefinition]),
  notes: Object.freeze({ assumptions: [], answers: [] }),
});

/** In-memory `CompanyFactsProviderPort`: never touches the network. Counts
 * calls so `exerciseCompanyFacts` can prove a second run over the same
 * employer spends zero further company-facts calls. */
class FakeCompanyFactsProvider implements CompanyFactsProviderPort {
  public enrichCalls = 0;
  public searchByIdsCalls = 0;

  constructor(
    private readonly snapshots: ReadonlyMap<number, CompanySnapshotWrite>,
    private readonly histories: ReadonlyMap<number, CompanyHistoryWrite>,
  ) {}

  async enrich(companyIds: readonly string[]) {
    this.enrichCalls += 1;
    const results = companyIds
      .map((id) => this.histories.get(Number(id)))
      .filter((value): value is CompanyHistoryWrite => value !== undefined);
    return Object.freeze({
      creditsUsedMilli: results.length * 2_000,
      results: Object.freeze(results),
    });
  }

  async searchByIds(companyIds: readonly string[]) {
    this.searchByIdsCalls += 1;
    const results = companyIds
      .map((id) => this.snapshots.get(Number(id)))
      .filter((value): value is CompanySnapshotWrite => value !== undefined);
    return Object.freeze({
      creditsUsedMilli: results.length * 30,
      results: Object.freeze(results),
    });
  }
}

function companyFactsPorts(
  worker: Database,
  provider: CompanyFactsProviderPort,
): SourcingRunScanCompanyFactsPorts {
  return Object.freeze({
    clock: Object.freeze({
      now: () => new Date(),
      sleep: async () => undefined,
    }),
    provider,
    store: Object.freeze({
      admitCompanyFactFetch: (
        ...arguments_: Parameters<Database["admitCompanyFactFetch"]>
      ) => worker.admitCompanyFactFetch(...arguments_),
      loadCompanyFacts: (
        ...arguments_: Parameters<Database["loadCompanyFacts"]>
      ) => worker.loadCompanyFacts(...arguments_),
      recordHistory: (...arguments_: Parameters<Database["recordHistory"]>) =>
        worker.recordHistory(...arguments_),
      recordSnapshots: (
        ...arguments_: Parameters<Database["recordSnapshots"]>
      ) => worker.recordSnapshots(...arguments_),
      reserveHistory: (...arguments_: Parameters<Database["reserveHistory"]>) =>
        worker.reserveHistory(...arguments_),
      reserveSnapshots: (
        ...arguments_: Parameters<Database["reserveSnapshots"]>
      ) => worker.reserveSnapshots(...arguments_),
    }),
  });
}

async function insertCompanyFactsRoleFixture(
  owner: Client,
  input: RunFixture,
  roleTitle: string,
  version: Readonly<{ queryPlan: unknown; spec: unknown }> = {
    queryPlan: null,
    spec: companyFactsSpec,
  },
): Promise<RunFixture> {
  const roleId = randomUUID();
  const roleBrainId = randomUUID();
  const roleBrainVersionId = randomUUID();
  const strategyId = randomUUID();
  const strategyVersionId = randomUUID();
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.roles (
         id, company_id, title, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, $3::text, 'active', 'UTC', $4::uuid
       )`,
      [roleId, input.companyId, roleTitle, input.memberId],
    );
    await owner.query(
      `insert into app.role_brains (id, role_id) values ($1::uuid, $2::uuid)`,
      [roleBrainId, roleId],
    );
    await owner.query(
      `insert into app.role_brain_versions (
         id, role_brain_id, version_number, source, schema_version,
         content_checksum, section_coverage_json, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 1, 'human_edit', 1, 'synthetic-company-facts-checksum',
         pg_catalog.jsonb_build_object(
           'must_have', 'covered', 'nice_to_have', 'not_covered',
           'anti_pattern', 'not_covered', 'target_company', 'not_covered',
           'target_background', 'not_covered', 'salary_band', 'not_covered',
           'location_rule', 'not_covered', 'seniority', 'not_covered',
           'selling_point', 'not_covered'
         ), $3::uuid
       )`,
      [roleBrainVersionId, roleBrainId, input.memberId],
    );
    await owner.query(
      `update app.role_brains
       set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
       where id = $2::uuid`,
      [roleBrainVersionId, roleBrainId],
    );
    await owner.query(
      `insert into app.strategies (id, role_id) values ($1::uuid, $2::uuid)`,
      [strategyId, roleId],
    );
    await owner.query(
      `insert into app.strategy_versions (
         id, strategy_id, version_number, source, role_brain_version_id,
         filters_json, filters_display_text, criteria_display_text,
         change_reason, created_by_member_id, query_plan_json
       ) values (
         $1::uuid, $2::uuid, 1, 'human_edit', $3::uuid, $4::jsonb,
         'Title includes Founding Account Executive',
         'Requirements: worked at a high-growth company',
         'Synthetic S3 company-facts integration fixture.', $5::uuid,
         $6::jsonb
       )`,
      [
        strategyVersionId,
        strategyId,
        roleBrainVersionId,
        JSON.stringify(version.spec),
        input.memberId,
        version.queryPlan === null ? null : JSON.stringify(version.queryPlan),
      ],
    );
    await owner.query(
      `update app.strategies
       set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
       where id = $2::uuid`,
      [strategyVersionId, strategyId],
    );
    await owner.query(
      `insert into app.strategy_approvals (
         id, strategy_version_id, approved_by_member_id, approved_at
       ) values (
         pg_catalog.gen_random_uuid(), $1::uuid, $2::uuid, pg_catalog.transaction_timestamp()
       )`,
      [strategyVersionId, input.memberId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
  return Object.freeze({
    authUserId: input.authUserId,
    companyId: input.companyId,
    memberId: input.memberId,
    roleBrainId,
    roleBrainVersionId,
    roleId,
    strategyId,
    strategyVersionId,
  });
}

/**
 * S5a (PRO-303). A checklist scan that stops on one of the three
 * continuation-eligible reasons (here, `credit_cap`) while its cursor still
 * reports `more_available` can be continued: the child run carries the
 * parent's own rows forward (same `candidacy_id`, a fresh
 * `carried_from_result_id`) before resuming the provider from the inherited
 * cursor, and a person the provider returns again in the child's own page
 * is skipped by the existing same-run duplicate rule rather than duplicated.
 */
/**
 * PRO-326. A Role runs one search at a time across its threads. Two threads
 * request a run at the same moment through the real web port, over and over:
 * each round exactly one creates a run, the other is refused `run_active`
 * naming the thread that won, and the Role never holds two open searches.
 */
async function exerciseThreadSerialization(
  owner: Client,
  web: Database,
  input: RunFixture,
): Promise<void> {
  const scenario = await insertJudgementRoleFixture(owner, input, "threads");
  const secondStrategyId = randomUUID();
  const secondVersionId = randomUUID();
  try {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      await owner.query(
        `insert into app.strategies (id, role_id) values ($1::uuid, $2::uuid)`,
        [secondStrategyId, scenario.roleId],
      );
      await owner.query(
        `insert into app.strategy_versions (
           id, strategy_id, version_number, source, role_brain_version_id,
           filters_json, filters_display_text, criteria_display_text,
           change_reason, created_by_member_id
         ) values (
           $1::uuid, $2::uuid, 1, 'human_edit', $3::uuid, $4::jsonb,
           'Founding Account Executive', 'Judgement: has built payments infrastructure (high)',
           'Synthetic PRO-326 integration fixture.', $5::uuid
         )`,
        [
          secondVersionId,
          secondStrategyId,
          scenario.roleBrainVersionId,
          JSON.stringify(judgementSpec),
          input.memberId,
        ],
      );
      await owner.query(
        `update app.strategies
         set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
         where id = $2::uuid`,
        [secondVersionId, secondStrategyId],
      );
      await owner.query(
        `insert into app.strategy_approvals (
           id, strategy_version_id, approved_by_member_id, approved_at
         ) values (
           pg_catalog.gen_random_uuid(), $1::uuid, $2::uuid, pg_catalog.transaction_timestamp()
         )`,
        [secondVersionId, input.memberId],
      );
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    }

    const request = (strategyId: string, versionId: string) =>
      requestSourcingRun(web, {
        actorAuthUserId: input.authUserId,
        actorMemberId: input.memberId,
        batchSize: 300,
        correlationId: randomUUID(),
        idempotencyKey: randomUUID(),
        poolAsOfDateUtc: new Date().toISOString().slice(0, 10),
        providerQuery: { filters: {}, sorts: [] },
        roleId: scenario.roleId,
        strategyId,
        versionId,
        versionLockVersion: null,
      });

    for (let round = 0; round < 6; round += 1) {
      const [first, second] = await Promise.all([
        request(scenario.strategyId, scenario.strategyVersionId),
        request(secondStrategyId, secondVersionId),
      ]);
      if (first.ok === second.ok) fail();
      const winner = first.ok ? first : second;
      const loser = first.ok ? second : first;
      const winnerStrategyId = first.ok
        ? scenario.strategyId
        : secondStrategyId;
      if (
        !winner.ok ||
        loser.ok ||
        loser.error.code !== "run_active" ||
        loser.error.blockingStrategyId !== winnerStrategyId
      ) {
        fail();
      }
      const open = await owner.query<{
        open_count: string;
        run_strategy: string;
      }>(
        `select pg_catalog.count(*)::text as open_count,
           pg_catalog.min(strategy_id::text) as run_strategy
         from app.sourcing_runs
         where role_id = $1::uuid and source = 'crust_search'
           and status in ('queued', 'running', 'evaluating', 'partially_completed')`,
        [scenario.roleId],
      );
      if (
        open.rows[0]?.open_count !== "1" ||
        open.rows[0].run_strategy !== winnerStrategyId
      ) {
        fail();
      }
      // Free the Role for the next round.
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        await owner.query(
          `update app.job_runs
           set status = 'failed'::app.work_status,
             completed_at = pg_catalog.transaction_timestamp(),
             error_code = 'workflow_retries_exhausted',
             claim_token = null, lease_expires_at = null
           where id = $1::uuid`,
          [winner.run.jobId],
        );
        await owner.query(
          `update app.sourcing_runs
           set status = 'failed'::app.run_status,
             completed_at = pg_catalog.transaction_timestamp(),
             failure_code = 'workflow_retries_exhausted'
           where id = $1::uuid`,
          [winner.run.runId],
        );
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        throw error;
      }
    }
  } finally {
    await owner.query("begin");
    try {
      await owner.query("set local session_replication_role = replica");
      await owner.query("set local role provena_migrator");
      await owner.query(
        `delete from app.outbox_events where aggregate_id in (
           select id from app.sourcing_runs where strategy_id = $1::uuid
         )`,
        [secondStrategyId],
      );
      await owner.query(
        `delete from app.job_runs where subject_id in (
           select id from app.sourcing_runs where strategy_id = $1::uuid
         )`,
        [secondStrategyId],
      );
      await owner.query(
        "delete from app.sourcing_runs where strategy_id = $1::uuid",
        [secondStrategyId],
      );
      await owner.query(
        `delete from app.strategy_approvals where strategy_version_id = $1::uuid`,
        [secondVersionId],
      );
      await owner.query(
        "delete from app.strategy_versions where strategy_id = $1::uuid",
        [secondStrategyId],
      );
      await owner.query("delete from app.strategies where id = $1::uuid", [
        secondStrategyId,
      ]);
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    }
    await removeJudgementRoleFixture(owner, scenario);
  }
}

/**
 * A full parent page: `claim_sourcing_run_page` reads a short page as
 * `pool_exhausted` before it ever checks the credit cap, so the parent only
 * stops `credit_cap` (with its cursor still `more_available`) when its first
 * page returns the whole `page_size` of 100. Jane leads; the 99 fillers are
 * Sam Rivera clones under their own identities, banding Hidden against the
 * checklist spec and opening no Candidacy.
 */
function fullContinuationParentPage(): readonly unknown[] {
  const [jane, sam] = sourcingRunFakeAcceptedProfiles;
  if (!isRecord(sam) || !isRecord(sam.social_handles)) fail();
  const fillers = Array.from({ length: 99 }, (_, index) =>
    Object.freeze({
      ...sam,
      social_handles: Object.freeze({
        professional_network_identifier: Object.freeze({
          profile_url: `https://www.linkedin.com/in/continuation-filler-${index + 1}`,
        }),
      }),
    }),
  );
  return Object.freeze([jane, ...fillers]);
}

async function exerciseContinuation(
  owner: Client,
  web: Database,
  worker: Database,
  input: RunFixture,
): Promise<void> {
  const role = await insertChecklistRoleFixture(owner, input);

  // `requestedMatchCount` must be a member of the closed 25/50/100/200 set,
  // far more than this scenario's one or two matching profiles could ever
  // reach -- a tight `creditCapMilli` (a page's own conservative estimate,
  // page_size x 30 = 3,000 milli-credits at the default page_size 100) is
  // what actually stops the parent after page one instead, with the fake
  // page's own reported cursor still `more_available`.
  await resetCrustTokenRateGate(owner);
  const parentRequested = await requestAndDispatchChecklist(web, worker, role, {
    creditCapMilli: 3000,
    requestedMatchCount: 25,
  });
  const search = new FakeSourcingRunSearch(
    Object.freeze({
      kind: "paged" as const,
      pages: Object.freeze([
        Object.freeze({
          creditsUsedMilli: 1500,
          nextCursor: "continuation-cursor",
          profiles: fullContinuationParentPage(),
          totalCount: null,
        }),
      ]),
    }),
  );
  const parentSearched = await runScanWorkerOnce(
    worker,
    search,
    parentRequested.envelope,
  );
  if (parentSearched.error !== undefined) fail();

  const parentRun = await owner.query<{
    status: string;
    stop_reason: string | null;
  }>(`select status, stop_reason from app.sourcing_runs where id = $1::uuid`, [
    parentRequested.run.runId,
  ]);
  if (
    parentRun.rows[0]?.status !== "completed" ||
    parentRun.rows[0].stop_reason !== "credit_cap"
  ) {
    fail();
  }

  const parentResults = await owner.query<{
    candidacy_id: string | null;
    id: string;
  }>(
    `select id, candidacy_id from app.sourcing_run_results
     where sourcing_run_id = $1::uuid order by provider_rank asc limit 1`,
    [parentRequested.run.runId],
  );
  const parentResultRow = parentResults.rows[0];
  if (parentResultRow === undefined || parentResultRow.candidacy_id === null) {
    fail();
  }

  await resetCrustTokenRateGate(owner);
  const continuationRequested = await requestAndDispatchChecklist(
    web,
    worker,
    role,
    { parentRunId: parentRequested.run.runId, requestedMatchCount: 25 },
  );
  search.setScenario(
    Object.freeze({
      kind: "paged" as const,
      pages: Object.freeze([
        Object.freeze({
          creditsUsedMilli: 1500,
          nextCursor: null,
          // Jane Doe again (must be skipped, not duplicated) plus one
          // genuinely new, eligible (Near-miss) person -- Sam Rivera bands
          // Hidden against this spec (wrong employer) and so opens no
          // Candidacy, which would not prove a fresh row was actually added.
          profiles: Object.freeze([
            sourcingRunFakeAcceptedProfiles[0],
            checklistThirdProfile,
          ]),
          totalCount: null,
        }),
      ]),
    }),
  );
  const continuationSearched = await runScanWorkerOnce(
    worker,
    search,
    continuationRequested.envelope,
  );
  if (continuationSearched.error !== undefined) fail();

  // The continuation's own first (and, here, only) request must carry the
  // parent's own stored cursor, not start over.
  const continuationFirstRequest = search.requests.at(-1);
  if (continuationFirstRequest?.cursor !== "continuation-cursor") fail();

  const continuationRun = await owner.query<{
    lineage_kind: string | null;
    parent_run_id: string | null;
    status: string;
  }>(
    `select status, lineage_kind, parent_run_id from app.sourcing_runs
     where id = $1::uuid`,
    [continuationRequested.run.runId],
  );
  if (
    continuationRun.rows[0]?.status !== "completed" ||
    continuationRun.rows[0].lineage_kind !== "continuation" ||
    continuationRun.rows[0].parent_run_id !== parentRequested.run.runId
  ) {
    fail();
  }

  const continuationResults = await owner.query<{
    candidacy_id: string | null;
    carried_from_result_id: string | null;
    person_id: string;
  }>(
    `select person_id, candidacy_id, carried_from_result_id
     from app.sourcing_run_results where sourcing_run_id = $1::uuid`,
    [continuationRequested.run.runId],
  );
  // Every carried parent row (Jane and the 99 Hidden fillers) plus exactly
  // one freshly scanned row -- Jane's own repeated appearance on the
  // continuation's own page must not create a second row.
  if (continuationResults.rows.length !== 101) fail();
  if (
    continuationResults.rows.filter(
      (row) => row.carried_from_result_id === null,
    ).length !== 1
  ) {
    fail();
  }
  const carriedRow = continuationResults.rows.find(
    (row) => row.carried_from_result_id === parentResultRow.id,
  );
  if (
    carriedRow?.carried_from_result_id !== parentResultRow.id ||
    carriedRow.candidacy_id !== parentResultRow.candidacy_id
  ) {
    fail();
  }
  const freshRow = continuationResults.rows.find(
    (row) => row.carried_from_result_id === null,
  );
  if (freshRow === undefined || freshRow.candidacy_id === null) fail();
}

/**
 * S5a (PRO-303). A tuning edit through the real `saveSourcingChecklistTuning`
 * use case requests a rescore of the Role's newest completed checklist run:
 * the worker re-checks every carried row from its stored profile snapshot
 * and the S3 company-facts cache, at zero provider cost, preserving an
 * existing decision and re-admitting a person the loosened requirement now
 * passes.
 */
async function exerciseChecklistRescore(
  owner: Client,
  web: Database,
  worker: Database,
  input: RunFixture,
): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  // Jane's current Ramp stint started 2022-01-01 (the shared fixture,
  // `sourcingRunFakeAcceptedProfiles[0]`); her tenure only grows from here,
  // so a threshold set six months past her tenure right now stays a stable,
  // comfortably-failing bar for years -- no calendar-drift risk the way a
  // borderline threshold would carry.
  const janeStart = new Date("2022-01-01T00:00:00.000Z");
  const now = new Date(today);
  const janeTenureMonths =
    (now.getUTCFullYear() - janeStart.getUTCFullYear()) * 12 +
    (now.getUTCMonth() - janeStart.getUTCMonth());
  const tenureRequirementMin = janeTenureMonths + 6;

  const rescoreSpec = Object.freeze({
    ...checklistSpec,
    requirements: Object.freeze([
      Object.freeze({
        allowance: Object.freeze({ max: null, min: 1 }),
        id: "role-tenure",
        label: "Long current-role tenure",
        origin: "member" as const,
        rule: Object.freeze({
          kind: "role_tenure_months" as const,
          max: null,
          min: tenureRequirementMin,
        }),
      }),
    ]),
  });

  const role = await insertChecklistRoleFixture(owner, input, rescoreSpec);

  await resetCrustTokenRateGate(owner);
  const requested = await requestAndDispatchChecklist(web, worker, role, {
    requestedMatchCount: 25,
  });
  const search = new FakeSourcingRunSearch(
    Object.freeze({
      kind: "accepted" as const,
      profiles: Object.freeze([sourcingRunFakeAcceptedProfiles[0]]),
    }),
    1500,
  );
  const searched = await runScanWorkerOnce(worker, search, requested.envelope);
  if (searched.error !== undefined) fail();

  const settled = await owner.query<{ band: string | null; status: string }>(
    `select run_row.status,
       (select band from app.sourcing_run_results result_row
         where result_row.sourcing_run_id = run_row.id
         order by result_row.provider_rank asc limit 1) as band
     from app.sourcing_runs run_row where run_row.id = $1::uuid`,
    [requested.run.runId],
  );
  if (
    settled.rows[0]?.status !== "completed" ||
    settled.rows[0].band !== "hidden"
  ) {
    fail();
  }

  const parentResult = await owner.query<{
    candidacy_id: string | null;
    id: string;
  }>(
    `select id, candidacy_id from app.sourcing_run_results
     where sourcing_run_id = $1::uuid order by provider_rank asc limit 1`,
    [requested.run.runId],
  );
  const parentResultRow = parentResult.rows[0];
  if (parentResultRow === undefined) fail();

  // A Hidden row opens no Candidacy, so there is no decision to mark on it
  // yet; the plan's own "preserved decisions" claim is proven on a Match/
  // Near-miss row instead -- there is none here to decide on before the
  // tuning edit, so this scenario proves re-admission, and
  // `exerciseChecklist`'s own review-command coverage already proves a
  // decision's own persistence, which this slice never touches.

  const workspace = await loadSourcingWorkspace(
    web,
    { actorAuthUserId: role.authUserId, actorMemberId: role.memberId },
    role.roleId,
    role.strategyId,
  );
  if (!workspace.ok || workspace.snapshot.currentVersion === null) fail();
  const currentVersion = workspace.snapshot.currentVersion;

  const tuned = await saveSourcingChecklistTuning(web, {
    actorAuthUserId: role.authUserId,
    actorMemberId: role.memberId,
    correlationId: randomUUID(),
    edit: Object.freeze({
      kind: "allowance" as const,
      max: null,
      min: 20,
      requirementId: "role-tenure",
    }),
    expectedCurrentVersionId: currentVersion.id,
    expectedLockVersion: workspace.snapshot.lockVersion,
    idempotencyKey: randomUUID(),
    roleId: role.roleId,
    strategyId: role.strategyId,
  });
  if (!tuned.ok || tuned.rescoreRunId === null || tuned.rescoreJobId === null) {
    fail();
  }

  const publisher = new RecordingEventPublisher();
  const dispatched = await scanGenericDispatcher(worker, publisher);
  if (dispatched.error !== undefined) fail();
  const publication = publisher.published.find(
    (event) =>
      isRecord(event.envelope) &&
      event.envelope.recordId === tuned.rescoreJobId,
  );
  if (publication === undefined) fail();

  const rescored = await runRescoreWorkerOnce(worker, publication.envelope);
  if (rescored.error !== undefined) fail();

  // Zero provider calls: the whole point of a rescore.
  if (search.requests.length !== 1) fail();

  const rescoreRun = await owner.query<{
    credits_used_milli: string | null;
    status: string;
  }>(
    `select status, credits_used_milli from app.sourcing_runs where id = $1::uuid`,
    [tuned.rescoreRunId],
  );
  if (
    rescoreRun.rows[0]?.status !== "completed" ||
    Number(rescoreRun.rows[0].credits_used_milli ?? 0) !== 0
  ) {
    fail();
  }

  const rescoreResult = await owner.query<{
    band: string | null;
    candidacy_id: string | null;
    carried_from_result_id: string | null;
  }>(
    `select band, candidacy_id, carried_from_result_id
     from app.sourcing_run_results where sourcing_run_id = $1::uuid`,
    [tuned.rescoreRunId],
  );
  const rescoreRow = rescoreResult.rows[0];
  if (
    rescoreResult.rows.length !== 1 ||
    rescoreRow?.carried_from_result_id !== parentResultRow.id ||
    rescoreRow.band !== "near_miss" ||
    rescoreRow.candidacy_id === null
  ) {
    fail();
  }
}

/**
 * Proves S3's real wiring end to end: `execute-sourcing-scan-v1` fetches and
 * caches company facts through the real `app.company_facts`/
 * `app.company_headcount_history` doors against an injected fake provider,
 * bands Jane Doe (current at "Ramp" since 2022-01-01) Match with
 * `while_there` evidence, and spends company credits recorded on the run.
 * A second run over a fresh Role -- same employer, same global cache --
 * proves the cache: zero further provider calls. At the default 250-credit
 * cap page one keeps about 131 credits after reserving thirty-nine further
 * pages (250,000 - 1,500 - 30 - 117,000), enough for this scenario's history
 * lookup.
 *
 * Resets the shared account-wide `app.crust_token_rate_gate` singleton
 * before each of its two scans (mirroring `removeFixture`'s own end-of-file
 * reset of the same row, required for exactly this reason by
 * `verify-enrichment-integration.ts`'s and `verify-outreach-production-
 * journey.ts`'s own exclusivity proofs). `claim_sourcing_run_page` admits
 * the shared `'search'` endpoint at 30 rpm on every claim -- the same
 * endpoint `exerciseChecklist`'s own scan just admitted -- so an unreset gate
 * can make this scenario's very next claim land inside that spacing window
 * and answer `waiting`. `execute-sourcing-scan-v1`'s existing retry loop
 * would otherwise `step.sleepUntil` that wait, which `InngestTestEngine`
 * cannot resolve (the same reason the scan worker's own retry tests call the
 * exported helper directly instead), hanging this check indefinitely rather than
 * failing loudly.
 */
async function exerciseCompanyFacts(
  owner: Client,
  web: Database,
  worker: Database,
  input: RunFixture,
): Promise<void> {
  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const snapshots = new Map<number, CompanySnapshotWrite>([
    [
      companyFactsCompanyId,
      Object.freeze({
        acquisitionStatus: null,
        growthPctTwelveMonthToday: null,
        headcountTotal: 5_000,
        ipoOn: null,
        lastFundraiseOn: "2022-03-15",
        lastRoundType: "series_b",
        name: "Synthetic Ramp",
        provider: "crust" as const,
        providerCompanyId: String(companyFactsCompanyId),
        totalInvestmentUsd: null,
        yearFounded: null,
      }),
    ],
    [
      companyFactsPastCompanyId,
      Object.freeze({
        acquisitionStatus: null,
        growthPctTwelveMonthToday: null,
        headcountTotal: null,
        ipoOn: null,
        lastFundraiseOn: null,
        lastRoundType: null,
        name: null,
        provider: "crust" as const,
        providerCompanyId: String(companyFactsPastCompanyId),
        totalInvestmentUsd: null,
        yearFounded: null,
      }),
    ],
  ]);
  // 50 -> 5000 headcount between the stint's 2022-01-01 start and today
  // comfortably clears the definition's 10%/yr floor across any span this
  // fixture will ever run over (even 20 years is ~26%/yr), so the assertion
  // below never depends on the exact date this check happens to run. Stripe
  // (the past employer) gets an empty but present history: this definition's
  // categorical checks are all disabled, so both employers would otherwise
  // need a history fetch, and an empty response still records
  // `history_status = 'complete'` -- exactly what proves the second run's
  // cache hit, since an unregistered company would stay `reserve` forever.
  const histories = new Map<number, CompanyHistoryWrite>([
    [
      companyFactsCompanyId,
      Object.freeze({
        history: Object.freeze([
          Object.freeze({ headcount: 50, observedOn: "2022-01-10" }),
          Object.freeze({ headcount: 5_000, observedOn: todayIso }),
        ]),
        providerCompanyId: String(companyFactsCompanyId),
        rounds: Object.freeze([
          Object.freeze({
            amountUsd: 10_000_000,
            announcedOn: "2020-06-15",
            roundType: "series_a",
          }),
        ]),
      }),
    ],
    [
      companyFactsPastCompanyId,
      Object.freeze({
        history: Object.freeze([]),
        providerCompanyId: String(companyFactsPastCompanyId),
        rounds: Object.freeze([]),
      }),
    ],
  ]);
  const provider = new FakeCompanyFactsProvider(snapshots, histories);
  const search = new FakeSourcingRunSearch(
    Object.freeze({
      kind: "accepted" as const,
      profiles: Object.freeze([sourcingRunFakeAcceptedProfiles[0]]),
    }),
    1500,
  );

  const firstRole = await insertCompanyFactsRoleFixture(
    owner,
    input,
    "Synthetic Company Facts Role 1",
  );
  const firstRequested = await requestAndDispatchChecklist(
    web,
    worker,
    firstRole,
  );
  await resetCrustTokenRateGate(owner);
  const firstSearched = await runScanWorkerOnce(
    worker,
    search,
    firstRequested.envelope,
    companyFactsPorts(worker, provider),
  );
  if (firstSearched.error !== undefined) fail();
  if (provider.searchByIdsCalls !== 1 || provider.enrichCalls !== 1) fail();

  const firstRun = await owner.query<{
    company_credits_used_milli: string;
    status: string;
  }>(
    `select status, company_credits_used_milli::text as company_credits_used_milli
     from app.sourcing_runs where id = $1::uuid`,
    [firstRequested.run.runId],
  );
  if (
    firstRun.rows[0]?.status !== "completed" ||
    Number(firstRun.rows[0]?.company_credits_used_milli ?? "0") <= 0
  ) {
    fail();
  }

  const firstResult = await owner.query<{
    band: string | null;
    checklist_evidence_json: {
      evaluatorVersion: number;
      profileSchemaVersion: number;
      provider: string;
      requirements: readonly {
        evidence: {
          definitionId: string | null;
          growthMeasured: string | null;
          growthPctPerYear: number | null;
        };
        status: string;
      }[];
      schemaVersion: number;
    };
  }>(
    `select rr.band, ce.checklist_evidence_json
     from app.sourcing_run_results rr
     join app.candidate_evaluations ce on ce.sourcing_run_result_id = rr.id
     where rr.sourcing_run_id = $1::uuid and rr.provider_rank = 1`,
    [firstRequested.run.runId],
  );
  const firstRequirement =
    firstResult.rows[0]?.checklist_evidence_json.requirements[0];
  if (
    firstResult.rows[0]?.band !== "match" ||
    firstResult.rows[0]?.checklist_evidence_json.schemaVersion !== 7 ||
    firstResult.rows[0]?.checklist_evidence_json.evaluatorVersion !== 4 ||
    firstResult.rows[0]?.checklist_evidence_json.provider !== "crust" ||
    firstResult.rows[0]?.checklist_evidence_json.profileSchemaVersion !== 4 ||
    firstRequirement?.status !== "pass" ||
    firstRequirement.evidence.definitionId !== "high-growth" ||
    firstRequirement.evidence.growthMeasured !== "while_there" ||
    (firstRequirement.evidence.growthPctPerYear ?? 0) <= 10
  ) {
    fail();
  }

  const cachedSnapshot = await owner.query<{ count: string }>(
    `select count(*)::text as count from app.company_facts
     where provider_company_id = $1::text and snapshot_observed_at is not null`,
    [companyFactsCompanyId],
  );
  if (cachedSnapshot.rows[0]?.count !== "1") fail();

  // PRO-311: the snapshot's name, headcount, last round type and date, and the
  // history fetch's dated round, are stored and read back through the doors.
  const storedStage = await owner.query<{
    headcount_total: string | null;
    last_fundraise_on: string | null;
    last_round_type: string | null;
    name: string | null;
    round_count: string;
  }>(
    `select f.name, f.headcount_total::text as headcount_total,
            f.last_round_type, f.last_fundraise_on::text as last_fundraise_on,
            (select count(*)::text from app.company_funding_rounds r
             where r.provider_company_id = f.provider_company_id
               and r.announced_on = '2020-06-15'::date
               and r.round_type = 'series_a') as round_count
     from app.company_facts f where f.provider_company_id = $1::text`,
    [companyFactsCompanyId],
  );
  const stage = storedStage.rows[0];
  if (
    stage?.name !== "Synthetic Ramp" ||
    stage.headcount_total !== "5000" ||
    stage.last_round_type !== "series_b" ||
    stage.last_fundraise_on !== "2022-03-15" ||
    stage.round_count !== "1"
  ) {
    fail();
  }

  // A second run over the same employer, on a fresh Role (so persistence
  // does not read the first run's Candidacy as a duplicate), spends zero
  // further company-facts provider calls -- the cache `ensureCompanyFacts`
  // and the door-level 30-day/permanent-history freshness rules exist for.
  const secondRole = await insertCompanyFactsRoleFixture(
    owner,
    input,
    "Synthetic Company Facts Role 2",
  );
  const secondSearch = new FakeSourcingRunSearch(
    Object.freeze({
      kind: "accepted" as const,
      profiles: Object.freeze([sourcingRunFakeAcceptedProfiles[0]]),
    }),
    1500,
  );
  const secondRequested = await requestAndDispatchChecklist(
    web,
    worker,
    secondRole,
  );
  await resetCrustTokenRateGate(owner);
  const secondSearched = await runScanWorkerOnce(
    worker,
    secondSearch,
    secondRequested.envelope,
    companyFactsPorts(worker, provider),
  );
  if (secondSearched.error !== undefined) fail();
  if (provider.searchByIdsCalls !== 1 || provider.enrichCalls !== 1) fail();

  await removeChecklistRoleFixture(owner, secondRole);
  await removeChecklistRoleFixture(owner, firstRole);
}

// ---------------------------------------------------------------------------
// PRO-485: an Exa version's scan through the real doors, against scripted Exa
// fakes -- never a real Exa call. A page is one query variant: it is claimed,
// admitted through the Exa gate, paid in dollars, normalized to profile
// schema v5, evaluated, persisted (a suppressed profile leaves no row, only a
// count) and settled, and the run's thread records one turn per transition.
// ---------------------------------------------------------------------------

const exaEmployerName = "Synthetic Exa Employer";
const exaSuppressedSlug = "synthetic-exa-suppressed";

const exaQueryPlan = Object.freeze({
  schemaVersion: 1,
  variants: Object.freeze([
    Object.freeze({ numResults: 10, query: "synthetic account executives" }),
    Object.freeze({ numResults: 10, query: "synthetic sales managers" }),
    Object.freeze({ numResults: 10, query: "synthetic revenue leaders" }),
  ]),
});

const exaSpec = Object.freeze({
  kind: "checklist",
  schemaVersion: 2,
  queryPlan: exaQueryPlan,
  ranking: Object.freeze([]),
  requirements: Object.freeze([
    Object.freeze({
      id: "held-the-role",
      label: "Held the current role for two years",
      rule: Object.freeze({ kind: "role_tenure_months", min: 24, max: null }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "agent",
    }),
  ]),
  definitions: Object.freeze([]),
  notes: Object.freeze({ assumptions: [], answers: [] }),
});

function exaIntegrationRow(
  slug: string,
  name: string,
  roleStart: string | null,
  url: string = `https://www.linkedin.com/in/${slug}`,
  /** Strings Postgres would refuse in a jsonb document if they were stored as
   * sent: a NUL, and an emoji straddling the 300-character location limit. */
  unstorableText: boolean = false,
): ExaSourcingRunSearchRow {
  return Object.freeze({
    entity: Object.freeze({
      educationHistory: Object.freeze([]),
      firstName: name.split(" ")[0] ?? null,
      id: `exa-${slug}`,
      lastName: name.split(" ").slice(1).join(" ") || null,
      location: unstorableText
        ? `${"L".repeat(150)}\u0000${"L".repeat(149)}\u{1F600}`
        : "Synthetic City, Nowhere",
      name,
      workHistory: Object.freeze([
        Object.freeze({
          company: Object.freeze({
            id: "synthetic-exa-employer-1",
            name: exaEmployerName,
          }),
          dates: Object.freeze({ from: roleStart, to: null }),
          location: null,
          title: unstorableText
            ? "Account\u0000 Executive"
            : "Account Executive",
        }),
      ]),
    }),
    image: null,
    publishedDate: null,
    text: null,
    title: name,
    url,
  });
}

/** Answers each query variant from a script, and takes longer than the Exa
 * gate's 100 ms spacing, so the next page's admission never answers `waiting`:
 * `execute-sourcing-scan-v1` would otherwise `step.sleepUntil` it, which
 * `InngestTestEngine` cannot resolve. */
class ScriptedExaPeopleSearch implements ExaSourcingRunSearchPort {
  readonly provider = "exa" as const;
  readonly queries: string[] = [];

  constructor(
    private readonly rowsByQuery: ReadonlyMap<
      string,
      readonly ExaSourcingRunSearchRow[]
    >,
  ) {}

  search: ExaSourcingRunSearchPort["search"] = async (request) => {
    this.queries.push(request.query);
    await new Promise((resolve) => setTimeout(resolve, 150));
    return Object.freeze({
      dispatched: true as const,
      metadata: Object.freeze({
        costMicroUsd: 7_000,
        requestId: null,
        retryAfterMs: null,
      }),
      outcome: "accepted" as const,
      value: this.rowsByQuery.get(request.query) ?? [],
    });
  };
}

async function resetExaRateGate(owner: Client): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query("delete from app.exa_rate_gate where singleton");
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function insertExaSuppression(
  owner: Client,
  input: RunFixture,
): Promise<void> {
  const suppressionId = randomUUID();
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.company_suppressions (
         id, company_id, person_id, reason, source_type, is_active,
         created_by_actor_kind, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, null, 'client_dnc', 'cpl_manual', true,
         'member', $3::uuid
       )`,
      [suppressionId, input.companyId, input.memberId],
    );
    await owner.query(
      `insert into app.company_suppression_identifiers (
         suppression_id, company_id, kind, raw_value, normalized_value
       ) values (
         $1::uuid, $2::uuid, 'linkedin_url', $3::text, $4::text
       )`,
      [
        suppressionId,
        input.companyId,
        `https://www.linkedin.com/in/${exaSuppressedSlug}`,
        `linkedin.com/in/${exaSuppressedSlug}`,
      ],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/** Removes what an Exa scenario leaves outside its Role: the people it
 * persisted, the shared Exa connection (other checks require the table's
 * global rows absent), the Exa gate row and the suppression it inserted. */
async function removeExaScenarioResidue(
  owner: Client,
  input: RunFixture,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `delete from app.person_profile_snapshots where person_id in (
         select id from app.people where current_company_name = $1::text
       )`,
      [exaEmployerName],
    );
    await owner.query(
      `delete from app.person_identifiers where person_id in (
         select id from app.people where current_company_name = $1::text
       )`,
      [exaEmployerName],
    );
    await owner.query(
      "delete from app.people where current_company_name = $1::text",
      [exaEmployerName],
    );
    await owner.query(
      `delete from app.provider_connections
       where provider = 'exa' and scope_type = 'global' and scope_key = 'global'`,
    );
    await owner.query("delete from app.exa_rate_gate where singleton");
    await owner.query(
      `delete from app.company_suppression_identifiers where company_id = $1::uuid`,
      [input.companyId],
    );
    await owner.query(
      `delete from app.company_suppressions where company_id = $1::uuid`,
      [input.companyId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function exerciseExaScan(
  owner: Client,
  web: Database,
  worker: Database,
  input: RunFixture,
): Promise<void> {
  const currentMonth = `${new Date().toISOString().slice(0, 7)}-01`;
  const exaPorts = (search: ExaSourcingRunSearchPort) =>
    Object.freeze({
      companyLookup: new FakeExaCompanySearch(),
      search,
      store: worker,
    });

  try {
    await insertExaSuppression(owner, input);
    const firstRole = await insertCompanyFactsRoleFixture(
      owner,
      input,
      "Synthetic Exa Role 1",
      { queryPlan: exaQueryPlan, spec: exaSpec },
    );

    // One page per variant. The first returns a match, a near miss (no start
    // date: the tenure is unverified), a hidden row (a role of zero months)
    // and a suppressed profile spelled in a different case; the second returns
    // the hidden person again (a cross-page duplicate) and one more match; the
    // third returns nobody.
    const search = new ScriptedExaPeopleSearch(
      new Map([
        [
          "synthetic account executives",
          [
            exaIntegrationRow(
              "exa-match-one",
              "Synthetic Matchone",
              "2020-01-01",
              undefined,
              true,
            ),
            exaIntegrationRow("exa-near-one", "Synthetic Nearone", null),
            exaIntegrationRow(
              "exa-hidden-one",
              "Synthetic Hiddenone",
              currentMonth,
            ),
            exaIntegrationRow(
              exaSuppressedSlug,
              "Synthetic Exa Suppressed",
              "2020-01-01",
              `https://www.linkedin.com/in/${exaSuppressedSlug.toUpperCase()}/`,
            ),
          ],
        ],
        [
          "synthetic sales managers",
          [
            exaIntegrationRow(
              "exa-hidden-one",
              "Synthetic Hiddenone",
              currentMonth,
            ),
            exaIntegrationRow(
              "exa-match-two",
              "Synthetic Matchtwo",
              "2021-03-01",
            ),
          ],
        ],
      ]),
    );

    await resetExaRateGate(owner);
    const requested = await requestAndDispatchChecklist(
      web,
      worker,
      firstRole,
      {
        source: "exa_search",
      },
    );
    const scanned = await runScanWorkerOnce(
      worker,
      unavailableSourcingRunSearch,
      requested.envelope,
      undefined,
      exaPorts(search),
    );
    if (scanned.error !== undefined) fail();
    if (
      search.queries.join("|") !==
      exaQueryPlan.variants.map((variant) => variant.query).join("|")
    ) {
      fail();
    }

    const run = await owner.query<{
      cost_cap_micro_usd: string;
      cost_micro_usd: string;
      hidden_count: number;
      match_count: number;
      near_miss_count: number;
      scanned_count: number;
      source: string;
      status: string;
      stop_reason: string;
    }>(
      `select source::text as source, status::text as status, stop_reason,
              cost_micro_usd::text as cost_micro_usd,
              cost_cap_micro_usd::text as cost_cap_micro_usd,
              scanned_count, match_count, near_miss_count, hidden_count
       from app.sourcing_runs where id = $1::uuid`,
      [requested.run.runId],
    );
    const runRow = run.rows[0];
    if (
      runRow?.source !== "exa_search" ||
      runRow.status !== "completed" ||
      runRow.stop_reason !== "pool_exhausted" ||
      runRow.cost_micro_usd !== "21000" ||
      runRow.cost_cap_micro_usd !== "2500000" ||
      runRow.scanned_count !== 6 ||
      runRow.match_count !== 2 ||
      runRow.near_miss_count !== 1 ||
      runRow.hidden_count !== 1
    ) {
      fail();
    }

    const pages = await owner.query<{
      cost_micro_usd: string;
      cursor_in: string | null;
      cursor_out: string | null;
      cursor_state: string | null;
      returned_count: number;
      status: string;
      suppressed_before_storage_count: number;
    }>(
      `select status, cost_micro_usd::text as cost_micro_usd, cursor_in,
              cursor_out, cursor_state, returned_count,
              suppressed_before_storage_count
       from app.sourcing_run_pages where sourcing_run_id = $1::uuid
       order by page_ordinal`,
      [requested.run.runId],
    );
    const pageSummary = pages.rows
      .map(
        (page) =>
          `${page.status}:${page.cost_micro_usd}:${String(page.cursor_in)}:${String(page.cursor_out)}:${String(page.cursor_state)}:${String(page.returned_count)}:${String(page.suppressed_before_storage_count)}`,
      )
      .join("|");
    if (
      pageSummary !==
      [
        "persisted:7000:0:1:more_available:4:1",
        "persisted:7000:1:2:more_available:2:0",
        "persisted:7000:2:null:provider_exhausted:0:0",
      ].join("|")
    ) {
      fail();
    }

    // A suppressed profile leaves no person, identifier, snapshot or result.
    const suppressedResidue = await owner.query<{ count: string }>(
      `select (
         (select count(*) from app.person_identifiers
          where normalized_value = $1::text)
         + (select count(*) from app.people where full_name = 'Synthetic Exa Suppressed')
         + (select count(*) from app.person_profile_snapshots
            where full_name = 'Synthetic Exa Suppressed')
       )::text as count`,
      [`https://www.linkedin.com/in/${exaSuppressedSlug}`],
    );
    if (suppressedResidue.rows[0]?.count !== "0") fail();

    // The same person on two variants is one result row, not two.
    const bands = await owner.query<{ band: string; count: string }>(
      `select band, count(*)::text as count from app.sourcing_run_results
       where sourcing_run_id = $1::uuid group by band order by band`,
      [requested.run.runId],
    );
    if (
      bands.rows.map((row) => `${row.band}:${row.count}`).join("|") !==
      "hidden:1|match:2|near_miss:1"
    ) {
      fail();
    }

    const snapshots = await owner.query<{ count: string }>(
      `select count(*)::text as count
       from app.sourcing_run_results rr
       join app.person_profile_snapshots s on s.id = rr.profile_snapshot_id
       where rr.sourcing_run_id = $1::uuid and s.provider = 'exa'
         and s.profile_schema_version = 5 and s.evidence_scope = 'exa_search'
         and s.profile_json ->> 'schemaVersion' = '5'`,
      [requested.run.runId],
    );
    if (snapshots.rows[0]?.count !== "4") fail();

    // The row that carried a NUL and an emoji cut at the limit was stored,
    // cleaned, rather than refusing the chunk's jsonb cast.
    const cleaned = await owner.query<{ location: string; title: string }>(
      `select s.profile_json ->> 'location' as location,
              s.profile_json -> 'currentEmployment' -> 0 ->> 'title' as title
       from app.sourcing_run_results rr
       join app.person_profile_snapshots s on s.id = rr.profile_snapshot_id
       where rr.sourcing_run_id = $1::uuid
         and s.profile_json ->> 'exaPersonId' = 'exa-exa-match-one'`,
      [requested.run.runId],
    );
    if (
      cleaned.rows.length !== 1 ||
      cleaned.rows[0]?.location !== "L".repeat(299) ||
      cleaned.rows[0].title !== "Account Executive"
    ) {
      fail();
    }

    const evidence = await owner.query<{ evidence: Record<string, unknown> }>(
      `select ce.checklist_evidence_json as evidence
       from app.sourcing_run_results rr
       join app.candidate_evaluations ce on ce.sourcing_run_result_id = rr.id
       where rr.sourcing_run_id = $1::uuid`,
      [requested.run.runId],
    );
    if (
      evidence.rows.length !== 3 ||
      evidence.rows.some(
        (row) =>
          row.evidence.schemaVersion !== 7 ||
          row.evidence.provider !== "exa" ||
          row.evidence.evaluatorVersion !== 4 ||
          row.evidence.profileSchemaVersion !== 5,
      )
    ) {
      fail();
    }

    // One turn per transition, with counts and codes and nothing about a person.
    const turns = await owner.query<{ body: string; step: string }>(
      `select (t.components_json -> 0 -> 'steps' -> 0 ->> 'code') || ':'
                || coalesce(t.components_json -> 0 -> 'steps' -> 0 ->> 'detailCount', '') as step,
              t.components_json::text as body
       from app.sourcing_chat_turns t
       where t.system_run_id = $1::uuid and t.turn_intent = 'system'
       order by t.created_at, t.id`,
      [requested.run.runId],
    );
    if (
      turns.rows.map((row) => row.step).join("|") !==
        "searching:|reading_profiles:4|reading_profiles:6|done:" ||
      turns.rows.some((row) => /Synthetic|linkedin/iu.test(row.body))
    ) {
      fail();
    }

    // The calibration draw samples an Exa run by band exactly as a Crust run.
    for (let batch = 0; batch < 20; batch += 1) {
      const drawn = await worker.drawSourcingLabelSamples({
        batchSize: 25,
        now: new Date(),
        perKind: 5,
      });
      if (drawn.runsDrawn < 25) break;
    }
    const samples = await owner.query<{ count: string; sample_kind: string }>(
      `select sample_kind, count(*)::text as count
       from app.sourcing_label_samples where sourcing_run_id = $1::uuid
       group by sample_kind order by sample_kind`,
      [requested.run.runId],
    );
    if (
      samples.rows.map((row) => `${row.sample_kind}:${row.count}`).join("|") !==
      "hidden_random:1|match_undecided:2|near_miss_random:1"
    ) {
      fail();
    }

    // A run that exhausted its plan has no variant left for Find more.
    const exhausted = await requestSourcingRun(web, {
      actorAuthUserId: input.authUserId,
      actorMemberId: input.memberId,
      batchSize: 100,
      correlationId: randomUUID(),
      idempotencyKey: randomUUID(),
      parentRunId: requested.run.runId,
      poolAsOfDateUtc: new Date().toISOString().slice(0, 10),
      providerQuery: null,
      requestedMatchCount: 50,
      roleId: firstRole.roleId,
      source: "exa_search",
      strategyId: firstRole.strategyId,
      versionId: firstRole.strategyVersionId,
      versionLockVersion: null,
    });
    if (
      exhausted.ok ||
      exhausted.error.code !== "sourcing_run_plan_exhausted"
    ) {
      fail();
    }

    // A run capped to one variant stops with variants left, and Find more
    // continues from the next one with a cap bounded by what remains.
    const secondRole = await insertCompanyFactsRoleFixture(
      owner,
      input,
      "Synthetic Exa Role 2",
      { queryPlan: exaQueryPlan, spec: exaSpec },
    );
    const cappedSearch = new ScriptedExaPeopleSearch(
      new Map([
        [
          "synthetic account executives",
          [
            exaIntegrationRow(
              "exa-match-one",
              "Synthetic Matchone",
              "2020-01-01",
            ),
          ],
        ],
        [
          "synthetic sales managers",
          [
            exaIntegrationRow(
              "exa-match-two",
              "Synthetic Matchtwo",
              "2021-03-01",
            ),
          ],
        ],
      ]),
    );
    await resetExaRateGate(owner);
    const capped = await requestAndDispatchChecklist(web, worker, secondRole, {
      queryVariantCap: 1,
      source: "exa_search",
    });
    const cappedScan = await runScanWorkerOnce(
      worker,
      unavailableSourcingRunSearch,
      capped.envelope,
      undefined,
      exaPorts(cappedSearch),
    );
    if (cappedScan.error !== undefined) fail();
    if (cappedSearch.queries.length !== 1) fail();
    const cappedRun = await owner.query<{
      provider_cursor_json: { cursor: string | null; state: string };
      status: string;
      stop_reason: string;
    }>(
      `select status::text as status, stop_reason, provider_cursor_json
       from app.sourcing_runs where id = $1::uuid`,
      [capped.run.runId],
    );
    if (
      cappedRun.rows[0]?.status !== "completed" ||
      cappedRun.rows[0].stop_reason !== "page_cap" ||
      cappedRun.rows[0].provider_cursor_json.cursor !== "1" ||
      cappedRun.rows[0].provider_cursor_json.state !== "more_available"
    ) {
      fail();
    }

    // The second variant finds someone new, so the third is still issued; it
    // finds nobody, and the plan is spent.
    const continuedSearch = new ScriptedExaPeopleSearch(
      new Map([
        [
          "synthetic sales managers",
          [
            exaIntegrationRow(
              "exa-match-three",
              "Synthetic Matchthree",
              "2019-05-01",
            ),
          ],
        ],
      ]),
    );
    await resetExaRateGate(owner);
    const continued = await requestAndDispatchChecklist(
      web,
      worker,
      secondRole,
      {
        parentRunId: capped.run.runId,
        source: "exa_search",
      },
    );
    const continuedScan = await runScanWorkerOnce(
      worker,
      unavailableSourcingRunSearch,
      continued.envelope,
      undefined,
      exaPorts(continuedSearch),
    );
    if (continuedScan.error !== undefined) fail();
    // The child starts at variant 1 and issues exactly the variants left.
    if (
      continuedSearch.queries.join("|") !==
      "synthetic sales managers|synthetic revenue leaders"
    ) {
      fail();
    }
    const child = await owner.query<{
      cost_micro_usd: string;
      lineage_kind: string;
      lineage_root_run_id: string;
      parent_run_id: string;
      query_variant_cap: number;
      status: string;
      stop_reason: string;
      variant_index: string;
    }>(
      `select status::text as status, stop_reason, lineage_kind,
              lineage_root_run_id, parent_run_id, query_variant_cap,
              cost_micro_usd::text as cost_micro_usd,
              provider_cursor_json ->> 'variantIndex' as variant_index
       from app.sourcing_runs where id = $1::uuid`,
      [continued.run.runId],
    );
    const childRow = child.rows[0];
    if (
      childRow?.status !== "completed" ||
      childRow.stop_reason !== "pool_exhausted" ||
      childRow.lineage_kind !== "continuation" ||
      childRow.lineage_root_run_id !== capped.run.runId ||
      childRow.parent_run_id !== capped.run.runId ||
      childRow.query_variant_cap !== 2 ||
      childRow.cost_micro_usd !== "14000"
    ) {
      fail();
    }

    await removeChecklistRoleFixture(owner, secondRole);
    await removeChecklistRoleFixture(owner, firstRole);
  } finally {
    await removeExaScenarioResidue(owner, input);
  }
}

async function removeFixture(owner: Client, input: RunFixture): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    // F13 (PRO-263): criterion_evaluations/candidate_evaluations before
    // sourcing_run_results, and strategy_criteria before strategy_versions --
    // session_replication_role=replica already bypasses FK ordering, but this
    // keeps the intent readable.
    await owner.query(
      `delete from app.criterion_evaluations where candidate_evaluation_id in (
         select id from app.candidate_evaluations where role_id = $1::uuid
       )`,
      [input.roleId],
    );
    await owner.query(
      `delete from app.candidate_evaluations where role_id = $1::uuid`,
      [input.roleId],
    );
    await owner.query(
      `delete from app.sourcing_run_results where role_id = $1::uuid`,
      [input.roleId],
    );
    await owner.query(
      `delete from app.candidate_state_events where role_id = $1::uuid`,
      [input.roleId],
    );
    await owner.query(`delete from app.candidacies where role_id = $1::uuid`, [
      input.roleId,
    ]);
    await owner.query(
      `delete from app.person_profile_snapshots where person_id in (
         select id from app.people where current_headline is not null
           and (
             current_company_name = 'Ramp' or current_company_name = 'Notion'
             or current_company_name = 'Acme Corp'
           )
       )`,
    );
    await owner.query(
      `delete from app.person_identifiers where person_id in (
         select id from app.people where current_headline is not null
           and (
             current_company_name = 'Ramp' or current_company_name = 'Notion'
             or current_company_name = 'Acme Corp'
           )
       )`,
    );
    await owner.query(
      `delete from app.people where current_headline is not null
         and (current_company_name = 'Ramp' or current_company_name = 'Notion'
             or current_company_name = 'Acme Corp')`,
    );
    // The shared global Crust connection persist_sourcing_run_chunk creates
    // (or reuses) on demand: other integration checks -- provider-reconcile-
    // preflight and verify-enrichment-integration's own exclusivity proof --
    // require this row to be absent before they run, exactly as this check
    // never assumes it already exists.
    await owner.query(
      `delete from app.provider_connections
       where provider = 'crust' and scope_type = 'global' and scope_key = 'global'`,
    );
    // claim_sourcing_run's one real admit_crust_token_rate call debits the
    // same shared singleton those same two checks also require empty at
    // their own start, exactly as their own account-wide token-pace
    // exercises leave it when they finish.
    await owner.query("delete from app.crust_token_rate_gate where singleton");
    await owner.query(
      `delete from app.outbox_events where aggregate_id in (
         select id from app.sourcing_runs where role_id = $1::uuid
       )`,
      [input.roleId],
    );
    await owner.query(
      `delete from app.sourcing_judgement_batches where run_id in (
         select id from app.sourcing_runs where role_id = $1::uuid
       )`,
      [input.roleId],
    );
    await owner.query(
      `delete from app.job_runs where subject_id in (
         select id from app.sourcing_runs where role_id = $1::uuid
       )`,
      [input.roleId],
    );
    await owner.query(
      `delete from app.sourcing_runs where role_id = $1::uuid`,
      [input.roleId],
    );
    await owner.query(
      "delete from app.idempotency_records where scope = $1::text",
      [`sourcing_run:${input.roleId}`],
    );
    await owner.query(
      "delete from app.audit_events where member_id = $1::uuid",
      [input.memberId],
    );
    await owner.query(
      `delete from app.strategy_approvals where strategy_version_id in (
         select id from app.strategy_versions where strategy_id = $1::uuid
       )`,
      [input.strategyId],
    );
    await owner.query(
      `delete from app.strategy_criteria where strategy_version_id in (
         select id from app.strategy_versions where strategy_id = $1::uuid
       )`,
      [input.strategyId],
    );
    await owner.query(
      "delete from app.strategy_versions where strategy_id = $1::uuid",
      [input.strategyId],
    );
    await owner.query("delete from app.strategies where id = $1::uuid", [
      input.strategyId,
    ]);
    await owner.query(
      "delete from app.role_brain_versions where id = $1::uuid",
      [input.roleBrainVersionId],
    );
    await owner.query("delete from app.role_brains where id = $1::uuid", [
      input.roleBrainId,
    ]);
    await owner.query("delete from app.roles where id = $1::uuid", [
      input.roleId,
    ]);
    await owner.query("delete from app.companies where id = $1::uuid", [
      input.companyId,
    ]);
    await owner.query("delete from app.members where id = $1::uuid", [
      input.memberId,
    ]);
    await owner.query("reset role");
    await owner.query("delete from auth.users where id = $1::uuid", [
      input.authUserId,
    ]);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

export async function verifySourcingRunIntegration(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) {
    reportWorkflowRuntimeChildFailure("prepare");
    fail();
  }
  const input = fixture();
  const owner = new Client({
    application_name: "provena_sourcing_run_integration_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  let web: Database | undefined;
  let worker: Database | undefined;
  let connected = false;
  let inserted = false;
  let failed = false;
  let stage: WorkflowRuntimeChildStage = "topology";
  let step: string | undefined;
  const cleanupFailed = (caught?: unknown): void => {
    reportWorkflowRuntimeChildFailure("cleanup", caught);
    failed = true;
  };
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") fail();
    stage = "fixture";
    await owner.connect();
    connected = true;
    web = createDatabase(localWebDatabaseUrl, { runtime: "web" });
    worker = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
    await insertFixture(owner, input);
    inserted = true;
    stage = "exercise";
    step = "happy-path";
    await exercise(owner, web, worker, input);
    step = "judgement";
    await exerciseJudgement(owner, web, worker, input);
    step = "checklist";
    await exerciseChecklist(owner, web, worker, input);
    step = "checklist-judgement";
    await exerciseChecklistJudgement(owner, web, worker, input);
    step = "thread-serialization";
    await exerciseThreadSerialization(owner, web, input);
    step = "continuation";
    await exerciseContinuation(owner, web, worker, input);
    step = "checklist-rescore";
    await exerciseChecklistRescore(owner, web, worker, input);
    step = "company-facts";
    await exerciseCompanyFacts(owner, web, worker, input);
    step = "exa-scan";
    await exerciseExaScan(owner, web, worker, input);
  } catch (caught) {
    reportWorkflowRuntimeChildFailure(stage, caught, undefined, step);
    failed = true;
  } finally {
    if (worker !== undefined) await worker.close().catch(cleanupFailed);
    if (web !== undefined) await web.close().catch(cleanupFailed);
    if (connected && inserted) {
      await removeFixture(owner, input).catch(cleanupFailed);
    }
    if (connected) await owner.end().catch(cleanupFailed);
    if (!prepared.session.dispose()) cleanupFailed();
  }
  if (failed) fail();
}
