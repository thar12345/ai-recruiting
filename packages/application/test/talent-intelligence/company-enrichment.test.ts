import { describe, expect, it, vi } from "vitest";

import {
  findPersonalDataMatches,
  findUnsafeEventValues,
  type MarketCompanyEnrichmentAnswer,
  type MarketHeadcountProviderErrorCode,
} from "@provena/domain";

import {
  runMarketCompanyEnrichmentStep,
  type BeginMarketCompanyEnrichmentPortResult,
  type ClaimedMarketCompanyEnrichment,
  type MarketCompanyEnrichmentFetchOutcome,
  type MarketCompanyEnrichmentIdentifyOutcome,
  type MarketCompanyEnrichmentProviderPort,
  type MarketCompanyEnrichmentWorkerPort,
  type RecordMarketCompanyEnrichmentCommand,
} from "../../src/index.ts";

type Doors = Pick<
  MarketCompanyEnrichmentWorkerPort,
  | "beginMarketCompanyEnrichment"
  | "claimMarketCompanyEnrichments"
  | "recordMarketCompanyEnrichment"
  | "recordMarketCompanyEnrichmentIdentity"
>;

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const correlationId = id(900);
const now = new Date("2026-11-29T10:00:00.000Z");

// Text that must never reach a step result or a recorded payload.
const canaryName = "Canary Payments Quartz";
const canaryDomain = "canaryquartz.example";
const privateInvestor = "PRIVATE_INVESTOR_PERSON";
const privateNews = "PRIVATE_NEWS_HEADLINE";
const privatePeople = "PRIVATE_PEOPLE_NAME";

const known = (n: number): ClaimedMarketCompanyEnrichment => ({
  band: "never_enriched",
  crustCompanyId: String(1000 + n),
  identity: "known",
  marketCompanyId: id(n),
});
const toIdentify = (n: number): ClaimedMarketCompanyEnrichment => ({
  band: "never_enriched",
  crustCompanyId: null,
  identity: "identify",
  marketCompanyId: id(n),
});
const inConflict = (n: number): ClaimedMarketCompanyEnrichment => ({
  band: "oldest",
  crustCompanyId: null,
  identity: "conflict",
  marketCompanyId: id(n),
});

const admittedEnrich = (n: number): BeginMarketCompanyEnrichmentPortResult => ({
  companyDomain: null,
  companyName: null,
  crustCompanyId: String(1000 + n),
  fetchId: id(500 + n),
  nextEligibleAt: null,
  outcome: "admitted",
});
const admittedIdentify = (): BeginMarketCompanyEnrichmentPortResult => ({
  companyDomain: canaryDomain,
  companyName: canaryName,
  crustCompanyId: null,
  fetchId: null,
  nextEligibleAt: null,
  outcome: "admitted",
});
const refusedBegin = (
  outcome: BeginMarketCompanyEnrichmentPortResult["outcome"],
  nextEligibleAt: string | null = null,
): BeginMarketCompanyEnrichmentPortResult => ({
  companyDomain: null,
  companyName: null,
  crustCompanyId: null,
  fetchId: null,
  nextEligibleAt,
  outcome,
});

const emptyAnswer: MarketCompanyEnrichmentAnswer = {
  droppedCount: 0,
  functionHeadcount: [],
  functionHeadcountStatus: "stored",
  fundingRounds: [],
  fundingStatus: "stored",
  openJobs: [],
  openJobsStatus: "stored",
};
const accepted = (
  answer: MarketCompanyEnrichmentAnswer = emptyAnswer,
  creditsUsedMilli: number | null = 2000,
): MarketCompanyEnrichmentFetchOutcome => ({
  answer,
  creditsUsedMilli,
  matched: true,
  outcome: "accepted",
});

type Script = {
  claims: Awaited<ReturnType<Doors["claimMarketCompanyEnrichments"]>>[];
  begin?: (
    command: Parameters<Doors["beginMarketCompanyEnrichment"]>[0],
  ) => BeginMarketCompanyEnrichmentPortResult;
  identity?: (
    command: Parameters<Doors["recordMarketCompanyEnrichmentIdentity"]>[0],
  ) => Awaited<ReturnType<Doors["recordMarketCompanyEnrichmentIdentity"]>>;
  record?: (
    command: RecordMarketCompanyEnrichmentCommand,
  ) => Awaited<ReturnType<Doors["recordMarketCompanyEnrichment"]>>;
};

function makeDoors(script: Script) {
  let claimIndex = 0;
  const doors = {
    beginMarketCompanyEnrichment: vi.fn(
      async (command: Parameters<Doors["beginMarketCompanyEnrichment"]>[0]) =>
        script.begin?.(command) ??
        (command.stage === "identify"
          ? admittedIdentify()
          : {
              ...admittedEnrich(Number(command.marketCompanyId.slice(-12))),
              crustCompanyId: command.crustCompanyId,
            }),
    ),
    claimMarketCompanyEnrichments: vi.fn(async () => {
      const claim = script.claims[claimIndex];
      claimIndex += 1;
      if (claim === undefined) throw new Error("claimed more than scripted");
      return claim;
    }),
    recordMarketCompanyEnrichment: vi.fn(
      async (command: RecordMarketCompanyEnrichmentCommand) =>
        script.record?.(command) ?? {
          outcome: "recorded" as const,
          rowsAdded: command.outcome === "completed" ? 3 : null,
        },
    ),
    recordMarketCompanyEnrichmentIdentity: vi.fn(
      async (
        command: Parameters<Doors["recordMarketCompanyEnrichmentIdentity"]>[0],
      ) =>
        script.identity?.(command) ?? {
          outcome:
            command.outcome === "resolved"
              ? ("identified" as const)
              : ("recorded" as const),
        },
    ),
  } satisfies Doors;
  return doors;
}

const claimed = (
  companies: readonly ClaimedMarketCompanyEnrichment[],
  interruptedCount = 0,
) =>
  ({
    companies,
    interruptedCount,
    outcome: companies.length === 0 ? "empty" : "claimed",
  }) as Awaited<ReturnType<Doors["claimMarketCompanyEnrichments"]>>;

function provider(
  options: {
    identify?: (name: string) => MarketCompanyEnrichmentIdentifyOutcome;
    fetch?: (crustCompanyId: string) => MarketCompanyEnrichmentFetchOutcome;
  } = {},
) {
  const port = {
    fetchEnrichment: vi.fn(async (crustCompanyId: string) =>
      options.fetch === undefined ? accepted() : options.fetch(crustCompanyId),
    ),
    identify: vi.fn(async (name: string) =>
      options.identify === undefined
        ? ({ candidates: [], outcome: "accepted" } as const)
        : options.identify(name),
    ),
  } satisfies MarketCompanyEnrichmentProviderPort;
  return port;
}

const step = (
  doors: Doors,
  port: MarketCompanyEnrichmentProviderPort,
  excluded: readonly string[] = [],
) =>
  runMarketCompanyEnrichmentStep(
    { doors, now: () => now, provider: port },
    { correlationId, excludedMarketCompanyIds: excluded },
  );

const candidateOf = (crustCompanyId: string, confidence = 0.95) => ({
  confidence,
  crustCompanyId,
  domain: canaryDomain,
  industries: ["Fintech"],
});

describe("runMarketCompanyEnrichmentStep", () => {
  it("asks for at most five companies and leaves out those the run has finished", async () => {
    const doors = makeDoors({ claims: [claimed([known(1)])] });
    await step(doors, provider(), [id(7)]);
    expect(doors.claimMarketCompanyEnrichments).toHaveBeenCalledWith({
      excludedMarketCompanyIds: [id(7)],
      limit: 5,
    });
  });

  it("fetches a company with a known id without identifying it, and records what the answer holds", async () => {
    const doors = makeDoors({ claims: [claimed([known(1)])] });
    const port = provider();
    const result = await step(doors, port);
    expect(port.identify).not.toHaveBeenCalled();
    expect(port.fetchEnrichment).toHaveBeenCalledWith(
      "1001",
      expect.objectContaining({ correlationId }),
    );
    expect(doors.beginMarketCompanyEnrichment).toHaveBeenCalledWith({
      crustCompanyId: "1001",
      marketCompanyId: id(1),
      stage: "enrich",
    });
    expect(doors.recordMarketCompanyEnrichment).toHaveBeenCalledWith({
      creditsUsedMilli: 2000,
      fetchId: id(501),
      observations: expect.objectContaining({
        droppedCount: 0,
        fundingStatus: "stored",
      }),
      outcome: "completed",
    });
    expect(result).toMatchObject({
      counts: { claimed: 1, fetched: 1, rowsAdded: 3 },
      excluded: [id(1)],
      outcome: "continue",
      sleepUntil: null,
      stopReason: null,
    });
  });

  it("identifies a company with no id, records the match and goes on to the paid call in the same step", async () => {
    const doors = makeDoors({ claims: [claimed([toIdentify(2)])] });
    const port = provider({
      fetch: () => accepted(),
      identify: () => ({
        candidates: [candidateOf("2002")],
        outcome: "accepted",
      }),
    });
    const result = await step(doors, port);
    expect(port.identify).toHaveBeenCalledWith(
      canaryName,
      expect.objectContaining({ correlationId }),
    );
    expect(doors.recordMarketCompanyEnrichmentIdentity).toHaveBeenCalledWith({
      confidence: 0.95,
      crustCompanyId: "2002",
      industries: ["Fintech"],
      marketCompanyId: id(2),
      outcome: "resolved",
    });
    expect(doors.beginMarketCompanyEnrichment).toHaveBeenNthCalledWith(2, {
      crustCompanyId: "2002",
      marketCompanyId: id(2),
      stage: "enrich",
    });
    expect(port.fetchEnrichment).toHaveBeenCalledWith(
      "2002",
      expect.anything(),
    );
    expect(result.counts).toMatchObject({
      claimed: 1,
      fetched: 1,
      identified: 1,
    });
  });

  it("records no confident match, a name that cannot be sent and an ambiguous match, and never pays for them", async () => {
    const doors = makeDoors({
      claims: [claimed([toIdentify(3), toIdentify(4), toIdentify(5)])],
    });
    const answers: MarketCompanyEnrichmentIdentifyOutcome[] = [
      { candidates: [candidateOf("3003", 0.2)], outcome: "accepted" },
      { outcome: "name_refused" },
      {
        candidates: [candidateOf("5005"), candidateOf("5006")],
        outcome: "accepted",
      },
    ];
    let call = 0;
    const port = provider({
      identify: () => {
        const answer = answers[call];
        call += 1;
        return answer!;
      },
    });
    const result = await step(doors, port);
    expect(
      doors.recordMarketCompanyEnrichmentIdentity.mock.calls.map(([command]) =>
        command.outcome === "resolved"
          ? "resolved"
          : `${command.outcome}:${command.reasonCode}`,
      ),
    ).toEqual([
      "not_found:no_confident_match",
      "not_found:name_refused",
      "unresolved:ambiguous_match",
    ]);
    expect(port.fetchEnrichment).not.toHaveBeenCalled();
    expect(result.counts).toMatchObject({
      claimed: 3,
      fetched: 0,
      notFound: 2,
      unresolved: 1,
    });
  });

  it("counts an id another company holds and an id that disagrees as unresolved, and pays for neither", async () => {
    const doors = makeDoors({
      claims: [claimed([toIdentify(6), toIdentify(7)])],
      identity: (command) => ({
        outcome: command.marketCompanyId === id(6) ? "duplicate" : "conflict",
      }),
    });
    const port = provider({
      identify: () => ({
        candidates: [candidateOf("6006")],
        outcome: "accepted",
      }),
    });
    const result = await step(doors, port);
    expect(port.fetchEnrichment).not.toHaveBeenCalled();
    expect(result.counts).toMatchObject({ identified: 0, unresolved: 2 });
    expect(result.excluded).toEqual([id(6), id(7)]);
  });

  it("records a company whose ids disagree as in conflict without any call", async () => {
    const doors = makeDoors({ claims: [claimed([inConflict(8)])] });
    const port = provider();
    const result = await step(doors, port);
    expect(doors.recordMarketCompanyEnrichmentIdentity).toHaveBeenCalledWith({
      marketCompanyId: id(8),
      outcome: "unresolved",
      reasonCode: "identity_conflict",
    });
    expect(doors.beginMarketCompanyEnrichment).not.toHaveBeenCalled();
    expect(port.identify).not.toHaveBeenCalled();
    expect(port.fetchEnrichment).not.toHaveBeenCalled();
    expect(result.counts).toMatchObject({ claimed: 1, unresolved: 1 });
  });

  it("records an id that Crustdata does not know as not found, at the credits it reported", async () => {
    const doors = makeDoors({ claims: [claimed([known(9)])] });
    const port = provider({
      fetch: () => ({
        creditsUsedMilli: 0,
        matched: false,
        outcome: "accepted",
      }),
    });
    const result = await step(doors, port);
    expect(doors.recordMarketCompanyEnrichment).toHaveBeenCalledWith({
      creditsUsedMilli: 0,
      fetchId: id(509),
      outcome: "not_found",
    });
    expect(result.counts).toMatchObject({ fetched: 1, notFound: 1 });
  });

  it("stops at the cap on the second company, after recording the first", async () => {
    const doors = makeDoors({
      begin: (command) =>
        command.marketCompanyId === id(2)
          ? refusedBegin("cap_reached")
          : admittedEnrich(1),
      claims: [claimed([known(1), known(2), known(3)])],
    });
    const port = provider();
    const result = await step(doors, port);
    expect(port.fetchEnrichment).toHaveBeenCalledTimes(1);
    expect(doors.recordMarketCompanyEnrichment).toHaveBeenCalledTimes(1);
    expect(doors.beginMarketCompanyEnrichment).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      counts: { fetched: 1 },
      outcome: "stopped",
      stopReason: "cap_reached",
    });
  });

  it("stops at the daily share the same way", async () => {
    const doors = makeDoors({
      begin: () => refusedBegin("daily_limit_reached"),
      claims: [claimed([known(1)])],
    });
    const result = await step(doors, provider());
    expect(result).toMatchObject({
      outcome: "stopped",
      stopReason: "daily_limit_reached",
    });
  });

  it("sleeps until the pacing allows another call, and does not give the company up", async () => {
    const until = "2026-11-29T10:00:04.000Z";
    const doors = makeDoors({
      begin: () => refusedBegin("waiting", until),
      claims: [claimed([known(1), known(2)])],
    });
    const result = await step(doors, provider());
    expect(result).toMatchObject({
      excluded: [],
      outcome: "sleep",
      sleepUntil: until,
    });
    expect(doors.beginMarketCompanyEnrichment).toHaveBeenCalledTimes(1);
  });

  it("ends the run when the account's pacing is held for more than an hour", async () => {
    const doors = makeDoors({
      begin: () => refusedBegin("waiting", "2026-11-29T11:00:00.001Z"),
      claims: [claimed([known(1)])],
    });
    expect(await step(doors, provider())).toMatchObject({
      outcome: "stopped",
      stopReason: "provider_rate_limited",
    });
    const shorter = makeDoors({
      begin: () => refusedBegin("waiting", "2026-11-29T11:00:00.000Z"),
      claims: [claimed([known(1)])],
    });
    expect(await step(shorter, provider())).toMatchObject({
      outcome: "sleep",
      sleepUntil: "2026-11-29T11:00:00.000Z",
    });
  });

  it("throws on a waiting admission with no time, and on an answer the doors never give", async () => {
    await expect(
      step(
        makeDoors({
          begin: () => refusedBegin("waiting", null),
          claims: [claimed([known(1)])],
        }),
        provider(),
      ),
    ).rejects.toThrow("market_company_enrichment_admission_invalid");
    await expect(
      step(
        makeDoors({
          begin: () => refusedBegin("invalid_request"),
          claims: [claimed([known(1)])],
        }),
        provider(),
      ),
    ).rejects.toThrow("market_company_enrichment_admission_invalid");
    await expect(
      step(makeDoors({ claims: [{ outcome: "invalid_request" }] }), provider()),
    ).rejects.toThrow("market_company_enrichment_claim_refused");
  });

  it("leaves a company that is not eligible, or whose identity changed, out of the run and goes on", async () => {
    const doors = makeDoors({
      begin: (command) =>
        command.marketCompanyId === id(1)
          ? refusedBegin("not_eligible")
          : command.marketCompanyId === id(2)
            ? refusedBegin("identity_changed")
            : admittedEnrich(3),
      claims: [claimed([known(1), known(2), known(3)])],
    });
    const port = provider();
    const result = await step(doors, port);
    expect(port.fetchEnrichment).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      counts: { claimed: 3, fetched: 1 },
      excluded: [id(1), id(2), id(3)],
      outcome: "continue",
    });
  });

  it.each([
    "provider_not_configured",
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_not_entitled",
    "provider_endpoint_unavailable",
  ] satisfies MarketHeadcountProviderErrorCode[])(
    "stops the run with %s after settling the paid call",
    async (errorCode) => {
      const doors = makeDoors({ claims: [claimed([known(1), known(2)])] });
      const port = provider({
        fetch: () => ({ errorCode, outcome: "refused", retryAfterMs: null }),
      });
      const result = await step(doors, port);
      expect(doors.recordMarketCompanyEnrichment).toHaveBeenCalledWith({
        errorCode,
        fetchId: id(501),
        outcome: "refused",
        retryAfterMs: null,
      });
      expect(port.fetchEnrichment).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({
        outcome: "stopped",
        stopReason: errorCode,
      });
    },
  );

  it("stops the run when the free identify says the account is wrong", async () => {
    const doors = makeDoors({
      claims: [claimed([toIdentify(1), toIdentify(2)])],
    });
    const port = provider({
      identify: () => ({
        errorCode: "provider_authentication_failed",
        outcome: "failed",
      }),
    });
    const result = await step(doors, port);
    expect(port.identify).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      outcome: "stopped",
      stopReason: "provider_authentication_failed",
    });
  });

  it("leaves a company out when the identify fails for a reason of its own, and tries the next", async () => {
    const doors = makeDoors({
      claims: [claimed([toIdentify(1), toIdentify(2)])],
    });
    const port = provider({
      identify: () => ({ errorCode: "provider_timeout", outcome: "failed" }),
    });
    const result = await step(doors, port);
    expect(port.identify).toHaveBeenCalledTimes(2);
    expect(doors.recordMarketCompanyEnrichmentIdentity).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      excluded: [id(1), id(2)],
      outcome: "continue",
    });
  });

  it("sleeps through a short retry-after of a refused call and stops for the day on a long one", async () => {
    const short = await step(
      makeDoors({ claims: [claimed([known(1)])] }),
      provider({
        fetch: () => ({
          errorCode: "provider_rate_limited",
          outcome: "refused",
          retryAfterMs: 120_000,
        }),
      }),
    );
    expect(short).toMatchObject({
      excluded: [],
      outcome: "sleep",
      sleepUntil: "2026-11-29T10:02:00.000Z",
    });
    const long = await step(
      makeDoors({ claims: [claimed([known(1)])] }),
      provider({
        fetch: () => ({
          errorCode: "provider_rate_limited",
          outcome: "refused",
          retryAfterMs: 3_600_001,
        }),
      }),
    );
    expect(long).toMatchObject({
      outcome: "stopped",
      stopReason: "provider_rate_limited",
    });
  });

  it("settles an unreadable answer, a charged failure and a call never sent without stopping", async () => {
    const outcomes: MarketCompanyEnrichmentFetchOutcome[] = [
      {
        creditsUsedMilli: null,
        errorCode: "provider_response_malformed",
        outcome: "ambiguous",
      },
      {
        creditsUsedMilli: 1500,
        errorCode: "provider_unavailable",
        outcome: "failed",
      },
      { errorCode: "provider_invalid_request", outcome: "not_sent" },
    ];
    let call = 0;
    const doors = makeDoors({
      claims: [claimed([known(1), known(2), known(3)])],
    });
    const result = await step(
      doors,
      provider({
        fetch: () => {
          const outcome = outcomes[call];
          call += 1;
          return outcome!;
        },
      }),
    );
    expect(
      doors.recordMarketCompanyEnrichment.mock.calls.map(
        ([command]) => command.outcome,
      ),
    ).toEqual(["ambiguous", "failed", "not_sent"]);
    expect(result).toMatchObject({
      counts: { ambiguous: 1, failed: 1 },
      outcome: "continue",
    });
  });

  it("settles a call whose provider threw as unreadable, since it may have been charged", async () => {
    const doors = makeDoors({ claims: [claimed([known(1)])] });
    const port = provider({
      fetch: () => {
        throw new Error("socket hang up");
      },
    });
    await step(doors, port);
    expect(doors.recordMarketCompanyEnrichment).toHaveBeenCalledWith({
      creditsUsedMilli: null,
      errorCode: "provider_unavailable",
      fetchId: id(501),
      outcome: "ambiguous",
    });
  });

  it("throws after three unreadable answers in a row, so the workflow retries after a pause", async () => {
    const doors = makeDoors({
      claims: [claimed([known(1), known(2), known(3), known(4)])],
    });
    const port = provider({
      fetch: () => ({
        creditsUsedMilli: null,
        errorCode: "provider_timeout",
        outcome: "ambiguous",
      }),
    });
    await expect(step(doors, port)).rejects.toThrow(
      "market_company_enrichment_provider_degraded",
    );
    expect(port.fetchEnrichment).toHaveBeenCalledTimes(3);
  });

  it("falls back to an unreadable answer at the reserve when a paid answer cannot be recorded as it is", async () => {
    const doors = makeDoors({
      claims: [claimed([known(1)])],
      record: (command) =>
        command.outcome === "completed"
          ? { outcome: "invalid_request", rowsAdded: null }
          : { outcome: "recorded", rowsAdded: null },
    });
    const result = await step(
      doors,
      provider({ fetch: () => accepted(emptyAnswer, 1750) }),
    );
    expect(
      doors.recordMarketCompanyEnrichment.mock.calls.map(
        ([command]) => command.outcome,
      ),
    ).toEqual(["completed", "ambiguous"]);
    expect(result.counts).toMatchObject({ ambiguous: 1, fetched: 0 });
    // The credits the provider reported for the paid answer stay on the fallback, so the charge is the
    // reported one and not the reserve.
    expect(doors.recordMarketCompanyEnrichment.mock.calls[1]![0]).toMatchObject(
      { creditsUsedMilli: 1750, outcome: "ambiguous" },
    );
  });

  it("keeps an unreported charge unreported on the fallback", async () => {
    const doors = makeDoors({
      claims: [claimed([known(1)])],
      record: (command) =>
        command.outcome === "completed"
          ? { outcome: "invalid_request", rowsAdded: null }
          : { outcome: "recorded", rowsAdded: null },
    });
    await step(doors, provider({ fetch: () => accepted(emptyAnswer, null) }));
    expect(doors.recordMarketCompanyEnrichment.mock.calls[1]![0]).toMatchObject(
      { creditsUsedMilli: null, outcome: "ambiguous" },
    );
  });

  it("throws when even the fallback is refused, and when the fetch has gone missing", async () => {
    await expect(
      step(
        makeDoors({
          claims: [claimed([known(1)])],
          record: () => ({ outcome: "invalid_request", rowsAdded: null }),
        }),
        provider(),
      ),
    ).rejects.toThrow("market_company_enrichment_settlement_refused");
    await expect(
      step(
        makeDoors({
          claims: [claimed([known(1)])],
          record: () => ({ outcome: "not_found", rowsAdded: null }),
        }),
        provider(),
      ),
    ).rejects.toThrow("market_company_enrichment_fetch_missing");
  });

  it("counts the calls a claim interrupted, and ends the run when nothing is left", async () => {
    const result = await step(
      makeDoors({ claims: [claimed([], 2)] }),
      provider(),
    );
    expect(result).toMatchObject({
      counts: { interrupted: 2 },
      excluded: [],
      outcome: "done",
      stopReason: "nothing_left",
    });
  });

  it("propagates a door that throws, so the workflow retries the step", async () => {
    const doors = makeDoors({ claims: [claimed([known(1)])] });
    doors.recordMarketCompanyEnrichment.mockRejectedValueOnce(
      new Error("database_unavailable"),
    );
    await expect(step(doors, provider())).rejects.toThrow(
      "database_unavailable",
    );
    const begin = makeDoors({ claims: [claimed([known(1)])] });
    begin.beginMarketCompanyEnrichment.mockRejectedValueOnce(
      new Error("database_unavailable"),
    );
    await expect(step(begin, provider())).rejects.toThrow(
      "database_unavailable",
    );
  });

  it("bounds the answer before it is recorded", async () => {
    const doors = makeDoors({ claims: [claimed([known(1)])] });
    const port = provider({
      fetch: () =>
        accepted({
          droppedCount: 0,
          functionHeadcount: [
            { headcount: 10, observedOn: "2026-10-05", providerLabel: "Sales" },
            { headcount: 12, observedOn: "2026-10-26", providerLabel: "Sales" },
            {
              headcount: 3,
              observedOn: "2026-10-26",
              providerLabel: "Pottery",
            },
          ],
          functionHeadcountStatus: "stored",
          fundingRounds: [
            {
              amountUsd: 5_000_000,
              announcedOn: "2025-06-01",
              leadInvestors: null,
              roundType: "series_a",
            },
            {
              amountUsd: 7,
              announcedOn: "2025-06-01",
              leadInvestors: null,
              roundType: "series_a",
            },
            {
              amountUsd: 1,
              announcedOn: "2030-01-01",
              leadInvestors: null,
              roundType: "seed",
            },
          ],
          fundingStatus: "stored",
          openJobs: [{ observedOn: "2026-09-12", openJobs: 14 }],
          openJobsStatus: "stored",
        }),
    });
    await step(doors, port);
    const recorded = doors.recordMarketCompanyEnrichment.mock.calls[0]![0];
    expect(recorded).toMatchObject({ outcome: "completed" });
    if (recorded.outcome !== "completed") throw new Error("not completed");
    expect(recorded.observations).toEqual({
      droppedCount: 2,
      functionHeadcount: [
        {
          functionKey: "other",
          headcount: 3,
          observedOn: "2026-10-26",
          periodMonth: "2026-10-01",
          providerLabel: "Pottery",
        },
        {
          functionKey: "sales",
          headcount: 12,
          observedOn: "2026-10-26",
          periodMonth: "2026-10-01",
          providerLabel: "Sales",
        },
      ],
      functionHeadcountStatus: "stored",
      fundingRounds: [
        {
          amountUsd: 5_000_000,
          announcedOn: "2025-06-01",
          leadInvestors: null,
          roundKey: "2025-06-01:series_a",
          roundType: "series_a",
        },
      ],
      fundingStatus: "stored",
      openJobs: [
        { observedOn: "2026-09-12", openJobs: 14, periodMonth: "2026-09-01" },
      ],
      openJobsStatus: "stored",
    });
  });

  it("carries no personal data in a recorded payload or a step result", async () => {
    const doors = makeDoors({
      claims: [claimed([toIdentify(1), known(2), known(3)])],
    });
    const port = provider({
      fetch: (crustCompanyId) =>
        crustCompanyId === "1003"
          ? {
              errorCode: "provider_timeout",
              outcome: "ambiguous",
              creditsUsedMilli: null,
            }
          : accepted({
              ...emptyAnswer,
              fundingRounds: [
                {
                  amountUsd: 5_000_000,
                  announcedOn: "2025-06-01",
                  // The adapter withholds a name it cannot prove is a firm; a name that reached the
                  // application would be a defect of the adapter, and is never invented here.
                  leadInvestors: null,
                  roundType: "series_a",
                },
              ],
            }),
      identify: () => ({
        candidates: [candidateOf("1001")],
        outcome: "accepted",
      }),
    });
    const result = await step(doors, port);
    // The text detectors read a figure or a date in a payload as a phone number, so the recorded answers
    // are checked for what must not be in them instead: no address, no link, no sentinel, and only
    // strings of the closed forms an answer holds.
    const recordedAnswers = doors.recordMarketCompanyEnrichment.mock.calls.map(
      ([command]) => command,
    );
    const quiet = [
      result,
      ...doors.recordMarketCompanyEnrichmentIdentity.mock.calls.map(
        ([command]) => command,
      ),
      ...doors.beginMarketCompanyEnrichment.mock.calls.map(
        ([command]) => command,
      ),
    ];
    for (const surface of quiet) {
      expect(findPersonalDataMatches(JSON.stringify(surface))).toEqual([]);
    }
    const strings = (value: unknown): string[] =>
      typeof value === "string"
        ? [value]
        : Array.isArray(value)
          ? value.flatMap(strings)
          : typeof value === "object" && value !== null
            ? Object.values(value).flatMap(strings)
            : [];
    const identities =
      doors.recordMarketCompanyEnrichmentIdentity.mock.calls.map(
        ([command]) => command,
      );
    for (const surface of identities) {
      // The industries Crustdata listed are free text kept on the company, as the backfill keeps them.
      expect(JSON.stringify(surface)).not.toContain(canaryName);
    }
    for (const surface of [
      result,
      ...doors.beginMarketCompanyEnrichment.mock.calls.map(
        ([command]) => command,
      ),
    ]) {
      expect(findUnsafeEventValues(surface)).toEqual([]);
    }
    for (const surface of [...quiet, ...recordedAnswers]) {
      for (const text of strings(surface)) {
        expect(text).toMatch(/^[A-Za-z0-9_:.+-]{1,64}$/u);
        for (const word of [
          canaryName,
          canaryDomain,
          privateInvestor,
          privateNews,
          privatePeople,
        ]) {
          expect(text).not.toContain(word);
        }
      }
    }
    expect(recordedAnswers.length).toBe(3);
    expect(Object.keys(result).sort()).toEqual([
      "counts",
      "excluded",
      "outcome",
      "sleepUntil",
      "stopReason",
    ]);
  });
});
