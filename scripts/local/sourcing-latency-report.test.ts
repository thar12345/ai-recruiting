import assert from "node:assert/strict";
import test from "node:test";

import { summarize } from "./sourcing-latency-report.js";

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
