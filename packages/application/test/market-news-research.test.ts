import { describe, expect, it, vi } from "vitest";

import {
  defaultMarketSignalRules,
  emptyMarketCompanyEnrichmentFacts,
  type ModelUsage,
} from "@provena/domain";

import {
  buildMarketNewsResearchInput,
  completeMarketNewsResearchStep,
  deadLetterMarketNewsResearch,
  enqueueMarketNewsResearch,
  marketNewsConfirmationConcurrency,
  marketNewsMaximumRecomputedCompanies,
  recomputeMarketNewsCompanies,
  runMarketNewsCompanyConfirmationStep,
  runMarketNewsResearchStep,
  type BeginMarketNewsResearchPortResult,
  type ClaimMarketNewsResearchPortResult,
  type MarketNewsConfirmationStepDependencies,
  type MarketNewsEnqueuePort,
  type MarketNewsResearchContext,
  type MarketNewsResearchOutcome,
  type MarketNewsResearchPort,
  type MarketNewsResearchRequest,
  type MarketNewsWorkerPort,
  type MarketSignalPort,
  type SourcingChatExaAdmissionResult,
  type SourcingCompanyLookupCompany,
  type SourcingCompanyLookupOutcome,
  type SourcingCompanyLookupPort,
} from "../src/index.ts";

type Doors = MarketNewsWorkerPort;

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const jobRunId = id(1);
const claimToken = id(2);
const taskId = id(3);
const aiRunId = id(4);
const promptVersionId = id(5);
const correlationId = id(6);
const subjectCompanyId = id(7);
const otherCompanyId = id(8);

// Text the model or the project wrote that must never reach a step result.
const canaryIndustry = "Canary Industry Quartz";
const canarySubject = "Canary Subject Quartz";
const canaryOther = "Canary Other Quartz";
const canaryPerson = "Quartz Personfamily";
const canaryUrl = "canary-quartz.example";

const clock = { now: () => new Date("2026-11-23T12:00:00.000Z") };

const usage = (
  inputTokens: number,
  outputTokens: number,
  webSearchCalls: number,
): ModelUsage => ({
  cachedInputTokens: 0,
  inputTokens,
  outputTokens,
  reasoningTokens: 0,
  webSearchCalls,
});

const prompt = {
  jsonSchema: { type: "object" },
  model: "gpt-6-sol",
  promptTemplate: "Follow the stored instructions.",
  reasoningEffort: "medium",
};

const context = (
  overrides: Partial<MarketNewsResearchContext> = {},
): MarketNewsResearchContext => ({
  company: {
    domain: `${canaryUrl}`,
    id: subjectCompanyId,
    name: canarySubject,
  },
  confirmationsPerTask: 5,
  dedupeDays: 14,
  industryLabel: null,
  knownCompanies: [],
  lookbackDays: 90,
  researchFrom: "2026-08-25",
  researchTo: "2026-11-23",
  rules: defaultMarketSignalRules,
  scope: "company",
  ...overrides,
});

const admitted = (
  overrides: Partial<
    Extract<BeginMarketNewsResearchPortResult, { outcome: "admitted" }>
  > = {},
): BeginMarketNewsResearchPortResult => ({
  aiRunId,
  context: context(),
  outcome: "admitted",
  prompt,
  promptVersionId,
  ...overrides,
});

const claimed = (
  overrides: Partial<
    Extract<ClaimMarketNewsResearchPortResult, { outcome: "claimed" }>
  > = {},
): ClaimMarketNewsResearchPortResult => ({
  claimToken,
  leaseExpiresAt: "2026-11-23T12:11:00.000Z",
  outcome: "claimed",
  pendingCandidates: [],
  recomputeCompanyIds: [],
  researchOn: "2026-11-23",
  researchState: "not_begun",
  taskId,
  taskStatus: "queued",
  ...overrides,
});

const zeroDrops = {
  company_not_tracked: 0,
  company_unidentified: 0,
  confirmation_limit: 0,
  date_future: 0,
  date_invalid: 0,
  date_missing: 0,
  date_too_old: 0,
  detail_mismatch: 0,
  duplicate: 0,
  kind_unknown: 0,
  personal_data: 0,
  source_invalid: 0,
  source_not_returned: 0,
};

const page = (path: string) => `https://${canaryUrl}/${path}`;
const event = (overrides: Record<string, unknown> = {}) => ({
  company: { domain: canaryUrl, name: canarySubject },
  detail: "scale_major",
  function: null,
  kind: "layoffs",
  occurredOn: "2026-11-13",
  sourceUrl: page("story-1"),
  ...overrides,
});

const answer = (
  events: readonly unknown[],
  returnedSourceUrls: readonly string[] = [page("story-1")],
): MarketNewsResearchOutcome => ({
  inputTokenCount: 12_000,
  outcome: "succeeded",
  output: { events },
  outputTokenCount: 3_000,
  providerResponseId: "resp_synthetic_1",
  returnedSourceUrls,
  toolCallCount: 3,
  usage: usage(12_000, 3_000, 3),
});

const failedCall = (
  errorCode: Extract<
    MarketNewsResearchOutcome,
    { outcome: "failed" }
  >["errorCode"],
  measured: boolean,
): MarketNewsResearchOutcome =>
  measured
    ? {
        errorCode,
        inputTokenCount: 800,
        outcome: "failed",
        outputTokenCount: 100,
        providerResponseId: "resp_synthetic_2",
        retryable: false,
        toolCallCount: 2,
        usage: usage(800, 100, 2),
      }
    : { errorCode, outcome: "failed", retryable: false };

type Setup = Readonly<{
  available?: boolean;
  begin?: BeginMarketNewsResearchPortResult;
  claim?: ClaimMarketNewsResearchPortResult;
  fail?: Awaited<ReturnType<Doors["failMarketNewsResearch"]>>["outcome"];
  outcome?: MarketNewsResearchOutcome | Error;
  record?: Awaited<ReturnType<Doors["recordMarketNewsResearch"]>>["outcome"];
  release?: Awaited<ReturnType<Doors["releaseMarketNewsResearch"]>>["outcome"];
}>;

function researchSetup(options: Setup = {}) {
  const requests: MarketNewsResearchRequest[] = [];
  const research: MarketNewsResearchPort = {
    research: vi.fn(async (request) => {
      requests.push(request);
      const outcome = options.outcome ?? answer([]);
      if (outcome instanceof Error) throw outcome;
      return outcome;
    }),
  };
  const doors = {
    beginMarketNewsResearch: vi.fn<Doors["beginMarketNewsResearch"]>(
      async () => options.begin ?? admitted(),
    ),
    claimMarketNewsResearch: vi.fn<Doors["claimMarketNewsResearch"]>(
      async () => options.claim ?? claimed(),
    ),
    failMarketNewsResearch: vi.fn<Doors["failMarketNewsResearch"]>(
      async () => ({ outcome: options.fail ?? "ended" }),
    ),
    recordMarketNewsResearch: vi.fn<Doors["recordMarketNewsResearch"]>(
      async () => ({
        candidatesQueued: 0,
        duplicates: 0,
        listedRecorded: 0,
        outcome: options.record ?? "recorded",
        signalsInserted: 1,
      }),
    ),
    releaseMarketNewsResearch: vi.fn<Doors["releaseMarketNewsResearch"]>(
      async () => ({ outcome: options.release ?? "released" }),
    ),
  } satisfies Parameters<typeof runMarketNewsResearchStep>[0]["doors"];
  return {
    dependencies: {
      available: options.available ?? true,
      clock,
      doors,
      research,
    },
    doors,
    requests,
    research,
  };
}

const runResearch = (
  dependencies: ReturnType<typeof researchSetup>["dependencies"],
) => runMarketNewsResearchStep(dependencies, { jobRunId });

const recorded = (setup: ReturnType<typeof researchSetup>) =>
  setup.doors.recordMarketNewsResearch.mock.calls[0]![0];

describe("enqueueMarketNewsResearch", () => {
  const queued = {
    companyTasks: 50,
    industryTasks: 10,
    outcome: "queued" as const,
    runDate: "2026-11-23",
  };

  it("passes a command through the port and returns its answer unchanged", async () => {
    const port: MarketNewsEnqueuePort = {
      enqueueMarketNewsResearch: vi.fn(async () => queued),
    };
    expect(await enqueueMarketNewsResearch(port, { correlationId })).toBe(
      queued,
    );
    expect(port.enqueueMarketNewsResearch).toHaveBeenCalledWith({
      correlationId,
    });
  });

  it("refuses a command without a correlation id and calls nothing", async () => {
    const port: MarketNewsEnqueuePort = {
      enqueueMarketNewsResearch: vi.fn(async () => queued),
    };
    expect(
      await enqueueMarketNewsResearch(port, { correlationId: "" }),
    ).toEqual({
      outcome: "invalid_request",
    });
    expect(port.enqueueMarketNewsResearch).not.toHaveBeenCalled();
  });
});

describe("buildMarketNewsResearchInput", () => {
  it("gives an industry task its label and the window, and nothing else", () => {
    expect(
      buildMarketNewsResearchInput(
        context({
          company: null,
          industryLabel: canaryIndustry,
          scope: "industry",
        }),
      ),
    ).toEqual({
      researchWindow: { from: "2026-08-25", to: "2026-11-23" },
      subject: { industry: canaryIndustry, scope: "industry" },
    });
  });

  it("gives a company task its name and domain, and nothing else", () => {
    expect(buildMarketNewsResearchInput(context())).toEqual({
      researchWindow: { from: "2026-08-25", to: "2026-11-23" },
      subject: {
        company: { domain: canaryUrl, name: canarySubject },
        scope: "company",
      },
    });
  });

  it("refuses a task whose subject is missing", () => {
    expect(() =>
      buildMarketNewsResearchInput(context({ company: null })),
    ).toThrow("market_news_company_missing");
    expect(() =>
      buildMarketNewsResearchInput(
        context({ industryLabel: null, scope: "industry" }),
      ),
    ).toThrow("market_news_industry_label_missing");
  });
});

describe("runMarketNewsResearchStep", () => {
  it("claims, begins, calls once with the request the stored prompt and the subject make, and records a grounded answer", async () => {
    const setup = researchSetup({ outcome: answer([event()]) });
    const result = await runResearch(setup.dependencies);
    expect(setup.doors.claimMarketNewsResearch).toHaveBeenCalledWith(jobRunId);
    expect(setup.doors.beginMarketNewsResearch).toHaveBeenCalledWith({
      claimToken,
      jobRunId,
    });
    expect(setup.research.research).toHaveBeenCalledTimes(1);
    expect(setup.requests[0]).toEqual({
      ...prompt,
      input: {
        researchWindow: { from: "2026-08-25", to: "2026-11-23" },
        subject: {
          company: { domain: canaryUrl, name: canarySubject },
          scope: "company",
        },
      },
    });
    expect(recorded(setup)).toEqual({
      aiRunId,
      candidates: [],
      cost: { costMicroUsd: 84_000, status: "calculated" },
      dropCounts: zeroDrops,
      events: [
        {
          detail: "scale_major",
          functionKey: null,
          kind: "layoffs",
          leaderRole: null,
          marketCompanyId: subjectCompanyId,
          occurredOn: "2026-11-13",
          publisher: canaryUrl,
          sourceUrl: page("story-1"),
          strength: "high",
        },
      ],
      eventsReturned: 1,
      inputTokenCount: 12_000,
      listings: [],
      outcome: "succeeded",
      outputTokenCount: 3_000,
      providerResponseId: "resp_synthetic_1",
      taskId,
      toolCallCount: 3,
      usageMeasurementStatus: "reported",
    });
    expect(setup.doors.releaseMarketNewsResearch).toHaveBeenCalledWith({
      claimToken,
      jobRunId,
    });
    expect(result).toEqual({
      callMade: true,
      candidatesQueued: 0,
      dropCounts: zeroDrops,
      duplicates: 0,
      eventsReturned: 1,
      listedRecorded: 0,
      outcome: "researched",
      resultCode: null,
      retryAt: null,
      signalsInserted: 1,
      taskId,
    });
  });

  it("prices the call from its measured usage, the searches included", async () => {
    const setup = researchSetup({
      outcome: {
        ...answer([]),
        usage: usage(10_000, 1_000, 4),
      } as MarketNewsResearchOutcome,
    });
    await runResearch(setup.dependencies);
    // 10,000 x 2,000 + 1,000 x 10,000 + 4 x 10,000,000 nano-USD.
    expect(recorded(setup).cost).toEqual({
      costMicroUsd: 70_000,
      status: "calculated",
    });
  });

  it("drops the events it cannot ground and keeps the rest of the paid answer", async () => {
    const setup = researchSetup({
      outcome: answer([
        event(),
        event({ sourceUrl: page("never-returned") }),
        event({ kind: "other", detail: "none" }),
        event({ occurredOn: "2026-02-30" }),
        event({ company: { domain: null, name: canaryOther } }),
        event({
          company: {
            domain: null,
            name: `${canarySubject} ${canaryPerson}@example.test`,
          },
        }),
      ]),
    });
    const result = await runResearch(setup.dependencies);
    const command = recorded(setup);
    expect(command.outcome).toBe("succeeded");
    if (command.outcome !== "succeeded") return;
    expect(command.events).toHaveLength(1);
    expect(command.eventsReturned).toBe(6);
    expect(command.dropCounts).toMatchObject({
      company_unidentified: 1,
      date_invalid: 1,
      kind_unknown: 1,
      personal_data: 1,
      source_not_returned: 1,
    });
    expect(result.outcome).toBe("researched");
  });

  it("records an arrival and a tender offer with the function and the strength the code maps", async () => {
    const setup = researchSetup({
      outcome: answer([
        event({
          detail: "arrival_function_head",
          function: "sales",
          kind: "leadership_arrival",
        }),
        event({
          detail: "arrival_ceo",
          function: null,
          kind: "leadership_arrival",
          occurredOn: "2026-11-14",
        }),
        event({
          detail: "tender_completed",
          kind: "tender_offer",
        }),
      ]),
    });
    await runResearch(setup.dependencies);
    const command = recorded(setup);
    expect(command.outcome).toBe("succeeded");
    if (command.outcome !== "succeeded") return;
    expect(
      command.events.map((kept) => [
        kept.kind,
        kept.detail,
        kept.functionKey,
        kept.leaderRole,
        kept.strength,
      ]),
    ).toEqual([
      [
        "leadership_arrival",
        "arrival_function_head",
        "sales",
        "function_head",
        "medium",
      ],
      ["leadership_arrival", "arrival_ceo", null, "ceo", "high"],
      ["tender_offer", "tender_completed", null, null, "medium"],
    ]);
    expect(command.candidates).toEqual([]);
  });

  it("counts a function-head arrival with no usable function as a detail mismatch", async () => {
    const setup = researchSetup({
      outcome: answer([
        event({
          detail: "arrival_function_head",
          function: null,
          kind: "leadership_arrival",
        }),
        event({
          detail: "arrival_function_head",
          function: "other",
          kind: "leadership_arrival",
        }),
        event(),
      ]),
    });
    await runResearch(setup.dependencies);
    const command = recorded(setup);
    expect(command.outcome).toBe("succeeded");
    if (command.outcome !== "succeeded") return;
    expect(command.events).toHaveLength(1);
    expect(command.dropCounts.detail_mismatch).toBe(2);
  });

  it("keeps no text the model wrote in what it returns", async () => {
    const setup = researchSetup({
      outcome: answer([
        event({ company: { domain: null, name: canaryOther } }),
        event({ company: { domain: null, name: canaryPerson } }),
      ]),
    });
    const result = await runResearch(setup.dependencies);
    const text = JSON.stringify(result);
    for (const secret of [
      canaryOther,
      canaryPerson,
      canarySubject,
      canaryIndustry,
      canaryUrl,
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it("queues no company for a company task whose answer names another company", async () => {
    const setup = researchSetup({
      outcome: answer([
        event({ company: { domain: null, name: canaryOther } }),
      ]),
    });
    await runResearch(setup.dependencies);
    const command = recorded(setup);
    expect(command.outcome === "succeeded" && command.candidates).toEqual([]);
    expect(
      command.outcome === "succeeded" &&
        command.dropCounts.company_unidentified,
    ).toBe(1);
  });

  it("queues a strong event for an untracked company of an industry task as a candidate", async () => {
    const setup = researchSetup({
      begin: admitted({
        context: context({
          company: null,
          industryLabel: canaryIndustry,
          knownCompanies: [
            {
              domain: "known-quartz.example",
              id: otherCompanyId,
              name: "Known Quartz",
              state: "tracked",
            },
          ],
          scope: "industry",
        }),
      }),
      outcome: answer([
        event({ company: { domain: null, name: canaryOther } }),
        event({
          company: { domain: null, name: "Known Quartz" },
          detail: "scale_notable",
          sourceUrl: page("story-1"),
        }),
      ]),
    });
    const result = await runResearch(setup.dependencies);
    const command = recorded(setup);
    expect(command.outcome).toBe("succeeded");
    if (command.outcome !== "succeeded") return;
    expect(command.candidates).toEqual([
      {
        detail: "scale_major",
        domain: null,
        kind: "layoffs",
        leaderRole: null,
        name: canaryOther,
        occurredOn: "2026-11-13",
        publisher: canaryUrl,
        sourceUrl: page("story-1"),
        strength: "high",
      },
    ]);
    expect(command.events.map((kept) => kept.marketCompanyId)).toEqual([
      otherCompanyId,
    ]);
    // The candidate's name is the model's text and stays out of the step's result.
    expect(JSON.stringify(result)).not.toContain(canaryOther);
  });

  it.each([
    ["refused", "provider_refused", true],
    ["unreadable", "market_news_output_invalid", true],
    ["sources unreadable", "market_news_sources_invalid", true],
    ["no search", "market_news_search_missing", true],
    ["cut off", "provider_incomplete", true],
    ["rate limited", "provider_rate_limited", false],
    ["unauthorised", "provider_authentication_failed", false],
  ] as const)(
    "records a call that ended %s as a failure with what it measured, and writes no event",
    async (_label, code, measured) => {
      const setup = researchSetup({ outcome: failedCall(code, measured) });
      const result = await runResearch(setup.dependencies);
      expect(recorded(setup)).toEqual(
        measured
          ? {
              aiRunId,
              cost: { costMicroUsd: 22_600, status: "calculated" },
              errorCode: code,
              inputTokenCount: 800,
              outcome: "failed",
              outputTokenCount: 100,
              providerResponseId: "resp_synthetic_2",
              taskId,
              toolCallCount: 2,
              usageMeasurementStatus: "reported",
            }
          : {
              aiRunId,
              cost: { status: "unknown" },
              errorCode: code,
              inputTokenCount: 0,
              outcome: "failed",
              outputTokenCount: 0,
              providerResponseId: null,
              taskId,
              toolCallCount: 0,
              usageMeasurementStatus: "unknown",
            },
      );
      expect(result).toMatchObject({
        callMade: true,
        outcome: "failed",
        resultCode: code,
        signalsInserted: 0,
      });
      expect(setup.doors.releaseMarketNewsResearch).not.toHaveBeenCalled();
    },
  );

  it("reads an answer whose shape is wrong as unreadable, charged what it measured", async () => {
    const setup = researchSetup({
      outcome: {
        ...answer([]),
        output: { events: [{ kind: "layoffs" }] },
      } as MarketNewsResearchOutcome,
    });
    const result = await runResearch(setup.dependencies);
    expect(recorded(setup)).toMatchObject({
      cost: { costMicroUsd: 84_000, status: "calculated" },
      errorCode: "market_news_output_invalid",
      outcome: "failed",
    });
    expect(result).toMatchObject({
      callMade: true,
      outcome: "failed",
      resultCode: "market_news_output_invalid",
    });
  });

  it("records a throwing adapter as an unknown failure, so the run is never left open", async () => {
    const setup = researchSetup({ outcome: new Error("socket reset") });
    const result = await runResearch(setup.dependencies);
    expect(recorded(setup)).toMatchObject({
      cost: { status: "unknown" },
      errorCode: "provider_unknown_failure",
      outcome: "failed",
    });
    expect(result).toMatchObject({
      callMade: true,
      resultCode: "provider_unknown_failure",
    });
  });

  it("keeps a response id the database would refuse out of the record, and caps the tool calls at four", async () => {
    const setup = researchSetup({
      outcome: {
        ...answer([]),
        providerResponseId: ` ${"x".repeat(300)}`,
        toolCallCount: 9,
      } as MarketNewsResearchOutcome,
    });
    await runResearch(setup.dependencies);
    expect(recorded(setup)).toMatchObject({
      providerResponseId: null,
      toolCallCount: 4,
    });
  });

  it("calls nothing when the research is not configured and ends the task", async () => {
    const setup = researchSetup({ available: false });
    const result = await runResearch(setup.dependencies);
    expect(setup.doors.beginMarketNewsResearch).not.toHaveBeenCalled();
    expect(setup.research.research).not.toHaveBeenCalled();
    expect(setup.doors.failMarketNewsResearch).toHaveBeenCalledWith({
      claimToken,
      jobRunId,
      resultCode: "configuration_unavailable",
    });
    expect(result).toMatchObject({
      callMade: false,
      outcome: "ended",
      resultCode: "configuration_unavailable",
    });
  });

  it("calls nothing when the begin refuses, whatever the reason", async () => {
    for (const refusal of [
      "cap_reached",
      "expired",
      "prompt_unavailable",
    ] as const) {
      const setup = researchSetup({ begin: { outcome: refusal } });
      const result = await runResearch(setup.dependencies);
      expect(setup.research.research).not.toHaveBeenCalled();
      expect(setup.doors.recordMarketNewsResearch).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        callMade: false,
        outcome: "ended",
        resultCode: refusal,
      });
    }
    for (const refusal of [
      "already_begun",
      "stale",
      "invalid_request",
    ] as const) {
      const setup = researchSetup({ begin: { outcome: refusal } });
      expect(await runResearch(setup.dependencies)).toMatchObject({
        callMade: false,
        outcome: "stale",
      });
      expect(setup.research.research).not.toHaveBeenCalled();
    }
  });

  it("fails before the call, uncharged, when the stored rules cannot be read", async () => {
    const setup = researchSetup({
      begin: admitted({ context: context({ rules: { schemaVersion: 99 } }) }),
    });
    const result = await runResearch(setup.dependencies);
    expect(setup.research.research).not.toHaveBeenCalled();
    expect(recorded(setup)).toMatchObject({
      cost: { status: "unknown" },
      errorCode: "configuration_unavailable",
      outcome: "failed",
    });
    expect(result).toMatchObject({
      callMade: false,
      outcome: "failed",
      resultCode: "configuration_unavailable",
    });
  });

  it("never calls again for a task whose answer is already stored", async () => {
    const setup = researchSetup({
      claim: claimed({ researchState: "settled", taskStatus: "confirming" }),
    });
    const result = await runResearch(setup.dependencies);
    expect(setup.doors.beginMarketNewsResearch).not.toHaveBeenCalled();
    expect(setup.research.research).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      callMade: false,
      outcome: "researched",
      taskId,
    });
    expect(setup.doors.releaseMarketNewsResearch).toHaveBeenCalledTimes(1);
  });

  it("reports a busy lease, an interrupted call and a task that is gone without calling", async () => {
    const busy = researchSetup({
      claim: { outcome: "busy", retryAt: "2026-11-23T12:11:00.000Z" },
    });
    expect(await runResearch(busy.dependencies)).toMatchObject({
      outcome: "busy",
      retryAt: "2026-11-23T12:11:00.000Z",
    });
    const interrupted = researchSetup({ claim: { outcome: "interrupted" } });
    expect(await runResearch(interrupted.dependencies)).toMatchObject({
      outcome: "interrupted",
      resultCode: "research_interrupted",
    });
    for (const outcome of ["stale", "not_found"] as const) {
      const setup = researchSetup({ claim: { outcome } });
      expect(await runResearch(setup.dependencies)).toMatchObject({ outcome });
    }
    for (const setup of [busy, interrupted]) {
      expect(setup.research.research).not.toHaveBeenCalled();
      expect(setup.doors.beginMarketNewsResearch).not.toHaveBeenCalled();
    }
  });

  it("is stale when the record or the release finds another claim", async () => {
    const lateRecord = researchSetup({
      outcome: answer([event()]),
      record: "stale",
    });
    expect(await runResearch(lateRecord.dependencies)).toMatchObject({
      callMade: true,
      outcome: "stale",
    });
    const lateRelease = researchSetup({
      outcome: answer([event()]),
      release: "stale",
    });
    expect(await runResearch(lateRelease.dependencies)).toMatchObject({
      outcome: "stale",
    });
  });

  it("throws when the paid answer cannot be recorded, so a retry cannot call again", async () => {
    for (const record of ["invalid_request", "not_found"] as const) {
      const setup = researchSetup({ outcome: answer([event()]), record });
      await expect(runResearch(setup.dependencies)).rejects.toThrow(
        "market_news_research_record_refused",
      );
      expect(setup.research.research).toHaveBeenCalledTimes(1);
      expect(setup.doors.releaseMarketNewsResearch).not.toHaveBeenCalled();
    }
  });

  it("treats a replayed record as the answer being stored", async () => {
    const setup = researchSetup({
      outcome: answer([event()]),
      record: "replayed",
    });
    expect(await runResearch(setup.dependencies)).toMatchObject({
      callMade: true,
      outcome: "researched",
    });
  });
});

// ---------------------------------------------------------------------------
// Confirmation
// ---------------------------------------------------------------------------

const candidate = (n: number, domain: string | null = null) => ({
  candidateId: id(100 + n),
  domain,
  name: `Quartz Candidate ${n}`,
  queryText: `Quartz Candidate ${n}${domain === null ? "" : ` ${domain}`}`,
});

const exaCompany = (
  overrides: Partial<SourcingCompanyLookupCompany> = {},
): SourcingCompanyLookupCompany => ({
  description: null,
  foundedYear: null,
  fundingTotalUsd: null,
  headcount: null,
  headquarters: null,
  latestRound: null,
  name: "Quartz Candidate 1",
  providerCompanyId: "exa-quartz-1",
  website: null,
  ...overrides,
});

const accepted = (
  rows: readonly SourcingCompanyLookupCompany[],
  costMicroUsd: number | null = 7_000,
): SourcingCompanyLookupOutcome => ({
  dispatched: true,
  metadata: { costMicroUsd, requestId: null, retryAfterMs: null },
  outcome: "accepted",
  value: rows,
});

type ConfirmSetup = Readonly<{
  available?: boolean;
  admissions?: readonly SourcingChatExaAdmissionResult[];
  begin?: (
    command: Parameters<Doors["beginMarketNewsCompanyLookup"]>[0],
  ) => Awaited<ReturnType<Doors["beginMarketNewsCompanyLookup"]>>["outcome"];
  claim?: ClaimMarketNewsResearchPortResult;
  lookups?: readonly SourcingCompanyLookupOutcome[];
  release?: "released" | "stale";
  settle?: Awaited<
    ReturnType<Doors["settleMarketNewsCompanyLookup"]>
  >["outcome"];
}>;

function confirmSetup(options: ConfirmSetup = {}) {
  let lookupCalls = 0;
  let admitCalls = 0;
  let nowMs = Date.parse("2026-11-23T12:00:00.000Z");
  const lookup = vi.fn<SourcingCompanyLookupPort["lookup"]>(async () => {
    const scripted = options.lookups?.[lookupCalls];
    lookupCalls += 1;
    return scripted ?? accepted([]);
  });
  const doors = {
    beginMarketNewsCompanyLookup: vi.fn<Doors["beginMarketNewsCompanyLookup"]>(
      async (command) => {
        const outcome =
          options.begin?.(command) ??
          (command.skipReason === "query_refused"
            ? "query_refused"
            : "admitted");
        return outcome === "admitted"
          ? { candidateId: command.candidateId, outcome }
          : { outcome };
      },
    ),
    claimMarketNewsResearch: vi.fn<Doors["claimMarketNewsResearch"]>(
      async () =>
        options.claim ??
        claimed({
          pendingCandidates: [candidate(1, "quartz-one.example")],
          taskStatus: "confirming",
        }),
    ),
    releaseMarketNewsResearch: vi.fn<Doors["releaseMarketNewsResearch"]>(
      async () => ({ outcome: options.release ?? "released" }),
    ),
    settleMarketNewsCompanyLookup: vi.fn<
      Doors["settleMarketNewsCompanyLookup"]
    >(async () => ({
      outcome: options.settle ?? "recorded",
      signalOutcome: null,
    })),
  } satisfies MarketNewsConfirmationStepDependencies["doors"];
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
  const dependencies: MarketNewsConfirmationStepDependencies = {
    admission,
    available: options.available ?? true,
    doors,
    lookup: { lookup, provider: "exa" },
    now: () => new Date(nowMs),
    sleep: async (milliseconds) => {
      nowMs += milliseconds;
    },
  };
  return { admission, dependencies, doors, lookup };
}

const confirm = (dependencies: MarketNewsConfirmationStepDependencies) =>
  runMarketNewsCompanyConfirmationStep(dependencies, {
    correlationId,
    jobRunId,
  });

describe("runMarketNewsCompanyConfirmationStep", () => {
  it("begins no lookup, reserves nothing and sends nothing on a confirming task once the gate is off", async () => {
    const setup = confirmSetup({ available: false });
    const result = await confirm(setup.dependencies);
    expect(result).toEqual({
      confirmed: 0,
      lookupsSent: 0,
      notConfirmed: 0,
      outcome: "stopped",
      pending: 1,
      retryAfterMs: null,
      retryAt: null,
      stopReason: "configuration_unavailable",
    });
    expect(setup.doors.beginMarketNewsCompanyLookup).not.toHaveBeenCalled();
    expect(setup.admission.admitExaCompanyLookup).not.toHaveBeenCalled();
    expect(setup.lookup).not.toHaveBeenCalled();
    expect(setup.doors.settleMarketNewsCompanyLookup).not.toHaveBeenCalled();
    expect(setup.doors.releaseMarketNewsResearch).toHaveBeenCalledTimes(1);
  });

  it("gives the claim back and stops on every retry of the step after the switch", async () => {
    const setup = confirmSetup({ available: false });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect(await confirm(setup.dependencies)).toMatchObject({
        lookupsSent: 0,
        outcome: "stopped",
        stopReason: "configuration_unavailable",
      });
    }
    expect(setup.lookup).not.toHaveBeenCalled();
    expect(setup.doors.beginMarketNewsCompanyLookup).not.toHaveBeenCalled();
    expect(setup.doors.releaseMarketNewsResearch).toHaveBeenCalledTimes(3);
  });

  it("is stale, not stopped, when the claim cannot be given back with the gate off", async () => {
    const setup = confirmSetup({ available: false, release: "stale" });
    expect(await confirm(setup.dependencies)).toMatchObject({
      outcome: "stale",
    });
    expect(setup.lookup).not.toHaveBeenCalled();
  });

  it("looks a candidate up by the model's text and settles the company Exa returned, never the model's", async () => {
    const setup = confirmSetup({
      lookups: [
        accepted([
          exaCompany({
            name: "Quartz Candidate 1",
            providerCompanyId: "exa-quartz-1",
            website: "https://quartz-one.example/about",
          }),
        ]),
      ],
    });
    const result = await confirm(setup.dependencies);
    expect(setup.lookup).toHaveBeenCalledTimes(1);
    expect(setup.lookup.mock.calls[0]![0]).toEqual({
      numResults: 5,
      query: "Quartz Candidate 1 quartz-one.example",
    });
    expect(setup.doors.beginMarketNewsCompanyLookup).toHaveBeenCalledWith({
      candidateId: id(101),
      claimToken,
      jobRunId,
      skipReason: null,
    });
    expect(setup.doors.settleMarketNewsCompanyLookup).toHaveBeenCalledWith({
      candidateId: id(101),
      costMicroUsd: 7_000,
      costReported: true,
      domain: "quartz-one.example",
      errorCode: null,
      exaCompanyId: "exa-quartz-1",
      name: "Quartz Candidate 1",
      outcome: "resolved",
    });
    expect(result).toEqual({
      confirmed: 1,
      lookupsSent: 1,
      notConfirmed: 0,
      outcome: "done",
      pending: 0,
      retryAfterMs: null,
      retryAt: null,
      stopReason: null,
    });
    expect(setup.doors.releaseMarketNewsResearch).toHaveBeenCalledTimes(1);
  });

  it("holds the model's name to the Member rule: a similar company is not confirmed", async () => {
    const setup = confirmSetup({
      lookups: [
        accepted([
          exaCompany({
            name: "Quartz Candidate One Holdings",
            providerCompanyId: "exa-near",
          }),
        ]),
      ],
    });
    const result = await confirm(setup.dependencies);
    expect(setup.doors.settleMarketNewsCompanyLookup).toHaveBeenCalledWith(
      expect.objectContaining({
        exaCompanyId: null,
        name: null,
        outcome: "unresolved",
      }),
    );
    expect(result).toMatchObject({
      confirmed: 0,
      lookupsSent: 1,
      notConfirmed: 1,
    });
  });

  it("never sends a company whose text mentions a protected attribute", async () => {
    const setup = confirmSetup({
      claim: claimed({
        pendingCandidates: [
          {
            candidateId: id(102),
            domain: null,
            name: "Quartz Under Thirty Five Group",
            queryText: "Quartz Under Thirty Five Group aged 25-35",
          },
        ],
        taskStatus: "confirming",
      }),
    });
    const result = await confirm(setup.dependencies);
    expect(setup.lookup).not.toHaveBeenCalled();
    expect(setup.admission.admitExaCompanyLookup).not.toHaveBeenCalled();
    expect(setup.doors.beginMarketNewsCompanyLookup).toHaveBeenCalledWith(
      expect.objectContaining({ skipReason: "query_refused" }),
    );
    expect(setup.doors.settleMarketNewsCompanyLookup).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      lookupsSent: 0,
      outcome: "done",
      pending: 0,
    });
  });

  it("sends nothing when the day's cap refuses, and counts the candidate handled", async () => {
    const setup = confirmSetup({ begin: () => "cap_reached" });
    const result = await confirm(setup.dependencies);
    expect(setup.lookup).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      lookupsSent: 0,
      outcome: "done",
      pending: 0,
    });
  });

  it("is stale when the begin finds another claim", async () => {
    const setup = confirmSetup({ begin: () => "stale" });
    expect(await confirm(setup.dependencies)).toMatchObject({
      outcome: "stale",
    });
    expect(setup.doors.releaseMarketNewsResearch).not.toHaveBeenCalled();
  });

  it("stops on a rate limit, records the shared cooldown and leaves the rest for the next round", async () => {
    const setup = confirmSetup({
      claim: claimed({
        pendingCandidates: [
          candidate(1),
          candidate(2),
          candidate(3),
          candidate(4),
        ],
        taskStatus: "confirming",
      }),
      lookups: [
        {
          dispatched: true,
          errorCode: "provider_rate_limited",
          metadata: {
            costMicroUsd: null,
            requestId: null,
            retryAfterMs: 9_000,
          },
          outcome: "failed",
          retryable: true,
        },
      ],
    });
    const result = await confirm(setup.dependencies);
    expect(setup.admission.recordExaCompanyLookupCooldown).toHaveBeenCalledWith(
      {
        admissionId: id(300),
        retryAfterMs: 9_000,
      },
    );
    expect(setup.doors.settleMarketNewsCompanyLookup).toHaveBeenCalledWith(
      expect.objectContaining({
        costMicroUsd: 0,
        costReported: false,
        errorCode: "provider_rate_limited",
        outcome: "not_sent",
      }),
    );
    expect(result).toMatchObject({
      outcome: "stopped",
      retryAfterMs: 9_000,
      stopReason: "provider_rate_limited",
    });
    expect(result.pending).toBeGreaterThan(0);
  });

  it("ends the lookups when Exa is not configured: the candidate is not sent and the rest wait", async () => {
    const setup = confirmSetup({
      claim: claimed({
        pendingCandidates: [candidate(1), candidate(2)],
        taskStatus: "confirming",
      }),
      lookups: [
        {
          dispatched: false,
          errorCode: "provider_not_configured",
          metadata: { costMicroUsd: null, requestId: null, retryAfterMs: null },
          outcome: "failed",
          retryable: false,
        },
      ],
    });
    const result = await confirm(setup.dependencies);
    expect(setup.doors.settleMarketNewsCompanyLookup).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "provider_not_configured",
        outcome: "not_sent",
      }),
    );
    expect(result).toMatchObject({
      outcome: "stopped",
      stopReason: "provider_unavailable",
    });
  });

  it("yields when the shared gate stays busy", async () => {
    const setup = confirmSetup({
      admissions: [
        { outcome: "waiting", retryAfterMs: 60_000 },
        { outcome: "waiting", retryAfterMs: 60_000 },
      ],
    });
    const result = await confirm(setup.dependencies);
    expect(setup.lookup).not.toHaveBeenCalled();
    expect(result).toMatchObject({ outcome: "yielded", pending: 1 });
  });

  it("looks up at most three candidates at once", async () => {
    let inFlight = 0;
    let peak = 0;
    const setup = confirmSetup({
      claim: claimed({
        pendingCandidates: [1, 2, 3, 4, 5].map((n) => candidate(n)),
        taskStatus: "confirming",
      }),
    });
    setup.lookup.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return accepted([]);
    });
    const result = await confirm(setup.dependencies);
    expect(peak).toBe(marketNewsConfirmationConcurrency);
    expect(result).toMatchObject({
      lookupsSent: 5,
      notConfirmed: 5,
      outcome: "done",
    });
  });

  it("throws when a paid answer cannot be settled, so a retry cannot look the company up again", async () => {
    for (const settle of ["invalid_request", "not_found"] as const) {
      const setup = confirmSetup({ settle });
      await expect(confirm(setup.dependencies)).rejects.toThrow(
        "market_news_lookup_settle_refused",
      );
      expect(setup.lookup).toHaveBeenCalledTimes(1);
      expect(setup.doors.releaseMarketNewsResearch).not.toHaveBeenCalled();
    }
  });

  it("claims nothing to do for a task with no pending candidate and releases", async () => {
    const setup = confirmSetup({
      claim: claimed({
        pendingCandidates: [],
        taskStatus: "recorded",
        researchState: "settled",
      }),
    });
    expect(await confirm(setup.dependencies)).toMatchObject({
      lookupsSent: 0,
      outcome: "done",
      pending: 0,
    });
    expect(setup.admission.admitExaCompanyLookup).not.toHaveBeenCalled();
    expect(setup.doors.releaseMarketNewsResearch).toHaveBeenCalledTimes(1);
  });

  it("reports busy, interrupted and gone claims without a lookup", async () => {
    const busy = confirmSetup({
      claim: { outcome: "busy", retryAt: "2026-11-23T12:11:00.000Z" },
    });
    expect(await confirm(busy.dependencies)).toMatchObject({
      outcome: "busy",
      retryAt: "2026-11-23T12:11:00.000Z",
    });
    for (const outcome of ["interrupted", "stale", "not_found"] as const) {
      const setup = confirmSetup({ claim: { outcome } });
      expect(await confirm(setup.dependencies)).toMatchObject({ outcome });
      expect(setup.lookup).not.toHaveBeenCalled();
    }
  });

  it("keeps the model's text out of its result", async () => {
    const setup = confirmSetup({
      claim: claimed({
        pendingCandidates: [
          {
            candidateId: id(110),
            domain: canaryUrl,
            name: canaryOther,
            queryText: `${canaryOther} ${canaryUrl}`,
          },
        ],
        taskStatus: "confirming",
      }),
      lookups: [
        accepted([
          exaCompany({
            name: canaryOther,
            providerCompanyId: "exa-canary",
            website: `https://${canaryUrl}`,
          }),
        ]),
      ],
    });
    const text = JSON.stringify(await confirm(setup.dependencies));
    for (const secret of [canaryOther, canaryUrl, "exa-canary"]) {
      expect(text).not.toContain(secret);
    }
  });
});

// ---------------------------------------------------------------------------
// Recompute, complete, dead letter
// ---------------------------------------------------------------------------

function signalPort(
  outcomes: Readonly<
    Record<string, "applied" | "stale" | "expired" | "not_found">
  >,
): MarketSignalPort {
  return {
    applyMarketCompanySignals: vi.fn(async () => ({
      gainedCount: 1,
      lostCount: 0,
      opennessScore: 30,
      outcome: "applied" as const,
    })),
    readMarketSignalInputs: vi.fn(async (query) => {
      const outcome = outcomes[query.marketCompanyId ?? ""] ?? "applied";
      if (outcome === "not_found") return { outcome };
      return {
        asOf: "2026-11-23",
        companies: [
          {
            enrichment: emptyMarketCompanyEnrichmentFacts,
            funding: null,
            inputFingerprint: "0".repeat(32),
            listedOn: null,
            marketCompanyId: query.marketCompanyId ?? "",
            points: [],
            signals: [],
            trackingStatus: "tracked" as const,
          },
        ],
        hasMore: false,
        outcome: "read" as const,
        policyVersionId: id(900),
        remainingCount: 0,
        rules: defaultMarketSignalRules,
      };
    }),
  } as unknown as MarketSignalPort;
}

describe("recomputeMarketNewsCompanies", () => {
  const doors = (
    claim: ClaimMarketNewsResearchPortResult,
    release: "released" | "stale" = "released",
  ) => ({
    claimMarketNewsResearch: vi.fn<Doors["claimMarketNewsResearch"]>(
      async () => claim,
    ),
    releaseMarketNewsResearch: vi.fn<Doors["releaseMarketNewsResearch"]>(
      async () => ({ outcome: release }),
    ),
  });

  it("evaluates only the companies the task changed and counts the outcomes", async () => {
    const ids = [id(201), id(202), id(203)];
    const signals = signalPort({ [id(202)]: "not_found" });
    const wired = doors(
      claimed({
        recomputeCompanyIds: ids,
        taskStatus: "recorded",
        researchState: "settled",
      }),
    );
    const result = await recomputeMarketNewsCompanies(
      { doors: wired, signals },
      { jobRunId },
    );
    expect(signals.readMarketSignalInputs).toHaveBeenCalledTimes(3);
    expect(
      (
        signals.readMarketSignalInputs as ReturnType<typeof vi.fn>
      ).mock.calls.map(
        (call) => (call[0] as { marketCompanyId: string }).marketCompanyId,
      ),
    ).toEqual(ids);
    expect(result).toEqual({
      applied: 2,
      companies: 3,
      outcome: "recomputed",
      refused: 1,
      retryAt: null,
      skipped: 0,
    });
    expect(wired.releaseMarketNewsResearch).toHaveBeenCalledTimes(1);
  });

  it("evaluates nothing for a task that changed no company", async () => {
    const signals = signalPort({});
    const result = await recomputeMarketNewsCompanies(
      {
        doors: doors(
          claimed({ taskStatus: "recorded", researchState: "settled" }),
        ),
        signals,
      },
      { jobRunId },
    );
    expect(signals.readMarketSignalInputs).not.toHaveBeenCalled();
    expect(result).toMatchObject({ companies: 0, outcome: "recomputed" });
  });

  it("evaluates at most twenty companies", async () => {
    const signals = signalPort({});
    const many = Array.from({ length: 25 }, (_, n) => id(400 + n));
    const result = await recomputeMarketNewsCompanies(
      {
        doors: doors(
          claimed({
            recomputeCompanyIds: many,
            taskStatus: "recorded",
            researchState: "settled",
          }),
        ),
        signals,
      },
      { jobRunId },
    );
    expect(marketNewsMaximumRecomputedCompanies).toBe(20);
    expect(signals.readMarketSignalInputs).toHaveBeenCalledTimes(20);
    expect(result.companies).toBe(20);
  });

  it("answers for a busy, interrupted, stale or gone claim without evaluating", async () => {
    const signals = signalPort({});
    expect(
      await recomputeMarketNewsCompanies(
        {
          doors: doors({
            outcome: "busy",
            retryAt: "2026-11-23T12:11:00.000Z",
          }),
          signals,
        },
        { jobRunId },
      ),
    ).toMatchObject({ outcome: "busy", retryAt: "2026-11-23T12:11:00.000Z" });
    for (const outcome of ["interrupted", "stale", "not_found"] as const) {
      expect(
        await recomputeMarketNewsCompanies(
          { doors: doors({ outcome }), signals },
          { jobRunId },
        ),
      ).toMatchObject({ outcome });
    }
    expect(signals.readMarketSignalInputs).not.toHaveBeenCalled();
    expect(
      await recomputeMarketNewsCompanies(
        {
          doors: doors(claimed({ recomputeCompanyIds: [id(201)] }), "stale"),
          signals,
        },
        { jobRunId },
      ),
    ).toMatchObject({ outcome: "stale" });
  });
});

describe("completeMarketNewsResearchStep", () => {
  const wired = (
    claim: ClaimMarketNewsResearchPortResult,
    complete: Awaited<
      ReturnType<Doors["completeMarketNewsResearch"]>
    >["outcome"] = "completed",
  ) => ({
    claimMarketNewsResearch: vi.fn<Doors["claimMarketNewsResearch"]>(
      async () => claim,
    ),
    completeMarketNewsResearch: vi.fn<Doors["completeMarketNewsResearch"]>(
      async () => ({ outcome: complete }),
    ),
  });

  it("claims and completes inside one step", async () => {
    const doors = wired(
      claimed({ taskStatus: "recorded", researchState: "settled" }),
    );
    expect(await completeMarketNewsResearchStep(doors, { jobRunId })).toEqual({
      outcome: "completed",
    });
    expect(doors.completeMarketNewsResearch).toHaveBeenCalledWith({
      claimToken,
      jobRunId,
    });
  });

  it("answers for a replay, a stale claim and a missing task", async () => {
    for (const outcome of ["replayed", "stale", "not_found"] as const) {
      expect(
        await completeMarketNewsResearchStep(
          wired(
            claimed({ taskStatus: "recorded", researchState: "settled" }),
            outcome,
          ),
          { jobRunId },
        ),
      ).toEqual({ outcome });
    }
  });

  it("throws when the answer was never stored, rather than ending the task as recorded", async () => {
    for (const outcome of ["invalid_state", "invalid_request"] as const) {
      await expect(
        completeMarketNewsResearchStep(wired(claimed(), outcome), { jobRunId }),
      ).rejects.toThrow("market_news_research_complete_refused");
    }
  });

  it("completes nothing for a busy, interrupted, stale or gone claim", async () => {
    const busy = wired({
      outcome: "busy",
      retryAt: "2026-11-23T12:11:00.000Z",
    });
    expect(await completeMarketNewsResearchStep(busy, { jobRunId })).toEqual({
      outcome: "busy",
      retryAt: "2026-11-23T12:11:00.000Z",
    });
    for (const outcome of ["interrupted", "stale", "not_found"] as const) {
      const doors = wired({ outcome });
      expect(await completeMarketNewsResearchStep(doors, { jobRunId })).toEqual(
        { outcome },
      );
      expect(doors.completeMarketNewsResearch).not.toHaveBeenCalled();
    }
  });
});

describe("deadLetterMarketNewsResearch", () => {
  const envelope = {
    candidacyId: null,
    causationId: null,
    companyId: null,
    correlationId,
    outboxEventId: id(50),
    recordId: jobRunId,
    roleId: null,
    schemaVersion: 1,
  };

  it("dead-letters the job the event names", async () => {
    const doors = {
      deadLetterMarketNewsResearch: vi.fn(async () => ({
        outcome: "dead_lettered" as const,
      })),
    };
    expect(await deadLetterMarketNewsResearch(doors, envelope)).toEqual({
      outcome: "dead_lettered",
    });
    expect(doors.deadLetterMarketNewsResearch).toHaveBeenCalledWith(jobRunId);
  });

  it("is not found for an event that no longer parses, and guesses no record", async () => {
    const doors = { deadLetterMarketNewsResearch: vi.fn() };
    for (const data of [
      null,
      {},
      { ...envelope, companyId: id(9) },
      { ...envelope, recordId: "x" },
    ]) {
      expect(await deadLetterMarketNewsResearch(doors, data)).toEqual({
        outcome: "not_found",
      });
    }
    expect(doors.deadLetterMarketNewsResearch).not.toHaveBeenCalled();
  });
});
