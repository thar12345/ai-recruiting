import assert from "node:assert/strict";
import test from "node:test";

import type { Client } from "pg";

import {
  findChecklistReadTarget,
  readSampleCount,
  summarize,
  summarizeByStrategyKind,
  summarizeReadTimings,
  timeSourcingReads,
  type LatencyRow,
  type ReadTarget,
} from "./sourcing-latency-report.js";

test("summarizes dispatch, pickup and work durations from timestamps only", () => {
  const summary = summarize("chat turn", [
    {
      completedAt: "2026-09-20T00:00:05.000Z",
      correlationId: "11111111-1111-1111-1111-111111111111",
      createdAt: "2026-09-20T00:00:00.000Z",
      jobId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      publishedAt: "2026-09-20T00:00:01.000Z",
      startedAt: "2026-09-20T00:00:02.000Z",
    },
    {
      completedAt: "2026-09-20T00:00:09.000Z",
      correlationId: "22222222-2222-2222-2222-222222222222",
      createdAt: "2026-09-20T00:00:00.000Z",
      jobId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      publishedAt: "2026-09-20T00:00:03.000Z",
      startedAt: "2026-09-20T00:00:04.000Z",
    },
  ]);
  assert.equal(summary.count, 2);
  assert.equal(summary.label, "chat turn");
  // dispatch: 1000ms, 3000ms -> median 2000ms
  assert.equal(summary.medianDispatchMs, 2_000);
  // pickup: 1000ms, 1000ms -> median 1000ms
  assert.equal(summary.medianPickupMs, 1_000);
  // work: 3000ms, 5000ms -> median 4000ms
  assert.equal(summary.medianWorkMs, 4_000);
});

test("excludes an unfinished job's null timestamps from the median rather than treating them as zero", () => {
  const summary = summarize("run", [
    {
      completedAt: null,
      correlationId: "33333333-3333-3333-3333-333333333333",
      createdAt: "2026-09-20T00:00:00.000Z",
      jobId: "cccccccc-cccc-cccc-cccc-cccccccccccc",
      publishedAt: "2026-09-20T00:00:01.000Z",
      startedAt: null,
    },
  ]);
  assert.equal(summary.count, 1);
  assert.equal(summary.medianDispatchMs, 1_000);
  assert.equal(summary.medianPickupMs, null);
  assert.equal(summary.medianWorkMs, null);
});

test("reports an empty summary for a job type with no recent rows", () => {
  const summary = summarize("evaluation", []);
  assert.equal(summary.count, 0);
  assert.equal(summary.medianDispatchMs, null);
  assert.equal(summary.medianPickupMs, null);
  assert.equal(summary.medianWorkMs, null);
});

function rowWithWork(
  workMs: number,
  strategyKind: LatencyRow["strategyKind"] | undefined,
): LatencyRow {
  return {
    completedAt: new Date(
      Date.parse("2026-09-20T00:00:02.000Z") + workMs,
    ).toISOString(),
    correlationId: "44444444-4444-4444-4444-444444444444",
    createdAt: "2026-09-20T00:00:00.000Z",
    jobId: "dddddddd-dddd-dddd-dddd-dddddddddddd",
    publishedAt: "2026-09-20T00:00:01.000Z",
    startedAt: "2026-09-20T00:00:02.000Z",
    ...(strategyKind === undefined ? {} : { strategyKind }),
  };
}

test("reports the 95th percentile beside the median, by nearest rank", () => {
  const rows = Array.from({ length: 20 }, (_, index) =>
    rowWithWork((index + 1) * 1_000, null),
  );
  const summary = summarize("scan", rows);
  assert.equal(summary.medianWorkMs, 10_500);
  // Nearest rank: the 19th of 20 ordered observations.
  assert.equal(summary.p95WorkMs, 19_000);
  assert.equal(summary.p95DispatchMs, 1_000);
  assert.equal(summary.p95PickupMs, 1_000);
});

test("a single observation is its own median and 95th percentile", () => {
  const summary = summarize("rescore", [rowWithWork(4_000, null)]);
  assert.equal(summary.medianWorkMs, 4_000);
  assert.equal(summary.p95WorkMs, 4_000);
});

test("splits a job's rows by strategy kind so a checklist scan is never averaged into a legacy run", () => {
  const summaries = summarizeByStrategyKind("chat turn", [
    rowWithWork(30_000, "checklist"),
    rowWithWork(50_000, "checklist"),
    rowWithWork(5_000, "legacy"),
    rowWithWork(3_000, null),
  ]);
  assert.deepEqual(
    summaries.map((summary) => [summary.label, summary.count]),
    [
      ["chat turn", 4],
      ["chat turn (checklist)", 2],
      ["chat turn (legacy)", 1],
      ["chat turn (no strategy)", 1],
    ],
  );
  assert.equal(summaries[1]?.medianWorkMs, 40_000);
  assert.equal(summaries[2]?.medianWorkMs, 5_000);
});

test("adds no split for a job whose rows carry no strategy kind at all", () => {
  const summaries = summarizeByStrategyKind("evaluation", [
    rowWithWork(1_000, null),
    rowWithWork(2_000, undefined),
  ]);
  assert.deepEqual(
    summaries.map((summary) => summary.label),
    ["evaluation"],
  );
  assert.deepEqual(
    summarizeByStrategyKind("scan", []).map((s) => s.count),
    [0],
  );
});

test("summarizes repeated read timings as median, 95th percentile and worst", () => {
  const timings = [4, 1, 3, 2, 5, 9, 8, 7, 6, 10];
  const summary = summarizeReadTimings("load_sourcing_workspace", timings);
  assert.equal(summary.samples, 10);
  assert.equal(summary.p50Ms, 5);
  assert.equal(summary.p95Ms, 10);
  assert.equal(summary.maxMs, 10);
  const empty = summarizeReadTimings("none", []);
  assert.equal(empty.p50Ms, null);
  assert.equal(empty.maxMs, null);
});

/** A `pg` client that answers `query` from a script and never connects. */
function fakeClient(
  answer: (sql: string, parameters: readonly unknown[]) => unknown,
): Client & {
  readonly calls: { parameters: readonly unknown[]; sql: string }[];
} {
  const calls: { parameters: readonly unknown[]; sql: string }[] = [];
  return {
    calls,
    query: async (sql: string, parameters: readonly unknown[] = []) => {
      calls.push({ parameters, sql });
      return answer(sql, parameters);
    },
  } as unknown as Client & { calls: typeof calls };
}

test("finds the newest completed checklist run and an active Member to read it as", async () => {
  const owner = fakeClient(() => ({
    rows: [
      {
        auth_user_id: "auth-1",
        member_id: "member-1",
        role_id: "role-1",
        run_id: "run-1",
        strategy_id: "strategy-1",
      },
    ],
  }));
  assert.deepEqual(await findChecklistReadTarget(owner), {
    authUserId: "auth-1",
    memberId: "member-1",
    roleId: "role-1",
    runId: "run-1",
    strategyId: "strategy-1",
  });
  const sql = owner.calls[0]!.sql;
  assert.match(sql, /status = 'completed'/u);
  assert.match(sql, /filters_json ->> 'kind' = 'checklist'/u);
  assert.match(sql, /member\.status = 'active'/u);
});

test("reads nothing to time when no completed checklist run exists", async () => {
  assert.equal(
    await findChecklistReadTarget(fakeClient(() => ({ rows: [] }))),
    null,
  );
});

test("times the workspace read and both results-page bands, warming each read once untimed", async () => {
  const target: ReadTarget = {
    authUserId: "auth-1",
    memberId: "member-1",
    roleId: "role-1",
    runId: "run-1",
    strategyId: "strategy-1",
  };
  const web = fakeClient(() => ({ rows: [] }));
  let clock = 0;
  const summaries = await timeSourcingReads(web, target, 3, () => {
    clock += 2;
    return clock;
  });
  assert.deepEqual(
    summaries.map((summary) => summary.label),
    [
      "load_sourcing_workspace",
      "load_sourcing_run_results_filtered_page (match)",
      "load_sourcing_run_results_filtered_page (near_miss)",
    ],
  );
  for (const summary of summaries) {
    assert.equal(summary.samples, 3);
    // Each timing spans one tick pair of the fake clock.
    assert.equal(summary.p50Ms, 2);
  }
  // One warm-up plus three timed calls per read.
  assert.equal(web.calls.length, 3 * 4);
  const workspace = web.calls[0]!;
  assert.match(workspace.sql, /private\.load_sourcing_workspace/u);
  assert.deepEqual(workspace.parameters, [
    "member-1",
    "auth-1",
    "role-1",
    "strategy-1",
  ]);
  const results = web.calls.filter((call) =>
    call.sql.includes("load_sourcing_run_results_filtered_page"),
  );
  assert.deepEqual(
    results.map((call) => call.parameters.at(-2)),
    [
      "match",
      "match",
      "match",
      "match",
      "near_miss",
      "near_miss",
      "near_miss",
      "near_miss",
    ],
  );
  // The thread overload: identity, run, page, size, three filters, band, thread.
  assert.deepEqual(results[0]!.parameters, [
    "member-1",
    "auth-1",
    "role-1",
    "run-1",
    1,
    25,
    null,
    "all",
    "all",
    "match",
    "strategy-1",
  ]);
});

test("times each read a fixed handful of times by default", () => {
  assert.equal(readSampleCount, 20);
});
