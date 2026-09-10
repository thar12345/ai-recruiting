import { randomUUID } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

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
) {
  let index = 0;
  const store: SendingHistoryCursorStore = {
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
          now: () => new Date("2026-09-09T12:00:00.000Z"),
          overlapMs: 15 * 60_000,
          pageSize: 100,
          token: () => `token-${index}`,
          workerId: "reconcile-sending-v1",
        },
      ),
  };
}

describe("reconcileSendingHistory", () => {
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
      new Date("2026-09-09T12:00:45.000Z"),
    ];
    let timeIndex = 0;
    const store: SendingHistoryCursorStore = {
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
          store: { claimNext: vi.fn(), settle: vi.fn() },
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
