import { describe, expect, it, vi } from "vitest";

import {
  decideMarketCompanyIdentity,
  deadLetterMarketHeadcountBackfill,
  marketHeadcountIdentifyConfidenceFloor,
  pauseMarketHeadcountBackfillForTheDay,
  runMarketHeadcountBackfillStep,
  selectStorableHeadcountPoints,
  type AdmitMarketBackfillFetchPortResult,
  type ClaimMarketHeadcountBackfillPortResult,
  type MarketHeadcountBackfillStepDependencies,
  type MarketHeadcountFetchOutcome,
  type MarketHeadcountHistoryPort,
  type MarketHeadcountIdentifyCandidate,
  type MarketHeadcountIdentifyOutcome,
  type RecordMarketCompanyIdentityCommand,
  type SettleMarketHeadcountFetchCommand,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const jobId = id(1);
const outboxEventId = id(2);
const claimToken = id(3);
const correlationId = id(4);
const companyA = id(11);
const companyB = id(12);
const companyC = id(13);

// Text that must never reach a step result.
const canaryName = "Canary Payments Quartz";
const canaryDomain = "canaryquartz.example";
const canaryIndustry = "Canary Industry Quartz";

const candidate = (
  overrides: Partial<MarketHeadcountIdentifyCandidate> = {},
): MarketHeadcountIdentifyCandidate =>
  Object.freeze({
    confidence: 0.95,
    crustCompanyId: "900101",
    domain: canaryDomain,
    industries: Object.freeze([canaryIndustry]),
    ...overrides,
  });

describe("decideMarketCompanyIdentity", () => {
  it("fixes the floor at 0.8", () => {
    expect(marketHeadcountIdentifyConfidenceFloor).toBe(0.8);
  });

  it("resolves exactly one candidate at the floor", () => {
    const only = candidate({ confidence: 0.8 });
    expect(decideMarketCompanyIdentity([only], null)).toEqual({
      outcome: "resolved",
      candidate: only,
    });
  });

  it("finds no confident match without a candidate at the floor", () => {
    const expected = {
      outcome: "unresolved",
      reasonCode: "no_confident_match",
    };
    expect(decideMarketCompanyIdentity([], null)).toEqual(expected);
    expect(
      decideMarketCompanyIdentity(
        [candidate({ confidence: 0.799 }), candidate({ confidence: 0.2 })],
        canaryDomain,
      ),
    ).toEqual(expected);
  });

  it("ignores a candidate below the floor beside one at it", () => {
    const confident = candidate({ crustCompanyId: "900101", confidence: 0.9 });
    const weak = candidate({ crustCompanyId: "900202", confidence: 0.5 });
    expect(decideMarketCompanyIdentity([weak, confident], null)).toEqual({
      outcome: "resolved",
      candidate: confident,
    });
  });

  it("does not let the domain override a lone confident candidate", () => {
    const only = candidate({ domain: "elsewhere.example" });
    expect(decideMarketCompanyIdentity([only], canaryDomain)).toEqual({
      outcome: "resolved",
      candidate: only,
    });
  });

  it("calls several confident candidates ambiguous without a domain", () => {
    expect(
      decideMarketCompanyIdentity(
        [
          candidate({ crustCompanyId: "900101" }),
          candidate({ crustCompanyId: "900202" }),
        ],
        null,
      ),
    ).toEqual({ outcome: "unresolved", reasonCode: "ambiguous_match" });
  });

  it("breaks a tie by the one candidate whose primary domain is the company's", () => {
    const right = candidate({
      crustCompanyId: "900202",
      domain: "https://www.CanaryQuartz.example/about",
    });
    const wrong = candidate({
      crustCompanyId: "900101",
      domain: "other.example",
    });
    expect(
      decideMarketCompanyIdentity([wrong, right], "www.canaryquartz.example"),
    ).toEqual({ outcome: "resolved", candidate: right });
  });

  it("stays ambiguous when the domain separates none, or two", () => {
    const left = candidate({ crustCompanyId: "900101", domain: "a.example" });
    const rightOne = candidate({
      crustCompanyId: "900202",
      domain: "b.example",
    });
    const expected = { outcome: "unresolved", reasonCode: "ambiguous_match" };
    expect(decideMarketCompanyIdentity([left, rightOne], "c.example")).toEqual(
      expected,
    );
    expect(
      decideMarketCompanyIdentity(
        [left, candidate({ crustCompanyId: "900303", domain: "a.example" })],
        "a.example",
      ),
    ).toEqual(expected);
    expect(
      decideMarketCompanyIdentity(
        [left, candidate({ crustCompanyId: "900303", domain: null })],
        "not a domain",
      ),
    ).toEqual(expected);
  });

  it("does not promote a candidate below the floor by its domain", () => {
    const confidentA = candidate({
      crustCompanyId: "900101",
      domain: "a.example",
    });
    const confidentB = candidate({
      crustCompanyId: "900202",
      domain: "b.example",
    });
    const weakMatch = candidate({
      crustCompanyId: "900303",
      confidence: 0.5,
      domain: "c.example",
    });
    expect(
      decideMarketCompanyIdentity(
        [confidentA, confidentB, weakMatch],
        "c.example",
      ),
    ).toEqual({ outcome: "unresolved", reasonCode: "ambiguous_match" });
  });

  it("counts one Crustdata id named twice once, at its best confidence", () => {
    const high = candidate({ confidence: 0.99 });
    expect(
      decideMarketCompanyIdentity(
        [candidate({ confidence: 0.85 }), high],
        null,
      ),
    ).toEqual({ outcome: "resolved", candidate: high });
  });
});

describe("selectStorableHeadcountPoints", () => {
  const today = new Date("2026-11-22T10:00:00.000Z");

  it("keeps ordered points the settle door accepts", () => {
    const points = [
      { headcount: 0, observedOn: "1990-01-01" },
      { headcount: 40, observedOn: "2021-07-26" },
      { headcount: 10_000_000, observedOn: "2026-11-23" },
    ];
    expect(selectStorableHeadcountPoints(points, today)).toEqual({
      droppedCount: 0,
      points,
    });
  });

  it("drops a day outside 1990 to tomorrow, a headcount outside range and a repeated day", () => {
    const kept = { headcount: 40, observedOn: "2021-07-26" };
    expect(
      selectStorableHeadcountPoints(
        [
          { headcount: 5, observedOn: "1989-12-31" },
          { headcount: 5, observedOn: "2026-11-24" },
          { headcount: -1, observedOn: "2021-01-04" },
          { headcount: 10_000_001, observedOn: "2021-01-11" },
          { headcount: 1.5, observedOn: "2021-01-18" },
          kept,
          { headcount: 99, observedOn: "2021-07-26" },
        ],
        today,
      ),
    ).toEqual({ droppedCount: 6, points: [kept] });
  });

  it("keeps the latest 5000 points of a longer series", () => {
    const start = Date.UTC(2000, 0, 1);
    const points = Array.from({ length: 5_003 }, (_unused, index) => ({
      headcount: index,
      observedOn: new Date(start + index * 86_400_000)
        .toISOString()
        .slice(0, 10),
    }));
    const selected = selectStorableHeadcountPoints(points, today);
    expect(selected.droppedCount).toBe(3);
    expect(selected.points).toHaveLength(5_000);
    expect(selected.points[0]).toEqual(points[3]);
    expect(selected.points.at(-1)).toEqual(points[5_002]);
  });
});

// ---------------------------------------------------------------------------
// The step
// ---------------------------------------------------------------------------

type AdmissionScript = Readonly<
  Record<string, readonly AdmitMarketBackfillFetchPortResult[]>
>;

const noAdmission = Object.freeze({
  companyDomain: null,
  companyName: null,
  crustCompanyId: null,
  fetchId: null,
  nextEligibleAt: null,
});

const admission = (
  outcome: AdmitMarketBackfillFetchPortResult["outcome"],
  fields: Partial<AdmitMarketBackfillFetchPortResult> = {},
): AdmitMarketBackfillFetchPortResult =>
  Object.freeze({ ...noAdmission, outcome, ...fields });

const identifyAdmitted = (
  name = canaryName,
  domain: string | null = canaryDomain,
) => admission("admitted", { companyDomain: domain, companyName: name });
const fetchAdmitted = (fetchId: string, crustCompanyId = "900101") =>
  admission("admitted", { crustCompanyId, fetchId });

type Harness = Readonly<{
  dependencies: MarketHeadcountBackfillStepDependencies;
  calls: string[];
  admits: { company: string; endpoint: string }[];
  records: RecordMarketCompanyIdentityCommand[];
  settlements: SettleMarketHeadcountFetchCommand[];
  completions: (string | null)[];
  sleeps: number[];
  identifyNames: string[];
  fetchIds: string[];
}>;

function harness(
  options: {
    claim?: ClaimMarketHeadcountBackfillPortResult;
    admissions?: AdmissionScript;
    identify?: (name: string) => MarketHeadcountIdentifyOutcome;
    fetch?: (id: string) => MarketHeadcountFetchOutcome;
    record?: (
      command: RecordMarketCompanyIdentityCommand,
    ) => "resolved" | "unresolved" | "duplicate" | "stale" | "left_pending";
    settle?: (
      command: SettleMarketHeadcountFetchCommand,
      attempt: number,
    ) => { outcome: string; pointCount: number | null };
    release?: "released" | "stale";
    complete?: string;
    now?: () => Date;
    budgetMilliseconds?: number;
  } = {},
): Harness {
  const calls: string[] = [];
  const admits: { company: string; endpoint: string }[] = [];
  const records: RecordMarketCompanyIdentityCommand[] = [];
  const settlements: SettleMarketHeadcountFetchCommand[] = [];
  const completions: (string | null)[] = [];
  const sleeps: number[] = [];
  const identifyNames: string[] = [];
  const fetchIds: string[] = [];
  const queues = new Map(
    Object.entries(options.admissions ?? {}).map(([key, value]) => [
      key,
      [...value],
    ]),
  );
  const history: MarketHeadcountHistoryPort = {
    identify: async (name) => {
      calls.push("identify");
      identifyNames.push(name);
      return (
        options.identify?.(name) ?? { outcome: "accepted", candidates: [] }
      );
    },
    fetchHistory: async (crustCompanyId) => {
      calls.push("fetch");
      fetchIds.push(crustCompanyId);
      return (
        options.fetch?.(crustCompanyId) ?? {
          outcome: "accepted",
          creditsUsedMilli: 2_000,
          points: [],
        }
      );
    },
  };
  const dependencies = {
    doors: {
      claimMarketHeadcountBackfill: vi.fn(
        async () =>
          options.claim ?? {
            outcome: "claimed" as const,
            batchCompanyIds: [companyA],
            claimToken,
            leaseExpiresAt: "2026-11-22T10:11:00.000Z",
          },
      ),
      admitMarketBackfillFetch: vi.fn(
        async (command: { marketCompanyId: string; endpoint: string }) => {
          admits.push({
            company: command.marketCompanyId,
            endpoint: command.endpoint,
          });
          const next = queues.get(
            `${command.marketCompanyId}:${command.endpoint}`,
          );
          const scripted = next?.shift();
          if (scripted !== undefined) return scripted;
          return command.endpoint === "identify"
            ? identifyAdmitted()
            : fetchAdmitted(id(900));
        },
      ),
      recordMarketCompanyIdentity: vi.fn(
        async (command: RecordMarketCompanyIdentityCommand) => {
          records.push(command);
          return {
            outcome:
              options.record?.(command) ??
              (command.outcome === "resolved" ? "resolved" : "unresolved"),
          };
        },
      ),
      settleMarketHeadcountFetch: vi.fn(
        async (command: SettleMarketHeadcountFetchCommand) => {
          settlements.push(command);
          const answered = options.settle?.(command, settlements.length) ?? {
            outcome: command.outcome,
            pointCount:
              command.outcome === "completed" ? command.points.length : null,
          };
          return answered as never;
        },
      ),
      releaseMarketHeadcountBackfill: vi.fn(async () => ({
        outcome: options.release ?? ("released" as const),
      })),
      completeMarketHeadcountBackfill: vi.fn(
        async (command: { stopReason: string | null }) => {
          completions.push(command.stopReason);
          return {
            outcome:
              options.complete ??
              (command.stopReason === null
                ? "completed"
                : command.stopReason === "ceiling_reached"
                  ? "ceiling_reached"
                  : command.stopReason === "cap_reached" ||
                      command.stopReason === "daily_limit_reached"
                    ? "waiting_for_cap"
                    : "failed"),
          } as never;
        },
      ),
    },
    history,
    now: options.now ?? (() => new Date("2026-11-22T10:00:00.000Z")),
    sleep: async (milliseconds: number) => {
      sleeps.push(milliseconds);
    },
    ...(options.budgetMilliseconds === undefined
      ? {}
      : { budgetMilliseconds: options.budgetMilliseconds }),
  } satisfies MarketHeadcountBackfillStepDependencies;
  return {
    admits,
    calls,
    completions,
    dependencies,
    fetchIds,
    identifyNames,
    records,
    settlements,
    sleeps,
  };
}

const command = (afterMarketCompanyId: string | null = null) => ({
  afterMarketCompanyId,
  correlationId,
  jobId,
  outboxEventId,
});

const zeroCounts = {
  companies: 0,
  duplicates: 0,
  failed: 0,
  fetched: 0,
  identified: 0,
  identifyFailed: 0,
  points: 0,
  pointsDropped: 0,
  refused: 0,
  uncertain: 0,
  unresolved: 0,
};

const resolvedIdentity = (crustCompanyId = "900101") => ({
  outcome: "accepted" as const,
  candidates: [candidate({ crustCompanyId })],
});

describe("runMarketHeadcountBackfillStep claim", () => {
  it("answers busy with the lease end and touches nothing", async () => {
    const run = harness({
      claim: { outcome: "busy", retryAt: "2026-11-22T10:11:00.000Z" },
    });
    expect(
      await runMarketHeadcountBackfillStep(run.dependencies, command(companyA)),
    ).toEqual({
      counts: zeroCounts,
      cursor: companyA,
      finalStatus: null,
      outcome: "busy",
      retryAt: "2026-11-22T10:11:00.000Z",
      sleepUntil: null,
      stopReason: null,
    });
    expect(run.admits).toEqual([]);
    expect(run.completions).toEqual([]);
  });

  it.each(["stale", "not_found"] as const)(
    "answers %s and does nothing",
    async (outcome) => {
      const run = harness({ claim: { outcome } });
      const result = await runMarketHeadcountBackfillStep(
        run.dependencies,
        command(),
      );
      expect(result.outcome).toBe(outcome);
      expect(run.admits).toEqual([]);
      expect(
        run.dependencies.doors.releaseMarketHeadcountBackfill,
      ).not.toHaveBeenCalled();
    },
  );

  it("completes the job when no company is left in scope", async () => {
    const run = harness({
      claim: {
        outcome: "claimed",
        batchCompanyIds: [],
        claimToken,
        leaseExpiresAt: "2026-11-22T10:11:00.000Z",
      },
    });
    expect(
      await runMarketHeadcountBackfillStep(run.dependencies, command(companyB)),
    ).toEqual({
      counts: zeroCounts,
      cursor: companyB,
      finalStatus: "completed",
      outcome: "finished",
      retryAt: null,
      sleepUntil: null,
      stopReason: null,
    });
    expect(run.completions).toEqual([null]);
    expect(
      run.dependencies.doors.releaseMarketHeadcountBackfill,
    ).not.toHaveBeenCalled();
  });

  it("passes the cursor and the event's ids to the claim", async () => {
    const run = harness();
    await runMarketHeadcountBackfillStep(run.dependencies, command(companyC));
    expect(
      run.dependencies.doors.claimMarketHeadcountBackfill,
    ).toHaveBeenCalledWith({
      afterMarketCompanyId: companyC,
      jobId,
      outboxEventId,
    });
  });
});

describe("runMarketHeadcountBackfillStep identify", () => {
  it("sends the name the door answered and records one confident match", async () => {
    const run = harness({
      identify: () => resolvedIdentity(),
      fetch: () => ({
        outcome: "accepted",
        creditsUsedMilli: 2_000,
        points: [
          { headcount: 40, observedOn: "2021-07-26" },
          { headcount: 41, observedOn: "2021-08-02" },
        ],
      }),
      admissions: {
        [`${companyA}:company_enrich`]: [fetchAdmitted(id(901))],
      },
    });
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.identifyNames).toEqual([canaryName]);
    expect(run.records).toEqual([
      {
        claimToken,
        confidence: 0.95,
        crustCompanyId: "900101",
        industries: [canaryIndustry],
        jobId,
        marketCompanyId: companyA,
        outcome: "resolved",
      },
    ]);
    expect(run.fetchIds).toEqual(["900101"]);
    expect(run.settlements).toEqual([
      {
        claimToken,
        creditsUsedMilli: 2_000,
        fetchId: id(901),
        jobId,
        outcome: "completed",
        points: [
          { headcount: 40, observedOn: "2021-07-26" },
          { headcount: 41, observedOn: "2021-08-02" },
        ],
      },
    ]);
    expect(result).toEqual({
      counts: {
        ...zeroCounts,
        companies: 1,
        fetched: 1,
        identified: 1,
        points: 2,
      },
      cursor: companyA,
      finalStatus: null,
      outcome: "continue",
      retryAt: null,
      sleepUntil: null,
      stopReason: null,
    });
  });

  it("skips the identify call for a company that already has its Crustdata id", async () => {
    const run = harness({
      admissions: {
        [`${companyA}:identify`]: [admission("already_identified")],
        [`${companyA}:company_enrich`]: [fetchAdmitted(id(901), "900777")],
      },
    });
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.calls).toEqual(["fetch"]);
    expect(run.fetchIds).toEqual(["900777"]);
    expect(run.records).toEqual([]);
    expect(result.counts).toEqual({ ...zeroCounts, companies: 1, fetched: 1 });
  });

  it.each([
    [
      "no candidate at the floor",
      { outcome: "accepted", candidates: [candidate({ confidence: 0.6 })] },
      "no_confident_match",
    ],
    [
      "two candidates the domain cannot separate",
      {
        outcome: "accepted",
        candidates: [
          candidate({ crustCompanyId: "900101", domain: "a.example" }),
          candidate({ crustCompanyId: "900202", domain: "b.example" }),
        ],
      },
      "ambiguous_match",
    ],
    [
      "a name the wire literal rule refuses",
      { outcome: "name_refused" },
      "name_refused",
    ],
  ] as const)(
    "ends a company with %s as not found and makes no paid call",
    async (_label, answer, reasonCode) => {
      const run = harness({ identify: () => answer });
      const result = await runMarketHeadcountBackfillStep(
        run.dependencies,
        command(),
      );
      expect(run.records).toEqual([
        {
          claimToken,
          jobId,
          marketCompanyId: companyA,
          outcome: "unresolved",
          reasonCode,
        },
      ]);
      expect(run.admits).toEqual([{ company: companyA, endpoint: "identify" }]);
      expect(run.fetchIds).toEqual([]);
      expect(run.settlements).toEqual([]);
      expect(result.counts).toEqual({
        ...zeroCounts,
        companies: 1,
        unresolved: 1,
      });
    },
  );

  it("counts a Crustdata id another company holds and goes no further", async () => {
    const run = harness({
      identify: () => resolvedIdentity(),
      record: () => "duplicate",
    });
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.admits).toEqual([{ company: companyA, endpoint: "identify" }]);
    expect(run.fetchIds).toEqual([]);
    expect(result.counts).toEqual({
      ...zeroCounts,
      companies: 1,
      duplicates: 1,
    });
  });

  it("leaves a company pending when identify failed and records nothing", async () => {
    const run = harness({
      identify: () => ({
        outcome: "failed",
        errorCode: "provider_unavailable",
      }),
    });
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.records).toEqual([]);
    expect(run.fetchIds).toEqual([]);
    expect(result.counts).toEqual({
      ...zeroCounts,
      companies: 1,
      identifyFailed: 1,
    });
    expect(result.outcome).toBe("continue");
  });

  it("treats an adapter that throws as a failed identify", async () => {
    const run = harness();
    const dependencies = {
      ...run.dependencies,
      history: {
        ...run.dependencies.history,
        identify: async () => {
          throw new Error("adapter bug");
        },
      },
    };
    const result = await runMarketHeadcountBackfillStep(
      dependencies,
      command(),
    );
    expect(result.counts).toEqual({
      ...zeroCounts,
      companies: 1,
      identifyFailed: 1,
    });
  });

  it.each([
    "provider_not_configured",
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_not_entitled",
    "provider_endpoint_unavailable",
  ] as const)(
    "ends the request on an identify failure of %s",
    async (errorCode) => {
      const run = harness({
        claim: {
          outcome: "claimed",
          batchCompanyIds: [companyA, companyB],
          claimToken,
          leaseExpiresAt: "2026-11-22T10:11:00.000Z",
        },
        identify: () => ({ outcome: "failed", errorCode }),
      });
      const result = await runMarketHeadcountBackfillStep(
        run.dependencies,
        command(),
      );
      expect(run.completions).toEqual([errorCode]);
      expect(run.identifyNames).toHaveLength(1);
      expect(result).toMatchObject({
        finalStatus: "failed",
        outcome: "finished",
        stopReason: errorCode,
      });
    },
  );

  it("reports a stale claim at the record door without releasing or completing", async () => {
    const run = harness({
      identify: () => resolvedIdentity(),
      record: () => "stale",
    });
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(result.outcome).toBe("stale");
    expect(run.completions).toEqual([]);
    expect(
      run.dependencies.doors.releaseMarketHeadcountBackfill,
    ).not.toHaveBeenCalled();
  });
});

describe("runMarketHeadcountBackfillStep paid fetch", () => {
  const withFetch = (fetch: (id: string) => MarketHeadcountFetchOutcome) =>
    harness({
      identify: () => resolvedIdentity(),
      fetch,
      admissions: {
        [`${companyA}:company_enrich`]: [fetchAdmitted(id(901))],
      },
    });

  it("settles a fetch with no reported credits as completed with none", async () => {
    const run = withFetch(() => ({
      outcome: "accepted",
      creditsUsedMilli: null,
      points: [],
    }));
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.settlements).toEqual([
      {
        claimToken,
        creditsUsedMilli: null,
        fetchId: id(901),
        jobId,
        outcome: "completed",
        points: [],
      },
    ]);
    expect(result.counts).toEqual({
      ...zeroCounts,
      companies: 1,
      fetched: 1,
      identified: 1,
    });
  });

  it("drops the points the door cannot store and counts them", async () => {
    const run = withFetch(() => ({
      outcome: "accepted",
      creditsUsedMilli: 2_000,
      points: [
        { headcount: 40, observedOn: "2021-07-26" },
        { headcount: -4, observedOn: "2021-08-02" },
        { headcount: 41, observedOn: "1980-01-01" },
      ],
    }));
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.settlements[0]).toMatchObject({
      outcome: "completed",
      points: [{ headcount: 40, observedOn: "2021-07-26" }],
    });
    expect(result.counts).toMatchObject({
      fetched: 1,
      points: 1,
      pointsDropped: 2,
    });
  });

  it("makes no retry of an answer nobody could read", async () => {
    const run = withFetch(() => ({
      outcome: "ambiguous",
      errorCode: "provider_timeout",
      creditsUsedMilli: null,
    }));
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.fetchIds).toEqual(["900101"]);
    expect(run.settlements).toEqual([
      {
        claimToken,
        creditsUsedMilli: null,
        errorCode: "provider_timeout",
        fetchId: id(901),
        jobId,
        outcome: "ambiguous",
      },
    ]);
    expect(result.counts).toEqual({
      ...zeroCounts,
      companies: 1,
      identified: 1,
      uncertain: 1,
    });
    expect(result.outcome).toBe("continue");
  });

  it("settles an adapter that throws as ambiguous and never calls again", async () => {
    const run = withFetch(() => ({
      outcome: "not_sent",
      errorCode: "provider_timeout",
    }));
    const dependencies = {
      ...run.dependencies,
      history: {
        ...run.dependencies.history,
        fetchHistory: async () => {
          throw new Error("adapter bug");
        },
      },
    };
    await runMarketHeadcountBackfillStep(dependencies, command());
    expect(run.settlements).toEqual([
      {
        claimToken,
        creditsUsedMilli: null,
        errorCode: "provider_unavailable",
        fetchId: id(901),
        jobId,
        outcome: "ambiguous",
      },
    ]);
  });

  it("settles a failed answer with its reported credits", async () => {
    const run = withFetch(() => ({
      outcome: "failed",
      errorCode: "provider_invalid_request",
      creditsUsedMilli: 2_000,
    }));
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.settlements).toEqual([
      {
        claimToken,
        creditsUsedMilli: 2_000,
        errorCode: "provider_invalid_request",
        fetchId: id(901),
        jobId,
        outcome: "failed",
      },
    ]);
    expect(result.counts).toMatchObject({ failed: 1, fetched: 0 });
  });

  it("settles a refusal with its cooldown, bounded to what the door accepts, and goes on", async () => {
    const run = withFetch(() => ({
      outcome: "refused",
      errorCode: "provider_rate_limited",
      retryAfterMs: 999_999_999,
    }));
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.settlements).toEqual([
      {
        claimToken,
        errorCode: "provider_rate_limited",
        fetchId: id(901),
        jobId,
        outcome: "refused",
        retryAfterMs: 86_400_250,
      },
    ]);
    expect(result.counts).toMatchObject({ refused: 1 });
    expect(result.outcome).toBe("continue");
  });

  it("settles a call that never left as not sent and goes on", async () => {
    const run = withFetch(() => ({
      outcome: "not_sent",
      errorCode: "provider_timeout",
    }));
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.settlements).toEqual([
      {
        claimToken,
        errorCode: "provider_timeout",
        fetchId: id(901),
        jobId,
        outcome: "not_sent",
      },
    ]);
    expect(result.outcome).toBe("continue");
  });

  it.each([
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_not_entitled",
    "provider_endpoint_unavailable",
  ] as const)(
    "settles a %s refusal, leaves the company pending and ends the request",
    async (errorCode) => {
      const run = harness({
        claim: {
          outcome: "claimed",
          batchCompanyIds: [companyA, companyB],
          claimToken,
          leaseExpiresAt: "2026-11-22T10:11:00.000Z",
        },
        identify: () => resolvedIdentity(),
        fetch: () => ({ outcome: "refused", errorCode, retryAfterMs: null }),
        admissions: {
          [`${companyA}:company_enrich`]: [fetchAdmitted(id(901))],
        },
      });
      const result = await runMarketHeadcountBackfillStep(
        run.dependencies,
        command(),
      );
      expect(run.settlements).toHaveLength(1);
      expect(run.settlements[0]).toMatchObject({
        outcome: "refused",
        errorCode,
      });
      expect(run.completions).toEqual([errorCode]);
      expect(run.admits.map((entry) => entry.company)).not.toContain(companyB);
      expect(result).toMatchObject({
        finalStatus: "failed",
        outcome: "finished",
        stopReason: errorCode,
      });
    },
  );

  it("ends the request when the key is missing, after settling the call as not sent", async () => {
    const run = withFetch(() => ({
      outcome: "not_sent",
      errorCode: "provider_not_configured",
    }));
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.settlements[0]).toMatchObject({
      errorCode: "provider_not_configured",
      outcome: "not_sent",
    });
    expect(result).toMatchObject({
      finalStatus: "failed",
      stopReason: "provider_not_configured",
    });
  });

  it("settles a stored-points refusal as ambiguous at the reserve instead of staying dispatching", async () => {
    const run = harness({
      identify: () => resolvedIdentity(),
      admissions: {
        [`${companyA}:company_enrich`]: [fetchAdmitted(id(901))],
      },
      settle: (settlement, attempt) =>
        attempt === 1
          ? { outcome: "invalid_request", pointCount: null }
          : { outcome: settlement.outcome, pointCount: null },
    });
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.settlements.map((settlement) => settlement.outcome)).toEqual([
      "completed",
      "ambiguous",
    ]);
    expect(run.settlements[1]).toEqual({
      claimToken,
      creditsUsedMilli: null,
      errorCode: "provider_response_malformed",
      fetchId: id(901),
      jobId,
      outcome: "ambiguous",
    });
    expect(result.counts).toMatchObject({ fetched: 0, uncertain: 1 });
  });

  it("throws when a refused settlement is not the stored points", async () => {
    const run = harness({
      identify: () => resolvedIdentity(),
      fetch: () => ({
        outcome: "ambiguous",
        errorCode: "provider_timeout",
        creditsUsedMilli: null,
      }),
      admissions: {
        [`${companyA}:company_enrich`]: [fetchAdmitted(id(901))],
      },
      settle: () => ({ outcome: "invalid_request", pointCount: null }),
    });
    await expect(
      runMarketHeadcountBackfillStep(run.dependencies, command()),
    ).rejects.toThrow("market_headcount_backfill_settlement_refused");
  });

  it("reports a stale claim at settlement without completing", async () => {
    const run = harness({
      identify: () => resolvedIdentity(),
      admissions: {
        [`${companyA}:company_enrich`]: [fetchAdmitted(id(901))],
      },
      settle: () => ({ outcome: "stale", pointCount: null }),
    });
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(result.outcome).toBe("stale");
    expect(run.completions).toEqual([]);
  });
});

describe("runMarketHeadcountBackfillStep limits", () => {
  const twoCompanies = {
    outcome: "claimed",
    batchCompanyIds: [companyA, companyB],
    claimToken,
    leaseExpiresAt: "2026-11-22T10:11:00.000Z",
  } as const;

  it.each([
    ["ceiling_reached", "ceiling_reached"],
    ["cap_reached", "waiting_for_cap"],
    ["daily_limit_reached", "waiting_for_cap"],
  ] as const)(
    "stops the batch at %s, completes the job with that reason and leaves the next company alone",
    async (outcome, finalStatus) => {
      const run = harness({
        claim: twoCompanies,
        identify: () => resolvedIdentity(),
        admissions: { [`${companyA}:company_enrich`]: [admission(outcome)] },
      });
      const result = await runMarketHeadcountBackfillStep(
        run.dependencies,
        command(),
      );
      expect(run.completions).toEqual([outcome]);
      expect(run.fetchIds).toEqual([]);
      expect(run.settlements).toEqual([]);
      expect(run.admits).toEqual([
        { company: companyA, endpoint: "identify" },
        { company: companyA, endpoint: "company_enrich" },
      ]);
      expect(result).toEqual({
        counts: { ...zeroCounts, identified: 1 },
        cursor: null,
        finalStatus,
        outcome: "finished",
        retryAt: null,
        sleepUntil: null,
        stopReason: outcome,
      });
      expect(
        run.dependencies.doors.releaseMarketHeadcountBackfill,
      ).not.toHaveBeenCalled();
    },
  );

  it("stops the day exactly like the cap when the backfill's daily limit is reached", async () => {
    const stopped = async (outcome: "cap_reached" | "daily_limit_reached") => {
      const run = harness({
        claim: twoCompanies,
        identify: () => resolvedIdentity(),
        admissions: { [`${companyA}:company_enrich`]: [admission(outcome)] },
      });
      const result = await runMarketHeadcountBackfillStep(
        run.dependencies,
        command(),
      );
      return {
        admits: run.admits,
        finalStatus: result.finalStatus,
        outcome: result.outcome,
      };
    };
    expect(await stopped("daily_limit_reached")).toEqual(
      await stopped("cap_reached"),
    );
  });

  it("keeps what was fetched before the cap and continues from the last company on the next day", async () => {
    const run = harness({
      claim: twoCompanies,
      identify: () => resolvedIdentity(),
      admissions: {
        [`${companyA}:company_enrich`]: [fetchAdmitted(id(901))],
        [`${companyB}:company_enrich`]: [admission("cap_reached")],
      },
    });
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.settlements).toHaveLength(1);
    expect(run.completions).toEqual(["cap_reached"]);
    expect(result.counts).toMatchObject({
      companies: 1,
      fetched: 1,
      identified: 2,
    });
    expect(result.cursor).toBe(companyA);
  });

  it.each(["already_dispatched", "not_eligible", "not_found"] as const)(
    "skips a company the door answers %s without a call",
    async (outcome) => {
      const run = harness({
        identify: () => resolvedIdentity(),
        admissions: { [`${companyA}:identify`]: [admission(outcome)] },
      });
      const result = await runMarketHeadcountBackfillStep(
        run.dependencies,
        command(),
      );
      expect(run.calls).toEqual([]);
      expect(result.counts).toEqual({ ...zeroCounts, companies: 1 });
      expect(result.outcome).toBe("continue");
    },
  );

  it("never asks to pay for a company the door says was paid for", async () => {
    const run = harness({
      identify: () => resolvedIdentity(),
      admissions: {
        [`${companyA}:company_enrich`]: [admission("already_dispatched")],
      },
    });
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.fetchIds).toEqual([]);
    expect(result.counts).toEqual({
      ...zeroCounts,
      companies: 1,
      identified: 1,
    });
  });

  it("answers stale at admission without releasing or completing", async () => {
    const run = harness({
      admissions: { [`${companyA}:identify`]: [admission("stale")] },
    });
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(result.outcome).toBe("stale");
    expect(run.completions).toEqual([]);
  });

  it("throws on an admission the door refused as invalid", async () => {
    const run = harness({
      admissions: { [`${companyA}:identify`]: [admission("invalid_request")] },
    });
    await expect(
      runMarketHeadcountBackfillStep(run.dependencies, command()),
    ).rejects.toThrow("market_headcount_backfill_admission_invalid");
  });

  it("throws on an admitted identify that names no company", async () => {
    const run = harness({
      admissions: { [`${companyA}:identify`]: [admission("admitted")] },
    });
    await expect(
      runMarketHeadcountBackfillStep(run.dependencies, command()),
    ).rejects.toThrow("market_headcount_backfill_admission_invalid");
  });

  it("yields before a company the step's budget cannot finish", async () => {
    let clock = Date.parse("2026-11-22T10:00:00.000Z");
    const run = harness({
      claim: twoCompanies,
      identify: () => {
        clock += 150_000;
        return { outcome: "accepted", candidates: [] };
      },
      now: () => new Date(clock),
    });
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.identifyNames).toHaveLength(1);
    expect(result).toMatchObject({
      counts: { ...zeroCounts, companies: 1, unresolved: 1 },
      cursor: companyA,
      outcome: "continue",
    });
    expect(
      run.dependencies.doors.releaseMarketHeadcountBackfill,
    ).toHaveBeenCalledOnce();
    expect(run.completions).toEqual([]);
  });

  it("reports a stale release without completing", async () => {
    const run = harness({ release: "stale" });
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(result.outcome).toBe("stale");
  });

  it("answers stale when the job already ended at completion", async () => {
    const run = harness({
      claim: {
        outcome: "claimed",
        batchCompanyIds: [],
        claimToken,
        leaseExpiresAt: "2026-11-22T10:11:00.000Z",
      },
      complete: "stale",
    });
    expect(
      (await runMarketHeadcountBackfillStep(run.dependencies, command()))
        .outcome,
    ).toBe("stale");
  });

  it("throws when completion is refused as invalid", async () => {
    const run = harness({
      claim: {
        outcome: "claimed",
        batchCompanyIds: [],
        claimToken,
        leaseExpiresAt: "2026-11-22T10:11:00.000Z",
      },
      complete: "invalid_request",
    });
    await expect(
      runMarketHeadcountBackfillStep(run.dependencies, command()),
    ).rejects.toThrow("market_headcount_backfill_complete_refused");
  });
});

describe("runMarketHeadcountBackfillStep pacing", () => {
  it("waits in the step for a short pacing wait and asks again", async () => {
    const run = harness({
      admissions: {
        [`${companyA}:identify`]: [
          admission("waiting", { nextEligibleAt: "2026-11-22T10:00:03.000Z" }),
          identifyAdmitted(),
        ],
      },
    });
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.sleeps).toEqual([3_000]);
    expect(run.admits.map((entry) => entry.endpoint)).toEqual([
      "identify",
      "identify",
    ]);
    expect(result.counts).toMatchObject({ companies: 1, unresolved: 1 });
  });

  it("hands a long pacing wait to the function, with the cursor before the company", async () => {
    const run = harness({
      claim: {
        outcome: "claimed",
        batchCompanyIds: [companyA, companyB],
        claimToken,
        leaseExpiresAt: "2026-11-22T10:11:00.000Z",
      },
      identify: () => ({ outcome: "accepted", candidates: [] }),
      admissions: {
        [`${companyB}:identify`]: [
          admission("waiting", { nextEligibleAt: "2026-11-22T10:05:00.000Z" }),
        ],
      },
    });
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.sleeps).toEqual([]);
    expect(result).toEqual({
      counts: { ...zeroCounts, companies: 1, unresolved: 1 },
      cursor: companyA,
      finalStatus: null,
      outcome: "sleep",
      retryAt: null,
      sleepUntil: "2026-11-22T10:05:00.000Z",
      stopReason: null,
    });
    expect(
      run.dependencies.doors.releaseMarketHeadcountBackfill,
    ).toHaveBeenCalledOnce();
    expect(run.completions).toEqual([]);
  });

  it("gives up after two in-step waits and sleeps outside the step", async () => {
    const waiting = admission("waiting", {
      nextEligibleAt: "2026-11-22T10:00:02.000Z",
    });
    const run = harness({
      admissions: { [`${companyA}:identify`]: [waiting, waiting, waiting] },
    });
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.sleeps).toEqual([2_000, 2_000]);
    expect(result.outcome).toBe("sleep");
  });

  it("resumes at the paid fetch after a pacing wait with the identity already recorded", async () => {
    const run = harness({
      admissions: {
        [`${companyA}:identify`]: [admission("already_identified")],
        [`${companyA}:company_enrich`]: [
          admission("waiting", { nextEligibleAt: "2026-11-22T10:30:00.000Z" }),
        ],
      },
    });
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(run.calls).toEqual([]);
    expect(result).toMatchObject({
      cursor: null,
      outcome: "sleep",
      sleepUntil: "2026-11-22T10:30:00.000Z",
    });
  });
});

describe("runMarketHeadcountBackfillStep provider trouble", () => {
  const threeCompanies = {
    outcome: "claimed",
    batchCompanyIds: [companyA, companyB, companyC],
    claimToken,
    leaseExpiresAt: "2026-11-22T10:11:00.000Z",
  } as const;

  it("throws after three failures in a row, once each was recorded", async () => {
    const run = harness({
      claim: threeCompanies,
      identify: () => resolvedIdentity(),
      fetch: () => ({
        outcome: "ambiguous",
        errorCode: "provider_unavailable",
        creditsUsedMilli: null,
      }),
    });
    await expect(
      runMarketHeadcountBackfillStep(run.dependencies, command()),
    ).rejects.toThrow("market_headcount_backfill_provider_degraded");
    expect(run.settlements).toHaveLength(3);
    expect(
      run.dependencies.doors.releaseMarketHeadcountBackfill,
    ).not.toHaveBeenCalled();
    expect(run.completions).toEqual([]);
  });

  it("does not throw while a good answer comes between the failures", async () => {
    let calls = 0;
    const run = harness({
      claim: threeCompanies,
      identify: () => resolvedIdentity(),
      fetch: () => {
        calls += 1;
        return calls === 2
          ? { outcome: "accepted", creditsUsedMilli: 2_000, points: [] }
          : {
              outcome: "ambiguous",
              errorCode: "provider_timeout",
              creditsUsedMilli: null,
            };
      },
    });
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(result.counts).toMatchObject({ fetched: 1, uncertain: 2 });
    expect(result.outcome).toBe("continue");
  });

  it("counts an unavailable refusal toward the limit and a rate limit not", async () => {
    const unavailable = harness({
      claim: threeCompanies,
      identify: () => resolvedIdentity(),
      fetch: () => ({
        outcome: "refused",
        errorCode: "provider_unavailable",
        retryAfterMs: null,
      }),
    });
    await expect(
      runMarketHeadcountBackfillStep(unavailable.dependencies, command()),
    ).rejects.toThrow("market_headcount_backfill_provider_degraded");
    const limited = harness({
      claim: threeCompanies,
      identify: () => resolvedIdentity(),
      fetch: () => ({
        outcome: "refused",
        errorCode: "provider_rate_limited",
        retryAfterMs: 1_000,
      }),
    });
    expect(
      (await runMarketHeadcountBackfillStep(limited.dependencies, command()))
        .counts,
    ).toMatchObject({ refused: 3 });
  });

  it("throws on three identify failures in a row", async () => {
    const run = harness({
      claim: threeCompanies,
      identify: () => ({ outcome: "failed", errorCode: "provider_timeout" }),
    });
    await expect(
      runMarketHeadcountBackfillStep(run.dependencies, command()),
    ).rejects.toThrow("market_headcount_backfill_provider_degraded");
    expect(run.records).toEqual([]);
  });
});

describe("runMarketHeadcountBackfillStep output", () => {
  it("carries identifiers, codes and counts only", async () => {
    const run = harness({
      claim: {
        outcome: "claimed",
        batchCompanyIds: [companyA, companyB],
        claimToken,
        leaseExpiresAt: "2026-11-22T10:11:00.000Z",
      },
      identify: (name) =>
        name === canaryName ? resolvedIdentity() : { outcome: "name_refused" },
      fetch: () => ({
        outcome: "accepted",
        creditsUsedMilli: 2_000,
        points: [{ headcount: 40, observedOn: "2021-07-26" }],
      }),
      admissions: {
        [`${companyA}:company_enrich`]: [fetchAdmitted(id(901))],
        [`${companyB}:identify`]: [identifyAdmitted("Other Synthetic Co")],
      },
    });
    const result = await runMarketHeadcountBackfillStep(
      run.dependencies,
      command(),
    );
    expect(result).toEqual({
      counts: {
        ...zeroCounts,
        companies: 2,
        fetched: 1,
        identified: 1,
        points: 1,
        unresolved: 1,
      },
      cursor: companyB,
      finalStatus: null,
      outcome: "continue",
      retryAt: null,
      sleepUntil: null,
      stopReason: null,
    });
    const serialized = JSON.stringify(result);
    for (const secret of [
      canaryName,
      canaryDomain,
      canaryIndustry,
      "900101",
      claimToken,
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });
});

describe("deadLetterMarketHeadcountBackfill", () => {
  const envelope = {
    candidacyId: null,
    causationId: null,
    companyId: null,
    correlationId,
    outboxEventId,
    recordId: jobId,
    roleId: null,
    schemaVersion: 1,
  };

  it("dead-letters the job the event names", async () => {
    const deadLetter = vi.fn(async () => ({
      outcome: "dead_lettered" as const,
    }));
    expect(
      await deadLetterMarketHeadcountBackfill(
        { deadLetterMarketHeadcountBackfill: deadLetter },
        envelope,
      ),
    ).toEqual({ outcome: "dead_lettered" });
    expect(deadLetter).toHaveBeenCalledWith(jobId);
  });

  it("answers not found for an envelope that no longer parses, calling nothing", async () => {
    const deadLetter = vi.fn();
    expect(
      await deadLetterMarketHeadcountBackfill(
        { deadLetterMarketHeadcountBackfill: deadLetter },
        { ...envelope, roleId: id(7) },
      ),
    ).toEqual({ outcome: "not_found" });
    expect(deadLetter).not.toHaveBeenCalled();
  });
});

describe("pauseMarketHeadcountBackfillForTheDay", () => {
  const pauseCommand = {
    afterMarketCompanyId: companyB,
    jobId,
    outboxEventId,
  };
  const claimed = {
    batchCompanyIds: [companyC],
    claimToken,
    leaseExpiresAt: "2026-11-22T10:11:00.000Z",
    outcome: "claimed" as const,
  };

  it("completes the job as the day's work ending, so the request waits", async () => {
    const claim = vi.fn(async () => claimed);
    const complete = vi.fn(async () => ({
      outcome: "waiting_for_cap" as const,
    }));
    expect(
      await pauseMarketHeadcountBackfillForTheDay(
        {
          claimMarketHeadcountBackfill: claim,
          completeMarketHeadcountBackfill: complete,
        },
        pauseCommand,
      ),
    ).toEqual({ finalStatus: "waiting_for_cap", outcome: "paused" });
    expect(claim).toHaveBeenCalledWith(pauseCommand);
    expect(complete).toHaveBeenCalledWith({
      claimToken,
      jobId,
      stopReason: "daily_limit_reached",
    });
  });

  it("completes nothing while the lease is live or the job has ended", async () => {
    const complete = vi.fn();
    expect(
      await pauseMarketHeadcountBackfillForTheDay(
        {
          claimMarketHeadcountBackfill: async () => ({
            outcome: "busy",
            retryAt: "2026-11-22T10:11:00.000Z",
          }),
          completeMarketHeadcountBackfill: complete,
        },
        pauseCommand,
      ),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-22T10:11:00.000Z" });
    for (const outcome of ["stale", "not_found"] as const) {
      expect(
        await pauseMarketHeadcountBackfillForTheDay(
          {
            claimMarketHeadcountBackfill: async () => ({ outcome }),
            completeMarketHeadcountBackfill: complete,
          },
          pauseCommand,
        ),
      ).toEqual({ outcome });
    }
    expect(complete).not.toHaveBeenCalled();
  });

  it("answers a job that ended during completion and refuses an invalid one", async () => {
    for (const outcome of ["stale", "not_found"] as const) {
      expect(
        await pauseMarketHeadcountBackfillForTheDay(
          {
            claimMarketHeadcountBackfill: async () => claimed,
            completeMarketHeadcountBackfill: async () => ({ outcome }),
          },
          pauseCommand,
        ),
      ).toEqual({ outcome });
    }
    await expect(
      pauseMarketHeadcountBackfillForTheDay(
        {
          claimMarketHeadcountBackfill: async () => claimed,
          completeMarketHeadcountBackfill: async () => ({
            outcome: "invalid_request",
          }),
        },
        pauseCommand,
      ),
    ).rejects.toThrow("market_headcount_backfill_complete_refused");
  });
});
