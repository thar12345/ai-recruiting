import { describe, expect, it, vi } from "vitest";

import {
  deadLetterAutonomousSourcingCycle,
  finalizeAutonomousSourcingCycleStep,
  loadAutonomousSourcingRole,
  requestAutonomousSourcingCycle,
  runAutonomousSourcingTargetStep,
  type AutonomousSourcingCyclePort,
  type AutonomousSourcingCycleWorkerPort,
  type AutonomousSourcingPendingLookup,
  type AutonomousSourcingTargetStepDependencies,
  type BeginAutonomousSourcingTargetLookupPortResult,
  type ClaimAutonomousSourcingCyclePortResult,
  type RequestAutonomousSourcingCycleCommand,
  type SourcingChatExaAdmissionResult,
  type SourcingCompanyLookupCompany,
  type SourcingCompanyLookupOutcome,
  type SourcingCompanyLookupPort,
} from "../src/index.ts";

type Doors = AutonomousSourcingTargetStepDependencies["doors"];

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const cycleId = id(1);
const claimToken = id(2);
const correlationId = id(3);

const company = (
  overrides: Partial<SourcingCompanyLookupCompany> = {},
): SourcingCompanyLookupCompany => ({
  description: null,
  foundedYear: null,
  fundingTotalUsd: null,
  headcount: null,
  headquarters: null,
  latestRound: null,
  name: "Stripe, Inc.",
  providerCompanyId: "exa-stripe",
  website: "https://stripe.com/about",
  ...overrides,
});

const accepted = (
  rows: readonly SourcingCompanyLookupCompany[],
  costMicroUsd: number | null = 6_500,
): SourcingCompanyLookupOutcome => ({
  dispatched: true,
  metadata: { costMicroUsd, requestId: null, retryAfterMs: null },
  outcome: "accepted",
  value: rows,
});

const failedOutcome = (
  errorCode: Extract<
    SourcingCompanyLookupOutcome,
    { outcome: "failed" }
  >["errorCode"],
  overrides: Partial<{
    dispatched: boolean;
    retryable: boolean;
    retryAfterMs: number | null;
    costMicroUsd: number | null;
  }> = {},
): SourcingCompanyLookupOutcome => ({
  dispatched: overrides.dispatched ?? true,
  errorCode,
  metadata: {
    costMicroUsd: overrides.costMicroUsd ?? null,
    requestId: null,
    retryAfterMs: overrides.retryAfterMs ?? null,
  },
  outcome: "failed",
  retryable: overrides.retryable ?? false,
});

const pending = (
  names: readonly string[],
): readonly AutonomousSourcingPendingLookup[] =>
  names.map((name, index) => ({
    queryText: name,
    targetCompanyId: id(100 + index),
  }));

type Setup = Readonly<{
  admissions?: readonly SourcingChatExaAdmissionResult[];
  begin?: (
    index: number,
  ) => BeginAutonomousSourcingTargetLookupPortResult | Error;
  claim?: ClaimAutonomousSourcingCyclePortResult;
  lookups?: readonly SourcingCompanyLookupOutcome[];
  record?: "recorded" | "invalid_request" | "not_found" | Error;
  release?: "released" | "stale" | "invalid_state";
  budgetMilliseconds?: number;
  clockStepMilliseconds?: number;
}>;

function setup(names: readonly string[], options: Setup = {}) {
  let lookupCalls = 0;
  const lookup = vi.fn<SourcingCompanyLookupPort["lookup"]>(async () => {
    const scripted = options.lookups?.[lookupCalls];
    lookupCalls += 1;
    return scripted ?? accepted([company()]);
  });
  let beginCalls = 0;
  let admitCalls = 0;
  let clock = Date.parse("2026-11-19T12:00:00.000Z");
  const doors = {
    beginAutonomousSourcingTargetLookup: vi.fn<
      Doors["beginAutonomousSourcingTargetLookup"]
    >(async () => {
      const result = options.begin?.(beginCalls) ?? {
        lookupId: id(200 + beginCalls),
        outcome: "admitted" as const,
      };
      beginCalls += 1;
      if (result instanceof Error) throw result;
      return result;
    }),
    claimAutonomousSourcingCycle: vi.fn<Doors["claimAutonomousSourcingCycle"]>(
      async (): Promise<ClaimAutonomousSourcingCyclePortResult> =>
        options.claim ?? {
          claimToken,
          companyId: id(5),
          cycleId,
          leaseExpiresAt: "2026-11-19T12:11:00.000Z",
          outcome: "claimed",
          pendingLookups: pending(names),
          roleId: id(4),
        },
    ),
    failAutonomousSourcingCycle: vi.fn<Doors["failAutonomousSourcingCycle"]>(
      async () => ({
        outcome: "failed" as const,
      }),
    ),
    recordAutonomousSourcingTargetLookup: vi.fn<
      Doors["recordAutonomousSourcingTargetLookup"]
    >(async () => {
      const result = options.record ?? "recorded";
      if (result instanceof Error) throw result;
      return { outcome: result };
    }),
    releaseAutonomousSourcingCycle: vi.fn<
      Doors["releaseAutonomousSourcingCycle"]
    >(async () => ({
      outcome: options.release ?? ("released" as const),
    })),
  } satisfies AutonomousSourcingTargetStepDependencies["doors"];
  const admission = {
    admitExaCompanyLookup: vi.fn(
      async (): Promise<SourcingChatExaAdmissionResult> => {
        const result = options.admissions?.[admitCalls] ?? {
          admissionId: id(300 + admitCalls),
          outcome: "admitted" as const,
        };
        admitCalls += 1;
        return result;
      },
    ),
    recordExaCompanyLookupCooldown: vi.fn(async () => undefined),
  };
  const sleep = vi.fn(async (milliseconds: number) => {
    clock += milliseconds;
  });
  const stage = {
    recordAutonomousSourcingStageFacts: vi.fn(async () => ({
      outcome: "recorded" as const,
    })),
  };
  const dependencies: AutonomousSourcingTargetStepDependencies = {
    admission,
    ...(options.budgetMilliseconds === undefined
      ? {}
      : { budgetMilliseconds: options.budgetMilliseconds }),
    doors,
    lookup: { lookup, provider: "exa" },
    stage,
    now: () => {
      const value = new Date(clock);
      clock += options.clockStepMilliseconds ?? 0;
      return value;
    },
    sleep,
  };
  return { admission, dependencies, doors, lookup, sleep, stage };
}

const run = (dependencies: AutonomousSourcingTargetStepDependencies) =>
  runAutonomousSourcingTargetStep(dependencies, { correlationId, cycleId });

describe("runAutonomousSourcingTargetStep", () => {
  it("sends exactly one lookup per company, records each and releases the claim", async () => {
    const { dependencies, doors, lookup } = setup(["Stripe", "Stripe again"]);
    const result = await run(dependencies);

    expect(lookup).toHaveBeenCalledTimes(2);
    expect(lookup).toHaveBeenCalledWith(
      { numResults: 5, query: "Stripe" },
      expect.objectContaining({ correlationId }),
    );
    expect(doors.beginAutonomousSourcingTargetLookup).toHaveBeenCalledTimes(2);
    expect(doors.recordAutonomousSourcingTargetLookup).toHaveBeenCalledTimes(2);
    expect(
      doors.releaseAutonomousSourcingCycle,
    ).toHaveBeenCalledExactlyOnceWith({ claimToken, cycleId });
    expect(result).toMatchObject({
      lookupsSent: 2,
      outcome: "targets_done",
      pending: 0,
      resolved: 2,
      stopReason: null,
      unresolved: 0,
    });
  });

  it("asks the begin door before the provider and the record door after it", async () => {
    const order: string[] = [];
    const { dependencies, doors, lookup } = setup(["Stripe"]);
    doors.beginAutonomousSourcingTargetLookup.mockImplementationOnce(
      async () => {
        order.push("begin");
        return { lookupId: id(200), outcome: "admitted" as const };
      },
    );
    lookup.mockImplementationOnce(async () => {
      order.push("lookup");
      return accepted([company()]);
    });
    doors.recordAutonomousSourcingTargetLookup.mockImplementationOnce(
      async () => {
        order.push("record");
        return { outcome: "recorded" as const };
      },
    );
    await run(dependencies);
    expect(order).toEqual(["begin", "lookup", "record"]);
  });

  it("records a company the item names with its provider id, name, domain and reported cost", async () => {
    const { dependencies, doors } = setup(["Stripe, payments"], {
      lookups: [
        accepted(
          [
            company({
              name: "Adyen",
              providerCompanyId: "exa-adyen",
              website: null,
            }),
            company(),
          ],
          6_500,
        ),
      ],
    });
    await run(dependencies);
    expect(doors.recordAutonomousSourcingTargetLookup).toHaveBeenCalledWith({
      costMicroUsd: 6_500,
      costReported: true,
      domain: "stripe.com",
      errorCode: null,
      lookupId: id(200),
      name: "Stripe, Inc.",
      outcome: "resolved",
      providerCompanyId: "exa-stripe",
    });
  });

  it("records no match when the provider returns only companies the item does not name", async () => {
    const { dependencies, doors } = setup(["Stripe"], {
      lookups: [
        accepted([
          company({
            name: "Adyen",
            providerCompanyId: "exa-adyen",
            website: null,
          }),
        ]),
      ],
    });
    const result = await run(dependencies);
    expect(doors.recordAutonomousSourcingTargetLookup).toHaveBeenCalledWith(
      expect.objectContaining({
        domain: null,
        name: null,
        outcome: "unresolved",
        providerCompanyId: null,
      }),
    );
    expect(result).toMatchObject({ resolved: 0, unresolved: 1 });
  });

  it("ignores rows with no usable provider id or name and an empty answer is no match", async () => {
    const { dependencies, doors } = setup(["Stripe", "Stripe"], {
      lookups: [
        accepted([
          company({ providerCompanyId: null }),
          company({ providerCompanyId: "x".repeat(65) }),
          company({ name: null }),
          company({ name: "Stripe\u0000" }),
        ]),
        accepted([]),
      ],
    });
    await run(dependencies);
    expect(
      doors.recordAutonomousSourcingTargetLookup.mock.calls.map(
        ([command]) => command.outcome,
      ),
    ).toEqual(["unresolved", "unresolved"]);
  });

  it("charges the standard price when the provider accepted and reported no cost", async () => {
    const { dependencies, doors } = setup(["Stripe"], {
      lookups: [accepted([company()], null)],
    });
    await run(dependencies);
    expect(doors.recordAutonomousSourcingTargetLookup).toHaveBeenCalledWith(
      expect.objectContaining({ costMicroUsd: 7_000, costReported: false }),
    );
  });

  it("records an ambiguous lookup with its code and the standard price", async () => {
    const { dependencies, doors } = setup(["Stripe"], {
      lookups: [
        {
          dispatched: true,
          errorCode: "provider_timeout",
          metadata: { costMicroUsd: null, requestId: null, retryAfterMs: null },
          outcome: "ambiguous",
        },
      ],
    });
    const result = await run(dependencies);
    expect(doors.recordAutonomousSourcingTargetLookup).toHaveBeenCalledWith(
      expect.objectContaining({
        costMicroUsd: 7_000,
        costReported: false,
        errorCode: "provider_timeout",
        outcome: "ambiguous",
      }),
    );
    expect(result).toMatchObject({ outcome: "targets_done", unresolved: 1 });
  });

  it("keeps a cost the provider reported for an ambiguous lookup", async () => {
    const { dependencies, doors } = setup(["Stripe"], {
      lookups: [
        {
          dispatched: true,
          errorCode: "provider_unavailable",
          metadata: {
            costMicroUsd: 3_000,
            requestId: null,
            retryAfterMs: null,
          },
          outcome: "ambiguous",
        },
      ],
    });
    await run(dependencies);
    expect(doors.recordAutonomousSourcingTargetLookup).toHaveBeenCalledWith(
      expect.objectContaining({ costMicroUsd: 3_000, costReported: true }),
    );
  });

  it("clamps a reported cost to the most the door accepts", async () => {
    const { dependencies, doors } = setup(["Stripe"], {
      lookups: [accepted([company()], 9_000_000_000)],
    });
    await run(dependencies);
    expect(doors.recordAutonomousSourcingTargetLookup).toHaveBeenCalledWith(
      expect.objectContaining({ costMicroUsd: 1_000_000_000 }),
    );
  });

  it("records a failed lookup that reached the provider as failed and goes on", async () => {
    const { dependencies, doors, lookup } = setup(["One", "Two"], {
      lookups: [
        failedOutcome("provider_response_malformed"),
        accepted([company({ name: "Two", providerCompanyId: "exa-two" })]),
      ],
    });
    const result = await run(dependencies);
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(
      doors.recordAutonomousSourcingTargetLookup.mock.calls[0]?.[0],
    ).toMatchObject({
      costMicroUsd: 0,
      errorCode: "provider_response_malformed",
      outcome: "failed",
    });
    expect(result).toMatchObject({
      resolved: 1,
      stopReason: null,
      unresolved: 1,
    });
  });

  it("records a lookup that never left as not sent", async () => {
    const { dependencies, doors } = setup(["One", "Two"], {
      lookups: [
        failedOutcome("provider_invalid_request", { dispatched: false }),
        accepted([company({ name: "Two" })]),
      ],
    });
    await run(dependencies);
    expect(
      doors.recordAutonomousSourcingTargetLookup.mock.calls[0]?.[0],
    ).toMatchObject({ outcome: "not_sent", costMicroUsd: 0 });
  });

  it("stops with provider_unavailable when the provider is not configured", async () => {
    const { dependencies, doors, lookup } = setup(["One", "Two"], {
      lookups: [
        failedOutcome("provider_not_configured", { dispatched: false }),
      ],
    });
    const result = await run(dependencies);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(
      doors.recordAutonomousSourcingTargetLookup.mock.calls[0]?.[0],
    ).toMatchObject({ outcome: "not_sent" });
    expect(result).toMatchObject({
      outcome: "targets_done",
      pending: 1,
      stopReason: "provider_unavailable",
    });
    expect(doors.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
  });

  it.each(["provider_unavailable", "provider_timeout"] as const)(
    "stops with provider_unavailable after a retryable %s",
    async (code) => {
      const { dependencies, doors, lookup } = setup(["One", "Two"], {
        lookups: [failedOutcome(code, { retryable: true })],
      });
      const result = await run(dependencies);
      expect(lookup).toHaveBeenCalledTimes(1);
      expect(
        doors.recordAutonomousSourcingTargetLookup.mock.calls[0]?.[0],
      ).toMatchObject({ errorCode: code, outcome: "not_sent" });
      expect(result).toMatchObject({ stopReason: "provider_unavailable" });
    },
  );

  it("records a cooldown, marks the lookup not sent and stops when the provider rate-limits", async () => {
    const { admission, dependencies, doors, lookup } = setup(["One", "Two"], {
      lookups: [
        failedOutcome("provider_rate_limited", {
          retryAfterMs: 7_000,
          retryable: true,
        }),
      ],
    });
    const result = await run(dependencies);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(
      admission.recordExaCompanyLookupCooldown,
    ).toHaveBeenCalledExactlyOnceWith({
      admissionId: id(300),
      retryAfterMs: 7_000,
    });
    expect(
      doors.recordAutonomousSourcingTargetLookup.mock.calls[0]?.[0],
    ).toMatchObject({
      errorCode: "provider_rate_limited",
      outcome: "not_sent",
    });
    expect(result).toMatchObject({
      outcome: "targets_done",
      pending: 1,
      stopReason: "provider_rate_limited",
    });
  });

  it("falls back to a short cooldown when the provider named none", async () => {
    const { admission, dependencies } = setup(["One"], {
      lookups: [failedOutcome("provider_rate_limited", { retryable: true })],
    });
    await run(dependencies);
    expect(admission.recordExaCompanyLookupCooldown).toHaveBeenCalledWith({
      admissionId: id(300),
      retryAfterMs: 5_000,
    });
  });

  it.each([
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_not_entitled",
  ] as const)(
    "fails the cycle without another lookup when the provider answers %s",
    async (code) => {
      const { dependencies, doors, lookup } = setup(["One", "Two"], {
        lookups: [failedOutcome(code)],
      });
      const result = await run(dependencies);
      expect(lookup).toHaveBeenCalledTimes(1);
      expect(
        doors.recordAutonomousSourcingTargetLookup.mock.calls[0]?.[0],
      ).toMatchObject({ errorCode: code, outcome: "not_sent" });
      expect(doors.failAutonomousSourcingCycle).toHaveBeenCalledExactlyOnceWith(
        {
          claimToken,
          cycleId,
          errorCode: code,
        },
      );
      expect(doors.releaseAutonomousSourcingCycle).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        failureCode: code,
        outcome: "cycle_failed",
        pending: 1,
      });
    },
  );

  it("does not let a refused or failed keep of a confirmed company's figures fail or skip the step", async () => {
    for (const failure of ["throws", "refuses"] as const) {
      const { dependencies, doors, lookup, stage } = setup(
        ["Stripe", "Quill"],
        {
          lookups: [
            accepted([company({ headcount: 900, providerCompanyId: "exa-s" })]),
            accepted([
              company({
                headcount: 40,
                name: "Quill",
                providerCompanyId: "exa-q",
                website: null,
              }),
            ]),
          ],
        },
      );
      if (failure === "throws") {
        stage.recordAutonomousSourcingStageFacts.mockRejectedValue(
          new Error("database unavailable"),
        );
      } else {
        stage.recordAutonomousSourcingStageFacts.mockResolvedValue({
          outcome: "not_found",
        } as never);
      }
      const result = await run(dependencies);
      // Both companies are still looked up and recorded, and the claim is released.
      expect(lookup).toHaveBeenCalledTimes(2);
      expect(doors.recordAutonomousSourcingTargetLookup).toHaveBeenCalledTimes(
        2,
      );
      expect(stage.recordAutonomousSourcingStageFacts).toHaveBeenCalledTimes(2);
      expect(doors.releaseAutonomousSourcingCycle).toHaveBeenCalledOnce();
      expect(result).toMatchObject({ outcome: "targets_done", resolved: 2 });
    }
  });

  it("refuses a protected-attribute query without calling the gate or the provider", async () => {
    const { admission, dependencies, doors, lookup } = setup([
      "Acme, ideally under 35 years old",
      "Stripe",
    ]);
    doors.beginAutonomousSourcingTargetLookup.mockImplementationOnce(
      async () => ({
        outcome: "skipped" as const,
      }),
    );
    const result = await run(dependencies);
    expect(doors.beginAutonomousSourcingTargetLookup).toHaveBeenNthCalledWith(
      1,
      {
        claimToken,
        cycleId,
        skipReason: "query_refused",
        targetCompanyId: id(100),
      },
    );
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(admission.admitExaCompanyLookup).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      lookupsSent: 1,
      resolved: 1,
      unresolved: 1,
    });
  });

  it.each([
    "not_enabled",
    "role_inactive",
    "cycle_cap_reached",
    "monthly_cap_reached",
  ] as const)(
    "stops dispatching with %s and leaves the rest waiting",
    async (stop) => {
      const { dependencies, doors, lookup } = setup(["One", "Two", "Three"], {
        begin: (index) =>
          index === 0
            ? { lookupId: id(200), outcome: "admitted" }
            : { outcome: stop },
      });
      const result = await run(dependencies);
      expect(lookup).toHaveBeenCalledTimes(1);
      expect(doors.beginAutonomousSourcingTargetLookup).toHaveBeenCalledTimes(
        2,
      );
      expect(result).toMatchObject({
        lookupsSent: 1,
        outcome: "targets_done",
        pending: 2,
        stopReason: stop,
      });
      expect(doors.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
    },
  );

  it("makes no provider call and ends the step when the claim is stale at begin", async () => {
    const { dependencies, doors, lookup } = setup(["One", "Two"], {
      begin: () => ({ outcome: "stale" }),
    });
    const result = await run(dependencies);
    expect(lookup).not.toHaveBeenCalled();
    expect(doors.recordAutonomousSourcingTargetLookup).not.toHaveBeenCalled();
    expect(doors.releaseAutonomousSourcingCycle).not.toHaveBeenCalled();
    expect(result).toMatchObject({ outcome: "stale" });
  });

  it("skips a company another claim already dispatched", async () => {
    const { dependencies, lookup } = setup(["One", "Two"], {
      begin: (index) =>
        index === 0
          ? { outcome: "already_dispatched" }
          : { lookupId: id(201), outcome: "admitted" },
    });
    const result = await run(dependencies);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ lookupsSent: 1, pending: 0 });
  });

  it("returns busy with the lease end without touching the provider", async () => {
    const { dependencies, doors, lookup } = setup(["One"], {
      claim: { outcome: "busy", retryAt: "2026-11-19T12:11:00.000Z" },
    });
    const result = await run(dependencies);
    expect(result).toMatchObject({
      outcome: "busy",
      retryAt: "2026-11-19T12:11:00.000Z",
    });
    expect(lookup).not.toHaveBeenCalled();
    expect(doors.beginAutonomousSourcingTargetLookup).not.toHaveBeenCalled();
  });

  it.each(["stale", "not_found"] as const)(
    "returns %s from the claim without work",
    async (outcome) => {
      const { dependencies, lookup } = setup(["One"], { claim: { outcome } });
      await expect(run(dependencies)).resolves.toMatchObject({ outcome });
      expect(lookup).not.toHaveBeenCalled();
    },
  );

  it("releases the claim and is done when the claim lists nothing to look up", async () => {
    const { dependencies, doors, lookup } = setup([]);
    const result = await run(dependencies);
    expect(lookup).not.toHaveBeenCalled();
    expect(doors.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ outcome: "targets_done", pending: 0 });
  });

  it("yields and releases when too little of the budget is left, leaving the rest", async () => {
    const { dependencies, doors, lookup } = setup(["One", "Two", "Three"], {
      budgetMilliseconds: 100_000,
      clockStepMilliseconds: 40_000,
    });
    const result = await run(dependencies);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(doors.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      lookupsSent: 1,
      outcome: "targets_yielded",
      pending: 2,
      stopReason: null,
    });
  });

  it("is done rather than yielding when the budget ends with nothing left", async () => {
    const { dependencies } = setup(["One"], {
      budgetMilliseconds: 100_000,
      clockStepMilliseconds: 80_000,
    });
    await expect(run(dependencies)).resolves.toMatchObject({
      lookupsSent: 0,
      outcome: "targets_yielded",
      pending: 1,
    });
  });

  it("propagates a record failure and leaves the claim held", async () => {
    const { dependencies, doors, lookup } = setup(["One", "Two"], {
      record: new Error("database unavailable"),
    });
    await expect(run(dependencies)).rejects.toThrow("database unavailable");
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(doors.releaseAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it.each(["invalid_request", "not_found"] as const)(
    "throws when the record door answers %s so a retry cannot look the company up again",
    async (answer) => {
      const { dependencies, lookup } = setup(["One", "Two"], {
        record: answer,
      });
      await expect(run(dependencies)).rejects.toThrow(
        "autonomous_sourcing_lookup_record_refused",
      );
      expect(lookup).toHaveBeenCalledTimes(1);
    },
  );

  it("ends the step stale when the release finds the claim gone", async () => {
    const { dependencies } = setup(["One"], { release: "stale" });
    await expect(run(dependencies)).resolves.toMatchObject({
      outcome: "stale",
    });
  });

  it("waits through a busy gate a bounded number of times, then yields with nothing sent", async () => {
    const waiting: SourcingChatExaAdmissionResult = {
      outcome: "waiting",
      retryAfterMs: 500,
    };
    const { admission, dependencies, doors, lookup, sleep } = setup(["One"], {
      admissions: [waiting, waiting, waiting, waiting, waiting, waiting],
    });
    const result = await run(dependencies);
    expect(admission.admitExaCompanyLookup).toHaveBeenCalledTimes(5);
    expect(sleep).toHaveBeenCalledTimes(4);
    expect(lookup).not.toHaveBeenCalled();
    expect(doors.beginAutonomousSourcingTargetLookup).not.toHaveBeenCalled();
    expect(result).toMatchObject({ outcome: "targets_yielded", pending: 1 });
  });

  it("does not wait for a gate that will not open within a short wait", async () => {
    const { admission, dependencies, sleep } = setup(["One"], {
      admissions: [{ outcome: "waiting", retryAfterMs: 60_000 }],
    });
    await run(dependencies);
    expect(admission.admitExaCompanyLookup).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("sends once the gate opens after a wait", async () => {
    const { dependencies, lookup, sleep } = setup(["Stripe"], {
      admissions: [
        { outcome: "waiting", retryAfterMs: 100 },
        { admissionId: id(301), outcome: "admitted" },
      ],
    });
    const result = await run(dependencies);
    expect(sleep).toHaveBeenCalledExactlyOnceWith(100);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ outcome: "targets_done", resolved: 1 });
  });

  it("stops with provider_unavailable when the gate itself is unavailable", async () => {
    const { dependencies, lookup } = setup(["One", "Two"], {
      admissions: [{ outcome: "unavailable" }],
    });
    const result = await run(dependencies);
    expect(lookup).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      outcome: "targets_done",
      pending: 2,
      stopReason: "provider_unavailable",
    });
  });

  it("carries only identifiers, counts and codes in its result", async () => {
    const { dependencies } = setup(["Secret Company Name"], {
      lookups: [accepted([company({ name: "Secret Company Name" })])],
    });
    const result = await run(dependencies);
    expect(JSON.stringify(result)).not.toContain("Secret Company Name");
    expect(JSON.stringify(result)).not.toContain(claimToken);
  });
});

describe("finalizeAutonomousSourcingCycleStep", () => {
  const counts = {
    pendingCount: 0,
    resolvedCount: 1,
    targetsCount: 3,
    unresolvedCount: 2,
  };

  function doors(
    claim: ClaimAutonomousSourcingCyclePortResult,
    finalize: Awaited<
      ReturnType<
        AutonomousSourcingCycleWorkerPort["finalizeAutonomousSourcingCycle"]
      >
    > = { ...counts, outcome: "completed" },
  ) {
    return {
      claimAutonomousSourcingCycle: vi.fn(async () => claim),
      finalizeAutonomousSourcingCycle: vi.fn(async () => finalize),
    };
  }
  const claimed: ClaimAutonomousSourcingCyclePortResult = {
    claimToken,
    companyId: id(5),
    cycleId,
    leaseExpiresAt: "2026-11-19T12:11:00.000Z",
    outcome: "claimed",
    pendingLookups: [],
    roleId: id(4),
  };

  it("claims and finalizes inside one step with the stop reason", async () => {
    const port = doors(claimed);
    await expect(
      finalizeAutonomousSourcingCycleStep(port, {
        cycleId,
        stopReason: "monthly_cap_reached",
      }),
    ).resolves.toEqual({ ...counts, outcome: "completed" });
    expect(
      port.finalizeAutonomousSourcingCycle,
    ).toHaveBeenCalledExactlyOnceWith({
      claimToken,
      cycleId,
      stopReason: "monthly_cap_reached",
    });
  });

  it("reports a replay", async () => {
    const port = doors(claimed, { ...counts, outcome: "replayed" });
    await expect(
      finalizeAutonomousSourcingCycleStep(port, { cycleId, stopReason: null }),
    ).resolves.toMatchObject({ outcome: "replayed" });
  });

  it("returns busy with the lease end and finalizes nothing", async () => {
    const port = doors({
      outcome: "busy",
      retryAt: "2026-11-19T12:11:00.000Z",
    });
    await expect(
      finalizeAutonomousSourcingCycleStep(port, { cycleId, stopReason: null }),
    ).resolves.toEqual({
      outcome: "busy",
      retryAt: "2026-11-19T12:11:00.000Z",
    });
    expect(port.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it.each(["stale", "not_found"] as const)(
    "returns %s from the claim without finalizing",
    async (outcome) => {
      const port = doors({ outcome });
      await expect(
        finalizeAutonomousSourcingCycleStep(port, {
          cycleId,
          stopReason: null,
        }),
      ).resolves.toEqual({ outcome });
      expect(port.finalizeAutonomousSourcingCycle).not.toHaveBeenCalled();
    },
  );

  it("returns stale when the finalize finds the claim gone", async () => {
    const port = doors(claimed, { outcome: "stale" });
    await expect(
      finalizeAutonomousSourcingCycleStep(port, { cycleId, stopReason: null }),
    ).resolves.toEqual({ outcome: "stale" });
  });

  it.each(["invalid_state", "invalid_request"] as const)(
    "throws when the door answers %s",
    async (outcome) => {
      const port = doors(claimed, { outcome });
      await expect(
        finalizeAutonomousSourcingCycleStep(port, {
          cycleId,
          stopReason: null,
        }),
      ).rejects.toThrow("autonomous_sourcing_cycle_finalize_refused");
    },
  );
});

describe("deadLetterAutonomousSourcingCycle", () => {
  const envelope = {
    candidacyId: null,
    causationId: null,
    companyId: id(5),
    correlationId,
    outboxEventId: id(6),
    recordId: cycleId,
    roleId: id(4),
    schemaVersion: 1,
  };

  it("dead-letters the cycle the original event named", async () => {
    const deadLetter = vi.fn(async () => ({
      outcome: "dead_lettered" as const,
    }));
    await expect(
      deadLetterAutonomousSourcingCycle(
        { deadLetterAutonomousSourcingCycle: deadLetter },
        envelope,
      ),
    ).resolves.toEqual({ outcome: "dead_lettered" });
    expect(deadLetter).toHaveBeenCalledExactlyOnceWith(cycleId);
  });

  it("is not found, and touches no cycle, when the envelope no longer parses", async () => {
    const deadLetter = vi.fn();
    await expect(
      deadLetterAutonomousSourcingCycle(
        { deadLetterAutonomousSourcingCycle: deadLetter },
        { ...envelope, recordId: "not-a-uuid" },
      ),
    ).resolves.toEqual({ outcome: "not_found" });
    expect(deadLetter).not.toHaveBeenCalled();
  });

  it("passes a busy lease back so the caller can wait through it", async () => {
    const busy = {
      outcome: "busy" as const,
      retryAt: "2026-11-19T12:11:00.000Z",
    };
    await expect(
      deadLetterAutonomousSourcingCycle(
        { deadLetterAutonomousSourcingCycle: vi.fn(async () => busy) },
        envelope,
      ),
    ).resolves.toEqual(busy);
  });
});

describe("autonomous sourcing cycle commands", () => {
  const actor = {
    actorAuthUserId: id(11),
    actorMemberId: id(12),
  };

  it("reads the Role through the port with the actor and returns it unchanged", async () => {
    const loaded = { outcome: "role_not_found" as const };
    const port: Pick<
      AutonomousSourcingCyclePort,
      "loadAutonomousSourcingRole"
    > = {
      loadAutonomousSourcingRole: vi.fn(async () => loaded),
    };
    await expect(loadAutonomousSourcingRole(port, actor, id(4))).resolves.toBe(
      loaded,
    );
    expect(port.loadAutonomousSourcingRole).toHaveBeenCalledExactlyOnceWith(
      actor,
      id(4),
    );
  });

  it("passes a cycle request through the port and returns its answer unchanged", async () => {
    const command: RequestAutonomousSourcingCycleCommand = {
      ...actor,
      correlationId,
      idempotencyKey: id(13),
      roleId: id(4),
    };
    const answer = {
      cycleId,
      cycleNumber: 1,
      decisionBatchMin: 10,
      decisionsSinceCycle: 12,
      outboxEventId: id(6),
      outcome: "requested" as const,
      wasReplayed: false,
    };
    const port: Pick<
      AutonomousSourcingCyclePort,
      "requestAutonomousSourcingCycle"
    > = {
      requestAutonomousSourcingCycle: vi.fn(async () => answer),
    };
    await expect(requestAutonomousSourcingCycle(port, command)).resolves.toBe(
      answer,
    );
    expect(port.requestAutonomousSourcingCycle).toHaveBeenCalledExactlyOnceWith(
      command,
    );
  });
});
