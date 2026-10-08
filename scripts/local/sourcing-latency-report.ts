import { pathToFileURL } from "node:url";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { localWebDatabaseUrl } from "./environment.js";
import { percentile } from "./statistics.js";

/**
 * F14 (PRO-264), extended by S7 (PRO-306). A free, provider-free, read-only
 * report of queue delay for the five sourcing jobs (`respond-sourcing-chat-v1`,
 * `execute-sourcing-run-v1`, `execute-sourcing-scan-v1`, `rescore-sourcing-run-v1`
 * and `evaluate-sourcing-run-v1`): how long a request sits as a pending outbox
 * row before `dispatch-outbox-v1` publishes it, how long Inngest takes to pick
 * the published event up as a job, and how long the job itself runs, as a
 * median and a 95th percentile. Jobs that belong to a strategy are also split by
 * its kind, checklist against legacy. It never reads message, filter, or
 * profile content -- only identifiers, timestamps, and the durations derived
 * from them -- because this script has no claim, lease, or Role-scoped
 * authorization of its own to read that content with.
 *
 * A second section times the two reads the Sourcing tab makes on every load
 * -- `private.load_sourcing_workspace` and the filtered results page, once for
 * Matches and once for Near-misses -- against the newest completed checklist
 * run on this stack, as the web role and an active Member would call them,
 * and reports their median and 95th percentile. It only reads.
 *
 * Run after `pnpm local:setup`, ideally right after driving a few sourcing
 * turns/runs through the app (a "fake-agent" idle lane, per the plan) so
 * there is something recent to measure. An empty result is reported plainly
 * rather than as an error: this script never seeds work of its own. The
 * browser suite's checklist specs (for example `sourcing-lineage.spec.ts`)
 * leave a settled checklist run behind, which is what the reads section finds.
 */

interface SourcingJob {
  readonly eventType: string;
  readonly jobType: string;
  readonly label: string;
}

const sourcingJobs: readonly SourcingJob[] = Object.freeze([
  Object.freeze({
    eventType: "provena/sourcing-chat.turn.requested.v1",
    jobType: "respond-sourcing-chat-v1",
    label: "chat turn",
  }),
  Object.freeze({
    eventType: "provena/sourcing-run.requested.v1",
    jobType: "execute-sourcing-run-v1",
    label: "run",
  }),
  Object.freeze({
    eventType: "provena/sourcing-scan.requested.v1",
    jobType: "execute-sourcing-scan-v1",
    label: "scan",
  }),
  Object.freeze({
    eventType: "provena/sourcing-run.rescore.requested.v1",
    jobType: "rescore-sourcing-run-v1",
    label: "rescore",
  }),
  Object.freeze({
    eventType: "provena/sourcing-run.evaluation.requested.v1",
    jobType: "evaluate-sourcing-run-v1",
    label: "evaluation",
  }),
] as const);

const dispatcherSlowMedianMs = 2_000;
const recentRowLimit = 50;

/** The kind of strategy version a job belongs to: the version a chat turn
 * saved, or the one a run was pinned to. Null when there is none (a turn that
 * asked a question and saved nothing). */
export type StrategyKind = "checklist" | "legacy";

export interface LatencyRow {
  readonly completedAt: string | null;
  readonly correlationId: string;
  readonly createdAt: string;
  readonly jobId: string;
  readonly publishedAt: string | null;
  readonly startedAt: string | null;
  readonly strategyKind?: StrategyKind | null;
}

interface LatencySample {
  readonly dispatchMs: number | null;
  readonly jobId: string;
  readonly pickupMs: number | null;
  readonly workMs: number | null;
}

export interface SourcingLatencySummary {
  readonly count: number;
  readonly label: string;
  readonly medianDispatchMs: number | null;
  readonly medianPickupMs: number | null;
  readonly medianWorkMs: number | null;
  readonly p95DispatchMs: number | null;
  readonly p95PickupMs: number | null;
  readonly p95WorkMs: number | null;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round(((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2)
    : (sorted[middle] ?? null);
}

function durationMs(from: string | null, to: string | null): number | null {
  if (from === null || to === null) return null;
  const delta = Date.parse(to) - Date.parse(from);
  return Number.isFinite(delta) && delta >= 0 ? delta : null;
}

function sampleOf(row: LatencyRow): LatencySample {
  return Object.freeze({
    dispatchMs: durationMs(row.createdAt, row.publishedAt),
    jobId: row.jobId,
    pickupMs: durationMs(row.publishedAt, row.startedAt),
    workMs: durationMs(row.startedAt, row.completedAt),
  });
}

export function summarize(
  label: string,
  rows: readonly LatencyRow[],
): SourcingLatencySummary {
  const samples = rows.map(sampleOf);
  const dispatch = samples
    .map((sample) => sample.dispatchMs)
    .filter((value): value is number => value !== null);
  const pickup = samples
    .map((sample) => sample.pickupMs)
    .filter((value): value is number => value !== null);
  const work = samples
    .map((sample) => sample.workMs)
    .filter((value): value is number => value !== null);
  return Object.freeze({
    count: rows.length,
    label,
    medianDispatchMs: median(dispatch),
    medianPickupMs: median(pickup),
    medianWorkMs: median(work),
    p95DispatchMs: percentile(dispatch, 0.95),
    p95PickupMs: percentile(pickup, 0.95),
    p95WorkMs: percentile(work, 0.95),
  });
}

/**
 * One summary for a job's rows, then one more for each strategy kind its rows
 * carry -- so a checklist scan's queue delay is never averaged into a legacy
 * run's. A job whose rows carry no kind at all (every row unsplit) yields only
 * the overall summary.
 */
export function summarizeByStrategyKind(
  label: string,
  rows: readonly LatencyRow[],
): readonly SourcingLatencySummary[] {
  const summaries = [summarize(label, rows)];
  for (const kind of ["checklist", "legacy"] as const) {
    const matching = rows.filter((row) => row.strategyKind === kind);
    if (matching.length > 0) {
      summaries.push(summarize(`${label} (${kind})`, matching));
    }
  }
  const unsplit = rows.filter(
    (row) => row.strategyKind === null || row.strategyKind === undefined,
  );
  if (unsplit.length > 0 && unsplit.length < rows.length) {
    summaries.push(summarize(`${label} (no strategy)`, unsplit));
  }
  return Object.freeze(summaries);
}

async function readRecentRows(
  client: Client,
  eventType: string,
  jobType: string,
): Promise<readonly LatencyRow[]> {
  const result = await client.query<{
    completed_at: string | null;
    correlation_id: string;
    created_at: string;
    job_id: string;
    published_at: string | null;
    started_at: string | null;
    strategy_kind: StrategyKind | null;
  }>(
    // A chat turn's strategy is the version it saved; every other job's is the
    // version its run was pinned to (`job_runs.subject_id` is the run).
    `select
       j.id as job_id,
       o.correlation_id::text as correlation_id,
       o.created_at as created_at,
       o.published_at as published_at,
       j.started_at as started_at,
       j.completed_at as completed_at,
       case
         when v.id is null then null
         when v.filters_json ->> 'kind' = 'checklist' then 'checklist'
         else 'legacy'
       end as strategy_kind
     from app.outbox_events o
     join app.job_runs j
       on j.correlation_id = o.correlation_id
      and j.job_type = $2
     left join app.sourcing_chat_turns t
       on t.job_run_id = j.id
     left join app.sourcing_runs r
       on j.subject_type = 'sourcing_run'
      and r.id = j.subject_id
     left join app.strategy_versions v
       on v.id = coalesce(t.result_version_id, r.strategy_version_id)
     where o.event_type = $1
     order by o.created_at desc
     limit $3`,
    [eventType, jobType, recentRowLimit],
  );
  return Object.freeze(
    result.rows.map((row) =>
      Object.freeze({
        completedAt: row.completed_at,
        correlationId: row.correlation_id,
        createdAt: row.created_at,
        jobId: row.job_id,
        publishedAt: row.published_at,
        startedAt: row.started_at,
        strategyKind: row.strategy_kind,
      }),
    ),
  );
}

export async function collectSourcingLatencySummaries(
  client: Client,
): Promise<readonly SourcingLatencySummary[]> {
  const summaries: SourcingLatencySummary[] = [];
  for (const job of sourcingJobs) {
    const rows = await readRecentRows(client, job.eventType, job.jobType);
    summaries.push(...summarizeByStrategyKind(job.label, rows));
  }
  return Object.freeze(summaries);
}

// ---------------------------------------------------------------------------
// The Sourcing tab's reads
// ---------------------------------------------------------------------------

/** How many times each read is timed. A handful is enough to see a p95 on an
 * idle local stack without pretending to be a load test. */
export const readSampleCount = 20;

export interface ReadTarget {
  readonly authUserId: string;
  readonly memberId: string;
  readonly roleId: string;
  readonly runId: string;
  /** PRO-326. The run's thread: both reads are thread-scoped. */
  readonly strategyId: string;
}

export interface ReadTimingSummary {
  readonly label: string;
  readonly maxMs: number | null;
  readonly p50Ms: number | null;
  readonly p95Ms: number | null;
  readonly samples: number;
}

/** Summarises repeated timings of one read: median, 95th percentile, worst. */
export function summarizeReadTimings(
  label: string,
  timingsMs: readonly number[],
): ReadTimingSummary {
  return Object.freeze({
    label,
    maxMs: timingsMs.length === 0 ? null : Math.max(...timingsMs),
    p50Ms: percentile(timingsMs, 0.5),
    p95Ms: percentile(timingsMs, 0.95),
    samples: timingsMs.length,
  });
}

/** The newest completed checklist run on this stack and an active Member to
 * read it as, or null when there is none to measure. */
export async function findChecklistReadTarget(
  owner: Client,
): Promise<ReadTarget | null> {
  const found = await owner.query<{
    auth_user_id: string;
    member_id: string;
    role_id: string;
    run_id: string;
    strategy_id: string;
  }>(
    `select r.id::text as run_id, r.role_id::text as role_id,
            r.strategy_id::text as strategy_id,
            m.id::text as member_id, m.auth_user_id::text as auth_user_id
     from app.sourcing_runs r
     join app.strategy_versions v on v.id = r.strategy_version_id
     cross join lateral (
       select member.id, member.auth_user_id
       from app.members member
       where member.status = 'active'
       order by member.added_at
       limit 1
     ) m
     where r.status = 'completed'
       and v.filters_json ->> 'kind' = 'checklist'
     order by r.created_at desc
     limit 1`,
  );
  const row = found.rows[0];
  return row === undefined
    ? null
    : Object.freeze({
        authUserId: row.auth_user_id,
        memberId: row.member_id,
        roleId: row.role_id,
        runId: row.run_id,
        strategyId: row.strategy_id,
      });
}

const readQueries = Object.freeze([
  Object.freeze({
    label: "load_sourcing_workspace",
    params: (target: ReadTarget) => [
      target.memberId,
      target.authUserId,
      target.roleId,
      target.strategyId,
    ],
    sql: `select * from private.load_sourcing_workspace(
            $1::uuid, $2::uuid, $3::uuid, $4::uuid)`,
  }),
  ...(["match", "near_miss"] as const).map((band) =>
    Object.freeze({
      label: `load_sourcing_run_results_filtered_page (${band})`,
      params: (target: ReadTarget) => [
        target.memberId,
        target.authUserId,
        target.roleId,
        target.runId,
        1,
        25,
        null,
        "all",
        "all",
        band,
        target.strategyId,
      ],
      sql: `select * from private.load_sourcing_run_results_filtered_page(
              $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::int, $6::int,
              $7::text, $8::text, $9::text, $10::text, $11::uuid)`,
    }),
  ),
] as const);

/** Times each read `samples` times as the web role, after one untimed warm-up
 * so a cold plan cache is not reported as latency. */
export async function timeSourcingReads(
  web: Client,
  target: ReadTarget,
  samples: number = readSampleCount,
  now: () => number = () => performance.now(),
): Promise<readonly ReadTimingSummary[]> {
  const summaries: ReadTimingSummary[] = [];
  for (const read of readQueries) {
    const parameters = read.params(target);
    await web.query(read.sql, parameters);
    const timings: number[] = [];
    for (let index = 0; index < samples; index += 1) {
      const startedAt = now();
      await web.query(read.sql, parameters);
      timings.push(Math.round((now() - startedAt) * 100) / 100);
    }
    summaries.push(summarizeReadTimings(read.label, timings));
  }
  return Object.freeze(summaries);
}

/** The rows a summary table prints: medians beside 95th percentiles. */
function latencyTable(summaries: readonly SourcingLatencySummary[]) {
  return summaries.map((summary) => ({
    count: summary.count,
    dispatchP50Ms: summary.medianDispatchMs ?? "n/a",
    dispatchP95Ms: summary.p95DispatchMs ?? "n/a",
    job: summary.label,
    pickupP50Ms: summary.medianPickupMs ?? "n/a",
    pickupP95Ms: summary.p95PickupMs ?? "n/a",
    workP50Ms: summary.medianWorkMs ?? "n/a",
    workP95Ms: summary.p95WorkMs ?? "n/a",
  }));
}

async function reportReads(owner: Client): Promise<void> {
  const target = await findChecklistReadTarget(owner);
  if (target === null) {
    console.log(
      "No completed checklist run with an active Member found on this stack, so " +
        "the Sourcing tab's reads were not timed. Run a checklist browser spec " +
        "(for example e2e/sourcing-lineage.spec.ts after pnpm local:setup), " +
        "which leaves a settled checklist run behind, then re-run this report.",
    );
    return;
  }
  const web = new Client({
    connectionString: localWebDatabaseUrl,
    connectionTimeoutMillis: 2_000,
    query_timeout: 10_000,
  });
  await web.connect();
  let timings: readonly ReadTimingSummary[];
  try {
    timings = await timeSourcingReads(web, target);
  } finally {
    await web.end();
  }
  console.log(
    `\nSourcing tab reads, ${readSampleCount} timed calls each as the web role (newest completed checklist run):`,
  );
  console.table(
    timings.map((timing) => ({
      maxMs: timing.maxMs ?? "n/a",
      p50Ms: timing.p50Ms ?? "n/a",
      p95Ms: timing.p95Ms ?? "n/a",
      read: timing.label,
      samples: timing.samples,
    })),
  );
}

export async function runSourcingLatencyReportCli(
  arguments_: readonly string[],
): Promise<number> {
  if (arguments_.length !== 0) {
    console.error("Usage: pnpm local:sourcing:latency");
    return 2;
  }
  const client = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 2_000,
    query_timeout: 5_000,
  });
  await client.connect();
  try {
    const summaries = await collectSourcingLatencySummaries(client);
    if (summaries.every((summary) => summary.count === 0)) {
      console.log(
        "No recent sourcing jobs found. Drive a chat turn, a run, or an " +
          "evaluated run through the app, then re-run this report.",
      );
    } else {
      console.table(latencyTable(summaries));
      const dispatchDelaySeen = summaries.some(
        (summary) =>
          summary.medianDispatchMs !== null &&
          summary.medianDispatchMs > dispatcherSlowMedianMs,
      );
      console.log(
        dispatchDelaySeen
          ? `At least one job type's median dispatcher delay exceeds ${dispatcherSlowMedianMs}ms on this idle lane. Per the plan's decision rule, this is evidence for a follow-up ticket proposing a dedicated chat dispatcher lane; nothing is changed by this report.`
          : `No job type's median dispatcher delay exceeds ${dispatcherSlowMedianMs}ms on this idle lane. Per the plan's decision rule, the shared dispatcher slot needs no dedicated lane on this evidence.`,
      );
    }
    await reportReads(client);
  } finally {
    await client.end();
  }
  return 0;
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runSourcingLatencyReportCli(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
