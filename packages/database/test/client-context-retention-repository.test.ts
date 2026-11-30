import { describe, expect, it, vi } from "vitest";

import { createClientContextRetentionRepository } from "../src/client-context-retention-repository.ts";

const memberId = "10000000-0000-4000-8000-000000000001";
const authUserId = "10000000-0000-4000-8000-000000000002";
const companyId = "10000000-0000-4000-8000-000000000003";
const connectionId = "10000000-0000-4000-8000-000000000004";
const itemId = "10000000-0000-4000-8000-000000000005";
const requestId = "10000000-0000-4000-8000-000000000006";
const keyId = "10000000-0000-4000-8000-000000000007";
const correlationId = "10000000-0000-4000-8000-000000000008";
const fixedMessage = "database_unavailable";
const error = () => new Error(fixedMessage);
const rows = (value: unknown) => vi.fn().mockResolvedValue([{ value }]);
const callValues = (execute: ReturnType<typeof vi.fn>) =>
  execute.mock.calls[0]!.slice(1) as unknown[];
const statementOf = (execute: ReturnType<typeof vi.fn>) =>
  (execute.mock.calls[0]![0] as readonly string[]).join("?");

const actor = { actorMemberId: memberId, actorAuthUserId: authUserId };
const requestCommand = {
  scope: "connection",
  companyId,
  connectionId,
  itemId: null,
  idempotencyKey: keyId,
  correlationId,
} as const;

function repository(
  execute: Parameters<typeof createClientContextRetentionRepository>[0],
) {
  return createClientContextRetentionRepository(execute, error);
}

describe("request_context_deletion", () => {
  it("sends the Member, the scope, the target and the keys as bound values, in the door's order", async () => {
    const execute = rows({ outcome: "recorded", requestId });
    await repository(execute).requestContextDeletion(actor, requestCommand);
    expect(execute).toHaveBeenCalledOnce();
    expect(callValues(execute)).toStrictEqual([
      memberId,
      authUserId,
      companyId,
      "connection",
      connectionId,
      null,
      keyId,
      correlationId,
    ]);
    const statement = statementOf(execute);
    expect(statement).toContain("private.request_context_deletion(");
    expect(statement).toContain("::jsonb");
    expect(statement).not.toContain(connectionId);
  });

  it("sends an item request with a null connection", async () => {
    const execute = rows({ outcome: "already_redacted", itemId });
    await repository(execute).requestContextDeletion(actor, {
      ...requestCommand,
      scope: "item",
      connectionId: null,
      itemId,
    });
    expect(callValues(execute).slice(3, 6)).toStrictEqual([
      "item",
      null,
      itemId,
    ]);
  });

  it("sends identifiers lowercase whatever case they arrive in", async () => {
    const execute = rows({ outcome: "not_found" });
    await repository(execute).requestContextDeletion(
      {
        actorMemberId: memberId.toUpperCase(),
        actorAuthUserId: authUserId.toUpperCase(),
      },
      {
        ...requestCommand,
        companyId: companyId.toUpperCase(),
        connectionId: connectionId.toUpperCase(),
        idempotencyKey: keyId.toUpperCase(),
        correlationId: correlationId.toUpperCase(),
      },
    );
    expect(callValues(execute)).toStrictEqual([
      memberId,
      authUserId,
      companyId,
      "connection",
      connectionId,
      null,
      keyId,
      correlationId,
    ]);
  });

  it.each(["recorded", "already_pending"] as const)(
    "reads a %s answer with its request id",
    async (outcome) => {
      await expect(
        repository(rows({ outcome, requestId })).requestContextDeletion(
          actor,
          requestCommand,
        ),
      ).resolves.toStrictEqual({ outcome, requestId });
    },
  );

  it("reads an already_redacted answer with its item id", async () => {
    await expect(
      repository(
        rows({ outcome: "already_redacted", itemId }),
      ).requestContextDeletion(actor, requestCommand),
    ).resolves.toStrictEqual({ outcome: "already_redacted", itemId });
  });

  it.each([
    "not_found",
    "idempotency_conflict",
    "invalid_request",
    "actor_forbidden",
  ])("reads the bare %s outcome", async (outcome) => {
    await expect(
      repository(rows({ outcome })).requestContextDeletion(
        actor,
        requestCommand,
      ),
    ).resolves.toStrictEqual({ outcome });
  });

  it.each([
    ["an unknown outcome", { outcome: "queued" }],
    ["a recorded answer without its request id", { outcome: "recorded" }],
    [
      "a recorded answer with an extra key",
      { outcome: "recorded", requestId, text: "x" },
    ],
    [
      "a request id that is not a uuid",
      { outcome: "recorded", requestId: "abc" },
    ],
    ["a bare outcome with an extra key", { outcome: "not_found", itemId }],
    [
      "an already_redacted answer without its item",
      { outcome: "already_redacted" },
    ],
    ["a missing outcome", { requestId }],
    ["a string", "recorded"],
    ["null", null],
  ])("fails on %s", async (_name, value) => {
    await expect(
      repository(rows(value)).requestContextDeletion(actor, requestCommand),
    ).rejects.toThrow(fixedMessage);
  });

  it("fails on a scope the door does not know, an id that is not a uuid, and a result with the wrong shape", async () => {
    const execute = rows({ outcome: "recorded", requestId });
    await expect(
      repository(execute).requestContextDeletion(actor, {
        ...requestCommand,
        scope: "everything",
      } as never),
    ).rejects.toThrow(fixedMessage);
    await expect(
      repository(execute).requestContextDeletion(actor, {
        ...requestCommand,
        companyId: "acme",
      }),
    ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
    for (const result of [[], [{ value: {} }, { value: {} }], [{ other: 1 }]]) {
      await expect(
        repository(vi.fn().mockResolvedValue(result)).requestContextDeletion(
          actor,
          requestCommand,
        ),
      ).rejects.toThrow(fixedMessage);
    }
  });

  it("replaces a thrown database error with the fixed one, with no cause", async () => {
    const cause = new Error(
      'duplicate key value violates unique constraint "x" Key (title)=(Kickoff)',
    );
    const rejection = await repository(vi.fn().mockRejectedValue(cause))
      .requestContextDeletion(actor, requestCommand)
      .catch((thrown: unknown) => thrown);
    expect(rejection).toBeInstanceOf(Error);
    expect((rejection as Error).message).toBe(fixedMessage);
    expect((rejection as Error).cause).toBeUndefined();
  });
});

describe("process_context_deletion_requests", () => {
  const answer = {
    outcome: "processed",
    completedCount: 2,
    itemCount: 7,
    purgedCount: 3,
    hasMore: true,
  };

  it("sends the limit and the correlation id as bound values", async () => {
    const execute = rows(answer);
    await repository(execute).processContextDeletionRequests({
      limit: 25,
      correlationId,
    });
    expect(callValues(execute)).toStrictEqual([25, correlationId]);
    expect(statementOf(execute)).toContain(
      "private.process_context_deletion_requests(",
    );
  });

  it("reads the counts and the flag", async () => {
    await expect(
      repository(rows(answer)).processContextDeletionRequests({
        limit: 25,
        correlationId,
      }),
    ).resolves.toStrictEqual(answer);
    await expect(
      repository(
        rows({ outcome: "invalid_request" }),
      ).processContextDeletionRequests({
        limit: 25,
        correlationId,
      }),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
  });

  it.each([
    ["more items than the limit", { ...answer, itemCount: 26 }],
    ["a negative count", { ...answer, completedCount: -1 }],
    ["a fractional count", { ...answer, itemCount: 1.5 }],
    ["more purged items than the limit", { ...answer, purgedCount: 26 }],
    ["a negative purged count", { ...answer, purgedCount: -1 }],
    ["a flag that is not a boolean", { ...answer, hasMore: "yes" }],
    ["a missing key", { outcome: "processed", itemCount: 1, hasMore: false }],
    [
      "a missing purged count",
      { outcome: "processed", completedCount: 1, itemCount: 1, hasMore: false },
    ],
    ["an extra key", { ...answer, requestId }],
  ])("fails on %s", async (_name, value) => {
    await expect(
      repository(rows(value)).processContextDeletionRequests({
        limit: 25,
        correlationId,
      }),
    ).rejects.toThrow(fixedMessage);
  });

  it.each([0, 101, 1.5])(
    "refuses the limit %s before the database",
    async (limit) => {
      const execute = rows(answer);
      await expect(
        repository(execute).processContextDeletionRequests({
          limit,
          correlationId,
        }),
      ).rejects.toThrow(fixedMessage);
      expect(execute).not.toHaveBeenCalled();
    },
  );
});

describe("redact_expired_context_items", () => {
  const answer = {
    outcome: "redacted",
    datedCount: 250,
    clearedCount: 3,
    redactedCount: 40,
    hasMore: false,
  };

  it("sends the limit and the correlation id as bound values", async () => {
    const execute = rows(answer);
    await repository(execute).redactExpiredContextItems({
      limit: 50,
      correlationId,
    });
    expect(callValues(execute)).toStrictEqual([50, correlationId]);
    expect(statementOf(execute)).toContain(
      "private.redact_expired_context_items(",
    );
  });

  it("reads dated and cleared counts above the limit, because they are not bounded by it", async () => {
    await expect(
      repository(rows(answer)).redactExpiredContextItems({
        limit: 50,
        correlationId,
      }),
    ).resolves.toStrictEqual(answer);
  });

  it.each([
    ["more redactions than the limit", { ...answer, redactedCount: 51 }],
    ["a negative count", { ...answer, datedCount: -1 }],
    ["a missing key", { outcome: "redacted", datedCount: 1 }],
    ["an extra key", { ...answer, companyId }],
    ["an unknown outcome", { outcome: "done" }],
  ])("fails on %s", async (_name, value) => {
    await expect(
      repository(rows(value)).redactExpiredContextItems({
        limit: 50,
        correlationId,
      }),
    ).rejects.toThrow(fixedMessage);
  });

  it("reads a refusal", async () => {
    await expect(
      repository(
        rows({ outcome: "invalid_request" }),
      ).redactExpiredContextItems({
        limit: 50,
        correlationId,
      }),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
  });

  it.each([0, 101])(
    "refuses the limit %s before the database",
    async (limit) => {
      const execute = rows(answer);
      await expect(
        repository(execute).redactExpiredContextItems({ limit, correlationId }),
      ).rejects.toThrow(fixedMessage);
      expect(execute).not.toHaveBeenCalled();
    },
  );
});

describe("delete_expired_context_records", () => {
  const answer = {
    outcome: "deleted",
    receivingItemCount: 1,
    refusalCount: 2,
    callCount: 3,
    idempotencyRecordCount: 4,
    authorizationRequestCount: 5,
    questionTextCount: 6,
    hasMore: false,
  };

  it("sends the limit and the correlation id as bound values", async () => {
    const execute = rows(answer);
    await repository(execute).deleteExpiredContextRecords({
      limit: 500,
      correlationId,
    });
    expect(callValues(execute)).toStrictEqual([500, correlationId]);
    expect(statementOf(execute)).toContain(
      "private.delete_expired_context_records(",
    );
  });

  it("reads the six counts and the flag", async () => {
    await expect(
      repository(rows(answer)).deleteExpiredContextRecords({
        limit: 500,
        correlationId,
      }),
    ).resolves.toStrictEqual(answer);
  });

  it.each([
    ["a count above the limit", { ...answer, callCount: 501 }],
    [
      "a question text count above the limit",
      { ...answer, questionTextCount: 501 },
    ],
    [
      "a question text count that is negative",
      { ...answer, questionTextCount: -1 },
    ],
    [
      "a missing question text count",
      { ...answer, questionTextCount: undefined },
    ],
    ["a missing key", { ...answer, hasMore: undefined }],
    ["an extra key", { ...answer, requestId }],
    ["a count that is not a number", { ...answer, refusalCount: "2" }],
  ])("fails on %s", async (_name, value) => {
    await expect(
      repository(rows(value)).deleteExpiredContextRecords({
        limit: 500,
        correlationId,
      }),
    ).rejects.toThrow(fixedMessage);
  });

  it("reads a refusal", async () => {
    await expect(
      repository(
        rows({ outcome: "invalid_request" }),
      ).deleteExpiredContextRecords({
        limit: 500,
        correlationId,
      }),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
  });

  it.each([0, 1001])(
    "refuses the limit %s before the database",
    async (limit) => {
      const execute = rows(answer);
      await expect(
        repository(execute).deleteExpiredContextRecords({
          limit,
          correlationId,
        }),
      ).rejects.toThrow(fixedMessage);
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it("allows 1000, the ceiling of the sweep, where the item doors stop at 100", async () => {
    const execute = rows(answer);
    await repository(execute).deleteExpiredContextRecords({
      limit: 1000,
      correlationId,
    });
    expect(callValues(execute)[0]).toBe(1000);
  });
});
