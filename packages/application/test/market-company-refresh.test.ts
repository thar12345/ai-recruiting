import { describe, expect, it, vi } from "vitest";

import {
  deadLetterMarketCompanyRefresh,
  enqueueMarketDataRefresh,
  marketCompanyRefreshResultCodeOf,
  marketDataRefreshMaximumBatchSize,
  runMarketCompanyRefreshStep,
  type BeginMarketCompanyRefreshPortResult,
  type ClaimMarketCompanyRefreshPortResult,
  type EnqueueMarketDataRefreshPortResult,
  type MarketCompanyRefreshStepDependencies,
  type MarketCompanySnapshotRecord,
  type MarketDataRefreshPort,
  type SourcingChatExaAdmissionResult,
  type SourcingCompanyLookupCompany,
  type SourcingCompanyLookupOutcome,
  type SourcingCompanyLookupPort,
} from "../src/index.ts";

type Doors = MarketCompanyRefreshStepDependencies["doors"];

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const jobRunId = id(1);
const claimToken = id(2);
const correlationId = id(3);
const snapshotId = id(4);
const companyId = id(5);

// Text that must never reach a step result.
const canaryName = "Canary Payments Quartz";
const canaryDomain = "canaryquartz.example";
const canaryExaId = "exa-canary-quartz";

const entity = (
  overrides: Partial<SourcingCompanyLookupCompany> = {},
): SourcingCompanyLookupCompany => ({
  description: null,
  foundedYear: null,
  fundingTotalUsd: null,
  headcount: null,
  headquarters: null,
  latestRound: null,
  name: canaryName,
  providerCompanyId: canaryExaId,
  website: `https://${canaryDomain}/about`,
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

const claimed = (
  overrides: Partial<
    Extract<ClaimMarketCompanyRefreshPortResult, { outcome: "claimed" }>
  > = {},
): ClaimMarketCompanyRefreshPortResult => ({
  claimToken,
  exaCompanyId: canaryExaId,
  leaseExpiresAt: "2026-11-23T12:11:00.000Z",
  marketCompanyId: companyId,
  outcome: "claimed",
  queryText: `${canaryName} ${canaryDomain}`,
  refreshBucket: "2026-11-23",
  ...overrides,
});

type Setup = Readonly<{
  admissions?: readonly SourcingChatExaAdmissionResult[];
  available?: boolean;
  begin?: BeginMarketCompanyRefreshPortResult | Error;
  claim?: ClaimMarketCompanyRefreshPortResult;
  complete?: Awaited<
    ReturnType<Doors["completeMarketCompanyRefresh"]>
  >["outcome"];
  fail?: Awaited<ReturnType<Doors["failMarketCompanyRefresh"]>>["outcome"];
  lookups?: readonly SourcingCompanyLookupOutcome[];
}>;

function setup(options: Setup = {}) {
  let lookupCalls = 0;
  const lookup = vi.fn<SourcingCompanyLookupPort["lookup"]>(async () => {
    const scripted = options.lookups?.[lookupCalls];
    lookupCalls += 1;
    return scripted ?? accepted([entity()]);
  });
  let admitCalls = 0;
  let clock = Date.parse("2026-11-23T12:00:00.000Z");
  const doors = {
    beginMarketCompanyRefresh: vi.fn<Doors["beginMarketCompanyRefresh"]>(
      async () => {
        const result = options.begin ?? {
          outcome: "admitted" as const,
          snapshotId,
        };
        if (result instanceof Error) throw result;
        return result;
      },
    ),
    claimMarketCompanyRefresh: vi.fn<Doors["claimMarketCompanyRefresh"]>(
      async () => options.claim ?? claimed(),
    ),
    completeMarketCompanyRefresh: vi.fn<Doors["completeMarketCompanyRefresh"]>(
      async (command) => ({
        outcome:
          options.complete ?? (command.release ? "released" : "recorded"),
      }),
    ),
    deadLetterMarketCompanyRefresh: vi.fn<
      Doors["deadLetterMarketCompanyRefresh"]
    >(async () => ({ outcome: "dead_lettered" as const })),
    failMarketCompanyRefresh: vi.fn<Doors["failMarketCompanyRefresh"]>(
      async (command) => ({
        outcome: options.fail ?? (command.release ? "released" : "ended"),
      }),
    ),
  } satisfies Doors;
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
  const dependencies: MarketCompanyRefreshStepDependencies = {
    admission,
    available: options.available ?? true,
    doors,
    lookup: { lookup, provider: "exa" },
    now: () => new Date(clock),
    sleep,
  };
  return { admission, dependencies, doors, lookup, sleep };
}

const runStep = (
  dependencies: MarketCompanyRefreshStepDependencies,
  finalRound = false,
) =>
  runMarketCompanyRefreshStep(dependencies, {
    correlationId,
    finalRound,
    jobRunId,
  });

const completedRecord = (
  doors: ReturnType<typeof setup>["doors"],
): MarketCompanySnapshotRecord =>
  doors.completeMarketCompanyRefresh.mock.calls[0]![0].record;

describe("enqueueMarketDataRefresh", () => {
  const queued: EnqueueMarketDataRefreshPortResult = {
    capDeferredCount: 2,
    dormantedCount: 1,
    hasMore: false,
    outcome: "queued",
    queuedCount: 3,
    revivedCount: 1,
    runDate: "2026-11-23",
    trackingOutcome: "settled",
  };

  it("passes a valid command through the port and returns its answer unchanged", async () => {
    const port: MarketDataRefreshPort = {
      enqueueMarketDataRefresh: vi.fn(async () => queued),
    };
    expect(
      await enqueueMarketDataRefresh(port, { batchSize: 250, correlationId }),
    ).toBe(queued);
    expect(port.enqueueMarketDataRefresh).toHaveBeenCalledWith({
      batchSize: 250,
      correlationId,
    });
  });

  it("fixes the largest batch at 250", () => {
    expect(marketDataRefreshMaximumBatchSize).toBe(250);
  });

  it("refuses what the door would refuse and calls nothing", async () => {
    const port: MarketDataRefreshPort = {
      enqueueMarketDataRefresh: vi.fn(async () => queued),
    };
    for (const batchSize of [0, 251, -1, 1.5, Number.NaN]) {
      expect(
        await enqueueMarketDataRefresh(port, { batchSize, correlationId }),
      ).toEqual({ outcome: "invalid_request" });
    }
    expect(
      await enqueueMarketDataRefresh(port, {
        batchSize: 10,
        correlationId: "",
      }),
    ).toEqual({ outcome: "invalid_request" });
    expect(port.enqueueMarketDataRefresh).not.toHaveBeenCalled();
  });
});

describe("runMarketCompanyRefreshStep", () => {
  it("asks the gate, then begin, then Exa once, and records an observed company", async () => {
    const { admission, dependencies, doors, lookup } = setup({
      lookups: [
        accepted(
          [
            entity({
              fundingTotalUsd: 5_000_000,
              headcount: 120,
              latestRound: {
                amountUsd: 5_000_000,
                date: "2026-06-01",
                name: "Series A",
              },
            }),
          ],
          6_500,
        ),
      ],
    });
    const result = await runStep(dependencies);
    expect(admission.admitExaCompanyLookup).toHaveBeenCalledTimes(1);
    expect(doors.beginMarketCompanyRefresh).toHaveBeenCalledWith({
      claimToken,
      jobRunId,
    });
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup.mock.calls[0]![0]).toEqual({
      numResults: 10,
      query: `${canaryName} ${canaryDomain}`,
    });
    expect(lookup.mock.calls[0]![1].correlationId).toBe(correlationId);
    expect(doors.completeMarketCompanyRefresh).toHaveBeenCalledTimes(1);
    expect(doors.completeMarketCompanyRefresh.mock.calls[0]![0]).toEqual({
      claimToken,
      jobRunId,
      record: {
        costMicroUsd: 6_500,
        costReported: true,
        errorCode: null,
        fundingTotalUsd: 5_000_000,
        headcount: 120,
        lastRoundOn: "2026-06-01",
        lastRoundToken: "series_a",
        matched: true,
        status: "observed",
      },
      release: false,
      snapshotId,
    });
    expect(result).toEqual({
      lookupSent: true,
      marketCompanyId: companyId,
      outcome: "settled",
      resultCode: "observed",
      retryAfterMs: null,
      retryAt: null,
    });
  });

  it("takes the company only by its exact Exa id: a similar name with another id is a miss", async () => {
    const { dependencies, doors } = setup({
      lookups: [
        accepted([
          entity({ headcount: 900, providerCompanyId: "exa-other-quartz" }),
          entity({ headcount: 800, providerCompanyId: `${canaryExaId}-two` }),
        ]),
      ],
    });
    const result = await runStep(dependencies);
    expect(completedRecord(doors)).toEqual({
      costMicroUsd: 6_500,
      costReported: true,
      errorCode: null,
      fundingTotalUsd: null,
      headcount: null,
      lastRoundOn: null,
      lastRoundToken: null,
      matched: false,
      status: "observed",
    });
    expect(result).toMatchObject({ resultCode: "not_matched" });
  });

  it("is a miss when Exa answers with no company at all", async () => {
    const { dependencies, doors } = setup({ lookups: [accepted([])] });
    expect(await runStep(dependencies)).toMatchObject({
      resultCode: "not_matched",
    });
    expect(completedRecord(doors)).toMatchObject({
      matched: false,
      status: "observed",
    });
  });

  it("stores a headcount of 0 as no figure, and a round that is no token as none", async () => {
    const { dependencies, doors } = setup({
      lookups: [
        accepted([
          entity({
            headcount: 0,
            latestRound: { amountUsd: null, date: "not a day", name: "???" },
          }),
        ]),
      ],
    });
    expect(await runStep(dependencies)).toMatchObject({
      resultCode: "observed",
    });
    expect(completedRecord(doors)).toMatchObject({
      headcount: null,
      lastRoundOn: null,
      lastRoundToken: null,
      matched: true,
    });
  });

  it("charges the 7,000 reserve unreported when Exa reported no cost", async () => {
    const { dependencies, doors } = setup({
      lookups: [accepted([entity({ headcount: 12 })], null)],
    });
    await runStep(dependencies);
    expect(completedRecord(doors)).toMatchObject({
      costMicroUsd: 7_000,
      costReported: false,
    });
  });

  it("records an ambiguous answer as uncertain at the reserve and ends the job uncertain", async () => {
    const { dependencies, doors } = setup({
      lookups: [
        {
          dispatched: true,
          errorCode: "provider_timeout",
          metadata: { costMicroUsd: null, requestId: null, retryAfterMs: null },
          outcome: "ambiguous",
        },
      ],
    });
    const result = await runStep(dependencies);
    expect(completedRecord(doors)).toEqual({
      costMicroUsd: 7_000,
      costReported: false,
      errorCode: "provider_timeout",
      fundingTotalUsd: null,
      headcount: null,
      lastRoundOn: null,
      lastRoundToken: null,
      matched: null,
      status: "uncertain",
    });
    expect(result).toMatchObject({
      resultCode: "uncertain",
      outcome: "settled",
    });
  });

  it("records the shared cooldown once, hands the job back and sends nothing again on a 429", async () => {
    const { admission, dependencies, doors, lookup } = setup({
      lookups: [
        failedOutcome("provider_rate_limited", {
          dispatched: false,
          retryAfterMs: 20_000,
          retryable: true,
        }),
      ],
    });
    const result = await runStep(dependencies);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(admission.recordExaCompanyLookupCooldown).toHaveBeenCalledTimes(1);
    expect(admission.recordExaCompanyLookupCooldown).toHaveBeenCalledWith({
      admissionId: id(300),
      retryAfterMs: 20_000,
    });
    expect(doors.completeMarketCompanyRefresh.mock.calls[0]![0]).toMatchObject({
      record: {
        costMicroUsd: 0,
        costReported: false,
        errorCode: "provider_rate_limited",
        status: "not_sent",
      },
      release: true,
    });
    expect(result).toEqual({
      lookupSent: true,
      marketCompanyId: companyId,
      outcome: "released",
      resultCode: null,
      retryAfterMs: 20_000,
      retryAt: null,
    });
  });

  it("bounds the wait of a 429 from 5 seconds to 15 minutes and the cooldown at an hour", async () => {
    const short = setup({
      lookups: [
        failedOutcome("provider_rate_limited", {
          dispatched: false,
          retryAfterMs: 100,
          retryable: true,
        }),
      ],
    });
    expect(await runStep(short.dependencies)).toMatchObject({
      retryAfterMs: 5_000,
    });
    const long = setup({
      lookups: [
        failedOutcome("provider_rate_limited", {
          dispatched: false,
          retryAfterMs: 90_000_000,
          retryable: true,
        }),
      ],
    });
    expect(await runStep(long.dependencies)).toMatchObject({
      retryAfterMs: 900_000,
    });
    expect(long.admission.recordExaCompanyLookupCooldown).toHaveBeenCalledWith({
      admissionId: id(300),
      retryAfterMs: 3_600_000,
    });
    const none = setup({
      lookups: [
        failedOutcome("provider_rate_limited", {
          dispatched: false,
          retryable: true,
        }),
      ],
    });
    expect(await runStep(none.dependencies)).toMatchObject({
      retryAfterMs: 5_000,
    });
  });

  it("ends the job as rate limited on the final round instead of handing it back", async () => {
    const { dependencies, doors } = setup({
      complete: "recorded",
      lookups: [
        failedOutcome("provider_rate_limited", {
          dispatched: false,
          retryAfterMs: 20_000,
          retryable: true,
        }),
      ],
    });
    const result = await runStep(dependencies, true);
    expect(doors.completeMarketCompanyRefresh.mock.calls[0]![0]).toMatchObject({
      record: { errorCode: "provider_rate_limited", status: "not_sent" },
      release: false,
    });
    expect(result).toMatchObject({
      outcome: "settled",
      resultCode: "provider_rate_limited",
    });
  });

  it("hands the job back after a retryable failure, and ends it unavailable on the final round", async () => {
    const retryable = failedOutcome("provider_unavailable", {
      retryable: true,
    });
    const first = setup({ lookups: [retryable] });
    expect(await runStep(first.dependencies)).toMatchObject({
      outcome: "released",
      resultCode: null,
    });
    expect(
      first.admission.recordExaCompanyLookupCooldown,
    ).not.toHaveBeenCalled();
    const last = setup({ complete: "recorded", lookups: [retryable] });
    expect(await runStep(last.dependencies, true)).toMatchObject({
      outcome: "settled",
      resultCode: "provider_unavailable",
    });
    expect(completedRecord(last.doors)).toMatchObject({
      costMicroUsd: 0,
      status: "not_sent",
    });
  });

  it("ends the job without a release when Exa refuses the account or the key is missing", async () => {
    for (const code of [
      "provider_authentication_failed",
      "provider_credits_exhausted",
      "provider_not_entitled",
      "provider_not_configured",
    ] as const) {
      const { dependencies, doors } = setup({
        complete: "recorded",
        lookups: [failedOutcome(code, { dispatched: false })],
      });
      expect(await runStep(dependencies)).toMatchObject({
        outcome: "settled",
        resultCode: code,
      });
      expect(
        doors.completeMarketCompanyRefresh.mock.calls[0]![0],
      ).toMatchObject({
        record: { costMicroUsd: 0, errorCode: code, status: "not_sent" },
        release: false,
      });
    }
  });

  it("records a dispatched error with the reported cost, or none, as failed", async () => {
    const unreported = setup({
      lookups: [failedOutcome("provider_response_malformed")],
    });
    expect(await runStep(unreported.dependencies)).toMatchObject({
      resultCode: "provider_failed",
    });
    expect(completedRecord(unreported.doors)).toMatchObject({
      costMicroUsd: 0,
      costReported: false,
      errorCode: "provider_response_malformed",
      status: "failed",
    });
    const reported = setup({
      lookups: [
        failedOutcome("provider_response_oversized", { costMicroUsd: 3_000 }),
      ],
    });
    await runStep(reported.dependencies);
    expect(completedRecord(reported.doors)).toMatchObject({
      costMicroUsd: 3_000,
      costReported: true,
      status: "failed",
    });
  });

  it("fails closed without a gate or key: nothing is read, admitted or sent", async () => {
    const { admission, dependencies, doors, lookup } = setup({
      available: false,
    });
    const result = await runStep(dependencies);
    expect(doors.failMarketCompanyRefresh).toHaveBeenCalledWith({
      claimToken,
      jobRunId,
      release: false,
      resultCode: "configuration_unavailable",
    });
    expect(admission.admitExaCompanyLookup).not.toHaveBeenCalled();
    expect(doors.beginMarketCompanyRefresh).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
    expect(result).toEqual({
      lookupSent: false,
      marketCompanyId: companyId,
      outcome: "settled",
      resultCode: "configuration_unavailable",
      retryAfterMs: null,
      retryAt: null,
    });
  });

  it("never sends protected text and ends the job as refused", async () => {
    const { admission, dependencies, doors, lookup } = setup({
      claim: claimed({ queryText: "Women only staffing" }),
    });
    const result = await runStep(dependencies);
    expect(doors.failMarketCompanyRefresh).toHaveBeenCalledWith({
      claimToken,
      jobRunId,
      release: false,
      resultCode: "query_refused",
    });
    expect(admission.admitExaCompanyLookup).not.toHaveBeenCalled();
    expect(doors.beginMarketCompanyRefresh).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
    expect(result).toMatchObject({ resultCode: "query_refused" });
  });

  it("hands the job back when the shared gate is busy, and ends it on the final round", async () => {
    const waiting = setup({
      admissions: [{ outcome: "waiting", retryAfterMs: 30_000 }],
    });
    expect(await runStep(waiting.dependencies)).toEqual({
      lookupSent: false,
      marketCompanyId: companyId,
      outcome: "released",
      resultCode: null,
      retryAfterMs: 30_000,
      retryAt: null,
    });
    expect(waiting.doors.failMarketCompanyRefresh).toHaveBeenCalledWith({
      claimToken,
      jobRunId,
      release: true,
      resultCode: null,
    });
    expect(waiting.doors.beginMarketCompanyRefresh).not.toHaveBeenCalled();
    expect(waiting.lookup).not.toHaveBeenCalled();

    const last = setup({
      admissions: [{ outcome: "waiting", retryAfterMs: 30_000 }],
    });
    expect(await runStep(last.dependencies, true)).toMatchObject({
      outcome: "settled",
      resultCode: "provider_rate_limited",
    });
    expect(last.doors.failMarketCompanyRefresh).toHaveBeenCalledWith({
      claimToken,
      jobRunId,
      release: false,
      resultCode: "provider_rate_limited",
    });
  });

  it("waits a short gate interval and goes on", async () => {
    const { dependencies, doors, lookup, sleep } = setup({
      admissions: [
        { outcome: "waiting", retryAfterMs: 1_000 },
        { admissionId: id(301), outcome: "admitted" },
      ],
    });
    expect(await runStep(dependencies)).toMatchObject({
      resultCode: "observed",
    });
    expect(sleep).toHaveBeenCalledWith(1_000);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(doors.completeMarketCompanyRefresh).toHaveBeenCalledTimes(1);
  });

  it("ends the job as gate unavailable without begin or a lookup", async () => {
    const { dependencies, doors, lookup } = setup({
      admissions: [{ outcome: "unavailable" }],
    });
    expect(await runStep(dependencies)).toMatchObject({
      resultCode: "gate_unavailable",
    });
    expect(doors.failMarketCompanyRefresh).toHaveBeenCalledWith({
      claimToken,
      jobRunId,
      release: false,
      resultCode: "gate_unavailable",
    });
    expect(doors.beginMarketCompanyRefresh).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("makes no call when begin refuses, and names how the job ended", async () => {
    for (const outcome of [
      "cap_reached",
      "expired",
      "provider_refused_today",
    ] as const) {
      const { dependencies, doors, lookup } = setup({ begin: { outcome } });
      expect(await runStep(dependencies)).toEqual({
        lookupSent: false,
        marketCompanyId: companyId,
        outcome: "settled",
        resultCode: outcome,
        retryAfterMs: null,
        retryAt: null,
      });
      expect(lookup).not.toHaveBeenCalled();
      expect(doors.completeMarketCompanyRefresh).not.toHaveBeenCalled();
    }
    const dispatched = setup({ begin: { outcome: "already_dispatched" } });
    expect(await runStep(dispatched.dependencies)).toMatchObject({
      outcome: "settled",
      resultCode: null,
    });
    expect(dispatched.lookup).not.toHaveBeenCalled();
    for (const outcome of ["stale", "invalid_request"] as const) {
      const stale = setup({ begin: { outcome } });
      expect(await runStep(stale.dependencies)).toMatchObject({
        lookupSent: false,
        outcome: "stale",
      });
      expect(stale.lookup).not.toHaveBeenCalled();
    }
  });

  it("returns busy with the lease end without touching the gate or Exa", async () => {
    const { admission, dependencies, lookup } = setup({
      claim: { outcome: "busy", retryAt: "2026-11-23T12:11:00.000Z" },
    });
    expect(await runStep(dependencies)).toEqual({
      lookupSent: false,
      marketCompanyId: null,
      outcome: "busy",
      resultCode: null,
      retryAfterMs: null,
      retryAt: "2026-11-23T12:11:00.000Z",
    });
    expect(admission.admitExaCompanyLookup).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("reports an interrupted claim and a stale or missing job without a lookup", async () => {
    const interrupted = setup({ claim: { outcome: "interrupted" } });
    expect(await runStep(interrupted.dependencies)).toEqual({
      lookupSent: false,
      marketCompanyId: null,
      outcome: "interrupted",
      resultCode: "lookup_interrupted",
      retryAfterMs: null,
      retryAt: null,
    });
    expect(interrupted.lookup).not.toHaveBeenCalled();
    for (const outcome of ["stale", "not_found"] as const) {
      const { dependencies, lookup } = setup({ claim: { outcome } });
      expect(await runStep(dependencies)).toMatchObject({ outcome });
      expect(lookup).not.toHaveBeenCalled();
    }
  });

  it("reports stale, with the lookup it sent, when the record finds the claim gone", async () => {
    const { dependencies } = setup({ complete: "stale" });
    expect(await runStep(dependencies)).toMatchObject({
      lookupSent: true,
      outcome: "stale",
      resultCode: null,
    });
  });

  it("reports an answer that was already settled without claiming a result", async () => {
    const { dependencies } = setup({ complete: "unchanged" });
    expect(await runStep(dependencies)).toMatchObject({
      lookupSent: true,
      outcome: "settled",
      resultCode: null,
    });
  });

  it("throws, after exactly one lookup, when the database refuses the record", async () => {
    for (const complete of ["invalid_request", "not_found"] as const) {
      const { dependencies, doors, lookup } = setup({ complete });
      await expect(runStep(dependencies)).rejects.toThrow(
        "market_company_refresh_complete_refused",
      );
      expect(lookup).toHaveBeenCalledTimes(1);
      expect(doors.completeMarketCompanyRefresh).toHaveBeenCalledTimes(1);
    }
  });

  it("throws when the database refuses to end the job, and when begin throws before any lookup", async () => {
    const refused = setup({ available: false, fail: "invalid_request" });
    await expect(runStep(refused.dependencies)).rejects.toThrow(
      "market_company_refresh_fail_refused",
    );
    const missing = setup({ available: false, fail: "not_found" });
    await expect(runStep(missing.dependencies)).rejects.toThrow(
      "market_company_refresh_fail_refused",
    );
    const broken = setup({ begin: new Error("begin_failed") });
    await expect(runStep(broken.dependencies)).rejects.toThrow("begin_failed");
    expect(broken.lookup).not.toHaveBeenCalled();
  });

  it("reports a job it could not end as stale", async () => {
    const { dependencies } = setup({ available: false, fail: "stale" });
    expect(await runStep(dependencies)).toMatchObject({
      outcome: "stale",
      resultCode: null,
    });
  });

  it("carries only identifiers, codes and counts in every result", async () => {
    const scripts: readonly Setup[] = [
      {
        lookups: [
          accepted([entity({ headcount: 120, fundingTotalUsd: 9_999_123 })]),
        ],
      },
      { lookups: [accepted([])] },
      { available: false },
      { claim: claimed({ queryText: "Men only" }) },
      { admissions: [{ outcome: "waiting", retryAfterMs: 30_000 }] },
      { begin: { outcome: "cap_reached" } },
      {
        lookups: [
          failedOutcome("provider_rate_limited", {
            dispatched: false,
            retryAfterMs: 20_000,
            retryable: true,
          }),
        ],
      },
    ];
    for (const script of scripts) {
      const { dependencies } = setup(script);
      const serialised = JSON.stringify(await runStep(dependencies));
      expect(serialised).not.toMatch(/canary|quartz|exa-|9999123|120/iu);
    }
  });
});

describe("marketCompanyRefreshResultCodeOf", () => {
  const record = (
    status: MarketCompanySnapshotRecord["status"],
    matched: boolean | null,
    errorCode: MarketCompanySnapshotRecord["errorCode"],
  ) => ({ errorCode, matched, status });

  it("names the answer, the unknown answer and the error after the call", () => {
    expect(
      marketCompanyRefreshResultCodeOf(record("observed", true, null)),
    ).toBe("observed");
    expect(
      marketCompanyRefreshResultCodeOf(record("observed", false, null)),
    ).toBe("not_matched");
    expect(
      marketCompanyRefreshResultCodeOf(
        record("uncertain", null, "provider_timeout"),
      ),
    ).toBe("uncertain");
    expect(
      marketCompanyRefreshResultCodeOf(
        record("failed", null, "provider_response_malformed"),
      ),
    ).toBe("provider_failed");
  });

  it("names, for a call that never reached Exa, the code that stopped it", () => {
    for (const code of [
      "provider_rate_limited",
      "provider_not_configured",
      "provider_authentication_failed",
      "provider_credits_exhausted",
      "provider_not_entitled",
    ] as const) {
      expect(
        marketCompanyRefreshResultCodeOf(record("not_sent", null, code)),
      ).toBe(code);
    }
    for (const code of [
      "provider_unavailable",
      "provider_invalid_request",
      "provider_timeout",
      null,
    ] as const) {
      expect(
        marketCompanyRefreshResultCodeOf(record("not_sent", null, code)),
      ).toBe("provider_unavailable");
    }
  });
});

describe("deadLetterMarketCompanyRefresh", () => {
  const envelope = {
    candidacyId: null,
    causationId: null,
    companyId: null,
    correlationId: id(11),
    outboxEventId: id(12),
    recordId: jobRunId,
    roleId: null,
    schemaVersion: 1,
  };

  it("dead-letters the job the original event named", async () => {
    const { doors } = setup();
    expect(await deadLetterMarketCompanyRefresh(doors, envelope)).toEqual({
      outcome: "dead_lettered",
    });
    expect(doors.deadLetterMarketCompanyRefresh).toHaveBeenCalledWith(jobRunId);
  });

  it("is not found, and touches no job, when the envelope no longer parses", async () => {
    const { doors } = setup();
    for (const bad of [
      null,
      {},
      { ...envelope, recordId: "not-a-uuid" },
      { ...envelope, name: canaryName },
      { ...envelope, companyId: id(10) },
    ]) {
      expect(await deadLetterMarketCompanyRefresh(doors, bad)).toEqual({
        outcome: "not_found",
      });
    }
    expect(doors.deadLetterMarketCompanyRefresh).not.toHaveBeenCalled();
  });

  it("passes a busy lease back so the caller can wait through it", async () => {
    const { doors } = setup();
    doors.deadLetterMarketCompanyRefresh.mockResolvedValueOnce({
      outcome: "busy",
      retryAt: "2026-11-23T12:11:00.000Z",
    });
    expect(await deadLetterMarketCompanyRefresh(doors, envelope)).toEqual({
      outcome: "busy",
      retryAt: "2026-11-23T12:11:00.000Z",
    });
  });
});
