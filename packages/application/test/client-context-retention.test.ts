import { describe, expect, it, vi } from "vitest";

import {
  deleteExpiredClientContextRecords,
  processClientContextDeletionRequests,
  redactExpiredClientContext,
  requestClientContextDeletion,
  type ClientContextRetentionPort,
  type RequestClientContextDeletionCommand,
} from "../src/client-context-retention.ts";

const actor = {
  actorMemberId: "11111111-1111-4111-8111-111111111111",
  actorAuthUserId: "22222222-2222-4222-8222-222222222222",
};
const companyId = "33333333-3333-4333-8333-333333333333";
const connectionId = "44444444-4444-4444-8444-444444444444";
const itemId = "55555555-5555-4555-8555-555555555555";
const requestId = "66666666-6666-4666-8666-666666666666";
const idempotencyKey = "77777777-7777-4777-8777-777777777777";
const correlationId = "88888888-8888-4888-8888-888888888888";

function port() {
  return {
    requestContextDeletion:
      vi.fn<ClientContextRetentionPort["requestContextDeletion"]>(),
    processContextDeletionRequests:
      vi.fn<ClientContextRetentionPort["processContextDeletionRequests"]>(),
    redactExpiredContextItems:
      vi.fn<ClientContextRetentionPort["redactExpiredContextItems"]>(),
    deleteExpiredContextRecords:
      vi.fn<ClientContextRetentionPort["deleteExpiredContextRecords"]>(),
  };
}

function command(
  overrides: Partial<RequestClientContextDeletionCommand> = {},
): RequestClientContextDeletionCommand {
  return {
    actor,
    scope: "company",
    companyId,
    connectionId: null,
    itemId: null,
    idempotencyKey,
    correlationId,
    ...overrides,
  };
}

describe("requestClientContextDeletion", () => {
  it.each([
    ["company", { scope: "company" }],
    ["connection", { scope: "connection", connectionId }],
    ["item", { scope: "item", itemId }],
  ] as const)(
    "passes a %s request through with its ids",
    async (_name, overrides) => {
      const deps = port();
      deps.requestContextDeletion.mockResolvedValue({
        outcome: "recorded",
        requestId,
      });
      await expect(
        requestClientContextDeletion(deps, command(overrides)),
      ).resolves.toStrictEqual({ outcome: "recorded", requestId });
      expect(deps.requestContextDeletion).toHaveBeenCalledExactlyOnceWith(
        actor,
        {
          scope: overrides.scope,
          companyId,
          connectionId: "connectionId" in overrides ? connectionId : null,
          itemId: "itemId" in overrides ? itemId : null,
          idempotencyKey,
          correlationId,
        },
      );
    },
  );

  it.each([
    ["an unknown scope", { scope: "everything" }],
    ["an item scope with no item", { scope: "item" }],
    ["a company scope that names an item", { itemId }],
    ["a connection scope with no connection", { scope: "connection" }],
    [
      "a connection scope that names an item",
      { scope: "connection", connectionId, itemId },
    ],
    ["a Company id that is not a uuid", { companyId: "acme" }],
    ["an idempotency key that is not a uuid", { idempotencyKey: "key" }],
    ["a missing idempotency key", { idempotencyKey: undefined }],
    ["a correlation id that is not a uuid", { correlationId: "x" }],
    [
      "an actor without ids",
      { actor: { actorMemberId: "", actorAuthUserId: "" } },
    ],
  ])("refuses %s without calling the port", async (_name, overrides) => {
    const deps = port();
    await expect(
      requestClientContextDeletion(deps, command(overrides)),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
    expect(deps.requestContextDeletion).not.toHaveBeenCalled();
  });

  it("returns what the door answered and nothing else", async () => {
    const deps = port();
    deps.requestContextDeletion.mockResolvedValue({
      outcome: "already_redacted",
      itemId,
    });
    await expect(
      requestClientContextDeletion(deps, command({ scope: "item", itemId })),
    ).resolves.toStrictEqual({ outcome: "already_redacted", itemId });
  });
});

describe("the worker passes", () => {
  it("processes deletion requests within the item ceiling", async () => {
    const deps = port();
    const answer = {
      outcome: "processed",
      completedCount: 1,
      itemCount: 7,
      purgedCount: 2,
      hasMore: false,
    } as const;
    deps.processContextDeletionRequests.mockResolvedValue(answer);
    await expect(
      processClientContextDeletionRequests(deps, { limit: 10, correlationId }),
    ).resolves.toStrictEqual(answer);
    expect(deps.processContextDeletionRequests).toHaveBeenCalledWith({
      limit: 10,
      correlationId,
    });
    await processClientContextDeletionRequests(deps, {
      limit: 100,
      correlationId,
    });
    expect(deps.processContextDeletionRequests).toHaveBeenCalledTimes(2);
  });

  it("redacts expired items within the item ceiling", async () => {
    const deps = port();
    const answer = {
      outcome: "redacted",
      datedCount: 2,
      clearedCount: 0,
      redactedCount: 1,
      hasMore: true,
    } as const;
    deps.redactExpiredContextItems.mockResolvedValue(answer);
    await expect(
      redactExpiredClientContext(deps, { limit: 10, correlationId }),
    ).resolves.toStrictEqual(answer);
    expect(deps.redactExpiredContextItems).toHaveBeenCalledWith({
      limit: 10,
      correlationId,
    });
  });

  it("deletes expired rows within the row ceiling", async () => {
    const deps = port();
    const answer = {
      outcome: "deleted",
      receivingItemCount: 1,
      refusalCount: 2,
      callCount: 3,
      idempotencyRecordCount: 4,
      authorizationRequestCount: 5,
      questionTextCount: 6,
      hasMore: false,
    } as const;
    deps.deleteExpiredContextRecords.mockResolvedValue(answer);
    await expect(
      deleteExpiredClientContextRecords(deps, { limit: 500, correlationId }),
    ).resolves.toStrictEqual(answer);
    await deleteExpiredClientContextRecords(deps, {
      limit: 1000,
      correlationId,
    });
    expect(deps.deleteExpiredContextRecords).toHaveBeenCalledTimes(2);
  });

  it.each([0, -1, 1.5, Number.NaN, "10", null, undefined])(
    "refuses the limit %s without calling a port",
    async (limit) => {
      const deps = port();
      const refused = { outcome: "invalid_request" };
      await expect(
        processClientContextDeletionRequests(deps, { limit, correlationId }),
      ).resolves.toStrictEqual(refused);
      await expect(
        redactExpiredClientContext(deps, { limit, correlationId }),
      ).resolves.toStrictEqual(refused);
      await expect(
        deleteExpiredClientContextRecords(deps, { limit, correlationId }),
      ).resolves.toStrictEqual(refused);
      expect(deps.processContextDeletionRequests).not.toHaveBeenCalled();
      expect(deps.redactExpiredContextItems).not.toHaveBeenCalled();
      expect(deps.deleteExpiredContextRecords).not.toHaveBeenCalled();
    },
  );

  it("keeps each door's own ceiling", async () => {
    const deps = port();
    const refused = { outcome: "invalid_request" };
    await expect(
      processClientContextDeletionRequests(deps, {
        limit: 101,
        correlationId,
      }),
    ).resolves.toStrictEqual(refused);
    await expect(
      redactExpiredClientContext(deps, { limit: 101, correlationId }),
    ).resolves.toStrictEqual(refused);
    await expect(
      deleteExpiredClientContextRecords(deps, {
        limit: 1001,
        correlationId,
      }),
    ).resolves.toStrictEqual(refused);
    expect(deps.processContextDeletionRequests).not.toHaveBeenCalled();
  });

  it("refuses a correlation id that is not a uuid", async () => {
    const deps = port();
    const refused = { outcome: "invalid_request" };
    await expect(
      processClientContextDeletionRequests(deps, {
        limit: 10,
        correlationId: "run",
      }),
    ).resolves.toStrictEqual(refused);
    await expect(
      redactExpiredClientContext(deps, { limit: 10, correlationId: null }),
    ).resolves.toStrictEqual(refused);
    await expect(
      deleteExpiredClientContextRecords(deps, {
        limit: 10,
        correlationId: undefined,
      }),
    ).resolves.toStrictEqual(refused);
  });
});
