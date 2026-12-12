// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadAgentPackSuppression: vi.fn(),
  loadCandidateDecisionSwitches: vi.fn(),
  loadSourcingCardProfiles: vi.fn(),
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
    candidateInitials: actual.candidateInitials,
    loadAgentPackSuppression: mocks.loadAgentPackSuppression,
    loadCandidateDecisionSwitches: mocks.loadCandidateDecisionSwitches,
    loadSourcingCardProfiles: mocks.loadSourcingCardProfiles,
    loadSourcingPackFrame: mocks.loadSourcingPackFrame,
    loadSourcingRunResultsPage: mocks.loadSourcingRunResultsPage,
    // The real ones, so the panel and the Sourcing tab stay one query and one
    // reading of a verdict.
    sourcingCardsBandQuery: actual.sourcingCardsBandQuery,
    sourcingRequirementVerdict: actual.sourcingRequirementVerdict,
  };
});
vi.mock("@/features/roles/sourcing-cards-data", () => ({
  readSourcingCardsPage: mocks.readSourcingCardsPage,
}));

import { readPackPanel, readPackPreview } from "./pack-panel-data";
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

function pageOf(
  tab: "matches" | "near_misses" | "decided" | "previously_seen",
) {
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
        query.review === "decided"
          ? "decided"
          : query.review === "previously_seen"
            ? "previously_seen"
            : query.band === "near_miss"
              ? "near_misses"
              : "matches",
      ),
  );
  mocks.loadSourcingRunResultsPage.mockResolvedValue(total(2));
  mocks.loadCandidateDecisionSwitches.mockResolvedValue({
    outcome: "loaded",
    rows: [],
  });
  mocks.loadAgentPackSuppression.mockResolvedValue({
    approvedCount: 4,
    approvedSuppressedCount: 1,
    ok: true,
    suppressedResultIds: [packPanelIds.result(2)],
  });
  mocks.loadSourcingCardProfiles.mockImplementation(
    async (_db: unknown, command: { resultIds: readonly string[] }) => ({
      outcome: "loaded",
      rows: command.resultIds.map((resultId) => ({
        location: null,
        photoUrl: null,
        profile: null,
        resultId,
      })),
    }),
  );
});

describe("readPackPreview", () => {
  const rows = (people: readonly string[], offset: number) =>
    people.map((fullName, index) => ({
      fullName,
      resultId: packPanelIds.result(index + offset),
    }));
  const readOneRow = () =>
    mocks.loadSourcingRunResultsPage.mockResolvedValue({
      ...total(2),
      rows: [{ fullName: "Ada Synthetic", resultId: packPanelIds.result(1) }],
    });

  it("uses the undecided count for both bands and skips suppressed rows for faces", async () => {
    mocks.loadSourcingRunResultsPage
      .mockResolvedValueOnce({
        ...total(3),
        rows: rows(["Ada Synthetic", "Bea Synthetic", "Cal Synthetic"], 1),
      })
      .mockResolvedValueOnce({
        ...total(3),
        rows: rows(["Dee Synthetic", "Eli Synthetic", "Fin Synthetic"], 4),
      });
    const photo = "https://images.example.test/ada.jpg";
    mocks.loadSourcingCardProfiles.mockResolvedValue({
      outcome: "loaded",
      rows: [
        {
          location: null,
          photoUrl: photo,
          profile: null,
          resultId: packPanelIds.result(1).toUpperCase(),
        },
        // The door names nobody else, so every other face has no photo.
      ],
    });

    expect(await readPackPreview(database, actor, input)).toEqual({
      data: {
        faces: [
          { initials: "AS", photoUrl: photo },
          { initials: "CS", photoUrl: null },
          { initials: "DS", photoUrl: null },
          { initials: "ES", photoUrl: null },
        ],
        matches: 3,
        nearMisses: 3,
      },
      ok: true,
    });
    expect(
      mocks.loadSourcingRunResultsPage.mock.calls.map(([, query]) => [
        query.band,
        query.review,
      ]),
    ).toEqual([
      ["match", "undecided"],
      ["near_miss", "undecided"],
    ]);
    expect(mocks.readSourcingCardsPage).not.toHaveBeenCalled();
    expect(mocks.loadAgentPackSuppression).toHaveBeenCalledOnce();
    expect(mocks.loadSourcingCardProfiles).toHaveBeenCalledExactlyOnceWith(
      database,
      {
        actorAuthUserId: "auth-id",
        actorMemberId: "member-id",
        includeProfile: false,
        resultIds: [1, 3, 4, 5].map((index) => packPanelIds.result(index)),
        roleId: packPanelIds.role,
        runId: packPanelIds.pack,
      },
    );
  });

  it("reads no photos when there are no rows to show", async () => {
    expect(await readPackPreview(database, actor, input)).toEqual({
      data: { faces: [], matches: 2, nearMisses: 2 },
      ok: true,
    });
    expect(mocks.loadSourcingCardProfiles).not.toHaveBeenCalled();
  });

  it("reads no photos when every row is suppressed", async () => {
    mocks.loadSourcingRunResultsPage.mockResolvedValue({
      ...total(2),
      rows: [{ fullName: "Bea Synthetic", resultId: packPanelIds.result(2) }],
    });
    expect(await readPackPreview(database, actor, input)).toEqual({
      data: { faces: [], matches: 2, nearMisses: 2 },
      ok: true,
    });
    expect(mocks.loadSourcingCardProfiles).not.toHaveBeenCalled();
  });

  it("refuses a preview when it cannot check suppression", async () => {
    readOneRow();
    mocks.loadAgentPackSuppression.mockResolvedValue({
      error: { kind: "unavailable" },
      ok: false,
    });
    expect(await readPackPreview(database, actor, input)).toEqual({
      ok: false,
      refusal: "unavailable",
    });
    expect(mocks.loadSourcingCardProfiles).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "forbidden"],
    ["role_not_found", "not_found"],
    ["run_not_found", "not_found"],
    ["invalid_request", "unavailable"],
  ] as const)(
    "refuses the whole preview when the photo door answers %s",
    async (outcome, refusal) => {
      readOneRow();
      mocks.loadSourcingCardProfiles.mockResolvedValue({ outcome });
      expect(await readPackPreview(database, actor, input)).toEqual({
        ok: false,
        refusal,
      });
    },
  );
});

describe("readPackPanel", () => {
  it.each(["matches", "above_budget"] as const)(
    "keeps the scoped above-budget count and rows on the %s tab",
    async (tab) => {
      const hiddenRow = packPanelRowFixture(4);
      mocks.readSourcingCardsPage.mockResolvedValue(
        tab === "matches"
          ? pageOf("matches")
          : {
              ...pageOf("matches"),
              rows: [hiddenRow],
              pagination: { ...pageOf("matches").pagination, totalCount: 1 },
            },
      );
      mocks.loadSourcingRunResultsPage.mockImplementation(
        async (_db: unknown, query: { review: string }) =>
          total(query.review === "above_budget" ? 1 : 2),
      );
      const read = await readPackPanel(database, actor, { ...input, tab });
      expect(read).toMatchObject({
        ok: true,
        data: { counts: { aboveBudget: 1 }, tab },
      });
      if (tab === "above_budget") {
        expect(read).toMatchObject({
          data: {
            rows: [expect.objectContaining({ resultId: hiddenRow.resultId })],
          },
        });
      }
      expect(mocks.readSourcingCardsPage).toHaveBeenCalledWith(
        database,
        actor,
        expect.objectContaining({
          roleId: input.roleId,
          runId: input.packId,
          strategyId: packPanelIds.thread,
          review: tab === "above_budget" ? "above_budget" : "undecided",
          band: tab === "above_budget" ? "all" : "match",
        }),
      );
      for (const [, query] of mocks.loadSourcingRunResultsPage.mock.calls) {
        expect(query).toMatchObject({
          actorAuthUserId: actor.authUserId,
          actorMemberId: actor.id,
          roleId: input.roleId,
          runId: input.packId,
          strategyId: packPanelIds.thread,
        });
      }
    },
  );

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
    expect(mocks.loadSourcingRunResultsPage).toHaveBeenCalledWith(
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
        counts: { decided: 2, matches: 3, nearMisses: 2, previouslySeen: 2 },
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
    ["previously_seen", "all", "previously_seen"],
    ["decided", "all", "decided"],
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
    await readPackPanel(database, actor, { ...input, tab: "decided" });
    expect(
      mocks.loadSourcingRunResultsPage.mock.calls.map(
        (call: unknown[]) => (call[1] as { band: string }).band,
      ),
    ).toEqual(["match", "near_miss", "all", "all"]);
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

describe("readPackPanel decided rows", () => {
  const decidedInput = { ...input, tab: "decided" } as const;
  const switchRow = (
    index: number,
    overrides: Record<string, unknown> = {},
  ) => ({
    action: index === 6 ? "approve" : "reject",
    candidacyLockVersion: "7",
    resultId: packPanelIds.result(index),
    reviewActionId: packPanelIds.reviewAction(index),
    switchable: true,
    unavailableReason: null,
    ...overrides,
  });
  const decisionSwitches = (
    read: Awaited<ReturnType<typeof readPackPanel>>,
  ) => {
    if (!read.ok) throw new Error("expected a read");
    return Object.fromEntries(
      read.data.rows.map((row) => [row.resultId, row.decisionSwitch]),
    );
  };

  it("asks the database about the decided rows only, in the pack's run, and offers the switches it allows", async () => {
    mocks.loadCandidateDecisionSwitches.mockResolvedValue({
      outcome: "loaded",
      rows: [switchRow(6), switchRow(7)],
    });
    const read = await readPackPanel(database, actor, decidedInput);
    expect(mocks.loadCandidateDecisionSwitches).toHaveBeenCalledExactlyOnceWith(
      database,
      {
        actorAuthUserId: "auth-id",
        actorMemberId: "member-id",
        resultIds: [packPanelIds.result(6), packPanelIds.result(7)],
        roleId: packPanelIds.role,
        runId: packPanelIds.pack,
      },
    );
    expect(decisionSwitches(read)).toEqual({
      [packPanelIds.result(6)]: {
        action: "approve",
        candidacyLockVersion: "7",
        reviewActionId: packPanelIds.reviewAction(6),
      },
      [packPanelIds.result(7)]: {
        action: "reject",
        candidacyLockVersion: "7",
        reviewActionId: packPanelIds.reviewAction(7),
      },
    });
  });

  it("offers nothing for a row the database says cannot be switched, or whose decision it names differently", async () => {
    mocks.loadCandidateDecisionSwitches.mockResolvedValue({
      outcome: "loaded",
      rows: [
        switchRow(6, {
          switchable: false,
          unavailableReason: "candidate_published",
        }),
        switchRow(7, { action: "approve" }),
      ],
    });
    const read = await readPackPanel(database, actor, decidedInput);
    expect(decisionSwitches(read)).toEqual({
      [packPanelIds.result(6)]: null,
      [packPanelIds.result(7)]: null,
    });
  });

  it("offers nothing for a decided row the database does not name", async () => {
    mocks.loadCandidateDecisionSwitches.mockResolvedValue({
      outcome: "loaded",
      rows: [switchRow(6)],
    });
    const read = await readPackPanel(database, actor, decidedInput);
    expect(decisionSwitches(read)[packPanelIds.result(7)]).toBeNull();
    expect(decisionSwitches(read)[packPanelIds.result(6)]).not.toBeNull();
  });

  it.each([
    [
      "is refused",
      () =>
        mocks.loadCandidateDecisionSwitches.mockResolvedValue({
          outcome: "run_not_found",
        }),
    ],
    [
      "is unavailable",
      () =>
        mocks.loadCandidateDecisionSwitches.mockRejectedValue(
          new Error("down"),
        ),
    ],
  ])(
    "offers no switch on any row, and still shows the pack, when the read %s",
    async (_label, arrange) => {
      arrange();
      const read = await readPackPanel(database, actor, decidedInput);
      expect(read.ok).toBe(true);
      expect(decisionSwitches(read)).toEqual({
        [packPanelIds.result(6)]: null,
        [packPanelIds.result(7)]: null,
      });
    },
  );

  it("reads nothing where no row is decided", async () => {
    const read = await readPackPanel(database, actor, input);
    expect(mocks.loadCandidateDecisionSwitches).not.toHaveBeenCalled();
    expect(
      read.ok && read.data.rows.every((row) => row.decisionSwitch === null),
    ).toBe(true);
  });

  it("reads a repeat card's decision from the earlier row's own run, once per run", async () => {
    const earlier = {
      resultId: packPanelIds.result(14),
      runId: "00000000-0000-4000-8000-000000000e99",
    };
    const repeat = packPanelRowFixture(1, { decision: "approve" });
    if (repeat.review === null) throw new Error("expected review facets");
    const other = packPanelRowFixture(2, { decision: "reject" });
    const sameRun = packPanelRowFixture(3, { decision: "approve" });
    if (sameRun.review === null) throw new Error("expected review facets");
    mocks.readSourcingCardsPage.mockResolvedValue({
      ...pageOf("previously_seen"),
      rows: [
        { ...repeat, review: { ...repeat.review, decisionRow: earlier } },
        other,
        { ...sameRun, review: { ...sameRun.review, decisionRow: earlier } },
      ],
    });
    mocks.loadCandidateDecisionSwitches.mockImplementation(
      async (
        _db: unknown,
        command: { runId: string; resultIds: string[] },
      ) => ({
        outcome: "loaded",
        rows: command.resultIds.map((resultId) => ({
          action: resultId === packPanelIds.result(2) ? "reject" : "approve",
          candidacyLockVersion: "3",
          resultId,
          reviewActionId: packPanelIds.reviewAction(1),
          switchable: true,
          unavailableReason: null,
        })),
      }),
    );
    const read = await readPackPanel(database, actor, {
      ...input,
      tab: "previously_seen",
    });
    expect(mocks.loadCandidateDecisionSwitches).toHaveBeenCalledTimes(2);
    expect(mocks.loadCandidateDecisionSwitches).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        resultIds: [earlier.resultId],
        runId: earlier.runId,
      }),
    );
    expect(mocks.loadCandidateDecisionSwitches).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        resultIds: [packPanelIds.result(2)],
        runId: packPanelIds.pack,
      }),
    );
    const switches = decisionSwitches(read);
    // Two cards stand on the same earlier decision and both offer its switch.
    expect(switches[packPanelIds.result(1)]).not.toBeNull();
    expect(switches[packPanelIds.result(3)]).not.toBeNull();
    expect(switches[packPanelIds.result(2)]).not.toBeNull();
  });
});
