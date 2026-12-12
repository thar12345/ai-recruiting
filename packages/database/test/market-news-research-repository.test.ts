import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import type { RecordMarketNewsResearchCommand } from "@provena/application";

import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";
import {
  createMarketNewsEnqueueRepository,
  createMarketNewsResearchWorkerRepository,
  type MarketNewsResearchQueryExecutor,
} from "../src/market-news-research-repository.ts";

const ids = {
  aiRun: "44444444-4444-4444-8444-444444444444",
  candidate: "88888888-8888-4888-8888-888888888888",
  claimToken: "22222222-2222-4222-8222-222222222222",
  company: "55555555-5555-4555-8555-555555555555",
  correlation: "33333333-3333-4333-8333-333333333333",
  job: "11111111-1111-4111-8111-111111111111",
  prompt: "66666666-6666-4666-8666-666666666666",
  task: "77777777-7777-4777-8777-777777777777",
};
const error = () => new Error("database unavailable");

function workerRepository(rows: unknown) {
  const execute = vi
    .fn<MarketNewsResearchQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createMarketNewsResearchWorkerRepository(execute, error),
  };
}
function dailyRepository(rows: unknown) {
  const execute = vi
    .fn<MarketNewsResearchQueryExecutor>()
    .mockResolvedValue(rows);
  return { execute, port: createMarketNewsEnqueueRepository(execute, error) };
}
const sql = (
  execute: ReturnType<typeof vi.fn<MarketNewsResearchQueryExecutor>>,
) => {
  const [strings, ...values] = execute.mock.calls[0]!;
  return { text: strings.join("?"), values };
};

describe("the daily door", () => {
  const row = (outcome: string, change: Record<string, unknown> = {}) => ({
    companyTasks: 0,
    industryTasks: 0,
    outcome,
    runDate: "2026-11-23",
    ...change,
  });

  it("queues the day and reads the counts", async () => {
    const { execute, port } = dailyRepository([
      row("queued", { companyTasks: 50, industryTasks: 10 }),
    ]);
    expect(
      await port.enqueueMarketNewsResearch({
        correlationId: ids.correlation.toUpperCase(),
      }),
    ).toEqual({
      companyTasks: 50,
      industryTasks: 10,
      outcome: "queued",
      runDate: "2026-11-23",
    });
    const { text, values } = sql(execute);
    expect(text).toContain("from private.enqueue_market_news_research(");
    expect(text).toContain('queued.run_date::pg_catalog.text as "runDate"');
    expect(values).toEqual([ids.correlation]);
  });

  it("reads each answer that queued nothing", async () => {
    for (const outcome of [
      "already_enqueued",
      "prompt_unavailable",
      "nothing_to_research",
    ]) {
      expect(
        await dailyRepository([row(outcome)]).port.enqueueMarketNewsResearch({
          correlationId: ids.correlation,
        }),
      ).toEqual({
        companyTasks: 0,
        industryTasks: 0,
        outcome,
        runDate: "2026-11-23",
      });
    }
    expect(
      await dailyRepository([
        row("invalid_request", { runDate: null }),
      ]).port.enqueueMarketNewsResearch({ correlationId: ids.correlation }),
    ).toEqual({ outcome: "invalid_request" });
  });

  it("refuses a result the door could not have produced", async () => {
    for (const rows of [
      [],
      [row("queued"), row("queued")],
      [row("queued", { extra: 1 })],
      [row("other")],
      [row("queued", { runDate: "yesterday" })],
      [row("queued", { industryTasks: 101 })],
      [row("queued", { companyTasks: 501 })],
      [row("prompt_unavailable", { industryTasks: 1 })],
      [row("already_enqueued", { companyTasks: 1 })],
      [row("invalid_request", { industryTasks: 1, runDate: null })],
      [row("invalid_request")],
      [row("queued", { industryTasks: "10" })],
    ]) {
      await expect(
        dailyRepository(rows).port.enqueueMarketNewsResearch({
          correlationId: ids.correlation,
        }),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends nothing for a correlation id that is not one", async () => {
    const { execute, port } = dailyRepository([row("queued")]);
    await expect(
      port.enqueueMarketNewsResearch({ correlationId: "nope" }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the claim", () => {
  const claimedRow = (change: Record<string, unknown> = {}) => ({
    claimToken: ids.claimToken,
    leaseExpiresAt: new Date("2026-11-23T12:11:00.000Z"),
    outcome: "claimed",
    pendingCandidates: [
      {
        candidateId: ids.candidate,
        domain: null,
        name: "Quartz Candidate",
        queryText: "Quartz Candidate",
      },
    ],
    recomputeCompanyIds: [ids.company],
    researchOn: "2026-11-23",
    researchState: "settled",
    taskId: ids.task,
    taskStatus: "confirming",
    ...change,
  });
  const otherRow = (outcome: string, change: Record<string, unknown> = {}) => ({
    claimToken: null,
    leaseExpiresAt: null,
    outcome,
    pendingCandidates: null,
    recomputeCompanyIds: null,
    researchOn: null,
    researchState: null,
    taskId: null,
    taskStatus: null,
    ...change,
  });

  it("reads the claim, the candidates to look up and the companies to evaluate", async () => {
    const { execute, port } = workerRepository([claimedRow()]);
    expect(await port.claimMarketNewsResearch(ids.job.toUpperCase())).toEqual({
      claimToken: ids.claimToken,
      leaseExpiresAt: "2026-11-23T12:11:00.000Z",
      outcome: "claimed",
      pendingCandidates: [
        {
          candidateId: ids.candidate,
          domain: null,
          name: "Quartz Candidate",
          queryText: "Quartz Candidate",
        },
      ],
      recomputeCompanyIds: [ids.company],
      researchOn: "2026-11-23",
      researchState: "settled",
      taskId: ids.task,
      taskStatus: "confirming",
    });
    const { text, values } = sql(execute);
    expect(text).toContain("from private.claim_market_news_research(");
    expect(text).toContain(
      'pg_catalog.to_jsonb(claimed.recompute_company_ids) as "recomputeCompanyIds"',
    );
    expect(values).toEqual([ids.job]);
  });

  it("reads a claim of a task not yet begun, and the answers that claim nothing", async () => {
    expect(
      await workerRepository([
        claimedRow({
          pendingCandidates: [],
          recomputeCompanyIds: [],
          researchState: "not_begun",
          taskStatus: "queued",
        }),
      ]).port.claimMarketNewsResearch(ids.job),
    ).toMatchObject({
      outcome: "claimed",
      pendingCandidates: [],
      researchState: "not_begun",
      taskStatus: "queued",
    });
    expect(
      await workerRepository([
        otherRow("busy", {
          leaseExpiresAt: new Date("2026-11-23T12:11:00.000Z"),
        }),
      ]).port.claimMarketNewsResearch(ids.job),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-23T12:11:00.000Z" });
    for (const outcome of ["stale", "not_found", "interrupted"]) {
      expect(
        await workerRepository([
          otherRow(outcome),
        ]).port.claimMarketNewsResearch(ids.job),
      ).toEqual({ outcome });
    }
  });

  it("counts a candidate's text in code points, as the database does", async () => {
    const astral = (count: number) => "\u{1F600}".repeat(count);
    const pending = (name: string, queryText: string) => [
      { candidateId: ids.candidate, domain: null, name, queryText },
    ];
    const atTheLimit = await workerRepository([
      claimedRow({ pendingCandidates: pending(astral(200), astral(200)) }),
    ]).port.claimMarketNewsResearch(ids.job);
    expect(atTheLimit).toMatchObject({
      pendingCandidates: [{ name: astral(200), queryText: astral(200) }],
    });
    for (const [name, queryText] of [
      [astral(201), astral(200)],
      [astral(200), astral(201)],
    ] as const) {
      await expect(
        workerRepository([
          claimedRow({ pendingCandidates: pending(name, queryText) }),
        ]).port.claimMarketNewsResearch(ids.job),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses a claim the door could not have produced", async () => {
    for (const rows of [
      [],
      [claimedRow({ extra: 1 })],
      [claimedRow({ taskStatus: "failed" })],
      [claimedRow({ researchState: "interrupted" })],
      [claimedRow({ claimToken: "x" })],
      [claimedRow({ researchOn: "today" })],
      [claimedRow({ pendingCandidates: "[]" })],
      [claimedRow({ pendingCandidates: [{ candidateId: ids.candidate }] })],
      [
        claimedRow({
          pendingCandidates: [
            {
              candidateId: ids.candidate,
              domain: "",
              name: "Quartz",
              queryText: "Quartz",
            },
          ],
        }),
      ],
      [
        claimedRow({
          pendingCandidates: [
            {
              candidateId: ids.candidate,
              domain: null,
              name: "Quartz",
              queryText: "q".repeat(201),
            },
          ],
        }),
      ],
      [claimedRow({ recomputeCompanyIds: ["nope"] })],
      [claimedRow({ recomputeCompanyIds: Array(21).fill(ids.company) })],
      [otherRow("busy")],
      [otherRow("stale", { taskId: ids.task })],
      [otherRow("stale", { leaseExpiresAt: new Date() })],
      [otherRow("other")],
    ]) {
      await expect(
        workerRepository(rows).port.claimMarketNewsResearch(ids.job),
      ).rejects.toThrow("database unavailable");
    }
  });
});

describe("the begin", () => {
  const contextJson = (change: Record<string, unknown> = {}) => ({
    company: { domain: null, id: ids.company, name: "Quartz Company" },
    confirmationsPerTask: 5,
    dedupeDays: 14,
    industryLabel: null,
    knownCompanies: [],
    lookbackDays: 90,
    researchFrom: "2026-08-25",
    researchTo: "2026-11-23",
    rules: { schemaVersion: 1 },
    scope: "company",
    ...change,
  });
  const admittedRow = (change: Record<string, unknown> = {}) => ({
    aiRunId: ids.aiRun,
    contextJson: contextJson(),
    model: "gpt-6-sol",
    outcome: "admitted",
    outputSchemaJson: { type: "object" },
    promptTemplate: "Follow the stored instructions.",
    promptVersionId: ids.prompt,
    reasoningEffort: "medium",
    ...change,
  });
  const refusedRow = (outcome: string) => ({
    aiRunId: null,
    contextJson: null,
    model: null,
    outcome,
    outputSchemaJson: null,
    promptTemplate: null,
    promptVersionId: null,
    reasoningEffort: null,
  });
  const command = { claimToken: ids.claimToken, jobRunId: ids.job };

  it("reads the stored prompt, the run and the context of a company task", async () => {
    const { execute, port } = workerRepository([admittedRow()]);
    expect(await port.beginMarketNewsResearch(command)).toEqual({
      aiRunId: ids.aiRun,
      context: {
        company: { domain: null, id: ids.company, name: "Quartz Company" },
        confirmationsPerTask: 5,
        dedupeDays: 14,
        industryLabel: null,
        knownCompanies: [],
        lookbackDays: 90,
        researchFrom: "2026-08-25",
        researchTo: "2026-11-23",
        rules: { schemaVersion: 1 },
        scope: "company",
      },
      outcome: "admitted",
      prompt: {
        jsonSchema: { type: "object" },
        model: "gpt-6-sol",
        promptTemplate: "Follow the stored instructions.",
        reasoningEffort: "medium",
      },
      promptVersionId: ids.prompt,
    });
    const { text, values } = sql(execute);
    expect(text).toContain("from private.begin_market_news_research(");
    expect(values).toEqual([ids.job, ids.claimToken]);
  });

  it("reads the context of an industry task with the companies to match against", async () => {
    const result = await workerRepository([
      admittedRow({
        contextJson: contextJson({
          company: null,
          industryLabel: "Quartz Industry",
          knownCompanies: [
            {
              domain: "quartz.example",
              id: ids.company,
              name: "Quartz",
              state: "dormant",
            },
          ],
          scope: "industry",
        }),
        reasoningEffort: null,
      }),
    ]).port.beginMarketNewsResearch(command);
    expect(result).toMatchObject({
      context: {
        industryLabel: "Quartz Industry",
        knownCompanies: [
          {
            domain: "quartz.example",
            id: ids.company,
            name: "Quartz",
            state: "dormant",
          },
        ],
        scope: "industry",
      },
      outcome: "admitted",
      prompt: { reasoningEffort: null },
    });
  });

  it("reads each refusal as the outcome alone", async () => {
    for (const outcome of [
      "already_begun",
      "expired",
      "prompt_unavailable",
      "cap_reached",
      "stale",
      "invalid_request",
    ]) {
      expect(
        await workerRepository([
          refusedRow(outcome),
        ]).port.beginMarketNewsResearch(command),
      ).toEqual({ outcome });
    }
  });

  it("counts an industry label and a known company's name in code points, as the database does", async () => {
    const astral = (count: number) => "\u{1F600}".repeat(count);
    const industry = (label: string, name: string) =>
      contextJson({
        company: null,
        industryLabel: label,
        knownCompanies: [
          { domain: null, id: ids.company, name, state: "tracked" },
        ],
        scope: "industry",
      });
    const atTheLimit = await workerRepository([
      admittedRow({ contextJson: industry(astral(200), astral(300)) }),
    ]).port.beginMarketNewsResearch(command);
    expect(atTheLimit).toMatchObject({
      context: {
        industryLabel: astral(200),
        knownCompanies: [{ name: astral(300) }],
      },
      outcome: "admitted",
    });
    for (const [label, name] of [
      [astral(201), astral(300)],
      [astral(200), astral(301)],
    ] as const) {
      await expect(
        workerRepository([
          admittedRow({ contextJson: industry(label, name) }),
        ]).port.beginMarketNewsResearch(command),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses a result the door could not have produced", async () => {
    for (const rows of [
      [],
      [admittedRow({ extra: 1 })],
      [admittedRow({ outputSchemaJson: [] })],
      [admittedRow({ outputSchemaJson: null })],
      [admittedRow({ model: "" })],
      [admittedRow({ promptVersionId: "x" })],
      [admittedRow({ contextJson: contextJson({ scope: "other" }) })],
      [admittedRow({ contextJson: contextJson({ company: null }) })],
      [admittedRow({ contextJson: contextJson({ industryLabel: "Quartz" }) })],
      [admittedRow({ contextJson: contextJson({ lookbackDays: 0 }) })],
      [admittedRow({ contextJson: contextJson({ dedupeDays: 91 }) })],
      [admittedRow({ contextJson: contextJson({ confirmationsPerTask: 21 }) })],
      [admittedRow({ contextJson: contextJson({ researchFrom: "then" }) })],
      [
        admittedRow({
          contextJson: contextJson({
            knownCompanies: [
              { domain: null, id: ids.company, name: "Quartz", state: "gone" },
            ],
          }),
        }),
      ],
      [admittedRow({ contextJson: { ...contextJson(), extra: 1 } })],
      [{ ...refusedRow("cap_reached"), aiRunId: ids.aiRun }],
      [{ ...refusedRow("stale"), contextJson: contextJson() }],
      [refusedRow("other")],
    ]) {
      await expect(
        workerRepository(rows).port.beginMarketNewsResearch(command),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends nothing for an identifier that is not one", async () => {
    const { execute, port } = workerRepository([admittedRow()]);
    await expect(
      port.beginMarketNewsResearch({ claimToken: "nope", jobRunId: ids.job }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the record", () => {
  const measured = {
    cost: { costMicroUsd: 84_000, status: "calculated" as const },
    inputTokenCount: 12_000,
    outputTokenCount: 3_000,
    providerResponseId: "resp_synthetic_1",
    toolCallCount: 3,
    usageMeasurementStatus: "reported" as const,
  };
  const dropCounts = {
    company_not_tracked: 0,
    company_unidentified: 1,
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
  const succeeded: RecordMarketNewsResearchCommand = {
    ...measured,
    aiRunId: ids.aiRun,
    candidates: [
      {
        detail: "exit_founder",
        domain: null,
        kind: "leadership_exits",
        leaderRole: "founder",
        name: "Quartz Candidate",
        occurredOn: "2026-11-13",
        publisher: "news.example.test",
        sourceUrl: "https://news.example.test/story-2",
        strength: "high",
      },
    ],
    dropCounts,
    events: [
      {
        detail: "scale_major",
        functionKey: null,
        kind: "layoffs",
        leaderRole: null,
        marketCompanyId: ids.company,
        occurredOn: "2026-11-12",
        publisher: "news.example.test",
        sourceUrl: "https://news.example.test/story-1",
        strength: "high",
      },
      {
        detail: "arrival_function_head",
        functionKey: "sales",
        kind: "leadership_arrival",
        leaderRole: "function_head",
        marketCompanyId: ids.company,
        occurredOn: "2026-11-12",
        publisher: "news.example.test",
        sourceUrl: "https://news.example.test/story-3",
        strength: "medium",
      },
    ],
    eventsReturned: 3,
    listings: [
      {
        marketCompanyId: ids.company.toUpperCase(),
        occurredOn: "2026-11-01",
        publisher: "news.example.test",
        sourceUrl: "https://news.example.test/listing-1",
      },
    ],
    outcome: "succeeded",
    taskId: ids.task,
  };
  const failed: RecordMarketNewsResearchCommand = {
    ...measured,
    aiRunId: ids.aiRun,
    errorCode: "provider_refused",
    outcome: "failed",
    taskId: ids.task,
  };
  const resultRow = (change: Record<string, unknown> = {}) => ({
    candidatesQueued: 1,
    duplicates: 0,
    listedRecorded: 1,
    outcome: "recorded",
    signalsInserted: 1,
    ...change,
  });

  it("sends the answer as the door's documents, with the drop count of the unconfirmed set to zero", async () => {
    const { execute, port } = workerRepository([resultRow()]);
    expect(await port.recordMarketNewsResearch(succeeded)).toEqual({
      candidatesQueued: 1,
      duplicates: 0,
      listedRecorded: 1,
      outcome: "recorded",
      signalsInserted: 1,
    });
    const { text, values } = sql(execute);
    expect(text).toContain("from private.record_market_news_research(");
    expect(
      values.map((value) =>
        (typeof value === "string" && value.startsWith("[")) ||
        (typeof value === "string" && value.startsWith("{"))
          ? JSON.parse(value)
          : value,
      ),
    ).toEqual([
      ids.task,
      ids.aiRun,
      "succeeded",
      [
        {
          detail: "scale_major",
          functionKey: null,
          kind: "layoffs",
          leaderRole: null,
          marketCompanyId: ids.company,
          occurredOn: "2026-11-12",
          publisher: "news.example.test",
          sourceUrl: "https://news.example.test/story-1",
          strength: "high",
        },
        {
          detail: "arrival_function_head",
          functionKey: "sales",
          kind: "leadership_arrival",
          leaderRole: "function_head",
          marketCompanyId: ids.company,
          occurredOn: "2026-11-12",
          publisher: "news.example.test",
          sourceUrl: "https://news.example.test/story-3",
          strength: "medium",
        },
      ],
      [
        {
          detail: "exit_founder",
          domain: null,
          kind: "leadership_exits",
          leaderRole: "founder",
          name: "Quartz Candidate",
          occurredOn: "2026-11-13",
          publisher: "news.example.test",
          sourceUrl: "https://news.example.test/story-2",
          strength: "high",
        },
      ],
      [
        {
          marketCompanyId: ids.company,
          occurredOn: "2026-11-01",
          publisher: "news.example.test",
          sourceUrl: "https://news.example.test/listing-1",
        },
      ],
      { ...dropCounts, company_unconfirmed: 0 },
      3,
      null,
      12_000,
      3_000,
      "reported",
      3,
      "resp_synthetic_1",
      84_000,
      "calculated",
    ]);
  });

  it("sends a failed call with no documents and the code, and an unpriced cost as no amount", async () => {
    const { execute, port } = workerRepository([
      resultRow({ candidatesQueued: 0, listedRecorded: 0, signalsInserted: 0 }),
    ]);
    await port.recordMarketNewsResearch({
      ...failed,
      cost: { status: "unpriced" },
      providerResponseId: null,
      usageMeasurementStatus: "reported",
    });
    expect(sql(execute).values).toEqual([
      ids.task,
      ids.aiRun,
      "failed",
      null,
      null,
      null,
      null,
      0,
      "provider_refused",
      12_000,
      3_000,
      "reported",
      3,
      null,
      null,
      "unpriced",
    ]);
  });

  it("reads each answer of a call that was not recorded as zeros", async () => {
    for (const outcome of [
      "replayed",
      "stale",
      "invalid_request",
      "not_found",
    ]) {
      expect(
        await workerRepository([
          resultRow({
            candidatesQueued: 0,
            listedRecorded: 0,
            outcome,
            signalsInserted: 0,
          }),
        ]).port.recordMarketNewsResearch(failed),
      ).toEqual({
        candidatesQueued: 0,
        duplicates: 0,
        listedRecorded: 0,
        outcome,
        signalsInserted: 0,
      });
    }
  });

  it("refuses a result the door could not have produced", async () => {
    for (const rows of [
      [],
      [resultRow({ extra: 1 })],
      [resultRow({ outcome: "other" })],
      [resultRow({ signalsInserted: 21 })],
      [resultRow({ duplicates: -1 })],
      [resultRow({ outcome: "replayed" })],
      [
        resultRow({
          outcome: "stale",
          signalsInserted: 0,
          candidatesQueued: 0,
        }),
      ],
    ]) {
      await expect(
        workerRepository(rows).port.recordMarketNewsResearch(failed),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends nothing for an operand the door would refuse", async () => {
    const { execute, port } = workerRepository([resultRow()]);
    for (const command of [
      { ...failed, taskId: "nope" },
      { ...failed, aiRunId: "nope" },
      { ...failed, toolCallCount: 5 },
      { ...failed, toolCallCount: 1.5 },
      { ...failed, inputTokenCount: -1 },
      { ...failed, errorCode: "provider_exploded" },
      { ...failed, usageMeasurementStatus: "maybe" },
      { ...failed, providerResponseId: "" },
      { ...failed, providerResponseId: "r".repeat(256) },
      { ...failed, cost: { costMicroUsd: -1, status: "calculated" } },
      { ...succeeded, eventsReturned: 21 },
      { ...succeeded, eventsReturned: 1.5 },
      {
        ...succeeded,
        events: [{ ...succeeded.events[0]!, marketCompanyId: "nope" }],
      },
      {
        ...succeeded,
        events: [{ ...succeeded.events[0]!, occurredOn: "yesterday" }],
      },
      {
        ...succeeded,
        events: [{ ...succeeded.events[1]!, functionKey: "other" }],
      },
      {
        ...succeeded,
        events: [{ ...succeeded.events[1]!, functionKey: "plumbing" }],
      },
      {
        ...succeeded,
        listings: [{ ...succeeded.listings[0]!, marketCompanyId: "nope" }],
      },
    ] as RecordMarketNewsResearchCommand[]) {
      await expect(port.recordMarketNewsResearch(command)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the lookups", () => {
  const begin = {
    candidateId: ids.candidate,
    claimToken: ids.claimToken,
    jobRunId: ids.job,
    skipReason: null,
  };
  const settle = {
    candidateId: ids.candidate,
    costMicroUsd: 7_000,
    costReported: true,
    domain: "quartz.example",
    errorCode: null,
    exaCompanyId: "exa-quartz",
    name: "Quartz Candidate Inc",
    outcome: "resolved" as const,
  };

  it("begins a lookup and reads the candidate that is the lookup", async () => {
    const { execute, port } = workerRepository([
      { candidateId: ids.candidate, outcome: "admitted" },
    ]);
    expect(await port.beginMarketNewsCompanyLookup(begin)).toEqual({
      candidateId: ids.candidate,
      outcome: "admitted",
    });
    const { text, values } = sql(execute);
    expect(text).toContain("from private.begin_market_news_company_lookup(");
    expect(values).toEqual([ids.job, ids.claimToken, ids.candidate, null]);
  });

  it("sends the one reason a company may be skipped and reads each refusal", async () => {
    const skipped = workerRepository([
      { candidateId: null, outcome: "query_refused" },
    ]);
    expect(
      await skipped.port.beginMarketNewsCompanyLookup({
        ...begin,
        skipReason: "query_refused",
      }),
    ).toEqual({ outcome: "query_refused" });
    expect(sql(skipped.execute).values[3]).toBe("query_refused");
    for (const outcome of [
      "cap_reached",
      "expired",
      "already_settled",
      "stale",
      "invalid_request",
      "not_found",
    ]) {
      expect(
        await workerRepository([
          { candidateId: null, outcome },
        ]).port.beginMarketNewsCompanyLookup(begin),
      ).toEqual({ outcome });
    }
  });

  it("refuses a begin result the door could not have produced, and an operand it would refuse", async () => {
    for (const rows of [
      [],
      [{ candidateId: null, outcome: "admitted" }],
      [{ candidateId: ids.candidate, outcome: "cap_reached" }],
      [{ candidateId: null, outcome: "other" }],
      [{ candidateId: ids.candidate, extra: 1, outcome: "admitted" }],
    ]) {
      await expect(
        workerRepository(rows).port.beginMarketNewsCompanyLookup(begin),
      ).rejects.toThrow("database unavailable");
    }
    const { execute, port } = workerRepository([
      { candidateId: ids.candidate, outcome: "admitted" },
    ]);
    for (const command of [
      { ...begin, candidateId: "nope" },
      { ...begin, skipReason: "other" },
    ] as never[]) {
      await expect(port.beginMarketNewsCompanyLookup(command)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("settles a resolved lookup with Exa's own company and reads the signal", async () => {
    const { execute, port } = workerRepository([
      { outcome: "recorded", signalOutcome: "inserted" },
    ]);
    expect(await port.settleMarketNewsCompanyLookup(settle)).toEqual({
      outcome: "recorded",
      signalOutcome: "inserted",
    });
    const { text, values } = sql(execute);
    expect(text).toContain("from private.settle_market_news_company_lookup(");
    expect(values).toEqual([
      ids.candidate,
      "resolved",
      "exa-quartz",
      "Quartz Candidate Inc",
      "quartz.example",
      7_000,
      true,
      null,
    ]);
  });

  it("settles each other answer and reads what the door says", async () => {
    for (const [outcome, errorCode] of [
      ["unresolved", null],
      ["failed", "provider_unavailable"],
      ["ambiguous", "provider_timeout"],
      ["not_sent", "provider_rate_limited"],
    ] as const) {
      const { execute, port } = workerRepository([
        { outcome: "recorded", signalOutcome: null },
      ]);
      expect(
        await port.settleMarketNewsCompanyLookup({
          candidateId: ids.candidate,
          costMicroUsd: outcome === "not_sent" ? 0 : 7_000,
          costReported: outcome === "unresolved",
          domain: null,
          errorCode,
          exaCompanyId: null,
          name: null,
          outcome,
        }),
      ).toEqual({ outcome: "recorded", signalOutcome: null });
      expect(sql(execute).values[1]).toBe(outcome);
    }
    for (const outcome of ["unchanged", "invalid_request", "not_found"]) {
      expect(
        await workerRepository([
          { outcome, signalOutcome: null },
        ]).port.settleMarketNewsCompanyLookup(settle),
      ).toEqual({ outcome, signalOutcome: null });
    }
  });

  it("refuses a settle result the door could not have produced, and an operand it would refuse", async () => {
    for (const rows of [
      [],
      [{ outcome: "other", signalOutcome: null }],
      [{ outcome: "recorded", signalOutcome: "stored" }],
      [{ outcome: "unchanged", signalOutcome: "inserted" }],
      [{ outcome: "recorded", signalOutcome: null, extra: 1 }],
    ]) {
      await expect(
        workerRepository(rows).port.settleMarketNewsCompanyLookup(settle),
      ).rejects.toThrow("database unavailable");
    }
    const { execute, port } = workerRepository([
      { outcome: "recorded", signalOutcome: null },
    ]);
    for (const command of [
      { ...settle, candidateId: "nope" },
      { ...settle, outcome: "found" },
      { ...settle, errorCode: "lookup_interrupted" },
      { ...settle, errorCode: "provider_exploded" },
      { ...settle, costMicroUsd: -1 },
      { ...settle, costMicroUsd: 1_000_000_001 },
      { ...settle, costMicroUsd: 1.5 },
      { ...settle, costReported: "yes" },
      { ...settle, exaCompanyId: "" },
      { ...settle, exaCompanyId: "x".repeat(65) },
      { ...settle, name: "n".repeat(301) },
      { ...settle, domain: "d".repeat(254) },
      { ...settle, domain: "" },
    ] as never[]) {
      await expect(port.settleMarketNewsCompanyLookup(command)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("release, complete, fail and dead-letter", () => {
  const command = { claimToken: ids.claimToken, jobRunId: ids.job };

  it("releases and reads the two answers", async () => {
    for (const outcome of ["released", "stale"] as const) {
      const { execute, port } = workerRepository([{ outcome }]);
      expect(await port.releaseMarketNewsResearch(command)).toEqual({
        outcome,
      });
      expect(sql(execute).text).toContain(
        "from private.release_market_news_research(",
      );
      expect(sql(execute).values).toEqual([ids.job, ids.claimToken]);
    }
  });

  it("completes with the one code a completion carries", async () => {
    for (const outcome of [
      "completed",
      "replayed",
      "stale",
      "invalid_state",
      "invalid_request",
      "not_found",
    ] as const) {
      const { execute, port } = workerRepository([{ outcome }]);
      expect(await port.completeMarketNewsResearch(command)).toEqual({
        outcome,
      });
      const { text, values } = sql(execute);
      expect(text).toContain("from private.complete_market_news_research(");
      expect(text).toContain("'recorded'::pg_catalog.text");
      expect(values).toEqual([ids.job, ids.claimToken]);
    }
  });

  it("fails a task that sent no call, with the one code that may end it", async () => {
    for (const outcome of [
      "ended",
      "stale",
      "invalid_request",
      "not_found",
    ] as const) {
      const { execute, port } = workerRepository([{ outcome }]);
      expect(
        await port.failMarketNewsResearch({
          ...command,
          resultCode: "configuration_unavailable",
        }),
      ).toEqual({ outcome });
      expect(sql(execute).values).toEqual([
        ids.job,
        ids.claimToken,
        "configuration_unavailable",
      ]);
    }
    const refused = workerRepository([{ outcome: "ended" }]);
    await expect(
      refused.port.failMarketNewsResearch({
        ...command,
        resultCode: "provider_refused" as never,
      }),
    ).rejects.toThrow("database unavailable");
    expect(refused.execute).not.toHaveBeenCalled();
  });

  it("dead-letters and reads the lease end of a busy one", async () => {
    for (const outcome of ["dead_lettered", "replayed", "not_found"] as const) {
      const { execute, port } = workerRepository([{ outcome, retryAt: null }]);
      expect(await port.deadLetterMarketNewsResearch(ids.job)).toEqual({
        outcome,
      });
      expect(sql(execute).values).toEqual([ids.job]);
    }
    expect(
      await workerRepository([
        { outcome: "busy", retryAt: new Date("2026-11-23T12:11:00.000Z") },
      ]).port.deadLetterMarketNewsResearch(ids.job),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-23T12:11:00.000Z" });
  });

  it("refuses results the doors could not have produced, and an identifier that is not one", async () => {
    for (const row of [
      { outcome: "other" },
      { outcome: "released", extra: 1 },
    ]) {
      await expect(
        workerRepository([row]).port.releaseMarketNewsResearch(command),
      ).rejects.toThrow("database unavailable");
    }
    for (const row of [
      { outcome: "busy", retryAt: null },
      { outcome: "dead_lettered", retryAt: new Date() },
      { outcome: "other", retryAt: null },
    ]) {
      await expect(
        workerRepository([row]).port.deadLetterMarketNewsResearch(ids.job),
      ).rejects.toThrow("database unavailable");
    }
    const refused = workerRepository([{ outcome: "released" }]);
    await expect(
      refused.port.releaseMarketNewsResearch({
        claimToken: "nope",
        jobRunId: ids.job,
      }),
    ).rejects.toThrow("database unavailable");
    await expect(
      refused.port.deadLetterMarketNewsResearch("nope"),
    ).rejects.toThrow("database unavailable");
    expect(refused.execute).not.toHaveBeenCalled();
  });
});

describe("runtime guards", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });
  const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";
  const command = { claimToken: ids.claimToken, jobRunId: ids.job };

  async function callEveryDoor(
    database: ReturnType<typeof createDatabase>,
  ): Promise<void> {
    for (const call of [
      () =>
        database.enqueueMarketNewsResearch({ correlationId: ids.correlation }),
      () => database.claimMarketNewsResearch(ids.job),
      () => database.beginMarketNewsResearch(command),
      () =>
        database.recordMarketNewsResearch({
          aiRunId: ids.aiRun,
          cost: { status: "unknown" },
          errorCode: "provider_refused",
          inputTokenCount: 0,
          outcome: "failed",
          outputTokenCount: 0,
          providerResponseId: null,
          taskId: ids.task,
          toolCallCount: 0,
          usageMeasurementStatus: "unknown",
        }),
      () =>
        database.beginMarketNewsCompanyLookup({
          ...command,
          candidateId: ids.candidate,
          skipReason: null,
        }),
      () =>
        database.settleMarketNewsCompanyLookup({
          candidateId: ids.candidate,
          costMicroUsd: 0,
          costReported: false,
          domain: null,
          errorCode: "provider_rate_limited",
          exaCompanyId: null,
          name: null,
          outcome: "not_sent",
        }),
      () => database.releaseMarketNewsResearch(command),
      () => database.completeMarketNewsResearch(command),
      () =>
        database.failMarketNewsResearch({
          ...command,
          resultCode: "configuration_unavailable",
        }),
      () => database.deadLetterMarketNewsResearch(ids.job),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
  }

  it("keeps the ten doors to the worker runtime", async () => {
    for (const runtime of [
      "web",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await callEveryDoor(database);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("refuses the ten doors on a closed handle", async () => {
    const worker = createDatabase(url, { runtime: "worker" });
    await worker.close();
    await callEveryDoor(worker);
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
