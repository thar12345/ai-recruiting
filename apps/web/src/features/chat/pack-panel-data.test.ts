// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadAgentPackSuppression: vi.fn(),
  loadSourcingPackFrame: vi.fn(),
  loadSourcingRunResultsPage: vi.fn(),
  readSourcingCardsPage: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", async () => {
  const actual = await vi.importActual<typeof import("@provena/application")>(
    "@provena/application",
  );
  return {
    loadAgentPackSuppression: mocks.loadAgentPackSuppression,
    loadSourcingPackFrame: mocks.loadSourcingPackFrame,
    loadSourcingRunResultsPage: mocks.loadSourcingRunResultsPage,
    // The real ones, so the panel and the Sourcing tab stay one query and one
    // reading of a verdict.
    sourcingCardsBandQuery: actual.sourcingCardsBandQuery,
    sourcingRequirementVerdict: actual.sourcingRequirementVerdict,
  };
});
vi.mock("@/features/roles/sourcing-chat-cards-data", () => ({
  readSourcingCardsPage: mocks.readSourcingCardsPage,
}));

import { readPackPanel } from "./pack-panel-data";
import {
  packPanelFixture,
  packPanelIds,
  packPanelRequirements,
  packPanelRowFixture,
} from "./pack-panel-fixtures";

const database = {} as never;
const actor = { authUserId: "auth-id", id: "member-id" };
const input = {
  packId: packPanelIds.pack,
  page: 1,
  roleId: packPanelIds.role,
  tab: "matches",
} as const;

const frame = {
  ok: true as const,
  pack: {
    createdAt: new Date("2026-11-14T09:00:00Z"),
    matches: 3,
    nearMisses: 2,
    packId: packPanelIds.pack,
    readable: true,
    requirements: packPanelRequirements,
    runNumber: 2,
    source: "exa_search" as const,
    status: "completed" as const,
    threadId: packPanelIds.thread,
    threadNumber: 1,
  },
};

function pageOf(tab: "matches" | "near_misses" | "approved" | "rejected") {
  const fixture = packPanelFixture({ tab });
  return {
    ok: true as const,
    pagination: fixture.pagination,
    review: fixture.review,
    rows: fixture.rows,
    run: {} as never,
  };
}

const total = (totalCount: number) => ({
  ok: true as const,
  pagination: { ...pageOf("matches").pagination, totalCount },
  rows: [],
  run: {} as never,
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.loadSourcingPackFrame.mockResolvedValue(frame);
  mocks.readSourcingCardsPage.mockImplementation(
    async (
      _db: unknown,
      _actor: unknown,
      query: { review: string; band: string },
    ) =>
      pageOf(
        query.review === "approved"
          ? "approved"
          : query.review === "rejected"
            ? "rejected"
            : query.band === "near_miss"
              ? "near_misses"
              : "matches",
      ),
  );
  mocks.loadSourcingRunResultsPage.mockResolvedValue(total(2));
  mocks.loadAgentPackSuppression.mockResolvedValue({
    approvedCount: 4,
    approvedSuppressedCount: 1,
    ok: true,
    suppressedResultIds: [packPanelIds.result(2)],
  });
});

describe("readPackPanel", () => {
  it("reads the Matches tab's undecided matches and counts the other band's undecided from its own read", async () => {
    const read = await readPackPanel(database, actor, input);

    expect(mocks.loadSourcingPackFrame).toHaveBeenCalledExactlyOnceWith(
      database,
      {
        actorAuthUserId: "auth-id",
        actorMemberId: "member-id",
        packId: packPanelIds.pack,
        roleId: packPanelIds.role,
      },
    );
    expect(mocks.readSourcingCardsPage).toHaveBeenCalledExactlyOnceWith(
      database,
      actor,
      {
        band: "match",
        page: 1,
        pageSize: 50,
        review: "undecided",
        roleId: packPanelIds.role,
        runId: packPanelIds.pack,
        strategyId: packPanelIds.thread,
      },
    );
    expect(mocks.loadSourcingRunResultsPage).toHaveBeenCalledExactlyOnceWith(
      database,
      expect.objectContaining({
        band: "near_miss",
        page: 1,
        review: "undecided",
        runId: packPanelIds.pack,
        strategyId: packPanelIds.thread,
      }),
    );
    expect(read).toMatchObject({
      data: {
        counts: { approved: 1, matches: 3, nearMisses: 2, rejected: 1 },
        outreach: { approvedCount: 4, approvedSuppressedCount: 1 },
        suppressedResultIds: [packPanelIds.result(2)],
        tab: "matches",
        threadId: packPanelIds.thread,
      },
      ok: true,
    });
  });

  it("names the suppression door's rows for the page it shows, and no others", async () => {
    await readPackPanel(database, actor, input);
    expect(mocks.loadAgentPackSuppression).toHaveBeenCalledExactlyOnceWith(
      database,
      {
        actorAuthUserId: "auth-id",
        actorMemberId: "member-id",
        resultIds: [1, 2, 3].map((index) => packPanelIds.result(index)),
        roleId: packPanelIds.role,
        runId: packPanelIds.pack,
      },
    );
  });

  it.each([
    ["near_misses", "near_miss", "undecided"],
    ["approved", "all", "approved"],
    ["rejected", "all", "rejected"],
  ] as const)(
    "reads the %s tab with band %s and decision %s",
    async (tab, band, review) => {
      await readPackPanel(database, actor, { ...input, tab });
      expect(mocks.readSourcingCardsPage).toHaveBeenCalledWith(
        database,
        actor,
        expect.objectContaining({ band, review }),
      );
    },
  );

  it("counts both undecided bands from their own reads on a decided tab", async () => {
    await readPackPanel(database, actor, { ...input, tab: "approved" });
    expect(
      mocks.loadSourcingRunResultsPage.mock.calls.map(
        (call: unknown[]) => (call[1] as { band: string }).band,
      ),
    ).toEqual(["match", "near_miss"]);
  });

  it("gives each row one verdict per requirement, Not confirmed when the evidence is silent", async () => {
    mocks.readSourcingCardsPage.mockResolvedValue({
      ...pageOf("matches"),
      rows: [
        packPanelRowFixture(1, { band: "near_miss" }),
        { ...packPanelRowFixture(2), checklistEvidence: null },
      ],
    });
    const read = await readPackPanel(database, actor, input);
    if (!read.ok) throw new Error("expected a read");
    expect(read.data.rows.map((row) => row.verdicts)).toEqual([
      [
        { requirementId: "payments", verdict: "met" },
        { requirementId: "tenure", verdict: "not_confirmed" },
        { requirementId: "startup", verdict: "short" },
      ],
      packPanelRequirements.map((requirement) => ({
        requirementId: requirement.id,
        verdict: "not_confirmed",
      })),
    ]);
  });

  it.each([
    ["forbidden", "forbidden"],
    ["not_found", "not_found"],
    ["conflict", "not_ready"],
    ["unavailable", "unavailable"],
  ] as const)(
    "maps a pack frame refused as %s to %s and reads nothing else",
    async (kind, refusal) => {
      mocks.loadSourcingPackFrame.mockResolvedValue({
        error: { code: "x", kind },
        ok: false,
      });
      await expect(readPackPanel(database, actor, input)).resolves.toEqual({
        ok: false,
        refusal,
      });
      expect(mocks.readSourcingCardsPage).not.toHaveBeenCalled();
      expect(mocks.loadAgentPackSuppression).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["forbidden", "forbidden"],
    ["not_found", "not_found"],
    ["failed", "unavailable"],
  ] as const)(
    "maps a tab read refused as %s to %s",
    async (refusal, expected) => {
      mocks.readSourcingCardsPage.mockResolvedValue({ ok: false, refusal });
      await expect(readPackPanel(database, actor, input)).resolves.toEqual({
        ok: false,
        refusal: expected,
      });
      expect(mocks.loadAgentPackSuppression).not.toHaveBeenCalled();
    },
  );

  it("is unavailable when the other band cannot be counted", async () => {
    mocks.loadSourcingRunResultsPage.mockResolvedValue({
      error: { code: "x", kind: "unavailable" },
      ok: false,
    });
    await expect(readPackPanel(database, actor, input)).resolves.toEqual({
      ok: false,
      refusal: "unavailable",
    });
  });

  it.each([
    ["forbidden", "forbidden"],
    ["not_found", "not_found"],
    ["unavailable", "unavailable"],
  ] as const)(
    "maps a suppression read refused as %s to %s, so the panel never labels from nothing",
    async (kind, refusal) => {
      mocks.loadAgentPackSuppression.mockResolvedValue({
        error: { code: "x", kind },
        ok: false,
      });
      await expect(readPackPanel(database, actor, input)).resolves.toEqual({
        ok: false,
        refusal,
      });
    },
  );
});
