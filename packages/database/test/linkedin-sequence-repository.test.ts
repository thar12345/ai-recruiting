import { describe, expect, it, vi } from "vitest";
import { createLinkedInSequenceRepository } from "../src/linkedin-sequence-repository.ts";
const actor = {
  actorMemberId: "00000000-0000-4000-8000-000000000001",
  actorAuthUserId: "00000000-0000-4000-8000-000000000002",
};
const roleId = "00000000-0000-4000-8000-000000000003";
const command = {
  roleId,
  expectedLockVersion: null,
  expectedCurrentVersionId: null,
  connectionNote: "Hello {first_name}",
  recruitingMessage: "Hello",
  restoredFromVersionId: null,
  idempotencyKey: "save-copy",
  correlationId: "00000000-0000-4000-8000-000000000004",
};
const snapshot = {
  campaignId: null,
  currentVersionId: null,
  reviewedVersionId: null,
  lockVersion: null,
  currentVersion: null,
  reviewedVersion: null,
  versions: [],
  hasMore: false,
  sender: null,
};
function repo(value: unknown) {
  const execute = vi.fn(async () => value);
  return {
    execute,
    port: createLinkedInSequenceRepository(
      execute,
      () => new Error("sanitized"),
    ),
  };
}
describe("LinkedIn sequence repository", () => {
  it("loads an empty authoring surface without inventing sender identity", async () => {
    const { port } = repo([{ result: { outcome: "loaded", snapshot } }]);
    await expect(port.loadLinkedInSequence(actor, { roleId })).resolves.toEqual(
      { outcome: "loaded", snapshot },
    );
  });
  it("refuses unexpected provider/database fields", async () => {
    const { port } = repo([
      { result: { outcome: "loaded", snapshot: { ...snapshot, extra: true } } },
    ]);
    await expect(port.loadLinkedInSequence(actor, { roleId })).rejects.toThrow(
      "sanitized",
    );
  });
  it("refuses malformed snapshot IDs", async () => {
    const { port } = repo([
      {
        result: {
          outcome: "loaded",
          snapshot: { ...snapshot, campaignId: "wrong" },
        },
      },
    ]);
    await expect(port.loadLinkedInSequence(actor, { roleId })).rejects.toThrow(
      "sanitized",
    );
  });
  it("refuses unrecognized mutation outcomes", async () => {
    const { port } = repo([{ result: { outcome: "delivered" } }]);
    await expect(port.saveLinkedInSequence(actor, command)).rejects.toThrow(
      "sanitized",
    );
  });
  it("maps CAS refusal without treating it as a save", async () => {
    const { port } = repo([{ result: { outcome: "conflict" } }]);
    await expect(port.saveLinkedInSequence(actor, command)).resolves.toEqual({
      outcome: "conflict",
    });
  });
  it("validates tokens before invoking the database", async () => {
    const { port, execute } = repo([]);
    await expect(
      port.saveLinkedInSequence(actor, {
        ...command,
        connectionNote: "Hi {sender_name}",
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });
  it("validates exact saved receipt types", async () => {
    const { port } = repo([
      {
        result: {
          outcome: "saved",
          campaignId: roleId,
          versionId: roleId,
          versionNumber: 1,
          lockVersion: "1",
        },
      },
    ]);
    await expect(port.saveLinkedInSequence(actor, command)).resolves.toEqual({
      outcome: "saved",
      campaignId: roleId,
      versionId: roleId,
      versionNumber: 1,
      lockVersion: BigInt(1),
    });
  });
  it("sanitizes database errors", async () => {
    const execute = vi.fn(async () => {
      throw new Error("private details");
    });
    const port = createLinkedInSequenceRepository(
      execute,
      () => new Error("sanitized"),
    );
    await expect(port.loadLinkedInSequence(actor, { roleId })).rejects.toThrow(
      "sanitized",
    );
  });
  it("rejects inconsistent version pointers", async () => {
    const { port } = repo([
      {
        result: {
          outcome: "loaded",
          snapshot: { ...snapshot, currentVersionId: roleId },
        },
      },
    ]);
    await expect(port.loadLinkedInSequence(actor, { roleId })).rejects.toThrow(
      "sanitized",
    );
  });
  it("rejects history truncation claims without overflow evidence", async () => {
    const { port } = repo([
      {
        result: { outcome: "loaded", snapshot: { ...snapshot, hasMore: true } },
      },
    ]);
    await expect(port.loadLinkedInSequence(actor, { roleId })).rejects.toThrow(
      "sanitized",
    );
  });
});
