// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  createDatabase: vi.fn(),
  close: vi.fn(),
  load: vi.fn(),
  actor: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.actor,
}));
import { loadLinkedInSequenceData } from "./linkedin-sequence-data";
const roleId = "00000000-0000-4000-8000-000000000301";
beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ id: "member", authUserId: "auth" });
  mocks.createDatabase.mockReturnValue({
    loadLinkedInSequence: mocks.load,
    close: mocks.close,
  });
  mocks.close.mockResolvedValue(undefined);
});
describe("LinkedIn sequence loader", () => {
  it("validates route identity before opening the database", async () => {
    expect(await loadLinkedInSequenceData("invalid")).toEqual({
      status: "not_found",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
  it("keeps provider/database failure independent from email data", async () => {
    mocks.load.mockRejectedValue(new Error("read unavailable"));
    expect(await loadLinkedInSequenceData(roleId)).toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalled();
  });
  it("uses authenticated scope and serializes immutable history", async () => {
    const version = {
      id: "version",
      versionNumber: 1,
      connectionNote: "Hello",
      recruitingMessage: "We are hiring.",
      createdAt: new Date("2026-01-01T00:00:00Z"),
      authorName: null,
      origin: "cpl_edited",
      restoredFromVersionId: null,
    };
    mocks.load.mockResolvedValue({
      outcome: "loaded",
      snapshot: {
        currentVersionId: "version",
        reviewedVersionId: null,
        lockVersion: BigInt(1),
        versions: [version],
        reviewedVersion: null,
        hasMore: false,
        sender: null,
      },
    });
    const result = await loadLinkedInSequenceData(roleId);
    expect(mocks.load).toHaveBeenCalledWith(
      { actorMemberId: "member", actorAuthUserId: "auth" },
      { roleId },
    );
    expect(result).toMatchObject({
      status: "ready",
      view: {
        lockVersion: "1",
        versions: [{ createdAt: "2026-01-01T00:00:00.000Z" }],
      },
    });
  });
  it("keeps auth redirects outside its unavailable handling", async () => {
    const redirect = new Error("redirect");
    mocks.actor.mockRejectedValue(redirect);
    await expect(loadLinkedInSequenceData(roleId)).rejects.toThrow(redirect);
  });
});
