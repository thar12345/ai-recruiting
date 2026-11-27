import { describe, expect, it, vi } from "vitest";

import {
  captureClientCompanyStage,
  confirmAutonomousSourcingTargetCompany,
  keepConfirmedCompanyFacts,
  matchCrustCompanyCandidate,
  readCompanyGrowth,
  runAutonomousSourcingStageStep,
  unavailableCompanyGrowth,
  type AdmitAutonomousSourcingStageCrustCallPortResult,
  type AutonomousSourcingClientCaptureDependencies,
  type AutonomousSourcingStagePendingLookup,
  type AutonomousSourcingStageStepDependencies,
  type BeginAutonomousSourcingStageLookupPortResult,
  type BeginClientCompanyStageLookupPortResult,
  type ClaimAutonomousSourcingStageLookupsPortResult,
  type CompanyGrowthIdentifyOutcome,
  type CompanyGrowthPort,
  type CompanyGrowthReadOutcome,
  type RecordAutonomousSourcingStageLookupCommand,
  type SourcingChatExaAdmissionResult,
  type SourcingCompanyLookupCompany,
  type SourcingCompanyLookupOutcome,
  type SourcingCompanyLookupPort,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const cycleId = id(1);
const claimToken = id(2);
const correlationId = id(3);
const jobRunId = id(4);

const row = (
  overrides: Partial<SourcingCompanyLookupCompany> = {},
): SourcingCompanyLookupCompany => ({
  description: null,
  foundedYear: null,
  fundingTotalUsd: 90_000_000,
  headcount: 900,
  headquarters: null,
  latestRound: { amountUsd: null, date: "2025-03-02", name: "Series C" },
  name: "Cursor",
  providerCompanyId: "exa-cursor",
  website: "https://cursor.com/about",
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

const failedLookup = (
  errorCode: Extract<
    SourcingCompanyLookupOutcome,
    { outcome: "failed" }
  >["errorCode"],
  retryAfterMs: number | null = null,
): SourcingCompanyLookupOutcome => ({
  dispatched: true,
  errorCode,
  metadata: { costMicroUsd: null, requestId: null, retryAfterMs },
  outcome: "failed",
  retryable: false,
});

const pending = (
  overrides: Partial<AutonomousSourcingStagePendingLookup> = {},
): AutonomousSourcingStagePendingLookup => ({
  domain: "cursor.com",
  kind: "exa_company",
  providerCompanyId: "exa-cursor",
  queryText: "Cursor",
  ...overrides,
});

const claimedWith = (
  lookups: readonly AutonomousSourcingStagePendingLookup[],
): ClaimAutonomousSourcingStageLookupsPortResult => ({
  claimToken,
  leaseExpiresAt: "2026-11-26T12:11:00.000Z",
  outcome: "claimed",
  pending: lookups,
});

const admittedGate: SourcingChatExaAdmissionResult = {
  admissionId: id(300),
  outcome: "admitted",
};

type StepSetup = Readonly<{
  claim?: ClaimAutonomousSourcingStageLookupsPortResult;
  begin?: (
    kind: "exa_company" | "crust_growth",
  ) => BeginAutonomousSourcingStageLookupPortResult;
  lookups?: readonly SourcingCompanyLookupOutcome[];
  gate?: SourcingChatExaAdmissionResult;
  growth?: Partial<CompanyGrowthPort>;
  crust?: readonly AdmitAutonomousSourcingStageCrustCallPortResult[];
  record?: "recorded" | "invalid_request";
  release?: "released" | "stale";
}>;

function stepSetup(options: StepSetup = {}) {
  let clock = Date.parse("2026-11-26T12:00:00.000Z");
  let lookupCalls = 0;
  let crustCalls = 0;
  const lookup = vi.fn<SourcingCompanyLookupPort["lookup"]>(async () => {
    const scripted = options.lookups?.[lookupCalls];
    lookupCalls += 1;
    return scripted ?? accepted([row()]);
  });
  const admission = {
    admitExaCompanyLookup: vi.fn(async () => options.gate ?? admittedGate),
    recordExaCompanyLookupCooldown: vi.fn(async () => undefined),
  };
  const doors = {
    admitAutonomousSourcingStageCrustCall: vi.fn(
      async (_command: {
        lookupId: string;
        endpoint: "identify" | "company_search";
      }) => {
        void _command;
        const scripted = options.crust?.[crustCalls];
        crustCalls += 1;
        return scripted ?? { outcome: "admitted" as const };
      },
    ),
    beginAutonomousSourcingStageLookup: vi.fn(
      async (command: { kind: "exa_company" | "crust_growth" }) =>
        options.begin?.(command.kind) ??
        ({
          creditPriceMicroUsd: command.kind === "crust_growth" ? 300_000 : null,
          domain: "cursor.com",
          lookupId: id(200),
          outcome: "admitted",
          queryText: "Cursor",
        } as const),
    ),
    claimAutonomousSourcingStageLookups: vi.fn(
      async () => options.claim ?? claimedWith([pending()]),
    ),
    recordAutonomousSourcingStageLookup: vi.fn(
      async (_command: RecordAutonomousSourcingStageLookupCommand) => {
        void _command;
        return { outcome: options.record ?? ("recorded" as const) };
      },
    ),
    releaseAutonomousSourcingCycle: vi.fn(async () => ({
      outcome: options.release ?? ("released" as const),
    })),
  };
  const growth: CompanyGrowthPort = {
    identify: vi.fn(async (): Promise<CompanyGrowthIdentifyOutcome> => ({
      crustCompanyId: 77,
      outcome: "matched",
    })),
    read: vi.fn(async (): Promise<CompanyGrowthReadOutcome> => ({
      creditsUsedMilli: 30,
      growthBasisPoints: 9_000,
      outcome: "found",
    })),
    ...options.growth,
  };
  const dependencies: AutonomousSourcingStageStepDependencies = {
    admission,
    doors,
    growth,
    lookup: { lookup, provider: "exa" },
    now: () => new Date(clock),
    sleep: async (milliseconds) => {
      clock += milliseconds;
    },
  };
  return { admission, dependencies, doors, growth, lookup };
}

const run = (
  dependencies: AutonomousSourcingStageStepDependencies,
  scope: "targets" | "employers" = "targets",
) =>
  runAutonomousSourcingStageStep(dependencies, {
    correlationId,
    cycleId,
    scope,
  });

describe("a confirmation that keeps the company's figures", () => {
  const begin = async () => ({
    admitted: true as const,
    lookupId: id(200),
  });

  it("carries the headcount, the funding and the round of the matched company", async () => {
    const { dependencies } = stepSetup();
    const result = await confirmAutonomousSourcingTargetCompany(dependencies, {
      begin,
      company: { kind: "mentioned", sourceText: "Cursor, code editor" },
      correlationId,
      latestWaitEnd: new Date("2026-11-26T12:00:10.000Z"),
      queryText: "Cursor, code editor",
    });
    expect(result).toMatchObject({
      kind: "looked_up",
      record: {
        facts: {
          fundingTotalUsd: 90_000_000,
          headcount: 900,
          latestRound: "series_c",
          latestRoundOn: "2025-03-02",
        },
        outcome: "resolved",
        providerCompanyId: "exa-cursor",
      },
    });
  });

  it("carries no figures when the company is not confirmed", async () => {
    const { dependencies } = stepSetup({ lookups: [accepted([])] });
    const result = await confirmAutonomousSourcingTargetCompany(dependencies, {
      begin,
      company: { kind: "mentioned", sourceText: "Cursor" },
      correlationId,
      latestWaitEnd: new Date("2026-11-26T12:00:10.000Z"),
      queryText: "Cursor",
    });
    expect(result).toMatchObject({
      kind: "looked_up",
      record: { facts: null, outcome: "unresolved" },
    });
  });

  it("accepts only the company with the id it was asked for", async () => {
    const { dependencies } = stepSetup({
      lookups: [
        accepted([
          row({ name: "Cursor Labs", providerCompanyId: "exa-other" }),
          row(),
        ]),
        accepted([row({ providerCompanyId: "exa-other" })]),
      ],
    });
    const input = {
      acceptedProviderCompanyId: "exa-cursor",
      begin,
      company: { kind: "mentioned" as const, sourceText: "nothing" },
      correlationId,
      latestWaitEnd: new Date("2026-11-26T12:00:10.000Z"),
      queryText: "Cursor",
    };
    expect(
      await confirmAutonomousSourcingTargetCompany(dependencies, input),
    ).toMatchObject({
      record: { outcome: "resolved", providerCompanyId: "exa-cursor" },
    });
    expect(
      await confirmAutonomousSourcingTargetCompany(dependencies, input),
    ).toMatchObject({ record: { facts: null, outcome: "unresolved" } });
  });

  it("is never sent when the begin door names text that mentions a protected attribute", async () => {
    const { dependencies, lookup } = stepSetup();
    const result = await confirmAutonomousSourcingTargetCompany(dependencies, {
      begin: async () => ({
        admitted: true as const,
        lookupId: id(200),
        queryText: "Hiring only women under 30",
      }),
      company: { kind: "member", domain: null, name: "" },
      correlationId,
      latestWaitEnd: new Date("2026-11-26T12:00:10.000Z"),
      queryText: "",
    });
    expect(lookup).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      kind: "looked_up",
      record: { costMicroUsd: 0, outcome: "not_sent" },
    });
  });
});

describe("keepConfirmedCompanyFacts", () => {
  const facts = {
    fundingTotalUsd: 5,
    headcount: 12,
    latestRound: "seed",
    latestRoundOn: null,
  };
  it("sends the figures of a resolved company to the stage door", async () => {
    const port = {
      recordAutonomousSourcingStageFacts: vi.fn(async () => ({
        outcome: "recorded" as const,
      })),
    };
    await keepConfirmedCompanyFacts(port, {
      facts,
      providerCompanyId: "exa-x",
    });
    expect(port.recordAutonomousSourcingStageFacts).toHaveBeenCalledWith({
      ...facts,
      providerCompanyId: "exa-x",
    });
  });

  it("sends nothing for a company that was not confirmed", async () => {
    const port = {
      recordAutonomousSourcingStageFacts: vi.fn(async () => ({
        outcome: "recorded" as const,
      })),
    };
    await keepConfirmedCompanyFacts(port, {
      facts: null,
      providerCompanyId: null,
    });
    expect(port.recordAutonomousSourcingStageFacts).not.toHaveBeenCalled();
  });

  it("answers with a closed code and never raises, so it cannot fail the step that confirmed", async () => {
    const kept = {
      recordAutonomousSourcingStageFacts: vi.fn(async () => ({
        outcome: "recorded" as const,
      })),
    };
    expect(
      await keepConfirmedCompanyFacts(kept, {
        facts,
        providerCompanyId: "exa-x",
      }),
    ).toBe("kept");
    expect(
      await keepConfirmedCompanyFacts(kept, {
        facts: null,
        providerCompanyId: null,
      }),
    ).toBe("nothing_to_keep");
    const refused = {
      recordAutonomousSourcingStageFacts: vi.fn(async () => ({
        outcome: "not_found" as const,
      })),
    };
    expect(
      await keepConfirmedCompanyFacts(refused, {
        facts,
        providerCompanyId: "exa-x",
      }),
    ).toBe("failed");
    const thrown = {
      recordAutonomousSourcingStageFacts: vi.fn(async () => {
        throw new Error("database unavailable");
      }),
    };
    await expect(
      keepConfirmedCompanyFacts(thrown, { facts, providerCompanyId: "exa-x" }),
    ).resolves.toBe("failed");
  });
});

describe("matchCrustCompanyCandidate", () => {
  const candidates = [
    { companyId: 1, domain: "other.com", name: "Cursor Labs" },
    { companyId: 2, domain: "cursor.com", name: "Anysphere" },
  ];
  it("takes the company whose website is the one asked for", () => {
    expect(
      matchCrustCompanyCandidate(
        { domain: "https://cursor.com", name: "Cursor" },
        candidates,
      ),
    ).toBe(2);
  });
  it("takes a company by its name only when no website says otherwise", () => {
    expect(
      matchCrustCompanyCandidate(
        { domain: null, name: "Cursor Labs" },
        candidates,
      ),
    ).toBe(1);
    expect(
      matchCrustCompanyCandidate(
        { domain: "elsewhere.com", name: "Cursor Labs" },
        candidates,
      ),
    ).toBeNull();
    expect(
      matchCrustCompanyCandidate({ domain: null, name: "Cursor" }, candidates),
    ).toBeNull();
  });
});

describe("readCompanyGrowth", () => {
  const input = {
    correlationId,
    creditPriceMicroUsd: 300_000,
    domain: "cursor.com",
    lookupId: id(200),
    queryText: "Cursor",
  };
  const dependencies = (options: StepSetup = {}) => {
    const fixture = stepSetup(options);
    return {
      fixture,
      growthDependencies: {
        doors: fixture.doors,
        growth: fixture.growth,
        now: fixture.dependencies.now,
        sleep: fixture.dependencies.sleep,
      },
    };
  };

  it("identifies the company, then reads its growth and prices the credits the provider reported", async () => {
    const { fixture, growthDependencies } = dependencies();
    const result = await readCompanyGrowth(growthDependencies, input);
    expect(result).toEqual({
      costMicroUsd: 9_000,
      costReported: true,
      crustCompanyId: 77,
      errorCode: null,
      facts: null,
      growthBasisPoints: 9_000,
      outcome: "found",
      providerCompanyId: null,
    });
    expect(
      fixture.doors.admitAutonomousSourcingStageCrustCall.mock.calls.map(
        ([call]) => call.endpoint,
      ),
    ).toEqual(["identify", "company_search"]);
  });

  it("charges the reserve when the provider reported no credits", async () => {
    const { growthDependencies } = dependencies({
      growth: {
        read: async () => ({
          creditsUsedMilli: null,
          growthBasisPoints: 100,
          outcome: "found",
        }),
      },
    });
    expect(await readCompanyGrowth(growthDependencies, input)).toMatchObject({
      costMicroUsd: 15_000,
      costReported: false,
    });
  });

  it("keeps a miss when the provider names no company, and pays nothing", async () => {
    const { fixture, growthDependencies } = dependencies({
      growth: { identify: async () => ({ outcome: "no_match" }) },
    });
    expect(await readCompanyGrowth(growthDependencies, input)).toMatchObject({
      costMicroUsd: 0,
      outcome: "not_returned",
    });
    expect(fixture.growth.read).not.toHaveBeenCalled();
  });

  it("keeps a miss for a company the search answers with no growth", async () => {
    const { growthDependencies } = dependencies({
      growth: {
        read: async () => ({ creditsUsedMilli: 30, outcome: "not_returned" }),
      },
    });
    expect(await readCompanyGrowth(growthDependencies, input)).toMatchObject({
      costMicroUsd: 9_000,
      costReported: true,
      outcome: "not_returned",
    });
  });

  it("is not sent when the pacing never gives it a turn", async () => {
    const { fixture, growthDependencies } = dependencies({
      crust: [
        { nextEligibleAt: "2026-11-26T12:00:30.000Z", outcome: "waiting" },
      ],
    });
    expect(await readCompanyGrowth(growthDependencies, input)).toMatchObject({
      costMicroUsd: 0,
      outcome: "not_sent",
    });
    expect(fixture.growth.identify).not.toHaveBeenCalled();
  });

  it("waits a few seconds for its turn and goes on", async () => {
    const { fixture, growthDependencies } = dependencies({
      crust: [
        { nextEligibleAt: "2026-11-26T12:00:02.000Z", outcome: "waiting" },
      ],
    });
    expect(await readCompanyGrowth(growthDependencies, input)).toMatchObject({
      outcome: "found",
    });
    expect(fixture.growth.identify).toHaveBeenCalledOnce();
  });

  it("records a failed identify as failed only when it was sent", async () => {
    const sent = dependencies({
      growth: {
        identify: async () => ({
          dispatched: true,
          errorCode: "provider_unavailable",
          outcome: "failed",
        }),
      },
    });
    expect(
      await readCompanyGrowth(sent.growthDependencies, input),
    ).toMatchObject({
      errorCode: "provider_unavailable",
      outcome: "failed",
    });
    const unsent = dependencies({
      growth: unavailableCompanyGrowth,
    });
    expect(
      await readCompanyGrowth(unsent.growthDependencies, input),
    ).toMatchObject({
      errorCode: "provider_not_configured",
      outcome: "not_sent",
    });
  });

  it("charges a failed search at the credits it reported and at none when it reported none", async () => {
    const reported = dependencies({
      growth: {
        read: async () => ({
          creditsUsedMilli: 30,
          errorCode: "provider_unavailable",
          outcome: "failed",
        }),
      },
    });
    expect(
      await readCompanyGrowth(reported.growthDependencies, input),
    ).toMatchObject({ costMicroUsd: 9_000, outcome: "failed" });
    const none = dependencies({
      growth: {
        read: async () => ({
          creditsUsedMilli: null,
          errorCode: "provider_unavailable",
          outcome: "failed",
        }),
      },
    });
    // A search that was dispatched and answered nothing, such as one that timed out, may still
    // have been charged, so the reserve stands for it and is not reported as the provider's.
    expect(
      await readCompanyGrowth(none.growthDependencies, input),
    ).toMatchObject({
      costMicroUsd: 15_000,
      costReported: false,
      outcome: "failed",
    });
  });

  it("charges the reserve for a dispatched search that timed out with no receipt", async () => {
    const timedOut = dependencies({
      growth: {
        read: async () => ({
          creditsUsedMilli: null,
          errorCode: "provider_timeout",
          outcome: "failed",
        }),
      },
    });
    expect(
      await readCompanyGrowth(timedOut.growthDependencies, input),
    ).toMatchObject({
      costMicroUsd: 15_000,
      costReported: false,
      errorCode: "provider_timeout",
      outcome: "failed",
    });
  });

  it("charges a search that answered without the company and reported no receipt", async () => {
    const miss = dependencies({
      growth: {
        read: async () => ({ creditsUsedMilli: null, outcome: "not_returned" }),
      },
    });
    expect(
      await readCompanyGrowth(miss.growthDependencies, input),
    ).toMatchObject({
      costMicroUsd: 15_000,
      costReported: false,
      outcome: "not_returned",
    });
  });

  it.each(["provider_not_configured", "provider_invalid_request"] as const)(
    "charges nothing for a search that never left the process (%s)",
    async (errorCode) => {
      const refused = dependencies({
        growth: {
          read: async () => ({
            creditsUsedMilli: null,
            errorCode,
            outcome: "failed",
          }),
        },
      });
      expect(
        await readCompanyGrowth(refused.growthDependencies, input),
      ).toMatchObject({ costMicroUsd: 0, outcome: "failed" });
    },
  );
});

describe("runAutonomousSourcingStageStep", () => {
  it("looks a target company up, keeps its figures and releases the claim", async () => {
    const { dependencies, doors, lookup } = stepSetup();
    const result = await run(dependencies);
    expect(result).toMatchObject({
      found: 1,
      lookupsSent: 1,
      outcome: "stage_done",
      pending: 0,
      stopReason: null,
    });
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(doors.beginAutonomousSourcingStageLookup).toHaveBeenCalledWith({
      claimToken,
      cycleId,
      kind: "exa_company",
      providerCompanyId: "exa-cursor",
    });
    expect(doors.recordAutonomousSourcingStageLookup).toHaveBeenCalledWith({
      costMicroUsd: 6_500,
      costReported: true,
      crustCompanyId: null,
      errorCode: null,
      facts: {
        fundingTotalUsd: 90_000_000,
        headcount: 900,
        latestRound: "series_c",
        latestRoundOn: "2025-03-02",
      },
      growthBasisPoints: null,
      lookupId: id(200),
      outcome: "found",
      providerCompanyId: "exa-cursor",
    });
    expect(doors.releaseAutonomousSourcingCycle).toHaveBeenCalledWith({
      claimToken,
      cycleId,
    });
  });

  it("records a company Exa does not return as not returned, with its cost", async () => {
    const { dependencies, doors } = stepSetup({
      lookups: [accepted([row({ providerCompanyId: "exa-else" })])],
    });
    await run(dependencies);
    expect(doors.recordAutonomousSourcingStageLookup).toHaveBeenCalledWith(
      expect.objectContaining({
        costMicroUsd: 6_500,
        facts: null,
        outcome: "not_returned",
        providerCompanyId: null,
      }),
    );
  });

  it("reads the growth of a company that is larger than the client", async () => {
    const { dependencies, doors, growth } = stepSetup({
      claim: claimedWith([pending({ kind: "crust_growth" })]),
    });
    const result = await run(dependencies);
    expect(result).toMatchObject({ found: 1, outcome: "stage_done" });
    expect(growth.identify).toHaveBeenCalledWith(
      { domain: "cursor.com", name: "Cursor" },
      expect.objectContaining({ correlationId }),
    );
    expect(doors.recordAutonomousSourcingStageLookup).toHaveBeenCalledWith(
      expect.objectContaining({
        costMicroUsd: 9_000,
        crustCompanyId: 77,
        growthBasisPoints: 9_000,
        outcome: "found",
      }),
    );
  });

  it("stops the cycle's lookups at a cap and leaves the rest", async () => {
    const { dependencies, doors, lookup } = stepSetup({
      claim: claimedWith([
        pending(),
        pending({ providerCompanyId: "exa-two" }),
      ]),
      begin: () => ({ outcome: "cycle_cap_reached" }),
    });
    const result = await run(dependencies);
    expect(result).toMatchObject({
      lookupsSent: 0,
      outcome: "stage_done",
      pending: 2,
      stopReason: "cycle_cap_reached",
    });
    expect(lookup).not.toHaveBeenCalled();
    expect(doors.releaseAutonomousSourcingCycle).toHaveBeenCalledOnce();
  });

  it.each(["not_enabled", "role_inactive", "monthly_cap_reached"] as const)(
    "stops at %s",
    async (outcome) => {
      const { dependencies } = stepSetup({ begin: () => ({ outcome }) });
      expect(await run(dependencies)).toMatchObject({ stopReason: outcome });
    },
  );

  it("handles a company a lookup was already written for and goes on", async () => {
    const { dependencies } = stepSetup({
      claim: claimedWith([
        pending(),
        pending({ providerCompanyId: "exa-two" }),
      ]),
      begin: () => ({ outcome: "already_resolved" }),
    });
    expect(await run(dependencies)).toMatchObject({
      lookupsSent: 0,
      outcome: "stage_done",
      pending: 0,
    });
  });

  it.each(["stale", "invalid_request", "not_found"] as const)(
    "ends as stale when the door answers %s",
    async (outcome) => {
      const { dependencies, doors } = stepSetup({ begin: () => ({ outcome }) });
      expect(await run(dependencies)).toMatchObject({ outcome: "stale" });
      expect(doors.releaseAutonomousSourcingCycle).not.toHaveBeenCalled();
    },
  );

  it("yields when the shared gate stays busy, and stops when it is unavailable", async () => {
    const busy = stepSetup({
      gate: { outcome: "waiting", retryAfterMs: 50_000 },
    });
    expect(await run(busy.dependencies)).toMatchObject({
      outcome: "stage_yielded",
      pending: 1,
    });
    const unavailable = stepSetup({ gate: { outcome: "unavailable" } });
    expect(await run(unavailable.dependencies)).toMatchObject({
      stopReason: "provider_unavailable",
    });
  });

  it("stops at a rate limit after recording the lookup", async () => {
    const { admission, dependencies, doors } = stepSetup({
      lookups: [failedLookup("provider_rate_limited", 7_000)],
    });
    expect(await run(dependencies)).toMatchObject({
      stopReason: "provider_rate_limited",
    });
    expect(admission.recordExaCompanyLookupCooldown).toHaveBeenCalledOnce();
    expect(doors.recordAutonomousSourcingStageLookup).toHaveBeenCalledWith(
      expect.objectContaining({
        costMicroUsd: 0,
        errorCode: "provider_rate_limited",
        outcome: "not_sent",
      }),
    );
  });

  it("stops when the provider refuses the engine itself, without failing the cycle", async () => {
    const { dependencies } = stepSetup({
      lookups: [failedLookup("provider_credits_exhausted")],
    });
    expect(await run(dependencies)).toMatchObject({
      stopReason: "provider_unavailable",
    });
  });

  it("never sends a name that mentions a protected attribute, and writes no intent", async () => {
    const { dependencies, doors, lookup } = stepSetup({
      claim: claimedWith([pending({ queryText: "Women under 30 Co" })]),
    });
    expect(await run(dependencies)).toMatchObject({
      lookupsSent: 0,
      outcome: "stage_done",
      pending: 0,
    });
    expect(lookup).not.toHaveBeenCalled();
    // The name is settled as a miss at no cost, so the company is held and never asked about
    // again by every cycle after, and the intent it wrote is the only one.
    expect(doors.beginAutonomousSourcingStageLookup).toHaveBeenCalledOnce();
    expect(
      doors.recordAutonomousSourcingStageLookup,
    ).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        costMicroUsd: 0,
        costReported: false,
        facts: null,
        outcome: "not_returned",
        providerCompanyId: null,
      }),
    );
  });

  it("throws when the record door refuses, so the intent is never sent again", async () => {
    const { dependencies, doors } = stepSetup({ record: "invalid_request" });
    await expect(run(dependencies)).rejects.toThrow(
      "autonomous_sourcing_stage_record_refused",
    );
    expect(doors.releaseAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it("reports a busy lease and a cycle it cannot claim", async () => {
    expect(
      await run(
        stepSetup({
          claim: { outcome: "busy", retryAt: "2026-11-26T12:10:00.000Z" },
        }).dependencies,
      ),
    ).toMatchObject({ outcome: "busy", retryAt: "2026-11-26T12:10:00.000Z" });
    expect(
      await run(stepSetup({ claim: { outcome: "stale" } }).dependencies),
    ).toMatchObject({ outcome: "stale" });
    expect(
      await run(stepSetup({ claim: { outcome: "not_found" } }).dependencies),
    ).toMatchObject({ outcome: "not_found" });
  });

  it("asks for the group it was told to", async () => {
    const { dependencies, doors } = stepSetup({
      claim: claimedWith([]),
    });
    await run(dependencies, "employers");
    expect(doors.claimAutonomousSourcingStageLookups).toHaveBeenCalledWith(
      cycleId,
      "employers",
    );
  });

  it("ends as stale when the claim cannot be released", async () => {
    const { dependencies } = stepSetup({ release: "stale" });
    expect(await run(dependencies)).toMatchObject({ outcome: "stale" });
  });
});

describe("captureClientCompanyStage", () => {
  type CaptureSetup = Readonly<{
    begin?: (
      kind: "exa_company" | "crust_growth",
    ) => BeginClientCompanyStageLookupPortResult;
    lookups?: readonly SourcingCompanyLookupOutcome[];
    growth?: Partial<CompanyGrowthPort>;
  }>;
  function captureSetup(options: CaptureSetup = {}) {
    const lookup = vi.fn<SourcingCompanyLookupPort["lookup"]>(
      async () =>
        options.lookups?.[0] ??
        accepted([
          row({
            name: "Warp",
            providerCompanyId: "exa-warp",
            website: "https://www.warp.dev",
          }),
        ]),
    );
    const doors = {
      admitAutonomousSourcingStageCrustCall: vi.fn(async () => ({
        outcome: "admitted" as const,
      })),
      beginClientCompanyStageLookup: vi.fn(
        async (command: { kind: "exa_company" | "crust_growth" }) =>
          options.begin?.(command.kind) ??
          ({
            creditPriceMicroUsd:
              command.kind === "crust_growth" ? 300_000 : null,
            domain: "warp.dev",
            lookupId: command.kind === "crust_growth" ? id(202) : id(201),
            outcome: "admitted",
            queryText: "Warp",
          } as const),
      ),
      recordAutonomousSourcingStageLookup: vi.fn(
        async (_command: RecordAutonomousSourcingStageLookupCommand) => {
          void _command;
          return { outcome: "recorded" as const };
        },
      ),
    };
    const growth: CompanyGrowthPort = {
      identify: vi.fn(async (): Promise<CompanyGrowthIdentifyOutcome> => ({
        crustCompanyId: 55,
        outcome: "matched",
      })),
      read: vi.fn(async (): Promise<CompanyGrowthReadOutcome> => ({
        creditsUsedMilli: 30,
        growthBasisPoints: 4_000,
        outcome: "found",
      })),
      ...options.growth,
    };
    const dependencies: AutonomousSourcingClientCaptureDependencies = {
      admission: {
        admitExaCompanyLookup: vi.fn(async () => admittedGate),
        recordExaCompanyLookupCooldown: vi.fn(async () => undefined),
      },
      doors,
      growth,
      lookup: { lookup, provider: "exa" },
      now: () => new Date("2026-11-26T12:00:00.000Z"),
    };
    return { dependencies, doors, growth, lookup };
  }
  const capture = (dependencies: AutonomousSourcingClientCaptureDependencies) =>
    captureClientCompanyStage(dependencies, { correlationId, jobRunId });

  it("reads the Company by its name and website, then its growth, once each for the job", async () => {
    const { dependencies, doors, growth, lookup } = captureSetup();
    expect(await capture(dependencies)).toEqual({
      growthRead: true,
      outcome: "captured",
    });
    expect(lookup.mock.calls[0]?.[0]).toMatchObject({ query: "Warp" });
    expect(doors.beginClientCompanyStageLookup.mock.calls).toEqual([
      [{ jobRunId, kind: "exa_company" }],
      [{ jobRunId, kind: "crust_growth" }],
    ]);
    const records = doors.recordAutonomousSourcingStageLookup.mock.calls.map(
      ([command]) => command,
    );
    expect(records[0]).toMatchObject({
      facts: { headcount: 900, latestRound: "series_c" },
      lookupId: id(201),
      outcome: "found",
      providerCompanyId: "exa-warp",
    });
    expect(records[1]).toMatchObject({
      crustCompanyId: 55,
      growthBasisPoints: 4_000,
      lookupId: id(202),
      outcome: "found",
    });
    expect(growth.identify).toHaveBeenCalledOnce();
  });

  it("reads no growth for a Company with no headcount", async () => {
    const { dependencies, doors, growth } = captureSetup({
      lookups: [
        accepted([
          row({
            headcount: null,
            name: "Warp",
            providerCompanyId: "exa-warp",
            website: "https://warp.dev",
          }),
        ]),
      ],
    });
    expect(await capture(dependencies)).toEqual({
      growthRead: false,
      outcome: "captured",
    });
    expect(doors.beginClientCompanyStageLookup).toHaveBeenCalledOnce();
    expect(growth.identify).not.toHaveBeenCalled();
  });

  it("answers not found when Exa names no company the rule accepts", async () => {
    const { dependencies, doors } = captureSetup({
      lookups: [accepted([row({ name: "Warp Speed Foods", website: null })])],
    });
    expect(await capture(dependencies)).toEqual({
      growthRead: false,
      outcome: "not_found",
    });
    expect(doors.recordAutonomousSourcingStageLookup).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "not_returned", facts: null }),
    );
  });

  it.each([
    "already_dispatched",
    "member_entered",
    "company_inactive",
    "not_found",
  ] as const)("skips when the begin door answers %s", async (outcome) => {
    const { dependencies, doors, lookup } = captureSetup({
      begin: () => ({ outcome }),
    });
    expect(await capture(dependencies)).toEqual({
      growthRead: false,
      outcome: "skipped",
    });
    expect(lookup).not.toHaveBeenCalled();
    expect(doors.recordAutonomousSourcingStageLookup).not.toHaveBeenCalled();
  });

  it("is unavailable, and records the failure, when the provider fails", async () => {
    const { dependencies, doors } = captureSetup({
      lookups: [failedLookup("provider_unavailable")],
    });
    expect(await capture(dependencies)).toEqual({
      growthRead: false,
      outcome: "unavailable",
    });
    expect(doors.recordAutonomousSourcingStageLookup).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "provider_unavailable" }),
    );
  });

  it("records a Company whose name mentions a protected attribute as not sent", async () => {
    const { dependencies, doors, lookup } = captureSetup({
      begin: (kind) =>
        kind === "exa_company"
          ? {
              creditPriceMicroUsd: null,
              domain: null,
              lookupId: id(201),
              outcome: "admitted",
              queryText: "Hiring only men under 40",
            }
          : { outcome: "not_needed" },
    });
    expect(await capture(dependencies)).toEqual({
      growthRead: false,
      outcome: "unavailable",
    });
    expect(lookup).not.toHaveBeenCalled();
    expect(doors.recordAutonomousSourcingStageLookup).toHaveBeenCalledWith(
      expect.objectContaining({ costMicroUsd: 0, outcome: "not_sent" }),
    );
  });

  it("keeps the capture when the growth read is not needed", async () => {
    const { dependencies } = captureSetup({
      begin: (kind) =>
        kind === "crust_growth"
          ? { outcome: "not_needed" }
          : {
              creditPriceMicroUsd: null,
              domain: "warp.dev",
              lookupId: id(201),
              outcome: "admitted",
              queryText: "Warp",
            },
    });
    expect(await capture(dependencies)).toEqual({
      growthRead: false,
      outcome: "captured",
    });
  });
});
