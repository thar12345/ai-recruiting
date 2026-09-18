import { randomUUID } from "node:crypto";

import { describe, expect, it, vi } from "vitest";
import { createSendingMailHistoryPageProcessor } from "../../src/sending/provider-history.ts";

import {
  reconcileSendingHistory,
  type SendingHistoryCursorStore,
  type SendingHistoryPageProcessor,
  type SendingHistoryResourceClaim,
} from "../../src/sending/reconcile-history.ts";

function claim(
  cursorId: string,
  kind: SendingHistoryResourceClaim["kind"],
  cursor: string | null = null,
): SendingHistoryResourceClaim {
  return {
    cursor,
    cursorId,
    kind,
    mailboxEmail: "sender@example.invalid",
    previousCursors: cursor === null ? [] : ["earlier-page"],
    providerCampaignId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    providerConnectionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    scanLowerBound: new Date("2026-09-09T10:45:00.000Z"),
    scanUpperBound: new Date("2026-09-09T12:00:00.000Z"),
    watermarkAt: new Date("2026-09-09T11:00:00.000Z"),
  };
}

function harness(
  claims: readonly SendingHistoryResourceClaim[],
  process: SendingHistoryPageProcessor["processPage"],
  now = () => new Date("2026-09-09T12:00:00.000Z"),
) {
  let index = 0;
  const store: SendingHistoryCursorStore = {
    admitEmailRead: vi.fn(async () => ({ outcome: "admitted" as const })),
    claimNext: vi.fn(async () => {
      const next = claims[index++];
      return next === undefined ? null : next;
    }),
    settle: vi.fn(async () => "settled" as const),
  };
  const processor = { processPage: vi.fn(process) };
  return {
    processor,
    store,
    run: () =>
      reconcileSendingHistory(
        {
          processors: {
            attribution: processor,
            inbound: processor,
            outbound: processor,
          },
          store,
        },
        {
          deadlineMs: 200_000,
          emailEndpointBudget: 20,
          leaseSeconds: 120,
          now,
          overlapMs: 15 * 60_000,
          pageSize: 100,
          token: () => `token-${index}`,
          workerId: "reconcile-sending-v1",
        },
      ),
  };
}

describe("reconcileSendingHistory", () => {
  it("keeps a failed admitted page pending and processes the next resource", async () => {
    const target = harness(
      [
        claim("cursor-failed", "outbound", "page-7"),
        claim("cursor-next", "inbound"),
      ],
      async (current) => {
        if (current.cursorId === "cursor-failed")
          throw new Error("page persistence unavailable");
        return {
          outcome: "committed",
          pagination: "exhausted",
          nextCursor: null,
          observationsPersisted: 1,
          watermarkAt: new Date("2026-09-09T12:00:00.000Z"),
        };
      },
    );
    await expect(target.run()).resolves.toMatchObject({
      endpointCalls: 2,
      resourcesClaimed: 2,
      pagesIncomplete: 1,
      pagesCommitted: 1,
      observationsPersisted: 1,
    });
    expect(target.store.admitEmailRead).toHaveBeenCalledTimes(2);
    expect(target.store.settle).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        cursorId: "cursor-failed",
        errorCode: "history_page_failed",
        progress: null,
      }),
    );
    expect(target.store.settle).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        cursorId: "cursor-next",
        errorCode: null,
        progress: expect.objectContaining({
          watermarkAt: new Date("2026-09-09T12:00:00.000Z"),
        }),
      }),
    );
  });
  it("rechecks the deadline after a contended admission before HTTP", async () => {
    let clock = new Date("2026-09-09T12:00:00.000Z");
    const provider = { fetchInboundPage: vi.fn(), fetchOutboundPage: vi.fn() };
    const mailStore = { commitPage: vi.fn() };
    const processor = createSendingMailHistoryPageProcessor(
      provider,
      mailStore,
      "outbound",
    );
    const target = harness(
      [claim("cursor-a", "outbound")],
      processor.processPage,
      () => clock,
    );
    vi.mocked(target.store.admitEmailRead).mockImplementation(async () => {
      clock = new Date("2026-09-09T12:03:21.000Z");
      return { outcome: "admitted" };
    });
    await expect(target.run()).resolves.toMatchObject({ pagesIncomplete: 1 });
    expect(provider.fetchOutboundPage).not.toHaveBeenCalled();
    expect(mailStore.commitPage).not.toHaveBeenCalled();
    expect(target.store.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "history_page_deadline_expired",
        progress: null,
      }),
    );
  });
  it("back-to-back runs cannot reset the shared admission budget", async () => {
    const target = harness(
      Array.from({ length: 30 }, (_, index) =>
        claim(
          `cursor-${index}`,
          (["inbound", "outbound", "attribution"] as const)[index % 3]!,
        ),
      ),
      async () => ({
        nextCursor: null,
        observationsPersisted: 1,
        outcome: "committed",
        pagination: "exhausted",
        watermarkAt: new Date("2026-09-09T12:00:00.000Z"),
      }),
    );
    let admitted = 0;
    vi.mocked(target.store.admitEmailRead).mockImplementation(async () =>
      admitted++ < 20
        ? { outcome: "admitted" }
        : {
            outcome: "deferred",
            retryAt: new Date("2026-09-09T12:01:00.000Z"),
          },
    );
    await expect(target.run()).resolves.toMatchObject({ endpointCalls: 20 });
    await expect(target.run()).resolves.toMatchObject({
      endpointCalls: 0,
      rateLimited: true,
    });
    expect(target.processor.processPage).toHaveBeenCalledTimes(20);
    expect(target.store.settle).toHaveBeenLastCalledWith(
      expect.objectContaining({ progress: null }),
    );
  });

  it("fails closed when admission is unavailable or the claim is lost", async () => {
    const target = harness([claim("cursor-a", "outbound")], async () => {
      throw new Error("must not read");
    });
    vi.mocked(target.store.admitEmailRead).mockRejectedValue(
      new Error("database unavailable"),
    );
    await expect(target.run()).resolves.toMatchObject({
      endpointCalls: 0,
      pagesIncomplete: 1,
    });
    expect(target.processor.processPage).not.toHaveBeenCalled();
    expect(target.store.settle).toHaveBeenCalledWith(
      expect.objectContaining({ progress: null }),
    );
    const lost = harness([claim("cursor-b", "outbound")], async () => {
      throw new Error("must not read");
    });
    vi.mocked(lost.store.admitEmailRead).mockResolvedValue({
      outcome: "lease_lost",
    });
    await expect(lost.run()).resolves.toMatchObject({
      endpointCalls: 0,
      leaseLost: 1,
    });
    expect(lost.processor.processPage).not.toHaveBeenCalled();
    expect(lost.store.settle).not.toHaveBeenCalled();
  });
  it("does not read or advance a page when the shared durable budget is spent", async () => {
    const target = harness(
      [claim("cursor-a", "outbound", "page-7")],
      async () => ({
        nextCursor: null,
        observationsPersisted: 1,
        outcome: "committed",
        pagination: "exhausted",
        watermarkAt: new Date("2026-09-09T12:00:00.000Z"),
      }),
    );
    const retryAt = new Date("2026-09-09T12:00:40.000Z");
    vi.mocked(target.store.admitEmailRead).mockResolvedValue({
      outcome: "deferred",
      retryAt,
    });
    await expect(target.run()).resolves.toMatchObject({
      endpointCalls: 0,
      pagesIncomplete: 1,
      rateLimited: true,
    });
    expect(target.processor.processPage).not.toHaveBeenCalled();
    expect(target.store.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        progress: null,
        retryAt,
        errorCode: "email_endpoint_budget_wait",
      }),
    );
  });

  it.each([null, -1, 0, Number.NaN, Number.POSITIVE_INFINITY])(
    "persists a fallback cooldown for unusable Retry-After %s",
    async (retryAfterMs) => {
      const target = harness([claim("cursor-a", "outbound")], async () => ({
        errorCode: "email_endpoint_rate_limited",
        outcome: "rate_limited",
        retryAfterMs,
      }));
      await target.run();
      expect(target.store.settle).toHaveBeenCalledWith(
        expect.objectContaining({
          progress: null,
          retryAt: new Date("2026-09-09T12:01:00.000Z"),
        }),
      );
    },
  );

  // A quota limiter's `Retry-After: 2592000` once became the persisted retry
  // verbatim, and an unrepresentable one saturated at the JS date ceiling. Both
  // then needed the row hand-edited; the horizon lets them heal on their own.
  it.each([172_800_000, 9_007_199_254_740_000])(
    "bounds Retry-After guidance of %s at the cooldown horizon",
    async (retryAfterMs) => {
      const target = harness([claim("cursor-a", "outbound")], async () => ({
        errorCode: "email_endpoint_rate_limited",
        outcome: "rate_limited",
        retryAfterMs,
      }));
      await target.run();
      expect(target.store.settle).toHaveBeenCalledWith(
        expect.objectContaining({
          retryAt: new Date("2026-09-09T13:00:00.000Z"),
        }),
      );
    },
  );

  it("reports and bounds a deferral the shared window caused", async () => {
    const target = harness([claim("cursor-a", "outbound")], async () => ({
      observationsPersisted: 0,
      outcome: "committed",
      pagination: "exhausted",
      nextCursor: null,
      watermarkAt: null,
    }));
    vi.mocked(target.store.admitEmailRead).mockResolvedValue({
      outcome: "deferred",
      retryAt: new Date("2027-09-09T12:00:00.000Z"),
    });
    // Distinct from spending `emailEndpointBudget`, which leaves this false.
    await expect(target.run()).resolves.toMatchObject({
      endpointCalls: 0,
      endpointWindowDeferred: true,
    });
    expect(target.store.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "email_endpoint_budget_wait",
        retryAt: new Date("2026-09-09T13:00:00.000Z"),
      }),
    );
  });
  it("shares one endpoint allowance across inbound, outbound, and attribution", async () => {
    const resources = Array.from({ length: 30 }, (_, index) =>
      claim(
        `cursor-${index}`,
        (["inbound", "outbound", "attribution"] as const)[index % 3]!,
      ),
    );
    const target = harness(resources, async () => ({
      nextCursor: null,
      observationsPersisted: 1,
      outcome: "committed",
      pagination: "exhausted",
      watermarkAt: new Date("2026-09-09T12:00:00.000Z"),
    }));

    const result = await target.run();

    expect(result).toMatchObject({
      endpointCalls: 20,
      observationsPersisted: 20,
      pagesCommitted: 20,
      resourcesClaimed: 20,
    });
    expect(target.processor.processPage).toHaveBeenCalledTimes(20);
  });

  it("commits the next page token under the original fixed upper bound", async () => {
    const target = harness(
      [claim("cursor-a", "inbound", "page-1")],
      async () => ({
        nextCursor: "page-2",
        observationsPersisted: 100,
        outcome: "committed",
        pagination: "more",
        watermarkAt: new Date("2026-09-09T11:30:00.000Z"),
      }),
    );

    await target.run();

    expect(target.store.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        cursorId: "cursor-a",
        errorCode: null,
        progress: {
          cursor: "page-2",
          scanLowerBound: new Date("2026-09-09T10:45:00.000Z"),
          scanUpperBound: new Date("2026-09-09T12:00:00.000Z"),
          watermarkAt: null,
        },
        retryAt: null,
      }),
    );
  });

  it("does not advance cursor or watermark after a crash mid-page", async () => {
    const target = harness(
      [claim("cursor-a", "outbound", "page-7")],
      async () => {
        throw new Error("database outage after partial normalization");
      },
    );

    const result = await target.run();

    expect(result.pagesIncomplete).toBe(1);
    expect(target.store.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        cursorId: "cursor-a",
        errorCode: "history_page_failed",
        progress: null,
        retryAt: null,
      }),
    );
  });

  it("stops all email consumers after the first rate-limit response", async () => {
    const target = harness(
      [claim("cursor-a", "inbound"), claim("cursor-b", "outbound")],
      async () => ({
        errorCode: "email_endpoint_rate_limited",
        outcome: "rate_limited",
        retryAfterMs: 60_000,
      }),
    );

    const result = await target.run();

    expect(result).toMatchObject({
      endpointCalls: 1,
      pagesIncomplete: 1,
      rateLimited: true,
      resourcesClaimed: 1,
    });
    expect(target.store.claimNext).toHaveBeenCalledTimes(1);
    expect(target.store.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        progress: null,
        retryAt: new Date("2026-09-09T12:01:00.000Z"),
      }),
    );
  });

  it("anchors Retry-After to the post-call settlement time", async () => {
    const times = [
      new Date("2026-09-09T12:00:00.000Z"),
      new Date("2026-09-09T12:00:00.000Z"),
      new Date("2026-09-09T12:00:01.000Z"),
      new Date("2026-09-09T12:00:01.000Z"),
      new Date("2026-09-09T12:00:45.000Z"),
    ];
    let timeIndex = 0;
    const store: SendingHistoryCursorStore = {
      admitEmailRead: vi.fn(async () => ({ outcome: "admitted" as const })),
      claimNext: vi
        .fn()
        .mockResolvedValueOnce(claim("cursor-slow-429", "inbound")),
      settle: vi.fn(async () => "settled" as const),
    };
    const processPage = vi.fn(async () => ({
      errorCode: "email_endpoint_rate_limited" as const,
      outcome: "rate_limited" as const,
      retryAfterMs: 30_000,
    }));

    await reconcileSendingHistory(
      {
        processors: {
          attribution: { processPage },
          inbound: { processPage },
          outbound: { processPage },
        },
        store,
      },
      {
        deadlineMs: 200_000,
        emailEndpointBudget: 20,
        leaseSeconds: 120,
        now: () => times[timeIndex++] ?? times.at(-1)!,
        overlapMs: 15 * 60_000,
        pageSize: 100,
        token: () => "token-1",
        workerId: "reconcile-sending-v1",
      },
    );

    expect(processPage).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ now: new Date("2026-09-09T12:00:01.000Z") }),
    );
    expect(store.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        now: new Date("2026-09-09T12:00:45.000Z"),
        retryAt: new Date("2026-09-09T12:01:15.000Z"),
      }),
    );
  });

  it("uses the durable scan lower bound without replacing the cursor", async () => {
    const target = harness(
      [claim("cursor-a", "attribution", "page-4")],
      async () => ({
        nextCursor: null,
        observationsPersisted: 0,
        outcome: "committed",
        pagination: "exhausted",
        watermarkAt: null,
      }),
    );

    await target.run();

    expect(target.processor.processPage).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: "page-4" }),
      expect.objectContaining({
        deadlineAt: new Date("2026-09-09T12:03:20.000Z"),
        overlapFrom: new Date("2026-09-09T10:45:00.000Z"),
      }),
    );
    expect(target.store.claimNext).toHaveBeenCalledWith(
      expect.objectContaining({ overlapMs: 15 * 60_000 }),
    );
  });

  it("refuses a page size beyond the reviewed provider contract", async () => {
    await expect(
      reconcileSendingHistory(
        {
          processors: null,
          store: {
            admitEmailRead: vi.fn(async () => ({
              outcome: "admitted" as const,
            })),
            claimNext: vi.fn(),
            settle: vi.fn(),
          },
        },
        {
          deadlineMs: 200_000,
          emailEndpointBudget: 20,
          leaseSeconds: 120,
          now: () => new Date("2026-09-09T12:00:00.000Z"),
          overlapMs: 15 * 60_000,
          pageSize: 101,
          token: () => "token-1",
          workerId: "reconcile-sending-v1",
        },
      ),
    ).rejects.toThrow("sending_history_invalid_pageSize");
  });

  it("refuses a nonterminal page that has no continuation token", async () => {
    const target = harness([claim("cursor-a", "inbound")], async () => ({
      nextCursor: null,
      observationsPersisted: 100,
      outcome: "committed",
      pagination: "more",
      watermarkAt: new Date("2026-09-09T11:30:00.000Z"),
    }));

    const result = await target.run();

    expect(result).toMatchObject({
      observationsPersisted: 0,
      pagesCommitted: 0,
      pagesIncomplete: 1,
    });
    expect(target.store.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "history_page_missing_cursor",
        progress: null,
      }),
    );
  });

  it("does not claim durable work while provider composition is unavailable", async () => {
    const store: SendingHistoryCursorStore = {
      admitEmailRead: vi.fn(async () => ({ outcome: "admitted" as const })),
      claimNext: vi.fn(),
      settle: vi.fn(),
    };

    const result = await reconcileSendingHistory(
      { processors: null, store },
      {
        deadlineMs: 200_000,
        emailEndpointBudget: 20,
        leaseSeconds: 120,
        now: () => new Date("2026-09-09T12:00:00.000Z"),
        overlapMs: 15 * 60_000,
        pageSize: 100,
        token: () => "token-1",
        workerId: "reconcile-sending-v1",
      },
    );

    expect(result).toEqual({
      endpointCalls: 0,
      endpointWindowDeferred: false,
      leaseLost: 0,
      observationsPersisted: 0,
      pagesCommitted: 0,
      pagesIncomplete: 0,
      rateLimited: false,
      resourcesClaimed: 0,
    });
    expect(store.claimNext).not.toHaveBeenCalled();
  });

  it("allows only one concurrent owner and remains complete after settlement", async () => {
    let leased = false;
    let completed = false;
    let releasePage!: () => void;
    const pageGate = new Promise<void>((resolve) => {
      releasePage = resolve;
    });
    const store: SendingHistoryCursorStore = {
      admitEmailRead: vi.fn(async () => ({ outcome: "admitted" as const })),
      claimNext: vi.fn(async () => {
        if (completed || leased) return null;
        leased = true;
        return claim("cursor-concurrent", "attribution");
      }),
      settle: vi.fn(async () => {
        completed = true;
        leased = false;
        return "settled" as const;
      }),
    };
    const processPage = vi.fn(async () => {
      await pageGate;
      return {
        nextCursor: null,
        observationsPersisted: 0,
        outcome: "committed" as const,
        pagination: "exhausted" as const,
        watermarkAt: new Date("2026-09-09T12:00:00.000Z"),
      };
    });
    const run = () =>
      reconcileSendingHistory(
        {
          processors: {
            attribution: { processPage },
            inbound: { processPage },
            outbound: { processPage },
          },
          store,
        },
        {
          deadlineMs: 200_000,
          emailEndpointBudget: 20,
          leaseSeconds: 120,
          now: () => new Date("2026-09-09T12:00:00.000Z"),
          overlapMs: 15 * 60_000,
          pageSize: 100,
          token: randomUUID,
          workerId: "reconcile-sending-v1",
        },
      );

    const first = run();
    await vi.waitFor(() => expect(processPage).toHaveBeenCalledOnce());
    await expect(run()).resolves.toMatchObject({ resourcesClaimed: 0 });
    releasePage();
    await expect(first).resolves.toMatchObject({
      pagesCommitted: 1,
      resourcesClaimed: 1,
    });
    await expect(run()).resolves.toMatchObject({ resourcesClaimed: 0 });
  });
});
