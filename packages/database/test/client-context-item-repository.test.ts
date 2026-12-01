import { describe, expect, it, vi } from "vitest";
import type { ContextItemPartCommand } from "@provena/application";

import { createClientContextItemRepository } from "../src/client-context-item-repository.ts";

const connectionId = "10000000-0000-4000-8000-000000000001";
const companyId = "10000000-0000-4000-8000-000000000002";
const roleReference = "10000000-0000-4000-8000-000000000003";
const askId = "10000000-0000-4000-8000-000000000007";
const correlationId = "10000000-0000-4000-8000-000000000004";
const itemId = "10000000-0000-4000-8000-000000000005";
const eventId = "10000000-0000-4000-8000-000000000006";
const submittedText =
  "Hi Dana, I am reaching out about a staff engineering role at Northwind.";
const fixedMessage = "database_unavailable";
const error = () => new Error(fixedMessage);
const rows = (value: unknown) => vi.fn().mockResolvedValue([{ value }]);
const callValues = (execute: ReturnType<typeof vi.fn>) =>
  execute.mock.calls[0]!.slice(1) as unknown[];

const command: ContextItemPartCommand = {
  connectionId,
  companyId,
  askId,
  roleReference,
  kind: "chat_thread",
  sourceGroup: "slack",
  originLabel: "Slack · Hiring",
  title: "Hiring thread",
  sourceUrl: "https://acme.example.test/archives/C1/p1",
  sourceDatedOn: "2026-11-20",
  itemKey: "thread-key",
  partIndex: 2,
  partCount: 3,
  content: submittedText,
  idempotencyKey: "call-2",
  correlationId,
};

function repository(
  execute: Parameters<typeof createClientContextItemRepository>[0],
) {
  return createClientContextItemRepository(execute, error);
}

describe("context item database boundary", () => {
  it("sends the scope, the shape and the text as bound values, in the door's order", async () => {
    const execute = rows({
      outcome: "received",
      itemId,
      receivedPartCount: 2,
      partCount: 3,
      askStatus: "linked",
    });
    await repository(execute).acceptContextItemPart(command);
    expect(callValues(execute)).toStrictEqual([
      connectionId,
      companyId,
      askId,
      roleReference,
      "chat_thread",
      "slack",
      "Slack · Hiring",
      "Hiring thread",
      "https://acme.example.test/archives/C1/p1",
      "2026-11-20",
      "thread-key",
      2,
      3,
      submittedText,
      "call-2",
      correlationId,
    ]);
    const statement = (execute.mock.calls[0]![0] as readonly string[]).join(
      "?",
    );
    expect(statement).not.toContain(submittedText);
  });

  it("sends nulls for a Company-wide single part with no link, date or key", async () => {
    const execute = rows({ outcome: "duplicate", itemId, askStatus: "none" });
    await repository(execute).acceptContextItemPart({
      ...command,
      askId: null,
      roleReference: null,
      sourceUrl: null,
      sourceDatedOn: null,
      itemKey: null,
      partIndex: 1,
      partCount: 1,
    });
    const values = callValues(execute);
    expect(values[2]).toBeNull();
    expect(values[3]).toBeNull();
    expect(values[8]).toBeNull();
    expect(values[9]).toBeNull();
    expect(values[10]).toBeNull();
  });

  it("sends identifiers lowercase whatever case they arrive in", async () => {
    const execute = rows({ outcome: "not_found" });
    await repository(execute).acceptContextItemPart({
      ...command,
      connectionId: connectionId.toUpperCase(),
      companyId: companyId.toUpperCase(),
      askId: askId.toUpperCase(),
      roleReference: roleReference.toUpperCase(),
      correlationId: correlationId.toUpperCase(),
    });
    const values = callValues(execute);
    expect([
      values[0],
      values[1],
      values[2],
      values[3],
      values[15],
    ]).toStrictEqual([
      connectionId,
      companyId,
      askId,
      roleReference,
      correlationId,
    ]);
  });

  it.each([
    [
      "an accepted item",
      {
        outcome: "accepted",
        itemId,
        outboxEventId: eventId,
        askStatus: "linked",
      },
    ],
    [
      "a late part of a complete item",
      { outcome: "accepted", itemId, outboxEventId: null, askStatus: "none" },
    ],
    [
      "an item for a closed ask",
      {
        outcome: "accepted",
        itemId,
        outboxEventId: eventId,
        askStatus: "closed",
      },
    ],
    [
      "a part with more to come",
      {
        outcome: "received",
        itemId,
        receivedPartCount: 2,
        partCount: 3,
        askStatus: "linked",
      },
    ],
    ["a duplicate", { outcome: "duplicate", itemId, askStatus: "linked" }],
    ["a source the client did not allow", { outcome: "source_not_allowed" }],
    ["a part that is too large", { outcome: "too_large" }],
    ["a daily cap", { outcome: "limit_reached" }],
    ["an unknown scope", { outcome: "not_found" }],
    ["a conflicting part", { outcome: "part_conflict" }],
    ["a reused idempotency key", { outcome: "idempotency_conflict" }],
    ["a bad shape", { outcome: "invalid_request" }],
  ])("maps %s", async (_label, value) => {
    await expect(
      repository(rows(value)).acceptContextItemPart(command),
    ).resolves.toStrictEqual(value);
  });

  it.each([
    ["an unknown outcome", { outcome: "pending" }],
    [
      "an accepted item with an extra key",
      {
        outcome: "accepted",
        itemId,
        outboxEventId: null,
        askStatus: "none",
        content: "x",
      },
    ],
    ["an accepted item missing its event key", { outcome: "accepted", itemId }],
    [
      "an accepted item missing its ask status",
      { outcome: "accepted", itemId, outboxEventId: null },
    ],
    [
      "an accepted item with an unknown ask status",
      { outcome: "accepted", itemId, outboxEventId: null, askStatus: "open" },
    ],
    [
      "a received result with an unknown ask status",
      {
        outcome: "received",
        itemId,
        receivedPartCount: 1,
        partCount: 3,
        askStatus: null,
      },
    ],
    ["a duplicate missing its ask status", { outcome: "duplicate", itemId }],
    [
      "an accepted item with a bad id",
      {
        outcome: "accepted",
        itemId: "x",
        outboxEventId: null,
        askStatus: "none",
      },
    ],
    [
      "an accepted item with an uppercase id",
      {
        outcome: "accepted",
        itemId: "ABCDEF00-0000-4000-8000-000000000005",
        outboxEventId: null,
        askStatus: "none",
      },
    ],
    [
      "a received result missing a count",
      { outcome: "received", itemId, partCount: 3, askStatus: "none" },
    ],
    [
      "a received result with every part",
      {
        outcome: "received",
        itemId,
        receivedPartCount: 3,
        partCount: 3,
        askStatus: "none",
      },
    ],
    [
      "a received result with no part",
      {
        outcome: "received",
        itemId,
        receivedPartCount: 0,
        partCount: 3,
        askStatus: "none",
      },
    ],
    [
      "a received result over fifty parts",
      {
        outcome: "received",
        itemId,
        receivedPartCount: 2,
        partCount: 51,
        askStatus: "none",
      },
    ],
    [
      "a duplicate with an extra key",
      { outcome: "duplicate", itemId, askStatus: "none", content: "x" },
    ],
    ["a duplicate without an id", { outcome: "duplicate" }],
    ["a bare outcome with an extra key", { outcome: "too_large", itemId }],
    ["a non-object", "accepted"],
    ["null", null],
  ])("fails closed on %s", async (_label, value) => {
    await expect(
      repository(rows(value)).acceptContextItemPart(command),
    ).rejects.toThrow(fixedMessage);
  });

  it.each([
    ["no rows", vi.fn().mockResolvedValue([])],
    [
      "two rows",
      vi
        .fn()
        .mockResolvedValue([
          { value: { outcome: "not_found" } },
          { value: { outcome: "not_found" } },
        ]),
    ],
    [
      "a row with another key",
      vi.fn().mockResolvedValue([{ result: { outcome: "not_found" } }]),
    ],
  ])("fails closed on %s", async (_label, execute) => {
    await expect(
      repository(execute).acceptContextItemPart(command),
    ).rejects.toThrow(fixedMessage);
  });

  it.each([
    ["a bad connection id", { connectionId: "x" }],
    ["a bad Company id", { companyId: "x" }],
    ["a bad Role reference", { roleReference: "x" }],
    ["a bad ask id", { askId: "x" }],
    ["a bad correlation id", { correlationId: "x" }],
    ["a fractional part index", { partIndex: 1.5 }],
    ["a non-string text", { content: 5 as unknown as string }],
  ])("refuses %s before calling the database", async (_label, overrides) => {
    const execute = rows({ outcome: "not_found" });
    await expect(
      repository(execute).acceptContextItemPart({ ...command, ...overrides }),
    ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });

  it("replaces a database failure that quotes the text with the fixed error, and keeps nothing of it", async () => {
    const quoted = Object.assign(
      new Error(
        `new row for relation "context_items" violates check constraint. Failing row contains (${submittedText})`,
      ),
      {
        code: "23514",
        detail: `Failing row contains (${submittedText})`,
        cause: new Error(submittedText),
      },
    );
    const execute = vi.fn().mockRejectedValue(quoted);
    const caught = await repository(execute)
      .acceptContextItemPart(command)
      .catch((thrown: unknown) => thrown);
    expect(caught).toBeInstanceOf(Error);
    const thrown = caught as Error & { cause?: unknown };
    expect(thrown.message).toBe(fixedMessage);
    expect(thrown.cause).toBeUndefined();
    expect(Object.keys(thrown)).toStrictEqual([]);
    expect(JSON.stringify(thrown)).not.toContain("Northwind");
    expect(String(thrown.stack)).not.toContain("Northwind");
    expect(String(thrown.stack)).not.toContain("Failing row");
  });

  it("replaces a reader failure with the fixed error too", async () => {
    const caught = await repository(
      rows({
        outcome: "accepted",
        itemId: submittedText,
        outboxEventId: null,
        askStatus: "none",
      }),
    )
      .acceptContextItemPart(command)
      .catch((thrown: unknown) => thrown);
    expect((caught as Error).message).toBe(fixedMessage);
    expect(String((caught as Error).stack)).not.toContain("Northwind");
  });
});
