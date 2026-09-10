// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  requireActiveMember: vi.fn(),
  createDatabase: vi.fn(),
  close: vi.fn(),
  loadRoleIdentity: vi.fn(),
  loadExportHistory: vi.fn(),
  loadCommittedExport: vi.fn(),
  downloadExportObject: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/server/heyreach-export-storage", () => ({
  createHeyReachExportStorage: () => ({
    downloadExportObject: mocks.downloadExportObject,
  }),
}));
import { GET } from "./route";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { id: id(1), authUserId: id(2) };
const roleId = id(3),
  exportId = id(4);
const body =
  "\ufeffFirst Name,Last Name,LinkedIn URL\r\nSynthetic,Candidate,https://www.linkedin.com/in/example\r\n";
function get(params = { roleId, exportId }) {
  return GET(new Request("http://localhost/ignored?path=untrusted.csv"), {
    params: Promise.resolve(params),
  });
}
describe("guarded committed original export attachment", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.createDatabase.mockReturnValue(mocks);
    mocks.close.mockResolvedValue(undefined);
    mocks.loadRoleIdentity.mockResolvedValue({
      outcome: "loaded",
      identity: { roleId, title: "Sénior Engineer / Growth" },
    });
    mocks.loadExportHistory.mockResolvedValue({
      kind: "available",
      value: [{ exportId, createdAt: new Date("2026-09-07T23:59:59Z") }],
    });
    mocks.downloadExportObject.mockResolvedValue({
      outcome: "downloaded",
      body: new Blob([body]),
      headers: {
        "Content-Type": "text/csv",
        "Cache-Control": "private, no-store",
        "Content-Length": String(new TextEncoder().encode(body).length),
      },
    });
  });
  it("returns original bytes as a private attachment from the protected export, ignoring arbitrary query paths", async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      new TextEncoder().encode(body),
    );
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="heyreach-senior-engineer-growth-2026-09-07.csv"',
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-type")).toBe("text/csv");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(mocks.downloadExportObject).toHaveBeenCalledWith(
      {
        actor: { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
        roleId,
        exportId,
      },
      mocks.loadCommittedExport,
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it("keeps archived committed history downloadable", async () => {
    mocks.loadRoleIdentity.mockResolvedValue({
      outcome: "loaded",
      identity: { roleId, title: "Archived", status: "archived" },
    });
    expect((await get()).status).toBe(200);
  });
  it("re-downloads the exact immutable artifact without creating new state", async () => {
    expect((await get()).status).toBe(200);
    expect((await get()).status).toBe(200);
    expect(mocks.downloadExportObject).toHaveBeenCalledTimes(2);
    expect(mocks.downloadExportObject).toHaveBeenNthCalledWith(
      2,
      {
        actor: { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
        roleId,
        exportId,
      },
      mocks.loadCommittedExport,
    );
  });
  it("guard rejection precedes params, database and Storage", async () => {
    mocks.requireActiveMember.mockRejectedValue(
      new Error("synthetic auth redirect"),
    );
    await expect(get({ roleId: "bad", exportId: "bad" })).rejects.toThrow(
      "synthetic auth redirect",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.downloadExportObject).not.toHaveBeenCalled();
  });
  it.each(["role", "export"])(
    "rejects malformed %s UUID before database",
    async (kind) => {
      expect(
        (
          await get({
            roleId: kind === "role" ? "bad" : roleId,
            exportId: kind === "export" ? "bad" : exportId,
          })
        ).status,
      ).toBe(404);
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );
  it.each(["not_found", "actor_forbidden", "mismatched"])(
    "refuses protected Role %s without reading Storage",
    async (kind) => {
      mocks.loadRoleIdentity.mockResolvedValue(
        kind === "mismatched"
          ? { outcome: "loaded", identity: { roleId: id(90), title: "Other" } }
          : { outcome: kind },
      );
      expect((await get()).status).toBe(kind === "actor_forbidden" ? 403 : 404);
      expect(mocks.downloadExportObject).not.toHaveBeenCalled();
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );
  it.each(["missing", "unavailable"])(
    "refuses %s export history without guessing a filename or object",
    async (kind) => {
      mocks.loadExportHistory.mockResolvedValue(
        kind === "missing"
          ? { kind: "available", value: [] }
          : { kind: "unavailable" },
      );
      expect((await get()).status).toBe(kind === "missing" ? 404 : 503);
      expect(mocks.downloadExportObject).not.toHaveBeenCalled();
    },
  );
  it.each([
    "not_found",
    "actor_forbidden",
    "unavailable",
    "corrupt",
    "invalid_request",
  ])(
    "maps Storage %s to content-free noncacheable refusal",
    async (outcome) => {
      mocks.downloadExportObject.mockResolvedValue({ outcome });
      const response = await get();
      expect(response.status).toBe(
        outcome === "not_found"
          ? 404
          : outcome === "actor_forbidden"
            ? 403
            : 503,
      );
      expect(await response.text()).toBe("");
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );
  it("does not leak thrown internal errors", async () => {
    mocks.downloadExportObject.mockRejectedValue(
      new Error("private object path"),
    );
    const response = await get();
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("");
  });
  it("cannot inject filename headers through a stored Role title", async () => {
    mocks.loadRoleIdentity.mockResolvedValue({
      outcome: "loaded",
      identity: { roleId, title: '\r\nX-Injected: true;"/\\' },
    });
    const response = await get();
    expect(response.headers.get("x-injected")).toBeNull();
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="heyreach-x-injected-true-2026-09-07.csv"',
    );
  });
});
