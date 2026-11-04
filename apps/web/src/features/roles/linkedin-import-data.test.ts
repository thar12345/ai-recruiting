// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadLinkedInImportsByThread: vi.fn(),
  loadLinkedInImportStatus: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadLinkedInImportsByThread: mocks.loadLinkedInImportsByThread,
  loadLinkedInImportStatus: mocks.loadLinkedInImportStatus,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import {
  loadLinkedInImportsData,
  loadLinkedInImportStatusData,
} from "./linkedin-import-data";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const roleId = "00000000-0000-4000-8000-000000000201";
const threadId = "00000000-0000-4000-8000-000000000401";
const active = {
  importId: "00000000-0000-4000-8000-000000000301",
  rowCount: 4,
  runId: "00000000-0000-4000-8000-000000000302",
  runStatus: "running",
  settledRowCount: 1,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireActiveMember.mockResolvedValue(actor);
  mocks.createDatabase.mockReturnValue({ close: mocks.close });
  mocks.close.mockResolvedValue(undefined);
});

describe.each([
  [
    "loadLinkedInImportsData",
    (role: string) => loadLinkedInImportsData(role, threadId),
    () => mocks.loadLinkedInImportsByThread,
    { strategyId: threadId },
  ],
  [
    "loadLinkedInImportStatusData",
    loadLinkedInImportStatusData,
    () => mocks.loadLinkedInImportStatus,
    {},
  ],
] as const)("%s", (_name, load, port, extra) => {
  it("reads as the Member through the web runtime and closes the database", async () => {
    port().mockResolvedValue({ active: null, imports: [], ok: true });

    await load(roleId);

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(port()).toHaveBeenCalledWith(expect.anything(), {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
      ...extra,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reads a Role that is not found as not_found", async () => {
    port().mockResolvedValue({ error: { code: "not_found" }, ok: false });
    await expect(load(roleId)).resolves.toEqual({ status: "not_found" });
  });

  it.each(["forbidden", "invalid_request"])(
    "reads a %s refusal as unavailable, never as an empty answer",
    async (code) => {
      port().mockResolvedValue({ error: { code }, ok: false });
      await expect(load(roleId)).resolves.toEqual({ status: "unavailable" });
    },
  );

  it("reads a failed read as unavailable and still closes the database", async () => {
    port().mockRejectedValue(new Error("connection reset"));

    await expect(load(roleId)).resolves.toEqual({ status: "unavailable" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reads an unopenable database as unavailable", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("missing url");
    });

    await expect(load(roleId)).resolves.toEqual({ status: "unavailable" });
  });

  it("does not fail the answer when closing the database fails", async () => {
    port().mockResolvedValue({ active: null, imports: [], ok: true });
    mocks.close.mockRejectedValue(new Error("close failed"));

    await expect(load(roleId)).resolves.toMatchObject({ status: "ready" });
  });

  it("lets the member guard's redirect propagate", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("NEXT_REDIRECT"));

    await expect(load(roleId)).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});

describe("what each read returns", () => {
  it("returns the imports as read", async () => {
    mocks.loadLinkedInImportsByThread.mockResolvedValue({
      imports: [],
      ok: true,
    });
    await expect(loadLinkedInImportsData(roleId, threadId)).resolves.toEqual({
      imports: [],
      status: "ready",
    });
  });

  it("reads no imports, and opens no database, for a Role with no chat yet", async () => {
    await expect(loadLinkedInImportsData(roleId, null)).resolves.toEqual({
      imports: [],
      status: "ready",
    });
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("returns the one import in flight, or none", async () => {
    mocks.loadLinkedInImportStatus.mockResolvedValueOnce({ active, ok: true });
    await expect(loadLinkedInImportStatusData(roleId)).resolves.toEqual({
      active,
      status: "ready",
    });
    mocks.loadLinkedInImportStatus.mockResolvedValueOnce({
      active: null,
      ok: true,
    });
    await expect(loadLinkedInImportStatusData(roleId)).resolves.toEqual({
      active: null,
      status: "ready",
    });
  });
});
