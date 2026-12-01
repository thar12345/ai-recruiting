import { describe, expect, it, vi } from "vitest";

import { createClientContextManualRepository } from "../src/client-context-manual-repository.ts";

const memberId = "10000000-0000-4000-8000-000000000001";
const authUserId = "10000000-0000-4000-8000-000000000002";
const companyId = "10000000-0000-4000-8000-000000000003";
const roleId = "10000000-0000-4000-8000-000000000004";
const itemId = "10000000-0000-4000-8000-000000000005";
const eventId = "10000000-0000-4000-8000-000000000006";
const keyId = "10000000-0000-4000-8000-000000000007";
const correlationId = "10000000-0000-4000-8000-000000000008";
const submittedText =
  "Hi Dana, I am reaching out about a staff engineering role at Northwind.";
const submittedTitle = "Kickoff with Dana";
const fixedMessage = "database_unavailable";
const error = () => new Error(fixedMessage);
const rows = (value: unknown) => vi.fn().mockResolvedValue([{ value }]);
const callValues = (execute: ReturnType<typeof vi.fn>) =>
  execute.mock.calls[0]!.slice(1) as unknown[];
const statementOf = (execute: ReturnType<typeof vi.fn>) =>
  (execute.mock.calls[0]![0] as readonly string[]).join("?");

const actor = { actorMemberId: memberId, actorAuthUserId: authUserId };
const addCommand = {
  companyId,
  roleId,
  kind: "meeting_transcript",
  sourceGroup: "member_upload",
  title: submittedTitle,
  content: submittedText,
  idempotencyKey: keyId,
  correlationId,
} as const;

function repository(
  execute: Parameters<typeof createClientContextManualRepository>[0],
) {
  return createClientContextManualRepository(execute, error);
}

describe("add_member_context_item", () => {
  it("sends the Member, the scope, the shape and the text as bound values, in the door's order", async () => {
    const execute = rows({ outcome: "added", itemId, outboxEventId: eventId });
    await repository(execute).addMemberContextItem(actor, addCommand);
    expect(execute).toHaveBeenCalledOnce();
    expect(callValues(execute)).toStrictEqual([
      memberId,
      authUserId,
      companyId,
      roleId,
      "meeting_transcript",
      "member_upload",
      submittedTitle,
      submittedText,
      keyId,
      correlationId,
    ]);
    const statement = statementOf(execute);
    expect(statement).toContain("private.add_member_context_item(");
    expect(statement).toContain("::jsonb");
    expect(statement).not.toContain(submittedText);
    expect(statement).not.toContain(submittedTitle);
  });

  it("sends a null Role for a Company-wide item", async () => {
    const execute = rows({ outcome: "duplicate", itemId });
    await repository(execute).addMemberContextItem(actor, {
      ...addCommand,
      roleId: null,
    });
    expect(callValues(execute)[3]).toBeNull();
  });

  it("sends identifiers lowercase whatever case they arrive in", async () => {
    const execute = rows({ outcome: "not_found" });
    await repository(execute).addMemberContextItem(
      {
        actorMemberId: memberId.toUpperCase(),
        actorAuthUserId: authUserId.toUpperCase(),
      },
      {
        ...addCommand,
        companyId: companyId.toUpperCase(),
        roleId: roleId.toUpperCase(),
        idempotencyKey: keyId.toUpperCase(),
        correlationId: correlationId.toUpperCase(),
      },
    );
    const values = callValues(execute);
    expect([
      values[0],
      values[1],
      values[2],
      values[3],
      values[8],
      values[9],
    ]).toStrictEqual([
      memberId,
      authUserId,
      companyId,
      roleId,
      keyId,
      correlationId,
    ]);
  });

  it("reads an added item and a duplicate", async () => {
    await expect(
      repository(
        rows({ outcome: "added", itemId, outboxEventId: eventId }),
      ).addMemberContextItem(actor, addCommand),
    ).resolves.toStrictEqual({
      outcome: "added",
      itemId,
      outboxEventId: eventId,
    });
    await expect(
      repository(rows({ outcome: "duplicate", itemId })).addMemberContextItem(
        actor,
        addCommand,
      ),
    ).resolves.toStrictEqual({ outcome: "duplicate", itemId });
  });

  it.each([
    "not_found",
    "company_archived",
    "role_archived",
    "empty_content",
    "invalid_text",
    "too_large",
    "idempotency_conflict",
    "invalid_request",
    "actor_forbidden",
  ])("reads the bare %s outcome", async (outcome) => {
    await expect(
      repository(rows({ outcome })).addMemberContextItem(actor, addCommand),
    ).resolves.toStrictEqual({ outcome });
  });

  it.each([
    ["an unknown outcome", { outcome: "queued" }],
    ["a removal outcome", { outcome: "connector_item" }],
    ["a bare outcome with an extra key", { outcome: "not_found", itemId }],
    ["an added item without its event", { outcome: "added", itemId }],
    [
      "an added item with an extra key",
      { outcome: "added", itemId, outboxEventId: eventId, title: "x" },
    ],
    [
      "an added item with a null event",
      { outcome: "added", itemId, outboxEventId: null },
    ],
    [
      "an added item whose id is not an id",
      { outcome: "added", itemId: "item", outboxEventId: eventId },
    ],
    ["a duplicate without its item", { outcome: "duplicate" }],
    [
      "a duplicate with an extra key",
      { outcome: "duplicate", itemId, outboxEventId: eventId },
    ],
    ["no outcome", { itemId }],
    ["a string", "added"],
    ["null", null],
  ])("refuses %s", async (_label, answer) => {
    await expect(
      repository(rows(answer)).addMemberContextItem(actor, addCommand),
    ).rejects.toThrow(fixedMessage);
  });

  it("refuses a result that is not one row of one value", async () => {
    await expect(
      repository(vi.fn().mockResolvedValue([])).addMemberContextItem(
        actor,
        addCommand,
      ),
    ).rejects.toThrow(fixedMessage);
    await expect(
      repository(
        vi.fn().mockResolvedValue([{ value: { outcome: "not_found" } }, {}]),
      ).addMemberContextItem(actor, addCommand),
    ).rejects.toThrow(fixedMessage);
  });

  it("refuses an identifier that is not one before asking the database", async () => {
    const execute = rows({ outcome: "not_found" });
    await expect(
      repository(execute).addMemberContextItem(actor, {
        ...addCommand,
        companyId: "acme",
      }),
    ).rejects.toThrow(fixedMessage);
    await expect(
      repository(execute).addMemberContextItem(actor, {
        ...addCommand,
        roleId: "platform",
      }),
    ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });

  it("replaces a failure that quotes the text with the fixed error and no cause", async () => {
    const execute = vi
      .fn()
      .mockRejectedValue(
        new Error(`Failing row contains (${submittedText}, ${submittedTitle})`),
      );
    const failure = await repository(execute)
      .addMemberContextItem(actor, addCommand)
      .catch((caught: unknown) => caught);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe(fixedMessage);
    expect((failure as Error).cause).toBeUndefined();
    expect(JSON.stringify(failure)).not.toContain("Dana");
  });
});

describe("remove_member_context_item", () => {
  const command = { itemId, correlationId };

  it("sends the Member, the item and the correlation id in the door's order", async () => {
    const execute = rows({
      outcome: "removed",
      itemId,
      outboxEventId: eventId,
    });
    await repository(execute).removeMemberContextItem(actor, command);
    expect(callValues(execute)).toStrictEqual([
      memberId,
      authUserId,
      itemId,
      correlationId,
    ]);
    expect(statementOf(execute)).toContain(
      "private.remove_member_context_item(",
    );
  });

  it("reads a removal and a repeated removal", async () => {
    await expect(
      repository(
        rows({ outcome: "removed", itemId, outboxEventId: eventId }),
      ).removeMemberContextItem(actor, command),
    ).resolves.toStrictEqual({
      outcome: "removed",
      itemId,
      outboxEventId: eventId,
    });
    await expect(
      repository(
        rows({ outcome: "already_removed", itemId }),
      ).removeMemberContextItem(actor, command),
    ).resolves.toStrictEqual({ outcome: "already_removed", itemId });
  });

  it.each([
    "connector_item",
    "not_found",
    "invalid_request",
    "actor_forbidden",
  ])("reads the bare %s outcome", async (outcome) => {
    await expect(
      repository(rows({ outcome })).removeMemberContextItem(actor, command),
    ).resolves.toStrictEqual({ outcome });
  });

  it.each([
    ["an unknown outcome", { outcome: "deleted" }],
    ["an add outcome", { outcome: "duplicate", itemId }],
    ["a removal without its event", { outcome: "removed", itemId }],
    [
      "a removal with an extra key",
      { outcome: "removed", itemId, outboxEventId: eventId, content: "x" },
    ],
    ["a repeated removal without its item", { outcome: "already_removed" }],
    [
      "a repeated removal with an event",
      { outcome: "already_removed", itemId, outboxEventId: eventId },
    ],
    ["a bare outcome with an extra key", { outcome: "not_found", itemId }],
  ])("refuses %s", async (_label, answer) => {
    await expect(
      repository(rows(answer)).removeMemberContextItem(actor, command),
    ).rejects.toThrow(fixedMessage);
  });

  it("refuses an item that is not an id and replaces a failure with the fixed error", async () => {
    const execute = rows({ outcome: "not_found" });
    await expect(
      repository(execute).removeMemberContextItem(actor, {
        ...command,
        itemId: "item",
      }),
    ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
    const failure = await repository(
      vi.fn().mockRejectedValue(new Error(submittedText)),
    )
      .removeMemberContextItem(actor, command)
      .catch((caught: unknown) => caught);
    expect((failure as Error).message).toBe(fixedMessage);
    expect((failure as Error).cause).toBeUndefined();
  });
});

describe("import_role_inputs_as_context", () => {
  const command = { limit: 25, correlationId };
  const imported = {
    outcome: "imported",
    importedCount: 3,
    duplicateCount: 1,
    refusedCount: 2,
    hasMore: true,
  };

  it("sends the limit and the correlation id in the door's order", async () => {
    const execute = rows(imported);
    await repository(execute).importRoleInputsAsContext(command);
    expect(callValues(execute)).toStrictEqual([25, correlationId]);
    expect(statementOf(execute)).toContain(
      "private.import_role_inputs_as_context(",
    );
  });

  it("reads the counts and the flag", async () => {
    await expect(
      repository(rows(imported)).importRoleInputsAsContext(command),
    ).resolves.toStrictEqual(imported);
    await expect(
      repository(
        rows({
          ...imported,
          importedCount: 0,
          duplicateCount: 0,
          refusedCount: 0,
          hasMore: false,
        }),
      ).importRoleInputsAsContext(command),
    ).resolves.toStrictEqual({
      outcome: "imported",
      importedCount: 0,
      duplicateCount: 0,
      refusedCount: 0,
      hasMore: false,
    });
  });

  it("reads the door's own refusal", async () => {
    await expect(
      repository(
        rows({ outcome: "invalid_request" }),
      ).importRoleInputsAsContext(command),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
  });

  it.each([
    ["an unknown outcome", { outcome: "swept" }],
    ["a missing count", { ...imported, refusedCount: undefined }],
    ["an extra key", { ...imported, itemId }],
    ["a negative count", { ...imported, importedCount: -1 }],
    ["a fractional count", { ...imported, importedCount: 1.5 }],
    ["a count over the limit", { ...imported, importedCount: 101 }],
    [
      "counts that add up to more than a batch",
      { ...imported, importedCount: 60, duplicateCount: 30, refusedCount: 11 },
    ],
    ["a flag that is not a boolean", { ...imported, hasMore: "yes" }],
    [
      "a refusal with an extra key",
      { outcome: "invalid_request", importedCount: 0 },
    ],
  ])("refuses %s", async (_label, answer) => {
    await expect(
      repository(rows(answer)).importRoleInputsAsContext(command),
    ).rejects.toThrow(fixedMessage);
  });

  it.each([0, 101, 1.5, Number.NaN])(
    "refuses a limit of %s before asking the database",
    async (limit) => {
      const execute = rows(imported);
      await expect(
        repository(execute).importRoleInputsAsContext({ limit, correlationId }),
      ).rejects.toThrow(fixedMessage);
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it("replaces a failure with the fixed error and no cause", async () => {
    const failure = await repository(
      vi.fn().mockRejectedValue(new Error(submittedText)),
    )
      .importRoleInputsAsContext(command)
      .catch((caught: unknown) => caught);
    expect((failure as Error).message).toBe(fixedMessage);
    expect((failure as Error).cause).toBeUndefined();
  });
});
