// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadCandidateCompensations: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { GET } from "./route";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { id: id(1), authUserId: id(2) };
const roleId = id(3);
const resultId = id(4);
const query = `?result=${resultId}&source=regular`;
const pending = { status: "pending", estimate: null, estimatedAt: null };
const get = (search = query, role = roleId) =>
  GET(new Request(`http://localhost/compensation${search}`), {
    params: Promise.resolve({ roleId: role }),
  });

describe("candidate compensation refresh route", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadCandidateCompensations: mocks.loadCandidateCompensations,
    });
    mocks.loadCandidateCompensations.mockResolvedValue({
      outcome: "loaded",
      rows: [{ resultId, ...pending }],
    });
  });

  it.each(["regular", "autonomous"])(
    "reads only the scoped saved %s estimate",
    async (source) => {
      const response = await get(`?result=${resultId}&source=${source}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      await expect(response.json()).resolves.toEqual(pending);
      expect(mocks.loadCandidateCompensations).toHaveBeenCalledExactlyOnceWith({
        actorMemberId: actor.id,
        actorAuthUserId: actor.authUserId,
        roleId,
        resultIds: [resultId],
        source,
      });
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it("authenticates before parsing or opening a database", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("auth redirect"));
    await expect(get("?result=bad", "bad")).rejects.toThrow("auth redirect");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    "",
    "?result=bad&source=regular",
    `?result=${resultId}&source=other`,
    `${query}&source=autonomous`,
    `${query}&extra=1`,
  ])("rejects invalid query %s without opening a database", async (search) => {
    expect((await get(search)).status).toBe(400);
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("rejects a malformed role before opening a database", async () => {
    expect((await get(query, "bad")).status).toBe(404);
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    { outcome: "actor_forbidden", status: 403 },
    { outcome: "not_found", status: 404 },
    { outcome: "invalid_request", status: 503 },
  ])("fails closed for $outcome", async ({ outcome, status }) => {
    mocks.loadCandidateCompensations.mockResolvedValue({ outcome });
    const response = await get();
    expect(response.status).toBe(status);
    expect(await response.text()).toBe("");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("returns no estimate when suppression, redaction or role scope omits the result", async () => {
    mocks.loadCandidateCompensations.mockResolvedValue({
      outcome: "loaded",
      rows: [],
    });
    const response = await get();
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
  });

  it("does not return another result from an invalid adapter response", async () => {
    mocks.loadCandidateCompensations.mockResolvedValue({
      outcome: "loaded",
      rows: [{ resultId: id(5), ...pending }],
    });
    expect((await get()).status).toBe(404);
  });

  it("validates saved estimate output", async () => {
    mocks.loadCandidateCompensations.mockResolvedValue({
      outcome: "loaded",
      rows: [{ resultId, ...pending, status: "other" }],
    });
    expect((await get()).status).toBe(503);
  });

  it("closes the database after a failure without exposing diagnostics", async () => {
    mocks.loadCandidateCompensations.mockRejectedValue(
      new Error("private database details"),
    );
    const response = await get();
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("");
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
