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

import type {
  RecordMarketCompanyIdentityCommand,
  SettleMarketHeadcountFetchCommand,
} from "@provena/application";

import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";
import {
  createMarketHeadcountBackfillWorkerRepository,
  type MarketHeadcountBackfillQueryExecutor,
} from "../src/market-headcount-backfill-repository.ts";

const ids = {
  claimToken: "22222222-2222-4222-8222-222222222222",
  company: "55555555-5555-4555-8555-555555555555",
  company2: "66666666-6666-4666-8666-666666666666",
  fetch: "77777777-7777-4777-8777-777777777777",
  job: "11111111-1111-4111-8111-111111111111",
  outbox: "33333333-3333-4333-8333-333333333333",
  request: "44444444-4444-4444-8444-444444444444",
};
const error = () => new Error("database unavailable");

function repository(rows: unknown) {
  const execute = vi
    .fn<MarketHeadcountBackfillQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createMarketHeadcountBackfillWorkerRepository(execute, error),
  };
}

const sql = (
  execute: ReturnType<typeof vi.fn<MarketHeadcountBackfillQueryExecutor>>,
) => {
  const [strings, ...values] = execute.mock.calls[0]!;
  return { text: strings.join("?"), values };
};

const claimRow = (change: Record<string, unknown> = {}) => ({
  batchCompanyIds: [ids.company, ids.company2],
  claimToken: ids.claimToken,
  leaseExpiresAt: new Date("2026-11-22T12:11:00.123Z"),
  outcome: "claimed",
  requestStatus: "running",
  ...change,
});
const emptyClaim = (outcome: string, change: Record<string, unknown> = {}) => ({
  batchCompanyIds: null,
  claimToken: null,
  leaseExpiresAt: null,
  outcome,
  requestStatus: "completed",
  ...change,
});

describe("claim", () => {
  it("claims the job and reads the next companies of its scope", async () => {
    const { execute, port } = repository([claimRow()]);
    expect(
      await port.claimMarketHeadcountBackfill({
        afterMarketCompanyId: ids.company.toUpperCase(),
        jobId: ids.job.toUpperCase(),
        outboxEventId: ids.outbox,
      }),
    ).toEqual({
      batchCompanyIds: [ids.company, ids.company2],
      claimToken: ids.claimToken,
      leaseExpiresAt: "2026-11-22T12:11:00.123Z",
      outcome: "claimed",
    });
    const { text, values } = sql(execute);
    expect(text).toContain("from private.claim_market_headcount_backfill(");
    expect(values).toEqual([ids.job, ids.outbox, ids.company]);
  });

  it("sends no cursor for the first claim and reads an empty batch", async () => {
    const { execute, port } = repository([claimRow({ batchCompanyIds: [] })]);
    expect(
      await port.claimMarketHeadcountBackfill({
        afterMarketCompanyId: null,
        jobId: ids.job,
        outboxEventId: ids.outbox,
      }),
    ).toMatchObject({ batchCompanyIds: [], outcome: "claimed" });
    expect(sql(execute).values).toEqual([ids.job, ids.outbox, null]);
  });

  it("reads busy with the lease end, stale and not found", async () => {
    const command = {
      afterMarketCompanyId: null,
      jobId: ids.job,
      outboxEventId: ids.outbox,
    };
    expect(
      await repository([
        emptyClaim("busy", {
          leaseExpiresAt: new Date("2026-11-22T12:11:00.000Z"),
          requestStatus: "running",
        }),
      ]).port.claimMarketHeadcountBackfill(command),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-22T12:11:00.000Z" });
    for (const outcome of ["stale", "not_found"] as const) {
      expect(
        await repository([
          emptyClaim(outcome, { requestStatus: null }),
        ]).port.claimMarketHeadcountBackfill(command),
      ).toEqual({ outcome });
    }
  });

  it("refuses an unknown outcome or status, a bad key, more than ten companies and a half-filled refusal", async () => {
    const command = {
      afterMarketCompanyId: null,
      jobId: ids.job,
      outboxEventId: ids.outbox,
    };
    for (const row of [
      claimRow({ outcome: "elsewhere" }),
      claimRow({ requestStatus: "queued_up" }),
      claimRow({ claimToken: "not-a-uuid" }),
      claimRow({ leaseExpiresAt: "2026-11-22T12:11:00.000Z" }),
      claimRow({
        batchCompanyIds: Array.from({ length: 11 }, () => ids.company),
      }),
      claimRow({ batchCompanyIds: ["not-a-uuid"] }),
      claimRow({ batchCompanyIds: null }),
      { ...claimRow(), extra: 1 },
      emptyClaim("stale", { claimToken: ids.claimToken }),
      emptyClaim("stale", { batchCompanyIds: [] }),
      emptyClaim("not_found", { leaseExpiresAt: new Date(0) }),
      emptyClaim("busy"),
    ]) {
      await expect(
        repository([row]).port.claimMarketHeadcountBackfill(command),
      ).rejects.toThrow("database unavailable");
    }
    await expect(
      repository([]).port.claimMarketHeadcountBackfill(command),
    ).rejects.toThrow("database unavailable");
    await expect(
      repository([claimRow(), claimRow()]).port.claimMarketHeadcountBackfill(
        command,
      ),
    ).rejects.toThrow("database unavailable");
  });

  it("sends nothing for an identifier that is not one", async () => {
    const refused = repository([claimRow()]);
    for (const command of [
      { afterMarketCompanyId: null, jobId: "nope", outboxEventId: ids.outbox },
      {
        afterMarketCompanyId: "nope",
        jobId: ids.job,
        outboxEventId: ids.outbox,
      },
      { afterMarketCompanyId: null, jobId: ids.job, outboxEventId: "nope" },
    ]) {
      await expect(
        refused.port.claimMarketHeadcountBackfill(command),
      ).rejects.toThrow("database unavailable");
    }
    expect(refused.execute).not.toHaveBeenCalled();
  });
});

describe("admit", () => {
  const command = (endpoint: "identify" | "company_enrich") => ({
    claimToken: ids.claimToken,
    endpoint,
    jobId: ids.job,
    marketCompanyId: ids.company,
  });
  const row = (change: Record<string, unknown> = {}) => ({
    companyDomain: null,
    companyName: null,
    crustCompanyId: null,
    fetchId: null,
    nextEligibleAt: null,
    outcome: "admitted",
    ...change,
  });

  it("reads what to send for an admitted identify", async () => {
    const { execute, port } = repository([
      row({ companyDomain: "quartz.example", companyName: "Quartz Pay" }),
    ]);
    expect(await port.admitMarketBackfillFetch(command("identify"))).toEqual({
      companyDomain: "quartz.example",
      companyName: "Quartz Pay",
      crustCompanyId: null,
      fetchId: null,
      nextEligibleAt: null,
      outcome: "admitted",
    });
    const { text, values } = sql(execute);
    expect(text).toContain("from private.admit_market_backfill_fetch(");
    expect(values).toEqual([ids.job, ids.claimToken, ids.company, "identify"]);
  });

  it("reads a company with no known website", async () => {
    expect(
      await repository([
        row({ companyName: "Quartz Pay" }),
      ]).port.admitMarketBackfillFetch(command("identify")),
    ).toMatchObject({ companyDomain: null, companyName: "Quartz Pay" });
  });

  it("reads the fetch and the Crustdata id of an admitted paid call", async () => {
    const { execute, port } = repository([
      row({ crustCompanyId: "900101", fetchId: ids.fetch }),
    ]);
    expect(
      await port.admitMarketBackfillFetch(command("company_enrich")),
    ).toEqual({
      companyDomain: null,
      companyName: null,
      crustCompanyId: "900101",
      fetchId: ids.fetch,
      nextEligibleAt: null,
      outcome: "admitted",
    });
    expect(sql(execute).values).toEqual([
      ids.job,
      ids.claimToken,
      ids.company,
      "company_enrich",
    ]);
  });

  it("reads the wait the pacing asks for", async () => {
    expect(
      await repository([
        row({
          nextEligibleAt: new Date("2026-11-22T12:00:04.000Z"),
          outcome: "waiting",
        }),
      ]).port.admitMarketBackfillFetch(command("company_enrich")),
    ).toEqual({
      companyDomain: null,
      companyName: null,
      crustCompanyId: null,
      fetchId: null,
      nextEligibleAt: "2026-11-22T12:00:04.000Z",
      outcome: "waiting",
    });
  });

  it.each([
    "already_identified",
    "cap_reached",
    "daily_limit_reached",
    "ceiling_reached",
    "already_dispatched",
    "not_eligible",
    "stale",
    "not_found",
    "invalid_request",
  ] as const)("reads %s with nothing else", async (outcome) => {
    expect(
      await repository([row({ outcome })]).port.admitMarketBackfillFetch(
        command("company_enrich"),
      ),
    ).toEqual({
      companyDomain: null,
      companyName: null,
      crustCompanyId: null,
      fetchId: null,
      nextEligibleAt: null,
      outcome,
    });
  });

  it("refuses an answer the endpoint cannot have produced", async () => {
    const cases: ["identify" | "company_enrich", Record<string, unknown>][] = [
      ["identify", row()],
      ["identify", row({ companyName: "" })],
      ["identify", row({ companyName: "x".repeat(301) })],
      ["identify", row({ companyName: "Quartz Pay", companyDomain: "" })],
      ["identify", row({ companyName: "Quartz Pay", fetchId: ids.fetch })],
      [
        "identify",
        row({ companyName: "Quartz Pay", crustCompanyId: "900101" }),
      ],
      ["company_enrich", row()],
      ["company_enrich", row({ crustCompanyId: "900101" })],
      ["company_enrich", row({ fetchId: ids.fetch })],
      [
        "company_enrich",
        row({ crustCompanyId: "0900101", fetchId: ids.fetch }),
      ],
      ["company_enrich", row({ crustCompanyId: 900101, fetchId: ids.fetch })],
      [
        "company_enrich",
        row({
          companyName: "Quartz Pay",
          crustCompanyId: "900101",
          fetchId: ids.fetch,
        }),
      ],
      ["company_enrich", row({ outcome: "waiting" })],
      ["company_enrich", row({ outcome: "cap_reached", fetchId: ids.fetch })],
      [
        "company_enrich",
        row({ outcome: "stale", nextEligibleAt: new Date(0) }),
      ],
      ["company_enrich", row({ outcome: "elsewhere" })],
      [
        "company_enrich",
        { ...row({ crustCompanyId: "900101", fetchId: ids.fetch }), extra: 1 },
      ],
    ];
    for (const [endpoint, answer] of cases) {
      await expect(
        repository([answer]).port.admitMarketBackfillFetch(command(endpoint)),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends nothing for an identifier or an endpoint that is not one", async () => {
    const refused = repository([row()]);
    for (const change of [
      { jobId: "nope" },
      { claimToken: "nope" },
      { marketCompanyId: "nope" },
      { endpoint: "company_search" },
    ]) {
      await expect(
        refused.port.admitMarketBackfillFetch({
          ...command("identify"),
          ...change,
        } as never),
      ).rejects.toThrow("database unavailable");
    }
    expect(refused.execute).not.toHaveBeenCalled();
  });
});

describe("record an identity", () => {
  const base = {
    claimToken: ids.claimToken,
    jobId: ids.job,
    marketCompanyId: ids.company,
  };
  const resolved = (
    change: Partial<
      Extract<RecordMarketCompanyIdentityCommand, { outcome: "resolved" }>
    > = {},
  ): RecordMarketCompanyIdentityCommand => ({
    ...base,
    confidence: 0.95,
    crustCompanyId: "900101",
    industries: ["Financial Services", "Software"],
    outcome: "resolved",
    ...change,
  });

  it("records a resolved company with its industries and confidence", async () => {
    const { execute, port } = repository([{ outcome: "resolved" }]);
    expect(await port.recordMarketCompanyIdentity(resolved())).toEqual({
      outcome: "resolved",
    });
    const { text, values } = sql(execute);
    expect(text).toContain("from private.record_market_company_identity(");
    expect(values).toEqual([
      ids.job,
      ids.claimToken,
      ids.company,
      "resolved",
      "900101",
      ["Financial Services", "Software"],
      0.95,
      null,
    ]);
  });

  it.each(["no_confident_match", "ambiguous_match", "name_refused"] as const)(
    "records an unresolved company with reason %s",
    async (reasonCode) => {
      const { execute, port } = repository([{ outcome: "unresolved" }]);
      await port.recordMarketCompanyIdentity({
        ...base,
        outcome: "unresolved",
        reasonCode,
      });
      expect(sql(execute).values).toEqual([
        ids.job,
        ids.claimToken,
        ids.company,
        "unresolved",
        null,
        null,
        null,
        reasonCode,
      ]);
    },
  );

  it.each([
    "resolved",
    "unresolved",
    "duplicate",
    "left_pending",
    "unchanged",
    "stale",
    "not_found",
    "invalid_request",
  ] as const)("reads %s", async (outcome) => {
    expect(
      await repository([{ outcome }]).port.recordMarketCompanyIdentity(
        resolved(),
      ),
    ).toEqual({ outcome });
  });

  it("refuses an unknown outcome and an extra key", async () => {
    for (const row of [
      { outcome: "elsewhere" },
      { outcome: "resolved", extra: 1 },
    ]) {
      await expect(
        repository([row]).port.recordMarketCompanyIdentity(resolved()),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends nothing for operands the door would refuse", async () => {
    const refused = repository([{ outcome: "resolved" }]);
    for (const command of [
      resolved({ crustCompanyId: "0900101" }),
      resolved({ crustCompanyId: "" }),
      resolved({ confidence: 1.01 }),
      resolved({ confidence: -0.1 }),
      resolved({ confidence: Number.NaN }),
      resolved({ industries: [" padded "] }),
      resolved({ industries: [""] }),
      resolved({ industries: ["x".repeat(101)] }),
      resolved({
        industries: Array.from({ length: 11 }, (_unused, index) => `I${index}`),
      }),
      {
        ...base,
        jobId: "nope",
        outcome: "unresolved",
        reasonCode: "name_refused",
      },
      { ...base, outcome: "unresolved", reasonCode: "crust_company_duplicate" },
    ] as RecordMarketCompanyIdentityCommand[]) {
      await expect(
        refused.port.recordMarketCompanyIdentity(command),
      ).rejects.toThrow("database unavailable");
    }
    expect(refused.execute).not.toHaveBeenCalled();
  });

  it("accepts ten industries of a hundred characters", async () => {
    const accepted = repository([{ outcome: "resolved" }]);
    await accepted.port.recordMarketCompanyIdentity(
      resolved({
        industries: Array.from({ length: 10 }, (_unused, index) =>
          `${String(index)}`.padEnd(100, "x"),
        ),
      }),
    );
    expect(accepted.execute).toHaveBeenCalledOnce();
  });
});

describe("settle a fetch", () => {
  const base = {
    claimToken: ids.claimToken,
    fetchId: ids.fetch,
    jobId: ids.job,
  };
  const completed = (
    change: Partial<
      Extract<SettleMarketHeadcountFetchCommand, { outcome: "completed" }>
    > = {},
  ): SettleMarketHeadcountFetchCommand => ({
    ...base,
    creditsUsedMilli: 2_000,
    outcome: "completed",
    points: [
      { headcount: 40, observedOn: "2021-07-26" },
      { headcount: 41, observedOn: "2021-08-02" },
    ],
    ...change,
  });

  it("sends the points as one document with exact keys and reads how many were stored", async () => {
    const { execute, port } = repository([
      { outcome: "completed", pointCount: 2 },
    ]);
    expect(await port.settleMarketHeadcountFetch(completed())).toEqual({
      outcome: "completed",
      pointCount: 2,
    });
    const { text, values } = sql(execute);
    expect(text).toContain("from private.settle_market_headcount_fetch(");
    expect(values).toEqual([
      ids.job,
      ids.claimToken,
      ids.fetch,
      "completed",
      null,
      2_000,
      '[{"headcount":40,"observedOn":"2021-07-26"},{"headcount":41,"observedOn":"2021-08-02"}]',
      null,
    ]);
  });

  it("sends an unreported charge as null and an empty history as an empty document", async () => {
    const { execute, port } = repository([
      { outcome: "completed", pointCount: 0 },
    ]);
    await port.settleMarketHeadcountFetch(
      completed({ creditsUsedMilli: null, points: [] }),
    );
    expect(sql(execute).values).toEqual([
      ids.job,
      ids.claimToken,
      ids.fetch,
      "completed",
      null,
      null,
      "[]",
      null,
    ]);
  });

  it("sends a refusal with its code and cooldown and no credits or points", async () => {
    const { execute, port } = repository([
      { outcome: "refused", pointCount: null },
    ]);
    expect(
      await port.settleMarketHeadcountFetch({
        ...base,
        errorCode: "provider_rate_limited",
        outcome: "refused",
        retryAfterMs: 30_000,
      }),
    ).toEqual({ outcome: "refused", pointCount: null });
    expect(sql(execute).values).toEqual([
      ids.job,
      ids.claimToken,
      ids.fetch,
      "refused",
      "provider_rate_limited",
      null,
      null,
      30_000,
    ]);
  });

  it("sends a failed, an ambiguous and an unsent settlement", async () => {
    const failed = repository([{ outcome: "failed", pointCount: null }]);
    await failed.port.settleMarketHeadcountFetch({
      ...base,
      creditsUsedMilli: 2_000,
      errorCode: "provider_invalid_request",
      outcome: "failed",
    });
    expect(sql(failed.execute).values).toEqual([
      ids.job,
      ids.claimToken,
      ids.fetch,
      "failed",
      "provider_invalid_request",
      2_000,
      null,
      null,
    ]);
    const ambiguous = repository([{ outcome: "ambiguous", pointCount: null }]);
    await ambiguous.port.settleMarketHeadcountFetch({
      ...base,
      creditsUsedMilli: null,
      errorCode: "provider_timeout",
      outcome: "ambiguous",
    });
    expect(sql(ambiguous.execute).values).toEqual([
      ids.job,
      ids.claimToken,
      ids.fetch,
      "ambiguous",
      "provider_timeout",
      null,
      null,
      null,
    ]);
    const unsent = repository([{ outcome: "not_sent", pointCount: null }]);
    await unsent.port.settleMarketHeadcountFetch({
      ...base,
      errorCode: null,
      outcome: "not_sent",
    });
    expect(sql(unsent.execute).values).toEqual([
      ids.job,
      ids.claimToken,
      ids.fetch,
      "not_sent",
      null,
      null,
      null,
      null,
    ]);
  });

  it.each([
    ["unchanged", null],
    ["stale", null],
    ["not_found", null],
    ["invalid_request", null],
    ["ambiguous", null],
    ["completed", 0],
  ] as const)("reads %s", async (outcome, pointCount) => {
    expect(
      await repository([
        { outcome, pointCount },
      ]).port.settleMarketHeadcountFetch(completed()),
    ).toEqual({ outcome, pointCount });
  });

  it("refuses an unknown outcome, a point count that does not match it and an extra key", async () => {
    for (const row of [
      { outcome: "elsewhere", pointCount: null },
      { outcome: "completed", pointCount: null },
      { outcome: "refused", pointCount: 1 },
      { outcome: "completed", pointCount: 5_001 },
      { outcome: "completed", pointCount: -1 },
      { extra: 1, outcome: "completed", pointCount: 1 },
    ]) {
      await expect(
        repository([row]).port.settleMarketHeadcountFetch(completed()),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends nothing for operands the door would refuse", async () => {
    const refused = repository([{ outcome: "completed", pointCount: 1 }]);
    const point = { headcount: 40, observedOn: "2021-07-26" };
    for (const command of [
      completed({ creditsUsedMilli: 1_000_001 }),
      completed({ creditsUsedMilli: -1 }),
      completed({ creditsUsedMilli: 1.5 }),
      completed({ points: [{ ...point, observedOn: "2021-7-26" }] }),
      completed({ points: [{ ...point, headcount: -1 }] }),
      completed({ points: [{ ...point, headcount: 10_000_001 }] }),
      completed({ points: [{ ...point, headcount: 1.5 }] }),
      completed({ points: Array.from({ length: 5_001 }, () => point) }),
      {
        ...base,
        errorCode: "provider_made_up",
        outcome: "refused",
        retryAfterMs: null,
      },
      {
        ...base,
        errorCode: "provider_rate_limited",
        outcome: "refused",
        retryAfterMs: 86_400_251,
      },
      {
        ...base,
        errorCode: "provider_timeout",
        outcome: "refused",
        retryAfterMs: -1,
      },
      {
        ...base,
        creditsUsedMilli: -1,
        errorCode: "provider_timeout",
        outcome: "failed",
      },
      {
        ...base,
        creditsUsedMilli: 1_000_001,
        errorCode: "provider_timeout",
        outcome: "ambiguous",
      },
      { ...base, fetchId: "nope", errorCode: null, outcome: "not_sent" },
    ] as SettleMarketHeadcountFetchCommand[]) {
      await expect(
        refused.port.settleMarketHeadcountFetch(command),
      ).rejects.toThrow("database unavailable");
    }
    expect(refused.execute).not.toHaveBeenCalled();
  });

  it("accepts 5000 points and a cooldown of a day", async () => {
    const accepted = repository([{ outcome: "completed", pointCount: 5_000 }]);
    await accepted.port.settleMarketHeadcountFetch(
      completed({
        points: Array.from({ length: 5_000 }, () => ({
          headcount: 0,
          observedOn: "1990-01-01",
        })),
      }),
    );
    expect(accepted.execute).toHaveBeenCalledOnce();
    const cooled = repository([{ outcome: "refused", pointCount: null }]);
    await cooled.port.settleMarketHeadcountFetch({
      ...base,
      errorCode: "provider_rate_limited",
      outcome: "refused",
      retryAfterMs: 86_400_250,
    });
    expect(cooled.execute).toHaveBeenCalledOnce();
  });
});

describe("release, complete and dead-letter", () => {
  const command = { claimToken: ids.claimToken, jobId: ids.job };

  it("releases the job", async () => {
    const { execute, port } = repository([{ outcome: "released" }]);
    expect(await port.releaseMarketHeadcountBackfill(command)).toEqual({
      outcome: "released",
    });
    expect(sql(execute).text).toContain(
      "from private.release_market_headcount_backfill(",
    );
    expect(sql(execute).values).toEqual([ids.job, ids.claimToken]);
    expect(
      await repository([
        { outcome: "stale" },
      ]).port.releaseMarketHeadcountBackfill(command),
    ).toEqual({ outcome: "stale" });
    await expect(
      repository([
        { outcome: "elsewhere" },
      ]).port.releaseMarketHeadcountBackfill(command),
    ).rejects.toThrow("database unavailable");
  });

  it.each([
    [null, "completed"],
    ["ceiling_reached", "ceiling_reached"],
    ["cap_reached", "waiting_for_cap"],
    ["daily_limit_reached", "waiting_for_cap"],
    ["provider_not_configured", "failed"],
    ["provider_authentication_failed", "failed"],
    ["provider_credits_exhausted", "failed"],
    ["provider_not_entitled", "failed"],
    ["provider_endpoint_unavailable", "failed"],
  ] as const)(
    "completes with stop reason %s and reads %s",
    async (stopReason, outcome) => {
      const { execute, port } = repository([{ outcome }]);
      expect(
        await port.completeMarketHeadcountBackfill({ ...command, stopReason }),
      ).toEqual({ outcome });
      expect(sql(execute).text).toContain(
        "from private.complete_market_headcount_backfill(",
      );
      expect(sql(execute).values).toEqual([
        ids.job,
        ids.claimToken,
        stopReason,
      ]);
    },
  );

  it.each(["replayed", "stale", "not_found", "invalid_request"] as const)(
    "reads a completion that answers %s",
    async (outcome) => {
      expect(
        await repository([{ outcome }]).port.completeMarketHeadcountBackfill({
          ...command,
          stopReason: null,
        }),
      ).toEqual({ outcome });
    },
  );

  it("sends no stop reason the door does not know, nor the retries-exhausted one", async () => {
    const refused = repository([{ outcome: "completed" }]);
    for (const stopReason of ["workflow_retries_exhausted", "elsewhere"]) {
      await expect(
        refused.port.completeMarketHeadcountBackfill({
          ...command,
          stopReason: stopReason as never,
        }),
      ).rejects.toThrow("database unavailable");
    }
    expect(refused.execute).not.toHaveBeenCalled();
  });

  it("dead-letters a job and reads when a live lease ends", async () => {
    const { execute, port } = repository([
      { outcome: "dead_lettered", retryAt: null },
    ]);
    expect(await port.deadLetterMarketHeadcountBackfill(ids.job)).toEqual({
      outcome: "dead_lettered",
      retryAt: null,
    });
    expect(sql(execute).text).toContain(
      "from private.dead_letter_market_headcount_backfill(",
    );
    expect(sql(execute).values).toEqual([ids.job]);
    expect(
      await repository([
        { outcome: "busy", retryAt: new Date("2026-11-22T12:11:00.000Z") },
      ]).port.deadLetterMarketHeadcountBackfill(ids.job),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-22T12:11:00.000Z" });
    for (const outcome of ["replayed", "not_found"] as const) {
      expect(
        await repository([
          { outcome, retryAt: null },
        ]).port.deadLetterMarketHeadcountBackfill(ids.job),
      ).toEqual({ outcome, retryAt: null });
    }
    for (const row of [
      { outcome: "busy", retryAt: null },
      { outcome: "replayed", retryAt: new Date(0) },
      { outcome: "elsewhere", retryAt: null },
    ]) {
      await expect(
        repository([row]).port.deadLetterMarketHeadcountBackfill(ids.job),
      ).rejects.toThrow("database unavailable");
    }
    const refused = repository([{ outcome: "dead_lettered", retryAt: null }]);
    await expect(
      refused.port.deadLetterMarketHeadcountBackfill("nope"),
    ).rejects.toThrow("database unavailable");
    expect(refused.execute).not.toHaveBeenCalled();
  });
});

describe("the daily queue", () => {
  const row = (change: Record<string, unknown> = {}) => ({
    automaticCompanyCount: null,
    automaticRequestId: null,
    continuedCount: 0,
    outcome: "nothing_to_queue",
    ...change,
  });

  it("reads nothing to queue", async () => {
    const { execute, port } = repository([row()]);
    expect(await port.queueMarketHeadcountBackfillRuns()).toEqual({
      automaticCompanyCount: null,
      automaticRequestId: null,
      continuedCount: 0,
      outcome: "nothing_to_queue",
    });
    expect(sql(execute).text).toContain(
      "from private.queue_market_headcount_backfill_runs()",
    );
    expect(sql(execute).values).toEqual([]);
  });

  it("reads a continuation and an automatic request", async () => {
    expect(
      await repository([
        row({ continuedCount: 1, outcome: "queued" }),
      ]).port.queueMarketHeadcountBackfillRuns(),
    ).toMatchObject({ continuedCount: 1, outcome: "queued" });
    expect(
      await repository([
        row({
          automaticCompanyCount: 12,
          automaticRequestId: ids.request,
          outcome: "queued",
        }),
      ]).port.queueMarketHeadcountBackfillRuns(),
    ).toEqual({
      automaticCompanyCount: 12,
      automaticRequestId: ids.request,
      continuedCount: 0,
      outcome: "queued",
    });
  });

  it("refuses a request without its count, a queued answer that queued nothing and an extra key", async () => {
    for (const answer of [
      row({ automaticRequestId: ids.request, outcome: "queued" }),
      row({ automaticCompanyCount: 3, outcome: "queued" }),
      row({ outcome: "queued" }),
      row({ continuedCount: 2 }),
      row({
        automaticCompanyCount: 0,
        automaticRequestId: ids.request,
        outcome: "queued",
      }),
      row({ continuedCount: -1 }),
      row({ outcome: "elsewhere" }),
      { ...row(), extra: 1 },
    ]) {
      await expect(
        repository([answer]).port.queueMarketHeadcountBackfillRuns(),
      ).rejects.toThrow("database unavailable");
    }
  });
});

describe("runtime guards", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });
  const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";
  const command = { claimToken: ids.claimToken, jobId: ids.job };

  async function callEveryDoor(
    database: ReturnType<typeof createDatabase>,
  ): Promise<void> {
    for (const call of [
      () =>
        database.claimMarketHeadcountBackfill({
          afterMarketCompanyId: null,
          jobId: ids.job,
          outboxEventId: ids.outbox,
        }),
      () =>
        database.admitMarketBackfillFetch({
          ...command,
          endpoint: "identify",
          marketCompanyId: ids.company,
        }),
      () =>
        database.recordMarketCompanyIdentity({
          ...command,
          marketCompanyId: ids.company,
          outcome: "unresolved",
          reasonCode: "no_confident_match",
        }),
      () =>
        database.settleMarketHeadcountFetch({
          ...command,
          errorCode: null,
          fetchId: ids.fetch,
          outcome: "not_sent",
        }),
      () => database.releaseMarketHeadcountBackfill(command),
      () =>
        database.completeMarketHeadcountBackfill({
          ...command,
          stopReason: null,
        }),
      () => database.deadLetterMarketHeadcountBackfill(ids.job),
      () => database.queueMarketHeadcountBackfillRuns(),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
  }

  it("keeps the eight doors to the worker runtime", async () => {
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

  it("refuses the eight doors on a closed handle", async () => {
    const worker = createDatabase(url, { runtime: "worker" });
    await worker.close();
    await callEveryDoor(worker);
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
