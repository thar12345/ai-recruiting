import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import type { MarketCompanyEnrichmentRecordPayload } from "@provena/domain";

import { createDatabase, RuntimeDatabaseError } from "../../src/client.ts";
import {
  createMarketCompanyEnrichmentRepository,
  type MarketCompanyEnrichmentQueryExecutor,
} from "../../src/talent-intelligence/index.ts";

const ids = {
  company: "22222222-2222-4222-8222-222222222222",
  fetch: "33333333-3333-4333-8333-333333333333",
  other: "44444444-4444-4444-8444-444444444444",
};
const crustId = "1234567";

function repository(rows: unknown) {
  const execute = vi
    .fn<MarketCompanyEnrichmentQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createMarketCompanyEnrichmentRepository(
      execute,
      () => new Error("database unavailable"),
    ),
  };
}

/** The door a call names, from the template the executor received. */
function door(execute: ReturnType<typeof repository>["execute"]): string {
  const text = execute.mock.calls[0]![0].join("?");
  return /from (private\.[a-z_]+)\(/u.exec(text)![1]!;
}

const claimed = (overrides: Record<string, unknown> = {}) => ({
  companies: [
    {
      band: "role_target",
      crustCompanyId: crustId,
      identity: "known",
      marketCompanyId: ids.company,
    },
    {
      band: "never_enriched",
      crustCompanyId: null,
      identity: "identify",
      marketCompanyId: ids.other,
    },
  ],
  interruptedCount: 1,
  outcome: "claimed",
  ...overrides,
});

describe("claiming companies", () => {
  it("calls the door with the limit and the excluded ids, and reads the companies", async () => {
    const { execute, port } = repository([claimed()]);
    expect(
      await port.claimMarketCompanyEnrichments({
        excludedMarketCompanyIds: [ids.fetch.toUpperCase()],
        limit: 5,
      }),
    ).toEqual({
      companies: [
        {
          band: "role_target",
          crustCompanyId: crustId,
          identity: "known",
          marketCompanyId: ids.company,
        },
        {
          band: "never_enriched",
          crustCompanyId: null,
          identity: "identify",
          marketCompanyId: ids.other,
        },
      ],
      interruptedCount: 1,
      outcome: "claimed",
    });
    expect(door(execute)).toBe("private.claim_market_company_enrichments");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([5, [ids.fetch]]);
  });

  it("reads an empty claim and a refused one", async () => {
    expect(
      await repository([
        { companies: [], interruptedCount: 0, outcome: "empty" },
      ]).port.claimMarketCompanyEnrichments({
        excludedMarketCompanyIds: [],
        limit: 20,
      }),
    ).toEqual({ companies: [], interruptedCount: 0, outcome: "empty" });
    expect(
      await repository([
        { companies: null, interruptedCount: null, outcome: "invalid_request" },
      ]).port.claimMarketCompanyEnrichments({
        excludedMarketCompanyIds: [],
        limit: 1,
      }),
    ).toEqual({ outcome: "invalid_request" });
  });

  it.each([0, 21, 1.5, -1])(
    "refuses a limit of %s before it asks",
    async (limit) => {
      const { execute, port } = repository([claimed()]);
      await expect(
        port.claimMarketCompanyEnrichments({
          excludedMarketCompanyIds: [],
          limit,
        }),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it("refuses an excluded id that is not a uuid, and more than a thousand", async () => {
    const { execute, port } = repository([claimed()]);
    await expect(
      port.claimMarketCompanyEnrichments({
        excludedMarketCompanyIds: ["not-a-uuid"],
        limit: 5,
      }),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.claimMarketCompanyEnrichments({
        excludedMarketCompanyIds: Array.from(
          { length: 1001 },
          () => ids.company,
        ),
        limit: 5,
      }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an outcome the doors do not give", claimed({ outcome: "busy" })],
    ["an extra key", { ...claimed(), extra: 1 }],
    [
      "a company with a name",
      claimed({
        companies: [
          {
            band: "oldest",
            crustCompanyId: null,
            identity: "identify",
            marketCompanyId: ids.company,
            name: "Acme",
          },
        ],
      }),
    ],
    [
      "a known company with no id",
      claimed({
        companies: [
          {
            band: "oldest",
            crustCompanyId: null,
            identity: "known",
            marketCompanyId: ids.company,
          },
        ],
      }),
    ],
    [
      "an unknown company with an id",
      claimed({
        companies: [
          {
            band: "oldest",
            crustCompanyId: crustId,
            identity: "conflict",
            marketCompanyId: ids.company,
          },
        ],
      }),
    ],
    [
      "a band that does not exist",
      claimed({
        companies: [
          {
            band: "newest",
            crustCompanyId: null,
            identity: "identify",
            marketCompanyId: ids.company,
          },
        ],
      }),
    ],
    [
      "the same company twice",
      claimed({
        companies: Array.from({ length: 2 }, () => ({
          band: "oldest",
          crustCompanyId: null,
          identity: "identify",
          marketCompanyId: ids.company,
        })),
      }),
    ],
    [
      "more than twenty companies",
      claimed({
        companies: Array.from({ length: 21 }, (_, index) => ({
          band: "oldest",
          crustCompanyId: null,
          identity: "identify",
          marketCompanyId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        })),
      }),
    ],
    ["a claim with no company", claimed({ companies: [] })],
    ["an empty claim with a company", claimed({ outcome: "empty" })],
    ["a negative count", claimed({ interruptedCount: -1 })],
    ["a count over a hundred", claimed({ interruptedCount: 101 })],
    ["no row", []],
    ["two rows", [claimed(), claimed()]],
  ])("refuses %s", async (_label, rows) => {
    await expect(
      repository(rows).port.claimMarketCompanyEnrichments({
        excludedMarketCompanyIds: [],
        limit: 5,
      }),
    ).rejects.toThrow("database unavailable");
  });
});

const begun = (overrides: Record<string, unknown> = {}) => ({
  companyDomain: null,
  companyName: null,
  crustCompanyId: crustId,
  fetchId: ids.fetch,
  nextEligibleAt: null,
  outcome: "admitted",
  ...overrides,
});
const begunNothing = (
  outcome: string,
  extra: Record<string, unknown> = {},
) => ({
  companyDomain: null,
  companyName: null,
  crustCompanyId: null,
  fetchId: null,
  nextEligibleAt: null,
  outcome,
  ...extra,
});

describe("beginning a call", () => {
  it("admits a paid call with its fetch id and id", async () => {
    const { execute, port } = repository([begun()]);
    expect(
      await port.beginMarketCompanyEnrichment({
        crustCompanyId: crustId,
        marketCompanyId: ids.company,
        stage: "enrich",
      }),
    ).toEqual({
      companyDomain: null,
      companyName: null,
      crustCompanyId: crustId,
      fetchId: ids.fetch,
      nextEligibleAt: null,
      outcome: "admitted",
    });
    expect(door(execute)).toBe("private.begin_market_company_enrichment");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.company,
      "enrich",
      crustId,
    ]);
  });

  it("admits an identify with the name and domain to send, and no fetch", async () => {
    const { execute, port } = repository([
      begunNothing("admitted", {
        companyDomain: "acme.example",
        companyName: "Acme",
      }),
    ]);
    expect(
      await port.beginMarketCompanyEnrichment({
        crustCompanyId: null,
        marketCompanyId: ids.company,
        stage: "identify",
      }),
    ).toMatchObject({
      companyDomain: "acme.example",
      companyName: "Acme",
      fetchId: null,
      outcome: "admitted",
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.company,
      "identify",
      null,
    ]);
  });

  it("reads the time the pacing asks the caller to wait until", async () => {
    const until = new Date("2026-11-29T10:00:04.000Z");
    const { port } = repository([
      begunNothing("waiting", { nextEligibleAt: until }),
    ]);
    expect(
      await port.beginMarketCompanyEnrichment({
        crustCompanyId: crustId,
        marketCompanyId: ids.company,
        stage: "enrich",
      }),
    ).toMatchObject({
      nextEligibleAt: "2026-11-29T10:00:04.000Z",
      outcome: "waiting",
    });
  });

  it.each([
    "cap_reached",
    "daily_limit_reached",
    "not_eligible",
    "identity_changed",
    "not_found",
    "invalid_request",
  ])("reads %s with nothing else", async (outcome) => {
    const { port } = repository([begunNothing(outcome)]);
    expect(
      await port.beginMarketCompanyEnrichment({
        crustCompanyId: crustId,
        marketCompanyId: ids.company,
        stage: "enrich",
      }),
    ).toMatchObject({ fetchId: null, outcome });
  });

  it("refuses an id on an identify and a missing id on a paid call before it asks", async () => {
    const { execute, port } = repository([begun()]);
    await expect(
      port.beginMarketCompanyEnrichment({
        crustCompanyId: crustId,
        marketCompanyId: ids.company,
        stage: "identify",
      }),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.beginMarketCompanyEnrichment({
        crustCompanyId: null,
        marketCompanyId: ids.company,
        stage: "enrich",
      }),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.beginMarketCompanyEnrichment({
        crustCompanyId: "0123",
        marketCompanyId: ids.company,
        stage: "enrich",
      }),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.beginMarketCompanyEnrichment({
        crustCompanyId: crustId,
        marketCompanyId: "x",
        stage: "enrich",
      }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an admitted paid call with no fetch", begun({ fetchId: null })],
    ["an admitted paid call with a name", begun({ companyName: "Acme" })],
    ["an admitted paid call with a bad id", begun({ crustCompanyId: "abc" })],
    ["an admitted call with a wait", begun({ nextEligibleAt: new Date() })],
    ["a waiting answer with no time", begunNothing("waiting")],
    [
      "a waiting answer with a fetch",
      begunNothing("waiting", {
        fetchId: ids.fetch,
        nextEligibleAt: new Date(),
      }),
    ],
    [
      "a refusal that carries a fetch",
      begunNothing("cap_reached", { fetchId: ids.fetch }),
    ],
    [
      "a refusal that carries an id",
      begunNothing("not_eligible", { crustCompanyId: crustId }),
    ],
    [
      "a refusal that carries a time",
      begunNothing("not_eligible", { nextEligibleAt: new Date() }),
    ],
    ["an outcome the door does not give", begunNothing("busy")],
    ["an extra key", { ...begun(), extra: 1 }],
  ])("refuses %s", async (_label, rows) => {
    await expect(
      repository([rows]).port.beginMarketCompanyEnrichment({
        crustCompanyId: crustId,
        marketCompanyId: ids.company,
        stage: "enrich",
      }),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses an identify answer with no name, or with a fetch", async () => {
    for (const rows of [
      begunNothing("admitted"),
      begunNothing("admitted", { companyName: "Acme", fetchId: ids.fetch }),
      begunNothing("admitted", {
        companyName: "Acme",
        crustCompanyId: crustId,
      }),
    ]) {
      await expect(
        repository([rows]).port.beginMarketCompanyEnrichment({
          crustCompanyId: null,
          marketCompanyId: ids.company,
          stage: "identify",
        }),
      ).rejects.toThrow("database unavailable");
    }
  });
});

describe("recording what the free identify found", () => {
  it("sends a resolved id with its confidence and industries", async () => {
    const { execute, port } = repository([{ outcome: "identified" }]);
    expect(
      await port.recordMarketCompanyEnrichmentIdentity({
        confidence: 0.91,
        crustCompanyId: crustId,
        industries: ["Fintech", "Payments"],
        marketCompanyId: ids.company,
        outcome: "resolved",
      }),
    ).toEqual({ outcome: "identified" });
    expect(door(execute)).toBe(
      "private.record_market_company_enrichment_identity",
    );
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.company,
      "resolved",
      crustId,
      0.91,
      ["Fintech", "Payments"],
      null,
    ]);
  });

  it("sends a reason for a company that was not found, and for one that is uncertain", async () => {
    for (const [command, outcome] of [
      [{ outcome: "not_found", reasonCode: "name_refused" }, "recorded"],
      [{ outcome: "unresolved", reasonCode: "ambiguous_match" }, "recorded"],
      [{ outcome: "unresolved", reasonCode: "identity_conflict" }, "recorded"],
    ] as const) {
      const { execute, port } = repository([{ outcome }]);
      expect(
        await port.recordMarketCompanyEnrichmentIdentity({
          marketCompanyId: ids.company,
          ...command,
        }),
      ).toEqual({ outcome });
      expect(execute.mock.calls[0]!.slice(1)).toEqual([
        ids.company,
        command.outcome,
        null,
        null,
        null,
        command.reasonCode,
      ]);
    }
  });

  it.each([
    "identified",
    "conflict",
    "duplicate",
    "recorded",
    "not_eligible",
    "not_found",
    "invalid_request",
  ])("reads %s", async (outcome) => {
    expect(
      await repository([
        { outcome },
      ]).port.recordMarketCompanyEnrichmentIdentity({
        marketCompanyId: ids.company,
        outcome: "not_found",
        reasonCode: "no_confident_match",
      }),
    ).toEqual({ outcome });
  });

  it("refuses an answer outside the closed set, and a command the door would refuse", async () => {
    await expect(
      repository([
        { outcome: "stale" },
      ]).port.recordMarketCompanyEnrichmentIdentity({
        marketCompanyId: ids.company,
        outcome: "not_found",
        reasonCode: "no_confident_match",
      }),
    ).rejects.toThrow("database unavailable");
    const { execute, port } = repository([{ outcome: "recorded" }]);
    for (const command of [
      {
        confidence: 1.1,
        crustCompanyId: crustId,
        industries: [],
        marketCompanyId: ids.company,
        outcome: "resolved",
      },
      {
        confidence: 0.9,
        crustCompanyId: "x",
        industries: [],
        marketCompanyId: ids.company,
        outcome: "resolved",
      },
      {
        confidence: 0.9,
        crustCompanyId: crustId,
        industries: [" Fintech"],
        marketCompanyId: ids.company,
        outcome: "resolved",
      },
      {
        confidence: 0.9,
        crustCompanyId: crustId,
        industries: Array.from({ length: 11 }, (_, i) => `I${i}`),
        marketCompanyId: ids.company,
        outcome: "resolved",
      },
      {
        marketCompanyId: ids.company,
        outcome: "not_found",
        reasonCode: "ambiguous_match",
      },
      {
        marketCompanyId: ids.company,
        outcome: "unresolved",
        reasonCode: "no_confident_match",
      },
    ] as const) {
      await expect(
        port.recordMarketCompanyEnrichmentIdentity(
          command as unknown as Parameters<
            typeof port.recordMarketCompanyEnrichmentIdentity
          >[0],
        ),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

const payload: MarketCompanyEnrichmentRecordPayload = {
  droppedCount: 2,
  functionHeadcount: [
    {
      functionKey: "other",
      headcount: 3,
      observedOn: "2026-10-26",
      periodMonth: "2026-10-01",
      providerLabel: "Pottery",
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
};

describe("recording a paid call", () => {
  it("sends a completed answer as a json document with exactly the keys the door reads", async () => {
    const { execute, port } = repository([
      { outcome: "recorded", rowsAdded: 3 },
    ]);
    expect(
      await port.recordMarketCompanyEnrichment({
        creditsUsedMilli: 2000,
        fetchId: ids.fetch,
        observations: payload,
        outcome: "completed",
      }),
    ).toEqual({ outcome: "recorded", rowsAdded: 3 });
    expect(door(execute)).toBe("private.record_market_company_enrichment");
    const sent = execute.mock.calls[0]!.slice(1);
    expect(sent.slice(0, 5)).toEqual([
      ids.fetch,
      "completed",
      null,
      2000,
      null,
    ]);
    expect(JSON.parse(sent[5] as string)).toEqual(payload);
    expect(Object.keys(JSON.parse(sent[5] as string)).sort()).toEqual([
      "droppedCount",
      "functionHeadcount",
      "functionHeadcountStatus",
      "fundingRounds",
      "fundingStatus",
      "openJobs",
      "openJobsStatus",
    ]);
  });

  it("leaves out any key of a payload the door does not read", async () => {
    const { execute, port } = repository([
      { outcome: "recorded", rowsAdded: 0 },
    ]);
    await port.recordMarketCompanyEnrichment({
      creditsUsedMilli: null,
      fetchId: ids.fetch,
      observations: {
        ...payload,
        fundingRounds: [
          { ...payload.fundingRounds[0]!, news: "PRIVATE_NEWS" } as never,
        ],
      },
      outcome: "completed",
    });
    expect(execute.mock.calls[0]!.slice(1)[5] as string).not.toContain(
      "PRIVATE_NEWS",
    );
  });

  it("sends the other outcomes with their codes, credits and retry-after", async () => {
    for (const [command, expected] of [
      [
        { creditsUsedMilli: 0, fetchId: ids.fetch, outcome: "not_found" },
        [ids.fetch, "not_found", null, 0, null, null],
      ],
      [
        {
          errorCode: "provider_rate_limited",
          fetchId: ids.fetch,
          outcome: "refused",
          retryAfterMs: 120_000,
        },
        [ids.fetch, "refused", "provider_rate_limited", null, 120_000, null],
      ],
      [
        {
          creditsUsedMilli: 1500,
          errorCode: "provider_unavailable",
          fetchId: ids.fetch,
          outcome: "failed",
        },
        [ids.fetch, "failed", "provider_unavailable", 1500, null, null],
      ],
      [
        {
          creditsUsedMilli: null,
          errorCode: "provider_timeout",
          fetchId: ids.fetch,
          outcome: "ambiguous",
        },
        [ids.fetch, "ambiguous", "provider_timeout", null, null, null],
      ],
      [
        { errorCode: null, fetchId: ids.fetch, outcome: "not_sent" },
        [ids.fetch, "not_sent", null, null, null, null],
      ],
    ] as const) {
      const { execute, port } = repository([
        { outcome: "recorded", rowsAdded: null },
      ]);
      expect(
        await port.recordMarketCompanyEnrichment(command as never),
      ).toEqual({ outcome: "recorded", rowsAdded: null });
      expect(execute.mock.calls[0]!.slice(1)).toEqual(expected);
    }
  });

  it.each(["unchanged", "not_found", "invalid_request"])(
    "reads %s with no rows added",
    async (outcome) => {
      expect(
        await repository([
          { outcome, rowsAdded: null },
        ]).port.recordMarketCompanyEnrichment({
          creditsUsedMilli: 1,
          fetchId: ids.fetch,
          observations: payload,
          outcome: "completed",
        }),
      ).toEqual({ outcome, rowsAdded: null });
    },
  );

  it.each([
    [
      "rows added of a call that is not completed",
      { outcome: "recorded", rowsAdded: 1 },
      "not_found",
    ],
    [
      "no rows added of a completed call",
      { outcome: "recorded", rowsAdded: null },
      "completed",
    ],
    [
      "rows added with an outcome that stored none",
      { outcome: "unchanged", rowsAdded: 2 },
      "completed",
    ],
    ["a negative count", { outcome: "recorded", rowsAdded: -1 }, "completed"],
    [
      "an outcome the door does not give",
      { outcome: "stale", rowsAdded: null },
      "completed",
    ],
    [
      "an extra key",
      { outcome: "recorded", rowsAdded: 0, extra: 1 },
      "completed",
    ],
  ])("refuses %s", async (_label, row, outcome) => {
    const command =
      outcome === "completed"
        ? {
            creditsUsedMilli: 1,
            fetchId: ids.fetch,
            observations: payload,
            outcome: "completed" as const,
          }
        : {
            creditsUsedMilli: 0,
            fetchId: ids.fetch,
            outcome: "not_found" as const,
          };
    await expect(
      repository([row]).port.recordMarketCompanyEnrichment(command),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses a command the door would refuse before it asks", async () => {
    const { execute, port } = repository([
      { outcome: "recorded", rowsAdded: 0 },
    ]);
    for (const command of [
      { creditsUsedMilli: 1_000_001, fetchId: ids.fetch, outcome: "not_found" },
      { creditsUsedMilli: 1.5, fetchId: ids.fetch, outcome: "not_found" },
      { creditsUsedMilli: 1, fetchId: "x", outcome: "not_found" },
      {
        errorCode: "made_up",
        fetchId: ids.fetch,
        outcome: "refused",
        retryAfterMs: null,
      },
      {
        errorCode: "provider_timeout",
        fetchId: ids.fetch,
        outcome: "refused",
        retryAfterMs: 86_400_251,
      },
      {
        creditsUsedMilli: null,
        errorCode: "provider_timeout",
        fetchId: ids.fetch,
        outcome: "failed",
      },
      {
        creditsUsedMilli: 1,
        fetchId: ids.fetch,
        observations: { ...payload, droppedCount: -1 },
        outcome: "completed",
      },
      {
        creditsUsedMilli: 1,
        fetchId: ids.fetch,
        observations: {
          ...payload,
          fundingRounds: Array.from(
            { length: 101 },
            () => payload.fundingRounds[0],
          ),
        },
        outcome: "completed",
      },
      {
        creditsUsedMilli: 1,
        fetchId: ids.fetch,
        observations: {
          ...payload,
          openJobs: Array.from({ length: 121 }, () => payload.openJobs[0]),
        },
        outcome: "completed",
      },
    ]) {
      await expect(
        port.recordMarketCompanyEnrichment(command as never),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

const view = (overrides: Record<string, unknown> = {}) => ({
  fundingRounds: [
    {
      amountUsd: 5_500_000,
      announcedOn: "2025-06-01",
      leadInvestors: ["Firm One"],
      observedAt: "2026-11-29T10:00:00.123456+00:00",
      roundKey: "2025-06-01:series_a",
      roundType: "series_a",
    },
    {
      amountUsd: null,
      announcedOn: "2026-01-02",
      leadInvestors: null,
      observedAt: "2026-11-29T10:00:00.123456+00:00",
      roundKey: "2026-01-02:seed",
      roundType: "seed",
    },
  ],
  functionHeadcount: [
    {
      functionKey: "sales",
      headcount: 12,
      observedAt: "2026-11-29T10:00:00.123456+00:00",
      observedOn: "2026-10-26",
      periodMonth: "2026-10-01",
      providerLabel: "Sales",
    },
  ],
  lastCompletedAt: "2026-11-29T10:00:00.123456+00:00",
  lastFetch: {
    periodMonth: "2026-11-01",
    resultCode: null,
    settledAt: "2026-11-29T10:00:00.123456+00:00",
    stage: "enrich",
    status: "completed",
  },
  openJobs: [
    {
      observedAt: "2026-11-29T10:00:00.123456+00:00",
      observedOn: "2026-09-12",
      openJobs: 14,
      periodMonth: "2026-09-01",
    },
  ],
  ...overrides,
});

describe("reading what is stored", () => {
  it("reads the latest observation of every key", async () => {
    const { execute, port } = repository([
      { enrichmentJson: view(), outcome: "loaded" },
    ]);
    const read = await port.readMarketCompanyEnrichment(ids.company);
    expect(door(execute)).toBe("private.read_market_company_enrichment");
    expect(read).toMatchObject({ outcome: "loaded" });
    if (read.outcome !== "loaded") throw new Error("not loaded");
    expect(
      read.enrichment.fundingRounds.map((round) => round.leadInvestors),
    ).toEqual([["Firm One"], null]);
    expect(read.enrichment.fundingRounds[0]!.observedAt).toEqual(
      new Date("2026-11-29T10:00:00.123Z"),
    );
    expect(read.enrichment.functionHeadcount[0]).toMatchObject({
      functionKey: "sales",
      headcount: 12,
      providerLabel: "Sales",
    });
    expect(read.enrichment.openJobs[0]).toMatchObject({ openJobs: 14 });
    expect(read.enrichment.lastFetch).toMatchObject({
      periodMonth: "2026-11-01",
      stage: "enrich",
      status: "completed",
    });
    expect(read.enrichment.lastCompletedAt).toEqual(
      new Date("2026-11-29T10:00:00.123Z"),
    );
  });

  it("reads a company with nothing stored, and one that is not found", async () => {
    const empty = await repository([
      {
        enrichmentJson: view({
          fundingRounds: [],
          functionHeadcount: [],
          lastCompletedAt: null,
          lastFetch: null,
          openJobs: [],
        }),
        outcome: "loaded",
      },
    ]).port.readMarketCompanyEnrichment(ids.company);
    expect(empty).toMatchObject({
      enrichment: { lastCompletedAt: null, lastFetch: null },
      outcome: "loaded",
    });
    expect(
      await repository([
        { enrichmentJson: null, outcome: "not_found" },
      ]).port.readMarketCompanyEnrichment(ids.company),
    ).toEqual({ outcome: "not_found" });
  });

  it("refuses a company that is not a uuid before it asks", async () => {
    const { execute, port } = repository([
      { enrichmentJson: null, outcome: "not_found" },
    ]);
    await expect(port.readMarketCompanyEnrichment("x")).rejects.toThrow(
      "database unavailable",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  const round = (overrides: Record<string, unknown>) => ({
    ...view().fundingRounds[0]!,
    ...overrides,
  });
  it.each([
    ["an extra key in the document", view({ extra: [] })],
    [
      "a missing key",
      Object.fromEntries(
        Object.entries(view()).filter(([key]) => key !== "openJobs"),
      ),
    ],
    [
      "a round with an extra key",
      view({ fundingRounds: [round({ valuation: 1 })] }),
    ],
    [
      "a round key that is not its day and type",
      view({ fundingRounds: [round({ roundKey: "2025-06-02:series_a" })] }),
    ],
    [
      "a round day that is not a day",
      view({
        fundingRounds: [
          round({ announcedOn: "2025-02-30", roundKey: "2025-02-30:series_a" }),
        ],
      }),
    ],
    [
      "a round type of capitals",
      view({
        fundingRounds: [
          round({ roundType: "Series A", roundKey: "2025-06-01:Series A" }),
        ],
      }),
    ],
    ["a negative amount", view({ fundingRounds: [round({ amountUsd: -1 })] })],
    [
      "an amount over 10^13",
      view({ fundingRounds: [round({ amountUsd: 10_000_000_000_001 })] }),
    ],
    [
      "a lead investor that is not text",
      view({ fundingRounds: [round({ leadInvestors: [1] })] }),
    ],
    [
      "an untrimmed lead investor",
      view({ fundingRounds: [round({ leadInvestors: [" Firm"] })] }),
    ],
    [
      "eleven lead investors",
      view({
        fundingRounds: [
          round({
            leadInvestors: Array.from({ length: 11 }, (_, i) => `Firm ${i}`),
          }),
        ],
      }),
    ],
    [
      "a function that is not on the list",
      view({
        functionHeadcount: [
          { ...view().functionHeadcount[0]!, functionKey: "astrology" },
        ],
      }),
    ],
    [
      "an untrimmed label",
      view({
        functionHeadcount: [
          { ...view().functionHeadcount[0]!, providerLabel: " Sales" },
        ],
      }),
    ],
    [
      "a headcount over ten million",
      view({
        functionHeadcount: [
          { ...view().functionHeadcount[0]!, headcount: 10_000_001 },
        ],
      }),
    ],
    [
      "a time that is not a time",
      view({ openJobs: [{ ...view().openJobs[0]!, observedAt: "later" }] }),
    ],
    [
      "a last fetch with a status the ledger does not hold",
      view({ lastFetch: { ...view().lastFetch, status: "done" } }),
    ],
    [
      "a dispatching last fetch that is settled",
      view({ lastFetch: { ...view().lastFetch, status: "dispatching" } }),
    ],
    [
      "a settled last fetch with no time",
      view({ lastFetch: { ...view().lastFetch, settledAt: null } }),
    ],
    [
      "a last fetch with a result code outside the closed list",
      view({ lastFetch: { ...view().lastFetch, resultCode: "made_up" } }),
    ],
    ["arrays that are not arrays", view({ fundingRounds: {} })],
  ])("refuses %s", async (_label, enrichmentJson) => {
    await expect(
      repository([
        { enrichmentJson, outcome: "loaded" },
      ]).port.readMarketCompanyEnrichment(ids.company),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses a not-found answer that carries a document, and a loaded one that carries none", async () => {
    await expect(
      repository([
        { enrichmentJson: view(), outcome: "not_found" },
      ]).port.readMarketCompanyEnrichment(ids.company),
    ).rejects.toThrow("database unavailable");
    await expect(
      repository([
        { enrichmentJson: null, outcome: "loaded" },
      ]).port.readMarketCompanyEnrichment(ids.company),
    ).rejects.toThrow("database unavailable");
  });

  it("answers an error of the executor with the repository's own error, carrying nothing of it", async () => {
    const execute = vi
      .fn<MarketCompanyEnrichmentQueryExecutor>()
      .mockRejectedValue(new Error("connection to 10.0.0.1 refused"));
    const port = createMarketCompanyEnrichmentRepository(
      execute,
      () => new Error("database unavailable"),
    );
    await expect(port.readMarketCompanyEnrichment(ids.company)).rejects.toThrow(
      "database unavailable",
    );
  });
});

describe("the five doors", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });

  it("are served to the worker runtime only", async () => {
    prisma.query.mockResolvedValueOnce([
      { companies: [], interruptedCount: 0, outcome: "empty" },
    ]);
    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.claimMarketCompanyEnrichments({
        excludedMarketCompanyIds: [],
        limit: 5,
      }),
    ).resolves.toMatchObject({ outcome: "empty" });
    await worker.close();
    const calls = (database: typeof worker) => [
      () =>
        database.claimMarketCompanyEnrichments({
          excludedMarketCompanyIds: [],
          limit: 5,
        }),
      () =>
        database.beginMarketCompanyEnrichment({
          crustCompanyId: null,
          marketCompanyId: ids.company,
          stage: "identify",
        }),
      () =>
        database.recordMarketCompanyEnrichmentIdentity({
          marketCompanyId: ids.company,
          outcome: "not_found",
          reasonCode: "no_confident_match",
        }),
      () =>
        database.recordMarketCompanyEnrichment({
          errorCode: null,
          fetchId: ids.fetch,
          outcome: "not_sent",
        }),
      () => database.readMarketCompanyEnrichment(ids.company),
    ];
    for (const call of calls(worker)) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    for (const call of calls(web as unknown as typeof worker)) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    await web.close();
    expect(prisma.query).toHaveBeenCalledTimes(1);
  });
});
