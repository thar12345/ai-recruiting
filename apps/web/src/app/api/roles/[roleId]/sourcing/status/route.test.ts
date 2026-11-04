// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadLinkedInImportStatus: vi.fn(),
  loadSourcingStatus: vi.fn(),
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

import { sourcingStatusResponseSchema } from "@/features/roles/sourcing-status-contract";

import { GET, runtime } from "./route";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { authUserId: id(2), id: id(1) };
const roleId = id(3);
const threadId = id(4);
const runId = id(5);
const updatedAt = new Date("2026-10-14T12:00:00.000Z");
const completedAt = new Date("2026-10-14T11:00:00.000Z");

const loaded = {
  outcome: "loaded",
  status: {
    activeRun: { id: id(6), source: "exa_search", status: "running" },
    otherThreadTurnActive: true,
    run: {
      completedAt,
      evaluationJobId: id(7),
      id: runId,
      pendingJudgementCount: 2,
      persistedRescoreBatches: 1,
      scoring: {
        eligibleCount: 10,
        hiddenCount: 2,
        matchCount: 5,
        nearMissCount: 3,
        scoredCount: 7,
      },
      status: "evaluating",
    },
    threadRun: {
      costCapMicroUsd: 2_500_000,
      costMicroUsd: 97_000,
      id: id(6),
      matchCount: 7,
      nearMissCount: 3,
      notRecheckedCount: null,
      pendingJudgementCount: 0,
      persistedPages: 2,
      poolTotalCount: 900,
      recheckedCount: null,
      scannedCount: 40,
      source: "exa_search",
      status: "running",
    },
    viewedThreadCurrentVersionId: id(8),
    viewedTurn: {
      id: id(9),
      progressDetail: null,
      progressLabel: "queued",
      status: "pending",
      updatedAt,
    },
  },
} as const;

function get(search = "", params: { roleId: string } = { roleId }) {
  return GET(new Request(`http://localhost/status${search}`), {
    params: Promise.resolve(params),
  });
}

describe("sourcing status route", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadLinkedInImportStatus: mocks.loadLinkedInImportStatus,
      loadSourcingStatus: mocks.loadSourcingStatus,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.loadSourcingStatus.mockResolvedValue(loaded);
    mocks.loadLinkedInImportStatus.mockResolvedValue({
      active: null,
      outcome: "loaded",
    });
  });

  it("runs on the Node.js runtime", () => {
    expect(runtime).toBe("nodejs");
  });

  it("answers the status as private JSON for the Member and Role it names", async () => {
    const response = await get(`?thread=${threadId}&run=${runId}`);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-type")).toContain("application/json");
    const body: unknown = await response.json();
    expect(sourcingStatusResponseSchema.parse(body)).toEqual({
      activeImport: null,
      activeRun: { id: id(6), source: "exa_search", status: "running" },
      otherThreadTurnActive: true,
      run: {
        completedAt: completedAt.toISOString(),
        evaluationJobId: id(7),
        id: runId,
        pendingJudgementCount: 2,
        persistedRescoreBatches: 1,
        scoring: {
          eligibleCount: 10,
          hiddenCount: 2,
          matchCount: 5,
          nearMissCount: 3,
          scoredCount: 7,
        },
        status: "evaluating",
      },
      threadRun: {
        id: id(6),
        matchCount: 7,
        nearMissCount: 3,
        notRecheckedCount: null,
        pendingJudgementCount: 0,
        persistedPages: 2,
        poolTotalCount: 900,
        recheckedCount: null,
        scannedCount: 40,
        status: "running",
      },
      viewedThreadCurrentVersionId: id(8),
      viewedThreadRun: {
        cardCount: 10,
        costCapMicroUsd: 2_500_000,
        costMicroUsd: 97_000,
        id: id(6),
        source: "exa_search",
        status: "running",
      },
      viewedTurn: {
        id: id(9),
        progressDetail: null,
        progressLabel: "queued",
        status: "pending",
        updatedAt: updatedAt.toISOString(),
      },
    });
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(mocks.loadSourcingStatus).toHaveBeenCalledWith(
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      { roleId, runId, strategyId: threadId },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("asks about no thread and no run when none is named", async () => {
    mocks.loadSourcingStatus.mockResolvedValue({
      outcome: "loaded",
      status: {
        activeRun: null,
        otherThreadTurnActive: false,
        run: null,
        threadRun: null,
        viewedThreadCurrentVersionId: null,
        viewedTurn: null,
      },
    });

    const response = await get();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      activeImport: null,
      activeRun: null,
      otherThreadTurnActive: false,
      run: null,
      threadRun: null,
      viewedThreadCurrentVersionId: null,
      viewedThreadRun: null,
      viewedTurn: null,
    });
    expect(mocks.loadSourcingStatus).toHaveBeenCalledWith(
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      { roleId, runId: null, strategyId: null },
    );
  });

  it.each([
    ["an unbanded matches count", { matchCount: null }],
    ["an unbanded near-miss count", { nearMissCount: null }],
  ])("reads the number of cards as unknown for %s", async (_name, override) => {
    mocks.loadSourcingStatus.mockResolvedValue({
      ...loaded,
      status: {
        ...loaded.status,
        threadRun: { ...loaded.status.threadRun, ...override },
      },
    });

    const response = await get(`?thread=${threadId}`);

    const body = sourcingStatusResponseSchema.parse(await response.json());
    expect(body.viewedThreadRun?.cardCount).toBeNull();
  });

  it("lets the guard's rejection stop everything before params, query and database", async () => {
    mocks.requireActiveMember.mockRejectedValue(
      new Error("synthetic auth redirect"),
    );

    await expect(get("?thread=bad", { roleId: "bad" })).rejects.toThrow(
      "synthetic auth redirect",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.loadSourcingStatus).not.toHaveBeenCalled();
  });

  it("answers 404 for a Role that is not a UUID, without opening the database", async () => {
    const response = await get("", { roleId: "nope" });

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["a thread that is not a UUID", "?thread=nope"],
    ["a run that is not a UUID", `?run=nope`],
    ["an empty thread", "?thread="],
    ["an unknown key", `?thread=${threadId}&candidate=${runId}`],
    ["a repeated thread", `?thread=${threadId}&thread=${runId}`],
  ])(
    "answers 400 for %s, without opening the database",
    async (_name, search) => {
      const response = await get(search);

      expect(response.status).toBe(400);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("answers 403 when the Member is not allowed", async () => {
    mocks.loadSourcingStatus.mockResolvedValue({ outcome: "actor_forbidden" });

    const response = await get();

    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["role_not_found", "thread_not_found", "run_not_found"])(
    "answers 404 for %s",
    async (outcome) => {
      mocks.loadSourcingStatus.mockResolvedValue({ outcome });

      const response = await get();

      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    },
  );

  it("answers the Role's import in flight beside the search", async () => {
    mocks.loadLinkedInImportStatus.mockResolvedValue({
      active: {
        importId: id(10),
        rowCount: 4,
        runId: id(11),
        runStatus: "running",
        settledRowCount: 1,
      },
      outcome: "loaded",
    });

    const response = await get();

    expect(response.status).toBe(200);
    const body = sourcingStatusResponseSchema.parse(await response.json());
    expect(body.activeImport).toEqual({
      id: id(10),
      rowCount: 4,
      runId: id(11),
      settledRowCount: 1,
      status: "running",
    });
    expect(mocks.loadLinkedInImportStatus).toHaveBeenCalledWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
  });

  it.each([
    ["actor_forbidden", 403],
    ["role_not_found", 404],
  ])("answers %s of the import read as %i", async (outcome, status) => {
    mocks.loadLinkedInImportStatus.mockResolvedValue({ outcome });

    const response = await get();

    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers 503 when the read throws, and still closes the database", async () => {
    mocks.loadSourcingStatus.mockRejectedValue(new Error("connection reset"));

    const response = await get();

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).toBe("");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers 503 when the database cannot be opened", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("missing url");
    });

    expect((await get()).status).toBe(503);
  });

  it("answers 503 for a status that does not match the contract", async () => {
    mocks.loadSourcingStatus.mockResolvedValue({
      outcome: "loaded",
      status: {
        ...loaded.status,
        activeRun: { id: "x", source: "exa_search", status: "running" },
      },
    });

    expect((await get()).status).toBe(503);
  });

  it("does not fail the answer when closing the database fails", async () => {
    mocks.close.mockRejectedValue(new Error("close failed"));

    expect((await get()).status).toBe(200);
  });
});
