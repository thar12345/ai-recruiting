import { describe, expect, it, vi } from "vitest";

import {
  addMemberContextItem,
  importRoleInputsAsContext,
  removeMemberContextItem,
  roleInputImportLimitMaximum,
  type AddMemberContextItemCommand,
  type ClientContextManualPort,
} from "../src/client-context-manual.ts";

const actor = {
  actorMemberId: "11111111-1111-4111-8111-111111111111",
  actorAuthUserId: "22222222-2222-4222-8222-222222222222",
};
const companyId = "33333333-3333-4333-8333-333333333333";
const roleId = "44444444-4444-4444-8444-444444444444";
const itemId = "55555555-5555-4555-8555-555555555555";
const eventId = "66666666-6666-4666-8666-666666666666";
const idempotencyKey = "77777777-7777-4777-8777-777777777777";
const correlationId = "88888888-8888-4888-8888-888888888888";
const pastedText = "Synthetic kickoff notes: the team wants a platform lead.";
const encoder = new TextEncoder();

function port() {
  return {
    addMemberContextItem:
      vi.fn<ClientContextManualPort["addMemberContextItem"]>(),
    removeMemberContextItem:
      vi.fn<ClientContextManualPort["removeMemberContextItem"]>(),
    importRoleInputsAsContext:
      vi.fn<ClientContextManualPort["importRoleInputsAsContext"]>(),
  };
}

function pasteCommand(
  overrides: Partial<AddMemberContextItemCommand> = {},
): AddMemberContextItemCommand {
  return {
    actor,
    companyId,
    roleId,
    source: { kind: "paste", text: pastedText },
    itemKind: "note",
    title: "  Kickoff   notes ",
    idempotencyKey,
    correlationId,
    ...overrides,
  };
}

function uploadCommand(
  overrides: Partial<{
    filename: string;
    mediaType: string;
    bytes: Uint8Array;
  }> = {},
  command: Partial<AddMemberContextItemCommand> = {},
): AddMemberContextItemCommand {
  return pasteCommand({
    itemKind: "meeting_transcript",
    source: {
      kind: "upload",
      bytes: encoder.encode("Host: Welcome.\nClient: Thanks."),
      filename: "kickoff.md",
      mediaType: "text/markdown",
      ...overrides,
    },
    ...command,
  });
}

describe("adding a Member context item", () => {
  it("passes pasted text to the port exactly, with the paste group and a normalized title", async () => {
    const manual = port();
    manual.addMemberContextItem.mockResolvedValue({
      outcome: "added",
      itemId,
      outboxEventId: eventId,
    });
    expect(await addMemberContextItem(manual, pasteCommand())).toStrictEqual({
      outcome: "added",
      itemId,
      outboxEventId: eventId,
    });
    expect(manual.addMemberContextItem).toHaveBeenCalledOnce();
    expect(manual.addMemberContextItem).toHaveBeenCalledWith(actor, {
      companyId,
      roleId,
      kind: "note",
      sourceGroup: "member_paste",
      title: "Kickoff notes",
      content: pastedText,
      idempotencyKey,
      correlationId,
    });
  });

  it("maps an upload to the upload group and passes its decoded text", async () => {
    const manual = port();
    manual.addMemberContextItem.mockResolvedValue({
      outcome: "duplicate",
      itemId,
    });
    expect(
      await addMemberContextItem(manual, uploadCommand({}, { roleId: null })),
    ).toStrictEqual({ outcome: "duplicate", itemId });
    expect(manual.addMemberContextItem).toHaveBeenCalledWith(actor, {
      companyId,
      roleId: null,
      kind: "meeting_transcript",
      sourceGroup: "member_upload",
      title: "Kickoff notes",
      content: "Host: Welcome.\nClient: Thanks.",
      idempotencyKey,
      correlationId,
    });
  });

  it("accepts a WebVTT upload with its header and a .txt upload", async () => {
    const manual = port();
    manual.addMemberContextItem.mockResolvedValue({
      outcome: "duplicate",
      itemId,
    });
    await addMemberContextItem(
      manual,
      uploadCommand({
        filename: "call.vtt",
        mediaType: "text/vtt",
        bytes: encoder.encode("WEBVTT\n\n00:00.000 --> 00:01.000\nHello."),
      }),
    );
    await addMemberContextItem(
      manual,
      uploadCommand({ filename: "call.txt", mediaType: "text/plain" }),
    );
    expect(manual.addMemberContextItem).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["an unknown actor", { actor: { ...actor, actorMemberId: "nope" } }],
    ["no auth user", { actor: { ...actor, actorAuthUserId: "" } }],
    ["a Company that is not an id", { companyId: "acme" }],
    ["a missing Company", { companyId: undefined }],
    ["a Role that is not an id", { roleId: "platform" }],
    ["an undefined Role", { roleId: undefined }],
    ["an idempotency key that is not an id", { idempotencyKey: "call-1" }],
    ["a correlation id that is not an id", { correlationId: "corr" }],
    ["a connector-only kind", { itemKind: "chat_thread" }],
    ["an unknown kind", { itemKind: "memo" }],
    ["a blank title", { title: "   " }],
    ["a title over 300 characters", { title: "t".repeat(301) }],
  ] satisfies [string, Partial<AddMemberContextItemCommand>][])(
    "refuses %s without calling the port",
    async (_label, overrides) => {
      const manual = port();
      expect(
        await addMemberContextItem(manual, pasteCommand(overrides)),
      ).toStrictEqual({ outcome: "invalid_request" });
      expect(manual.addMemberContextItem).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["empty text", "", "empty_content"],
    ["whitespace only", " \n\t ", "empty_content"],
    ["a byte-order mark only", "﻿", "empty_content"],
    ["a control character", "bell \u0007 here", "invalid_text"],
    ["a lone surrogate", "broken \uD800 text", "invalid_text"],
    ["900001 bytes", "a".repeat(900_001), "too_large"],
  ])("refuses %s without calling the port", async (_label, text, outcome) => {
    const manual = port();
    const result = await addMemberContextItem(
      manual,
      pasteCommand({ source: { kind: "paste", text } }),
    );
    expect(result).toStrictEqual({ outcome });
    expect(manual.addMemberContextItem).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain("here");
  });

  it("refuses text that is not a string", async () => {
    const manual = port();
    expect(
      await addMemberContextItem(
        manual,
        pasteCommand({ source: { kind: "paste", text: 42 } }),
      ),
    ).toStrictEqual({ outcome: "invalid_request" });
    expect(manual.addMemberContextItem).not.toHaveBeenCalled();
  });

  it.each([
    ["a pdf", { filename: "plan.pdf", mediaType: "application/pdf" }],
    ["a markdown file declared as pdf", { mediaType: "application/pdf" }],
    ["a path in the name", { filename: "../plan.md" }],
    ["invalid UTF-8", { bytes: Uint8Array.from([0x48, 0xff, 0xfe]) }],
    [
      "a .vtt without a header",
      {
        filename: "call.vtt",
        mediaType: "text/vtt",
        bytes: encoder.encode("Host: Welcome."),
      },
    ],
  ])(
    "answers %s as an unsupported file without calling the port",
    async (_label, overrides) => {
      const manual = port();
      expect(
        await addMemberContextItem(manual, uploadCommand(overrides)),
      ).toStrictEqual({ outcome: "unsupported_file" });
      expect(manual.addMemberContextItem).not.toHaveBeenCalled();
    },
  );

  it("refuses an oversized, empty or control-character upload without calling the port", async () => {
    const manual = port();
    expect(
      await addMemberContextItem(
        manual,
        uploadCommand({ bytes: new Uint8Array(900_001).fill(0x61) }),
      ),
    ).toStrictEqual({ outcome: "too_large" });
    expect(
      await addMemberContextItem(
        manual,
        uploadCommand({ bytes: encoder.encode("  \n") }),
      ),
    ).toStrictEqual({ outcome: "empty_content" });
    expect(
      await addMemberContextItem(
        manual,
        uploadCommand({ bytes: encoder.encode("Host: \u0007") }),
      ),
    ).toStrictEqual({ outcome: "invalid_text" });
    expect(manual.addMemberContextItem).not.toHaveBeenCalled();
  });

  it.each([
    ["no source", undefined],
    ["a null source", null],
    ["a source that is not an object", "paste"],
    [
      "a source of an unknown kind",
      { kind: "link", url: "https://example.test" },
    ],
    ["a source without a kind", { text: pastedText }],
  ])("refuses %s without throwing or calling the port", async (_l, source) => {
    const manual = port();
    expect(
      await addMemberContextItem(
        manual,
        pasteCommand({ source: source as never }),
      ),
    ).toStrictEqual({ outcome: "invalid_request" });
    expect(manual.addMemberContextItem).not.toHaveBeenCalled();
  });

  it.each([
    ["a missing actor", { actor: undefined }],
    ["a null actor", { actor: null }],
  ])("refuses %s without throwing", async (_l, overrides) => {
    const manual = port();
    expect(
      await addMemberContextItem(
        manual,
        pasteCommand(
          overrides as unknown as Partial<AddMemberContextItemCommand>,
        ),
      ),
    ).toStrictEqual({ outcome: "invalid_request" });
    expect(manual.addMemberContextItem).not.toHaveBeenCalled();
  });

  it.each([
    ["missing bytes", { bytes: undefined }],
    ["bytes that are not a byte array", { bytes: "Host: Welcome." }],
    ["a missing file name", { filename: undefined }],
    ["a file name that is not a string", { filename: 7 }],
    ["a missing media type", { mediaType: undefined }],
    ["a media type that is not a string", { mediaType: {} }],
  ])(
    "answers an upload with %s as an unsupported file without throwing",
    async (_l, overrides) => {
      const manual = port();
      expect(
        await addMemberContextItem(manual, uploadCommand(overrides as never)),
      ).toStrictEqual({ outcome: "unsupported_file" });
      expect(manual.addMemberContextItem).not.toHaveBeenCalled();
    },
  );

  it("refuses a paste whose text field is missing", async () => {
    const manual = port();
    expect(
      await addMemberContextItem(
        manual,
        pasteCommand({ source: { kind: "paste" } as never }),
      ),
    ).toStrictEqual({ outcome: "invalid_request" });
    expect(manual.addMemberContextItem).not.toHaveBeenCalled();
  });

  it("passes every door answer through unchanged", async () => {
    for (const result of [
      { outcome: "not_found" },
      { outcome: "company_archived" },
      { outcome: "role_archived" },
      { outcome: "empty_content" },
      { outcome: "invalid_text" },
      { outcome: "too_large" },
      { outcome: "idempotency_conflict" },
      { outcome: "invalid_request" },
      { outcome: "actor_forbidden" },
    ] as const) {
      const manual = port();
      manual.addMemberContextItem.mockResolvedValue(result);
      expect(await addMemberContextItem(manual, pasteCommand())).toStrictEqual(
        result,
      );
    }
  });

  it("does not catch a port failure", async () => {
    const manual = port();
    manual.addMemberContextItem.mockRejectedValue(new Error("unavailable"));
    await expect(addMemberContextItem(manual, pasteCommand())).rejects.toThrow(
      "unavailable",
    );
  });
});

describe("removing a Member context item", () => {
  it("passes the ids to the port and returns its answer", async () => {
    const manual = port();
    manual.removeMemberContextItem.mockResolvedValue({
      outcome: "removed",
      itemId,
      outboxEventId: eventId,
    });
    expect(
      await removeMemberContextItem(manual, { actor, itemId, correlationId }),
    ).toStrictEqual({ outcome: "removed", itemId, outboxEventId: eventId });
    expect(manual.removeMemberContextItem).toHaveBeenCalledWith(actor, {
      itemId,
      correlationId,
    });
  });

  it.each([
    ["an unknown actor", { actor: { ...actor, actorMemberId: "x" } }],
    ["an item that is not an id", { itemId: "item" }],
    ["a missing item", { itemId: undefined }],
    ["a correlation id that is not an id", { correlationId: "corr" }],
  ])("refuses %s without calling the port", async (_label, overrides) => {
    const manual = port();
    expect(
      await removeMemberContextItem(manual, {
        actor,
        itemId,
        correlationId,
        ...overrides,
      }),
    ).toStrictEqual({ outcome: "invalid_request" });
    expect(manual.removeMemberContextItem).not.toHaveBeenCalled();
  });

  it("passes every door answer through unchanged", async () => {
    for (const result of [
      { outcome: "already_removed", itemId },
      { outcome: "connector_item" },
      { outcome: "not_found" },
      { outcome: "invalid_request" },
      { outcome: "actor_forbidden" },
    ] as const) {
      const manual = port();
      manual.removeMemberContextItem.mockResolvedValue(result);
      expect(
        await removeMemberContextItem(manual, { actor, itemId, correlationId }),
      ).toStrictEqual(result);
    }
  });
});

describe("importing Role inputs as context", () => {
  it("passes a limit from 1 to 100 and the correlation id", async () => {
    const result = {
      outcome: "imported",
      importedCount: 3,
      duplicateCount: 1,
      refusedCount: 0,
      hasMore: true,
    } as const;
    for (const limit of [1, 25, roleInputImportLimitMaximum]) {
      const manual = port();
      manual.importRoleInputsAsContext.mockResolvedValue(result);
      expect(
        await importRoleInputsAsContext(manual, { limit, correlationId }),
      ).toStrictEqual(result);
      expect(manual.importRoleInputsAsContext).toHaveBeenCalledWith({
        limit,
        correlationId,
      });
    }
    expect(roleInputImportLimitMaximum).toBe(100);
  });

  it.each([
    ["zero", 0],
    ["101", 101],
    ["a negative number", -1],
    ["a fraction", 1.5],
    ["not a number", "25"],
    ["missing", undefined],
    ["not finite", Number.POSITIVE_INFINITY],
  ])(
    "refuses a limit that is %s without calling the port",
    async (_l, limit) => {
      const manual = port();
      expect(
        await importRoleInputsAsContext(manual, { limit, correlationId }),
      ).toStrictEqual({ outcome: "invalid_request" });
      expect(manual.importRoleInputsAsContext).not.toHaveBeenCalled();
    },
  );

  it("refuses a correlation id that is not an id", async () => {
    const manual = port();
    expect(
      await importRoleInputsAsContext(manual, {
        limit: 10,
        correlationId: "corr",
      }),
    ).toStrictEqual({ outcome: "invalid_request" });
    expect(manual.importRoleInputsAsContext).not.toHaveBeenCalled();
  });

  it("returns the door's own refusal", async () => {
    const manual = port();
    manual.importRoleInputsAsContext.mockResolvedValue({
      outcome: "invalid_request",
    });
    expect(
      await importRoleInputsAsContext(manual, { limit: 10, correlationId }),
    ).toStrictEqual({ outcome: "invalid_request" });
  });
});
