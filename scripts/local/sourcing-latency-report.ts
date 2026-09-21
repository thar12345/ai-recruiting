import { pathToFileURL } from "node:url";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

/**
 * F14 (PRO-264). A free, provider-free, read-only report of queue delay for
 * the three sourcing jobs (`respond-sourcing-chat-v1`, `execute-sourcing-run-v1`,
 * `evaluate-sourcing-run-v1`): how long a request sits as a pending outbox row
 * before `dispatch-outbox-v1` publishes it, how long Inngest takes to pick the
 * published event up as a job, and how long the job itself runs. It never
 * reads message, filter, or profile content -- only identifiers, timestamps,
 * and the durations derived from them -- because this script has no claim,
 * lease, or Role-scoped authorization of its own to read that content with.
 *
 * Run after `pnpm local:setup`, ideally right after driving a few sourcing
 * turns/runs through the app (a "fake-agent" idle lane, per the plan) so
 * there is something recent to measure. An empty result is reported plainly
 * rather than as an error: this script never seeds work of its own.
 */

const sourcingJobs = Object.freeze([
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
    eventType: "provena/sourcing-run.evaluation.requested.v1",
    jobType: "evaluate-sourcing-run-v1",
    label: "evaluation",
  }),
] as const);

const dispatcherSlowMedianMs = 2_000;
const recentRowLimit = 50;

interface LatencyRow {
  readonly completedAt: string | null;
  readonly correlationId: string;
  readonly createdAt: string;
  readonly jobId: string;
  readonly publishedAt: string | null;
  readonly startedAt: string | null;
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
  });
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
  }>(
    `select
       j.id as job_id,
       o.correlation_id::text as correlation_id,
       o.created_at as created_at,
       o.published_at as published_at,
       j.started_at as started_at,
       j.completed_at as completed_at
     from app.outbox_events o
     join app.job_runs j
       on j.correlation_id = o.correlation_id
      and j.job_type = $2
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
    summaries.push(summarize(job.label, rows));
  }
  return Object.freeze(summaries);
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
  let summaries: readonly SourcingLatencySummary[];
  try {
    summaries = await collectSourcingLatencySummaries(client);
  } finally {
    await client.end();
  }
  if (summaries.every((summary) => summary.count === 0)) {
    console.log(
      "No recent sourcing jobs found. Drive a chat turn, a run, or an " +
        "evaluated run through the app, then re-run this report.",
    );
    return 0;
  }
  console.table(
    summaries.map((summary) => ({
      count: summary.count,
      dispatchMedianMs: summary.medianDispatchMs ?? "n/a",
      job: summary.label,
      pickupMedianMs: summary.medianPickupMs ?? "n/a",
      workMedianMs: summary.medianWorkMs ?? "n/a",
    })),
  );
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
