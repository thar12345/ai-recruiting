import { randomUUID } from "node:crypto";

import {
  requestSourcingRun,
  type RequestedSourcingRun,
} from "@provena/application";
import { createDatabase, type Database } from "@provena/database";
import {
  FakeSourcingRunSearch,
  RecordingEventPublisher,
  sourcingRunFakeAcceptedProfiles,
} from "@provena/testkit";
import { unavailableSourcingRunSearch } from "@provena/application";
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

async function requestAndDispatch(
  web: Database,
  worker: Database,
  input: RunFixture,
): Promise<Readonly<{ envelope: unknown; run: RequestedSourcingRun }>> {
  const requested = await requestSourcingRun(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    batchSize: 300,
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    providerQuery: { filters: {}, sorts: [] },
    roleId: input.roleId,
    versionId: input.strategyVersionId,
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

async function removeFixture(owner: Client, input: RunFixture): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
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
           )
       )`,
    );
    await owner.query(
      `delete from app.person_identifiers where person_id in (
         select id from app.people where current_headline is not null
           and (
             current_company_name = 'Ramp' or current_company_name = 'Notion'
           )
       )`,
    );
    await owner.query(
      `delete from app.people where current_headline is not null
         and (current_company_name = 'Ramp' or current_company_name = 'Notion')`,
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
      "delete from app.strategy_approvals where strategy_version_id = $1::uuid",
      [input.strategyVersionId],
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
    await exercise(owner, web, worker, input);
  } catch (caught) {
    reportWorkflowRuntimeChildFailure(stage, caught);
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
