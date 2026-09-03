import { describe, expect, it } from "vitest";

import {
  context,
  createHarness,
  fixture,
  fixtureWith,
  installNetworkGuard,
  jsonResponse,
} from "./support.ts";

installNetworkGuard();

const JOB_ID = "675266e304a8e55b17f0228b";

describe("probe", () => {
  it("reports the plan code and the entitlements it proves, without a price", async () => {
    const observedAt = Date.UTC(2026, 8, 2, 12, 0, 0);
    const harness = createHarness(
      () => jsonResponse(fixture("plan-details.json")),
      {
        now: () => observedAt,
      },
    );

    const outcome = await harness.adapter.probe(context());

    expect(outcome).toEqual({
      outcome: "accepted",
      value: {
        capabilities: ["order", "read_mailboxes", "warmup"],
        observedAt: new Date(observedAt),
        planCode: "pid_hg_v1",
        reachable: true,
      },
    });
    expect(JSON.stringify(outcome)).not.toMatch(/price|dollar|97/u);
    expect(harness.requests[0]?.method).toBe("GET");
    expect(harness.requests[0]?.url.pathname).toBe(
      "/api/v2/workspace-billing/plan-details",
    );
    expect(harness.events).toEqual([
      expect.objectContaining({ method: "probe", outcome: "accepted" }),
    ]);
  });

  it("withholds the order capability when there is no Outreach subscription", async () => {
    const plan = fixture("plan-details.json") as {
      subscriptions: { outreach: Record<string, unknown> };
    };
    const harness = createHarness(() =>
      jsonResponse(
        fixtureWith("plan-details.json", {
          subscriptions: {
            ...plan.subscriptions,
            outreach: {
              ...plan.subscriptions.outreach,
              plan_name: null,
              product_id: null,
            },
          },
        }),
      ),
    );

    const outcome = await harness.adapter.probe(context());

    expect(outcome).toEqual({
      outcome: "accepted",
      value: expect.objectContaining({
        capabilities: ["read_mailboxes", "warmup"],
        planCode: null,
      }),
    });
  });
});

describe("readBackgroundJob", () => {
  it("maps a pending job", async () => {
    const harness = createHarness(() =>
      jsonResponse(fixture("background-job-pending-documented.json")),
    );

    const outcome = await harness.adapter.readBackgroundJob(
      { jobId: JOB_ID },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "accepted",
      value: { jobId: JOB_ID, progress: 0, status: "pending" },
    });
    expect(harness.requests[0]?.method).toBe("GET");
    expect(harness.requests[0]?.url.pathname).toBe(
      `/api/v2/background-jobs/${JOB_ID}`,
    );
  });

  it("maps a finished job", async () => {
    const harness = createHarness(() =>
      jsonResponse(fixture("background-job-success-documented.json")),
    );

    const outcome = await harness.adapter.readBackgroundJob(
      { jobId: JOB_ID },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "accepted",
      value: { jobId: JOB_ID, progress: 100, status: "succeeded" },
    });
  });

  it.each([
    ["in-progress", "in_progress"],
    ["failed", "failed"],
    ["draining", "draining"],
    ["paused", "paused"],
    ["cancelled", "cancelled"],
  ] as const)("maps status %s to %s", async (providerStatus, status) => {
    const harness = createHarness(() =>
      jsonResponse(
        fixtureWith("background-job-pending-documented.json", {
          progress: 42,
          status: providerStatus,
        }),
      ),
    );

    const outcome = await harness.adapter.readBackgroundJob(
      { jobId: JOB_ID },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "accepted",
      value: { jobId: JOB_ID, progress: 42, status },
    });
    expect(harness.events[0]?.unknownEnumCount).toBe(0);
  });

  it("folds an undocumented status to pending and counts it", async () => {
    const harness = createHarness(() =>
      jsonResponse(
        fixtureWith("background-job-pending-documented.json", {
          status: "rescheduled",
        }),
      ),
    );

    const outcome = await harness.adapter.readBackgroundJob(
      { jobId: JOB_ID },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "accepted",
      value: { jobId: JOB_ID, progress: 0, status: "pending" },
    });
    expect(harness.events[0]?.unknownEnumCount).toBe(1);
  });
});
