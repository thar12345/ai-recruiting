// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const logged = vi.hoisted(
  () => [] as { fields: Record<string, unknown>; message: string }[],
);
vi.mock("../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn((fields: Record<string, unknown>, message: string) => {
      logged.push({ fields, message });
    }),
    warn: vi.fn(),
  },
}));

import type {
  BeginMarketNewsResearchPortResult,
  ClaimMarketNewsResearchPortResult,
  MarketNewsResearchContext,
  MarketNewsWorkerPort,
  MarketSignalPort,
  SourcingChatExaAdmission,
  SourcingCompanyLookupCompany,
  SourcingCompanyLookupPort,
} from "@provena/application";
import { defaultMarketSignalRules } from "@provena/domain";
import {
  assertNoPersonalData,
  FakeExaCompanySearch,
  FakeMarketNewsResearch,
  FakeMarketSignalStore,
  fakeMarketNewsAnswer,
  type MarketNewsResearchFakeScenario,
} from "@provena/testkit";

import { createResearchMarketNews } from "./research-market-news";

const ids = {
  candidate: "00000000-0000-4000-8000-000000000f07",
  claim: "00000000-0000-4000-8000-000000000f01",
  company: "00000000-0000-4000-8000-000000000f02",
  correlation: "00000000-0000-4000-8000-000000000f03",
  job: "00000000-0000-4000-8000-000000000f04",
  outbox: "00000000-0000-4000-8000-000000000f05",
  prompt: "00000000-0000-4000-8000-000000000f06",
  run: "00000000-0000-4000-8000-000000000f08",
  task: "00000000-0000-4000-8000-000000000f09",
};

// Text that must never reach a step output, an event or a log.
const secretIndustry = "Quillfeather Industry";
const secretCompany = "Quillfeather Analytics";
const secretDomain = "quillfeather.example";
const secretOther = "Northwind Synthetic";
const secretPage = `https://${secretDomain}/story-1`;

type Store = MarketNewsWorkerPort &
  SourcingChatExaAdmission &
  MarketSignalPort & { signals: FakeMarketSignalStore };

const companyContext = (): MarketNewsResearchContext => ({
  company: { domain: secretDomain, id: ids.company, name: secretCompany },
  confirmationsPerTask: 5,
  dedupeDays: 14,
  industryLabel: null,
  knownCompanies: [],
  lookbackDays: 90,
  researchFrom: "2026-08-25",
  researchTo: "2026-11-23",
  rules: defaultMarketSignalRules,
  scope: "company",
});
const industryContext = (): MarketNewsResearchContext => ({
  ...companyContext(),
  company: null,
  industryLabel: secretIndustry,
  knownCompanies: [
    {
      domain: secretDomain,
      id: ids.company,
      name: secretCompany,
      state: "tracked",
    },
  ],
  scope: "industry",
});

const admitted = (
  context: MarketNewsResearchContext = companyContext(),
): BeginMarketNewsResearchPortResult => ({
  aiRunId: ids.run,
  context,
  outcome: "admitted",
  prompt: {
    jsonSchema: { type: "object" },
    model: "gpt-6-sol",
    promptTemplate: "Follow the stored instructions.",
    reasoningEffort: "medium",
  },
  promptVersionId: ids.prompt,
});

const claimed = (
  overrides: Partial<
    Extract<ClaimMarketNewsResearchPortResult, { outcome: "claimed" }>
  > = {},
): ClaimMarketNewsResearchPortResult => ({
  claimToken: ids.claim,
  leaseExpiresAt: "2099-11-23T12:11:00.000Z",
  outcome: "claimed",
  pendingCandidates: [],
  recomputeCompanyIds: [],
  researchOn: "2026-11-23",
  researchState: "settled",
  taskId: ids.task,
  taskStatus: "recorded",
  ...overrides,
});

/** The first claim finds the task queued; every later claim finds the answer stored. */
function claims(
  later: Partial<
    Extract<ClaimMarketNewsResearchPortResult, { outcome: "claimed" }>
  >[] = [],
): Store["claimMarketNewsResearch"] {
  let calls = 0;
  return vi.fn(async () => {
    const call = calls;
    calls += 1;
    if (call === 0) {
      return claimed({ researchState: "not_begun", taskStatus: "queued" });
    }
    return claimed(later[Math.min(call - 1, later.length - 1)] ?? {});
  });
}

function database(overrides: Partial<Store> = {}): Store {
  const signals = new FakeMarketSignalStore(
    "2026-11-23",
    defaultMarketSignalRules,
  );
  signals.addCompany({ id: ids.company });
  return {
    admitExaCompanyLookup: vi
      .fn<Store["admitExaCompanyLookup"]>()
      .mockResolvedValue({ admissionId: ids.outbox, outcome: "admitted" }),
    applyMarketCompanySignals: signals.applyMarketCompanySignals,
    beginMarketNewsCompanyLookup: vi
      .fn<Store["beginMarketNewsCompanyLookup"]>()
      .mockImplementation(async (command) => ({
        candidateId: command.candidateId,
        outcome: "admitted",
      })),
    beginMarketNewsResearch: vi
      .fn<Store["beginMarketNewsResearch"]>()
      .mockResolvedValue(admitted()),
    claimMarketNewsResearch: claims(),
    completeMarketNewsResearch: vi
      .fn<Store["completeMarketNewsResearch"]>()
      .mockResolvedValue({ outcome: "completed" }),
    deadLetterMarketNewsResearch: vi
      .fn<Store["deadLetterMarketNewsResearch"]>()
      .mockResolvedValue({ outcome: "dead_lettered" }),
    failMarketNewsResearch: vi
      .fn<Store["failMarketNewsResearch"]>()
      .mockResolvedValue({ outcome: "ended" }),
    readMarketSignalInputs: signals.readMarketSignalInputs,
    recordExaCompanyLookupCooldown: vi
      .fn<Store["recordExaCompanyLookupCooldown"]>()
      .mockResolvedValue(undefined),
    recordMarketNewsResearch: vi
      .fn<Store["recordMarketNewsResearch"]>()
      .mockResolvedValue({
        candidatesQueued: 0,
        duplicates: 0,
        listedRecorded: 0,
        outcome: "recorded",
        signalsInserted: 1,
      }),
    releaseMarketNewsResearch: vi
      .fn<Store["releaseMarketNewsResearch"]>()
      .mockResolvedValue({ outcome: "released" }),
    settleMarketNewsCompanyLookup: vi
      .fn<Store["settleMarketNewsCompanyLookup"]>()
      .mockResolvedValue({ outcome: "recorded", signalOutcome: "inserted" }),
    signals,
    ...overrides,
  } as Store;
}

const event = (overrides: Record<string, unknown> = {}) => ({
  company: { domain: secretDomain, name: secretCompany },
  detail: "scale_major",
  function: null,
  kind: "layoffs",
  occurredOn: "2026-11-13",
  sourceUrl: secretPage,
  ...overrides,
});

function exa(
  ...scenarios: ConstructorParameters<typeof FakeExaCompanySearch>[0][]
): SourcingCompanyLookupPort & { calls: () => number } {
  const fakes = scenarios.map((scenario) => new FakeExaCompanySearch(scenario));
  let calls = 0;
  return {
    calls: () => calls,
    lookup: async (request, context) => {
      const fake = fakes[Math.min(calls, fakes.length - 1)]!;
      calls += 1;
      return fake.lookup(request, context);
    },
    provider: "exa",
  };
}

function requestedEvent() {
  return {
    data: {
      candidacyId: null,
      causationId: null,
      companyId: null,
      correlationId: ids.correlation,
      outboxEventId: ids.outbox,
      recordId: ids.job,
      roleId: null,
      schemaVersion: 1,
    },
    name: "provena/market-news.research.requested.v1",
  };
}

function workflow(
  store: Store,
  research: FakeMarketNewsResearch,
  lookup: SourcingCompanyLookupPort = exa("ok"),
  available = true,
  sleeps: readonly string[] = [],
) {
  const fn = createResearchMarketNews(
    new Inngest({ id: "research-market-news-test", isDev: true }),
    store,
    research,
    lookup,
    available,
  );
  // The engine does not resolve a sleep on its own, so each sleep a test reaches is mocked as a
  // step that completes at once.
  return new InngestTestEngine({
    function: fn,
    steps: sleeps.map((id) => ({ handler: () => undefined, id })),
  });
}

/** Step outputs by order of execution; the engine keys state by a hash of the step id. */
const stepOutputs = async (state: Record<string, unknown>) =>
  Promise.all(Object.values(state));

const researchFake = (scenario: MarketNewsResearchFakeScenario) =>
  new FakeMarketNewsResearch(scenario);
const answerWith = (events: readonly unknown[]) =>
  researchFake(fakeMarketNewsAnswer(events, [secretPage]));

const northwind: SourcingCompanyLookupCompany = {
  description: null,
  foundedYear: null,
  fundingTotalUsd: null,
  headcount: null,
  headquarters: null,
  latestRound: null,
  name: secretOther,
  providerCompanyId: "synthetic-company-1",
  website: null,
};

let db: Store;

beforeEach(() => {
  db = database();
  logged.length = 0;
});

describe("research market news workflow", () => {
  it("declares two runs at once, three crash retries and the research event, with a failure handler", () => {
    const fn = createResearchMarketNews(
      new Inngest({ id: "research-market-news-test", isDev: true }),
      db,
      researchFake("refused"),
      exa("ok"),
      true,
    );
    const options = (
      fn as unknown as {
        opts: {
          concurrency: unknown;
          id: string;
          onFailure: unknown;
          retries: number;
          triggers: { cron?: string; event?: string }[];
        };
      }
    ).opts;

    expect(options.id).toBe("research-market-news-v1");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual([{ limit: 2 }]);
    expect(options.triggers.map((trigger) => trigger.event)).toEqual([
      "provena/market-news.research.requested.v1",
    ]);
    expect(typeof options.onFailure).toBe("function");
  });

  it("records a function-head arrival with its function and a tender offer, and drops an arrival that names none, with counts alone in every step", async () => {
    db = database({
      claimMarketNewsResearch: claims([{ recomputeCompanyIds: [ids.company] }]),
    });
    const research = answerWith([
      event({
        detail: "arrival_function_head",
        function: "sales",
        kind: "leadership_arrival",
      }),
      event({
        detail: "arrival_function_head",
        function: null,
        kind: "leadership_arrival",
        occurredOn: "2026-11-14",
      }),
      event({
        detail: "tender_completed",
        kind: "tender_offer",
        occurredOn: "2026-11-15",
      }),
    ]);
    const result = await workflow(db, research).execute({
      events: [requestedEvent()],
    });

    expect(result.error).toBeUndefined();
    const recorded = vi.mocked(db.recordMarketNewsResearch).mock.calls[0]![0];
    expect(recorded.outcome).toBe("succeeded");
    if (recorded.outcome !== "succeeded") return;
    expect(
      recorded.events.map((kept) => [
        kept.kind,
        kept.detail,
        kept.functionKey,
        kept.strength,
      ]),
    ).toEqual([
      ["leadership_arrival", "arrival_function_head", "sales", "medium"],
      ["tender_offer", "tender_completed", null, "medium"],
    ]);
    expect(recorded.dropCounts.detail_mismatch).toBe(1);
    for (const secret of [secretCompany, secretDomain, secretPage]) {
      expect(
        JSON.stringify([
          result.result,
          await stepOutputs(result.state),
          logged,
        ]),
      ).not.toContain(secret);
    }
    assertNoPersonalData(
      "market news arrival steps",
      await stepOutputs(result.state),
    );
  });

  it("researches a company once, confirms nothing, evaluates the company and completes, with counts alone in every step", async () => {
    db = database({
      claimMarketNewsResearch: claims([{ recomputeCompanyIds: [ids.company] }]),
    });
    const research = answerWith([event()]);
    const result = await workflow(db, research).execute({
      events: [requestedEvent()],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      companies: 1,
      jobRunId: ids.job,
      outcome: "completed",
      resultCode: null,
    });
    expect(research.callCount).toBe(1);
    expect(research.requests[0]).toMatchObject({
      input: {
        researchWindow: { from: "2026-08-25", to: "2026-11-23" },
        subject: {
          company: { domain: secretDomain, name: secretCompany },
          scope: "company",
        },
      },
      model: "gpt-6-sol",
    });
    expect(db.recordMarketNewsResearch).toHaveBeenCalledTimes(1);
    expect(
      vi.mocked(db.recordMarketNewsResearch).mock.calls[0]![0],
    ).toMatchObject({
      aiRunId: ids.run,
      cost: { costMicroUsd: 84_000, status: "calculated" },
      eventsReturned: 1,
      outcome: "succeeded",
      taskId: ids.task,
    });
    expect(db.completeMarketNewsResearch).toHaveBeenCalledWith({
      claimToken: ids.claim,
      jobRunId: ids.job,
    });
    expect(db.signals.reads.map((read) => read.marketCompanyId)).toContain(
      ids.company,
    );
    expect(Object.keys(result.state)).toHaveLength(4);
    for (const secret of [
      secretCompany,
      secretDomain,
      secretPage,
      secretIndustry,
    ]) {
      expect(
        JSON.stringify([
          result.result,
          await stepOutputs(result.state),
          logged,
        ]),
      ).not.toContain(secret);
    }
    assertNoPersonalData("market news research result", result.result);
    assertNoPersonalData(
      "market news research steps",
      await stepOutputs(result.state),
    );
    assertNoPersonalData("market news research logs", logged);
  });

  it("confirms a strong event for an untracked company with one Exa lookup and keeps the model's text out of every step", async () => {
    db = database({
      beginMarketNewsResearch: vi
        .fn<Store["beginMarketNewsResearch"]>()
        .mockResolvedValue(admitted(industryContext())),
      claimMarketNewsResearch: claims([
        {
          pendingCandidates: [
            {
              candidateId: ids.candidate,
              domain: null,
              name: secretOther,
              queryText: secretOther,
            },
          ],
          taskStatus: "confirming",
        },
        { recomputeCompanyIds: [ids.company] },
      ]),
    });
    const research = answerWith([
      event({
        company: { domain: null, name: secretOther },
        sourceUrl: secretPage,
      }),
    ]);
    const lookup = exa({ kind: "ok", rows: [northwind] });
    const result = await workflow(db, research, lookup).execute({
      events: [requestedEvent()],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ outcome: "completed" });
    expect(lookup.calls()).toBe(1);
    expect(db.settleMarketNewsCompanyLookup).toHaveBeenCalledWith(
      expect.objectContaining({
        candidateId: ids.candidate,
        exaCompanyId: "synthetic-company-1",
        outcome: "resolved",
      }),
    );
    for (const secret of [
      secretOther,
      secretIndustry,
      secretCompany,
      "synthetic-company-1",
    ]) {
      expect(
        JSON.stringify([
          result.result,
          await stepOutputs(result.state),
          logged,
        ]),
      ).not.toContain(secret);
    }
    assertNoPersonalData(
      "market news confirmation steps",
      await stepOutputs(result.state),
    );
    assertNoPersonalData("market news confirmation logs", logged);
  });

  it("waits out a provider rate limit and looks the candidate up again, three rounds at most", async () => {
    db = database({
      claimMarketNewsResearch: claims([
        {
          pendingCandidates: [
            {
              candidateId: ids.candidate,
              domain: null,
              name: secretOther,
              queryText: secretOther,
            },
          ],
          taskStatus: "confirming",
        },
      ]),
    });
    const research = answerWith([event()]);
    const lookup = exa("rate_limited", { kind: "ok", rows: [northwind] });
    const result = await workflow(db, research, lookup, true, [
      "wait-for-market-news-confirmation-0",
    ]).execute({ events: [requestedEvent()] });

    expect(result.error).toBeUndefined();
    expect(lookup.calls()).toBe(2);
    expect(db.admitExaCompanyLookup).toHaveBeenCalledTimes(2);
    expect(db.recordExaCompanyLookupCooldown).toHaveBeenCalledTimes(1);
    expect(Object.keys(result.state)).toHaveLength(6);
  });

  it("sends no Exa lookup for a confirming task once the gate is off, and completes it with its candidates unsent", async () => {
    const pending = {
      candidateId: ids.candidate,
      domain: null,
      name: secretOther,
      queryText: secretOther,
    };
    db = database({
      claimMarketNewsResearch: vi.fn(async () =>
        claimed({ pendingCandidates: [pending], taskStatus: "confirming" }),
      ),
    });
    const research = answerWith([event()]);
    const lookup = exa({ kind: "ok", rows: [northwind] });
    // The task was begun with the gate on and is picked up again, as a retry or a later round
    // would, after the switch went off.
    for (const attempt of [1, 2]) {
      const result = await workflow(db, research, lookup, false).execute({
        events: [requestedEvent()],
      });
      expect(result.error).toBeUndefined();
      expect(result.result).toMatchObject({ outcome: "completed" });
      expect(lookup.calls()).toBe(0);
      expect(db.admitExaCompanyLookup).not.toHaveBeenCalled();
      expect(db.beginMarketNewsCompanyLookup).not.toHaveBeenCalled();
      expect(db.settleMarketNewsCompanyLookup).not.toHaveBeenCalled();
      expect(db.completeMarketNewsResearch).toHaveBeenCalledTimes(attempt);
      expect(research.callCount).toBe(0);
    }
  });

  it("ends a task with no call when the research is not configured", async () => {
    const research = answerWith([event()]);
    const result = await workflow(db, research, exa("ok"), false).execute({
      events: [requestedEvent()],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      jobRunId: ids.job,
      outcome: "ended",
      resultCode: "configuration_unavailable",
    });
    expect(research.callCount).toBe(0);
    expect(db.beginMarketNewsResearch).not.toHaveBeenCalled();
    expect(db.failMarketNewsResearch).toHaveBeenCalledWith({
      claimToken: ids.claim,
      jobRunId: ids.job,
      resultCode: "configuration_unavailable",
    });
    expect(Object.keys(result.state)).toHaveLength(1);
  });

  it.each(["cap_reached", "expired", "prompt_unavailable"] as const)(
    "makes no call and stops when the begin answers %s",
    async (outcome) => {
      db = database({
        beginMarketNewsResearch: vi
          .fn<Store["beginMarketNewsResearch"]>()
          .mockResolvedValue({ outcome }),
      });
      const research = answerWith([event()]);
      const result = await workflow(db, research).execute({
        events: [requestedEvent()],
      });

      expect(result.result).toEqual({
        jobRunId: ids.job,
        outcome: "ended",
        resultCode: outcome,
      });
      expect(research.callCount).toBe(0);
      expect(db.recordMarketNewsResearch).not.toHaveBeenCalled();
      expect(Object.keys(result.state)).toHaveLength(1);
    },
  );

  it.each([
    ["refused", "provider_refused"],
    ["unreadable", "market_news_output_invalid"],
    ["sources_invalid", "market_news_sources_invalid"],
    ["search_missing", "market_news_search_missing"],
    ["incomplete", "provider_incomplete"],
    ["rate_limited", "provider_rate_limited"],
    ["throws", "provider_unknown_failure"],
  ] as const)(
    "records a call that ended %s as a failure and goes no further",
    async (scenario, code) => {
      const research = researchFake(scenario);
      const result = await workflow(db, research).execute({
        events: [requestedEvent()],
      });

      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({
        jobRunId: ids.job,
        outcome: "failed",
        resultCode: code,
      });
      expect(research.callCount).toBe(1);
      expect(
        vi.mocked(db.recordMarketNewsResearch).mock.calls[0]![0],
      ).toMatchObject({ errorCode: code, outcome: "failed" });
      expect(db.completeMarketNewsResearch).not.toHaveBeenCalled();
      expect(Object.keys(result.state)).toHaveLength(1);
    },
  );

  it("never calls the model again for a task whose answer is stored", async () => {
    db = database({ claimMarketNewsResearch: vi.fn(async () => claimed()) });
    const research = answerWith([event()]);
    const result = await workflow(db, research).execute({
      events: [requestedEvent()],
    });

    expect(result.result).toMatchObject({ outcome: "completed" });
    expect(research.callCount).toBe(0);
    expect(db.beginMarketNewsResearch).not.toHaveBeenCalled();
  });

  it("asks for a retry when another claim holds the lease", async () => {
    db = database({
      claimMarketNewsResearch: vi
        .fn<Store["claimMarketNewsResearch"]>()
        .mockResolvedValue({
          outcome: "busy",
          retryAt: "2026-11-23T12:11:00.000Z",
        }),
    });
    const research = answerWith([event()]);
    const result = await workflow(db, research).execute({
      events: [requestedEvent()],
    });

    expect(result.error).toBeDefined();
    expect(
      JSON.stringify((result.error as { message?: string }).message ?? ""),
    ).toContain("market_news_research_busy");
    expect(research.callCount).toBe(0);
  });

  it.each(["stale", "not_found", "interrupted"] as const)(
    "returns at once when the claim says %s",
    async (outcome) => {
      db = database({
        claimMarketNewsResearch: vi
          .fn<Store["claimMarketNewsResearch"]>()
          .mockResolvedValue({ outcome }),
      });
      const research = answerWith([event()]);
      const result = await workflow(db, research).execute({
        events: [requestedEvent()],
      });

      expect(result.result).toMatchObject({ jobRunId: ids.job, outcome });
      expect(research.callCount).toBe(0);
      expect(Object.keys(result.state)).toHaveLength(1);
    },
  );

  it("throws when the paid answer cannot be recorded, so no retry calls the model again", async () => {
    db = database({
      recordMarketNewsResearch: vi
        .fn<Store["recordMarketNewsResearch"]>()
        .mockResolvedValue({
          candidatesQueued: 0,
          duplicates: 0,
          listedRecorded: 0,
          outcome: "invalid_request",
          signalsInserted: 0,
        }),
    });
    const research = answerWith([event()]);
    const result = await workflow(db, research).execute({
      events: [requestedEvent()],
    });

    expect(
      JSON.stringify((result.error as { message?: string }).message ?? ""),
    ).toContain("market_news_research_record_refused");
    expect(research.callCount).toBe(1);
    expect(db.releaseMarketNewsResearch).not.toHaveBeenCalled();
  });

  it("throws when the task cannot be completed, rather than ending it as recorded", async () => {
    db = database({
      completeMarketNewsResearch: vi
        .fn<Store["completeMarketNewsResearch"]>()
        .mockResolvedValue({ outcome: "invalid_state" }),
    });
    const result = await workflow(db, answerWith([event()])).execute({
      events: [requestedEvent()],
    });

    expect(
      JSON.stringify((result.error as { message?: string }).message ?? ""),
    ).toContain("market_news_research_complete_refused");
  });

  describe("failure handler", () => {
    type FailureHandler = (context: {
      event: { data: { event: { data: unknown } } };
      step: {
        run: (id: string, handler: () => unknown) => Promise<unknown>;
        sleepUntil: (id: string, date: Date) => Promise<void>;
      };
    }) => Promise<unknown>;

    function failure(store: Store) {
      const fn = createResearchMarketNews(
        new Inngest({ id: "research-market-news-test", isDev: true }),
        store,
        researchFake("refused"),
        exa("ok"),
        true,
      );
      const onFailure = (
        fn as unknown as { opts: { onFailure: FailureHandler } }
      ).opts.onFailure;
      const steps: string[] = [];
      const wakeTimes: Date[] = [];
      return {
        run: () =>
          onFailure({
            event: { data: { event: requestedEvent() } },
            step: {
              run: async (id, handler) => {
                steps.push(id);
                return handler();
              },
              sleepUntil: vi.fn(async (id: string, date: Date) => {
                steps.push(id);
                wakeTimes.push(date);
              }),
            },
          }),
        steps,
        wakeTimes,
      };
    }

    it("dead-letters the job the original event named", async () => {
      const handler = failure(db);
      await expect(handler.run()).resolves.toStrictEqual({
        outcome: "dead_lettered",
      });
      expect(db.deadLetterMarketNewsResearch).toHaveBeenCalledWith(ids.job);
      expect(handler.steps).toEqual(["dead-letter-market-news-research"]);
    });

    it("waits through each live lease before dead-lettering", async () => {
      vi.mocked(db.deadLetterMarketNewsResearch)
        .mockResolvedValueOnce({
          outcome: "busy",
          retryAt: "2026-11-23T12:11:00.000Z",
        })
        .mockResolvedValueOnce({ outcome: "dead_lettered" });
      const handler = failure(db);

      await expect(handler.run()).resolves.toStrictEqual({
        outcome: "dead_lettered",
      });
      expect(handler.steps).toEqual([
        "dead-letter-market-news-research",
        "wait-for-market-news-research-lease",
        "dead-letter-market-news-research-after-lease-1",
      ]);
      expect(handler.wakeTimes).toEqual([new Date("2026-11-23T12:11:01.000Z")]);
    });
  });
});
