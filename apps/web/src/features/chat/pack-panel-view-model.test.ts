import { describe, expect, it } from "vitest";

import {
  movedSelection,
  nextSelection,
  outreachSuggestion,
  packPanelPosition,
  packPanelRowState,
  packPanelTabModels,
  packRowInitials,
  shortOnLabels,
  verdictSummary,
} from "./pack-panel-view-model";
import {
  packPanelIds,
  packPanelRequirements,
  packPanelRowFixture,
} from "./pack-panel-fixtures";

const rows = [1, 2, 3, 4].map((index) => packPanelRowFixture(index));
const id = (index: number) => packPanelIds.result(index);
const none = new Set<string>();

describe("packPanelTabModels", () => {
  it("lists review and above-budget groups with their counts", () => {
    expect(
      packPanelTabModels({
        decided: 4,
        matches: 3,
        nearMisses: 2,
        previouslySeen: 1,
      }),
    ).toEqual([
      { count: 3, tab: "matches" },
      { count: 2, tab: "near_misses" },
      { count: 1, tab: "previously_seen" },
      { count: 4, tab: "decided" },
      { count: 0, tab: "above_budget" },
    ]);
  });
});

describe("packPanelRowState", () => {
  it("is reviewable for an undecided row the doors would accept", () => {
    expect(packPanelRowState(rows[0]!, none, none)).toBe("reviewable");
  });

  it("is suppressed whatever else is true of the row, a decided one included", () => {
    const approved = packPanelRowFixture(1, { decision: "approve" });
    expect(packPanelRowState(rows[0]!, new Set([id(1)]), none)).toBe(
      "suppressed",
    );
    expect(packPanelRowState(approved, new Set([id(1)]), none)).toBe(
      "suppressed",
    );
  });

  it("is decided for a stored decision and for one made here before the server answers", () => {
    expect(
      packPanelRowState(
        packPanelRowFixture(1, { decision: "reject" }),
        none,
        none,
      ),
    ).toBe("decided");
    expect(packPanelRowState(rows[0]!, none, new Set([id(1)]))).toBe("decided");
  });

  it("is unavailable for a row the doors would refuse", () => {
    expect(
      packPanelRowState(
        packPanelRowFixture(1, { reviewable: false }),
        none,
        none,
      ),
    ).toBe("unavailable");
  });
});

describe("packPanelPosition", () => {
  it("is the 1-based place in the list and the list's length", () => {
    expect(packPanelPosition(rows, id(3))).toEqual({
      cardOrdinal: 3,
      cardsShown: 4,
    });
  });

  it("is null for a row the list does not show", () => {
    expect(packPanelPosition(rows, id(9))).toBeNull();
  });
});

describe("verdictSummary and shortOnLabels", () => {
  const near = packPanelRowFixture(5, { band: "near_miss" });

  it("counts met, not confirmed and short verdicts of the requirements", () => {
    expect(verdictSummary(near)).toEqual({
      met: 1,
      notConfirmed: 1,
      short: 1,
      total: 3,
    });
    expect(verdictSummary(rows[0]!)).toEqual({
      met: 3,
      notConfirmed: 0,
      short: 0,
      total: 3,
    });
  });

  it("names what a near miss falls short of by the pack's labels", () => {
    expect(shortOnLabels(near, packPanelRequirements)).toEqual([
      "Early-stage experience",
    ]);
    expect(shortOnLabels(rows[0]!, packPanelRequirements)).toEqual([]);
  });

  it("never falls back to a requirement id", () => {
    expect(shortOnLabels(near, [])).toEqual([]);
  });
});

describe("outreachSuggestion", () => {
  it("counts the approved who are not suppressed, plus those approved here", () => {
    expect(
      outreachSuggestion({ approvedCount: 4, approvedSuppressedCount: 1 }, 2),
    ).toEqual({ count: 5, kind: "shown", suppressedLeftOut: true });
    expect(
      outreachSuggestion({ approvedCount: 3, approvedSuppressedCount: 0 }, 0),
    ).toEqual({ count: 3, kind: "shown", suppressedLeftOut: false });
  });

  it("is hidden at zero, and says why when every approved candidate is suppressed", () => {
    expect(
      outreachSuggestion({ approvedCount: 0, approvedSuppressedCount: 0 }, 0),
    ).toEqual({ kind: "hidden" });
    expect(
      outreachSuggestion({ approvedCount: 2, approvedSuppressedCount: 2 }, 0),
    ).toEqual({ kind: "blocked" });
  });
});

describe("selection", () => {
  const reviewable = () => true;

  it("moves to the next reviewable row after a decision, else the nearest before", () => {
    expect(nextSelection(rows, id(2), reviewable)).toBe(id(3));
    expect(nextSelection(rows, id(4), reviewable)).toBe(id(3));
    expect(nextSelection(rows, id(1), (row) => row.resultId === id(4))).toBe(
      id(4),
    );
    expect(nextSelection(rows, id(1), () => false)).toBeNull();
  });

  it("starts from the top with no current row", () => {
    expect(nextSelection(rows, null, reviewable)).toBe(id(1));
  });

  it("moves with J and K and stops at the ends", () => {
    expect(movedSelection(rows, id(2), 1)).toBe(id(3));
    expect(movedSelection(rows, id(2), -1)).toBe(id(1));
    expect(movedSelection(rows, id(1), -1)).toBe(id(1));
    expect(movedSelection(rows, id(4), 1)).toBe(id(4));
    expect(movedSelection(rows, null, 1)).toBe(id(1));
    expect(movedSelection(rows, null, -1)).toBe(id(4));
    expect(movedSelection([], null, 1)).toBeNull();
  });
});

describe("packRowInitials", () => {
  it.each([
    ["Ada Lovelace", "AL"],
    ["Grace Brewster Murray Hopper", "GH"],
    ["Prince", "P"],
    ["", "?"],
  ])("takes %j to %j", (name, initials) => {
    expect(packRowInitials(name)).toBe(initials);
  });
});
