import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/review-decision.vectors.json" with { type: "json" };
import {
  autonomousSourcingDecideCardLeavesOutcomes,
  autonomousSourcingDecideOutcomes,
  autonomousSourcingReviewChainHead,
  autonomousSourcingReviewDecisionKinds,
  autonomousSourcingReviewQueueSorts,
  autonomousSourcingReviewUndoKinds,
  autonomousSourcingUndoOutcomes,
  autonomousSourcingUndoRefusals,
  currentAutonomousSourcingReviewAnswer,
  isAutonomousSourcingReviewAnswer,
  isAutonomousSourcingReviewUndoOpen,
  validateAutonomousSourcingOneClickReasons,
  type AutonomousSourcingReviewChainRow,
  type AutonomousSourcingReviewDecisionKind,
} from "../src/index.js";

function row(
  id: string,
  decision: AutonomousSourcingReviewDecisionKind,
  supersedes: string | null,
): AutonomousSourcingReviewChainRow {
  return { decision, id, supersedesDecisionId: supersedes };
}

describe("autonomous sourcing one-click review decisions", () => {
  it("pins the closed lists", () => {
    expect([...autonomousSourcingReviewDecisionKinds]).toEqual([
      "approved",
      "rejected",
      "approval_undone",
      "rejection_undone",
    ]);
    expect([...autonomousSourcingReviewUndoKinds]).toEqual([
      "approval_undone",
      "rejection_undone",
    ]);
    expect([...autonomousSourcingReviewQueueSorts]).toEqual([
      "fit",
      "willingness",
    ]);
    expect(new Set(autonomousSourcingDecideOutcomes).size).toBe(
      autonomousSourcingDecideOutcomes.length,
    );
    expect(new Set(autonomousSourcingUndoOutcomes).size).toBe(
      autonomousSourcingUndoOutcomes.length,
    );
    for (const outcome of autonomousSourcingDecideCardLeavesOutcomes) {
      expect(autonomousSourcingDecideOutcomes).toContain(outcome);
    }
    expect([...autonomousSourcingDecideCardLeavesOutcomes]).toEqual([
      "suppressed",
      "already_in_pipeline",
      "employer_excluded",
      "already_decided",
      "not_reviewable",
    ]);
    for (const refusal of autonomousSourcingUndoRefusals) {
      expect(autonomousSourcingUndoOutcomes).toContain(refusal);
    }
  });

  describe("reasons", () => {
    const cases: ReadonlyArray<
      readonly [
        string,
        "approved" | "rejected",
        readonly string[],
        string | null,
        string,
      ]
    > = [
      ["approval with no pick and no note", "approved", [], null, "ok"],
      [
        "approval with each side pick",
        "approved",
        ["great_fit", "strong_company"],
        null,
        "ok",
      ],
      [
        "approval with a rejection pick",
        "approved",
        ["wrong_level"],
        null,
        "reason_invalid",
      ],
      [
        "approval with other and no note",
        "approved",
        ["other"],
        null,
        "reason_required",
      ],
      [
        "approval with other and a blank note",
        "approved",
        ["other"],
        " \n\t",
        "reason_required",
      ],
      [
        "approval with other and a note",
        "approved",
        ["other"],
        "Spoke to them last year",
        "ok",
      ],
      [
        "approval with a note and no pick",
        "approved",
        [],
        "Looks strong",
        "ok",
      ],
      ["rejection with one pick", "rejected", ["wrong_level"], null, "ok"],
      [
        "rejection with company too strong",
        "rejected",
        ["company_too_strong"],
        null,
        "ok",
      ],
      [
        "rejection with two picks",
        "rejected",
        ["wrong_level", "location"],
        null,
        "reason_invalid",
      ],
      [
        "rejection with two picks and a note",
        "rejected",
        ["wrong_level", "location"],
        "x",
        "reason_invalid",
      ],
      [
        "rejection with no pick and no note",
        "rejected",
        [],
        null,
        "reason_required",
      ],
      [
        "rejection with a note alone",
        "rejected",
        [],
        "Not for us",
        "reason_required",
      ],
      [
        "rejection with other and no note",
        "rejected",
        ["other"],
        null,
        "reason_required",
      ],
      [
        "rejection with other and a blank note",
        "rejected",
        ["other"],
        "   ",
        "reason_required",
      ],
      [
        "rejection with other and a note",
        "rejected",
        ["other"],
        "Moved to a rival",
        "ok",
      ],
      [
        "rejection with an approval pick",
        "rejected",
        ["great_fit"],
        null,
        "reason_invalid",
      ],
      [
        "rejection with a repeated pick",
        "rejected",
        ["location", "location"],
        null,
        "reason_invalid",
      ],
      [
        "rejection with an unknown pick",
        "rejected",
        ["salary"],
        null,
        "reason_invalid",
      ],
    ];
    for (const [name, decision, picks, note, expected] of cases) {
      it(name, () => {
        expect(
          validateAutonomousSourcingOneClickReasons({ decision, note, picks }),
        ).toBe(expected);
      });
    }

    it("counts characters, not units, and checks length before the picks", () => {
      expect(
        validateAutonomousSourcingOneClickReasons({
          decision: "rejected",
          note: "😀".repeat(2000),
          picks: ["location"],
        }),
      ).toBe("ok");
      expect(
        validateAutonomousSourcingOneClickReasons({
          decision: "rejected",
          note: "😀".repeat(2001),
          picks: ["location", "wrong_level"],
        }),
      ).toBe("note_too_long");
    });

    it("reports an invalid pick before a missing note", () => {
      expect(
        validateAutonomousSourcingOneClickReasons({
          decision: "rejected",
          note: null,
          picks: ["other", "location"],
        }),
      ).toBe("reason_invalid");
    });
  });

  describe("the answer a result holds", () => {
    it("is none without rows", () => {
      expect(currentAutonomousSourcingReviewAnswer([])).toBeNull();
    });

    it("is the original answer", () => {
      expect(
        currentAutonomousSourcingReviewAnswer([row("a", "approved", null)])?.id,
      ).toBe("a");
    });

    it("is none after an answer is undone", () => {
      const chain = [
        row("a", "approved", null),
        row("b", "approval_undone", "a"),
      ];
      expect(currentAutonomousSourcingReviewAnswer(chain)).toBeNull();
      expect(autonomousSourcingReviewChainHead(chain)?.id).toBe("b");
    });

    it("is the new answer after an undone answer is decided again", () => {
      const chain = [
        row("a", "rejected", null),
        row("b", "rejection_undone", "a"),
        row("c", "approved", "b"),
      ];
      expect(currentAutonomousSourcingReviewAnswer(chain)?.id).toBe("c");
    });

    it("follows an approval that replaced a Beta rejection", () => {
      const chain = [row("a", "rejected", null), row("b", "approved", "a")];
      expect(currentAutonomousSourcingReviewAnswer(chain)?.id).toBe("b");
    });

    it("is none after approved, undone, approved, undone, whatever the order of the rows", () => {
      const chain = [
        row("d", "approval_undone", "c"),
        row("b", "approval_undone", "a"),
        row("a", "approved", null),
        row("c", "approved", "b"),
      ];
      expect(currentAutonomousSourcingReviewAnswer(chain)).toBeNull();
      expect(autonomousSourcingReviewChainHead(chain)?.id).toBe("d");
    });

    it("refuses a forked or headless chain", () => {
      expect(() =>
        currentAutonomousSourcingReviewAnswer([
          row("a", "approved", null),
          row("b", "approval_undone", "a"),
          row("c", "rejected", "a"),
        ]),
      ).toThrow();
      expect(() =>
        currentAutonomousSourcingReviewAnswer([
          row("a", "approved", null),
          row("b", "rejected", null),
        ]),
      ).toThrow();
      expect(() =>
        currentAutonomousSourcingReviewAnswer([
          row("b", "approval_undone", "a"),
        ]),
      ).toThrow();
    });
  });

  describe("shared vectors", () => {
    it("runs every undo window vector", () => {
      expect(vectors.schemaVersion).toBe(1);
      expect(vectors.undoWindow.length).toBeGreaterThanOrEqual(10);
      for (const vector of vectors.undoWindow) {
        expect(
          isAutonomousSourcingReviewUndoOpen({
            decidedAt: new Date(vector.decidedAt),
            now: new Date(vector.now),
            undoHours: vector.undoHours,
          }),
          vector.name,
        ).toBe(vector.expected);
      }
    });

    it("runs every answer vector", () => {
      for (const vector of vectors.answers) {
        expect(
          isAutonomousSourcingReviewAnswer(vector.decision),
          vector.decision,
        ).toBe(vector.expected);
      }
      expect(
        vectors.answers.filter((vector) =>
          (autonomousSourcingReviewDecisionKinds as readonly string[]).includes(
            vector.decision,
          ),
        ).length,
      ).toBe(autonomousSourcingReviewDecisionKinds.length);
    });
  });
});
