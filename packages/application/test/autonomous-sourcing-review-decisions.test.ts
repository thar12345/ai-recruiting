import { describe, expect, it, vi } from "vitest";

import {
  decideAutonomousSourcingResult,
  undoAutonomousSourcingReviewDecision,
  type AutonomousSourcingReviewDecisionPort,
  type DecideAutonomousSourcingResultCommand,
  type DecideAutonomousSourcingResultResult,
  type UndoAutonomousSourcingReviewDecisionCommand,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };

const decide: DecideAutonomousSourcingResultCommand = {
  ...actor,
  correlationId: id(9),
  decision: "approved",
  dwellMs: 4200,
  idempotencyKey: id(8),
  judgementId: id(5),
  willingnessReadId: id(6),
  note: null,
  queueSort: "willingness",
  quickPicks: [],
  resultId: id(4),
  roleId: id(3),
};
const undo: UndoAutonomousSourcingReviewDecisionCommand = {
  ...actor,
  correlationId: id(9),
  decisionId: id(7),
  idempotencyKey: id(8),
  roleId: id(3),
};

function decidePort(result: DecideAutonomousSourcingResultResult) {
  return {
    decideAutonomousSourcingResult: vi.fn().mockResolvedValue(result),
  } satisfies Pick<
    AutonomousSourcingReviewDecisionPort,
    "decideAutonomousSourcingResult"
  >;
}

describe("autonomous sourcing one-click review decisions", () => {
  it("approves with no reason through the port as the command says", async () => {
    const result = {
      candidacyId: id(10),
      decisionId: id(11),
      outcome: "approved",
      wasReplayed: false,
    } as const;
    const port = decidePort(result);
    await expect(decideAutonomousSourcingResult(port, decide)).resolves.toBe(
      result,
    );
    expect(port.decideAutonomousSourcingResult).toHaveBeenCalledWith(decide);
  });

  it("rejects with one reason through the port", async () => {
    const result = {
      candidacyId: null,
      decisionId: id(11),
      outcome: "rejected",
      wasReplayed: false,
    } as const;
    const port = decidePort(result);
    const command = {
      ...decide,
      decision: "rejected",
      quickPicks: ["wrong_level"],
    } as const satisfies DecideAutonomousSourcingResultCommand;
    await expect(decideAutonomousSourcingResult(port, command)).resolves.toBe(
      result,
    );
  });

  it.each([
    ["two picks", ["wrong_level", "location"], null, "reason_invalid"],
    ["no pick", [], null, "reason_required"],
    ["a note alone", [], "Not for us", "reason_required"],
    ["other with no note", ["other"], null, "reason_required"],
    ["a pick of the other side", ["great_fit"], null, "reason_invalid"],
    ["a note over the limit", ["location"], "x".repeat(2001), "note_too_long"],
  ] as const)(
    "refuses a rejection with %s without calling the port",
    async (_name, quickPicks, note, outcome) => {
      const port = decidePort({
        candidacyId: null,
        decisionId: id(11),
        outcome: "rejected",
        wasReplayed: false,
      });
      await expect(
        decideAutonomousSourcingResult(port, {
          ...decide,
          decision: "rejected",
          note,
          quickPicks,
        }),
      ).resolves.toEqual({
        candidacyId: null,
        decisionId: null,
        outcome,
        wasReplayed: false,
      });
      expect(port.decideAutonomousSourcingResult).not.toHaveBeenCalled();
    },
  );

  it("refuses an approval that picks a rejection reason or names other with no note", async () => {
    const port = decidePort({
      candidacyId: id(10),
      decisionId: id(11),
      outcome: "approved",
      wasReplayed: false,
    });
    await expect(
      decideAutonomousSourcingResult(port, {
        ...decide,
        quickPicks: ["wrong_level"],
      }),
    ).resolves.toMatchObject({ outcome: "reason_invalid" });
    await expect(
      decideAutonomousSourcingResult(port, {
        ...decide,
        note: " ",
        quickPicks: ["other"],
      }),
    ).resolves.toMatchObject({ outcome: "reason_required" });
    expect(port.decideAutonomousSourcingResult).not.toHaveBeenCalled();
  });

  it("hands every outcome the door can answer back as the port gave it", async () => {
    for (const outcome of [
      "suppressed",
      "already_in_pipeline",
      "employer_excluded",
      "already_decided",
      "not_reviewable",
      "stale_card",
      "state_conflict",
      "actor_forbidden",
      "invalid_request",
      "idempotency_conflict",
      "not_found",
      "role_inactive",
      "mode_mismatch",
    ] as const) {
      const result = {
        candidacyId: null,
        decisionId: outcome === "already_decided" ? id(11) : null,
        outcome,
        wasReplayed: false,
      } as const;
      await expect(
        decideAutonomousSourcingResult(decidePort(result), decide),
      ).resolves.toBe(result);
    }
  });

  it("undoes a decision through the port", async () => {
    const result = {
      outcome: "undone",
      undoDecisionId: id(12),
      wasReplayed: false,
    } as const;
    const port = {
      undoAutonomousSourcingReviewDecision: vi.fn().mockResolvedValue(result),
    } satisfies Pick<
      AutonomousSourcingReviewDecisionPort,
      "undoAutonomousSourcingReviewDecision"
    >;
    await expect(
      undoAutonomousSourcingReviewDecision(port, undo),
    ).resolves.toBe(result);
    expect(port.undoAutonomousSourcingReviewDecision).toHaveBeenCalledWith(
      undo,
    );
  });

  it("hands every refusal of an undo back as the port gave it", async () => {
    for (const outcome of [
      "not_undoable",
      "superseded",
      "not_decider",
      "undo_window_closed",
      "candidate_published",
      "outreach_started",
      "state_conflict",
    ] as const) {
      const result = { outcome, undoDecisionId: null, wasReplayed: false };
      const port = {
        undoAutonomousSourcingReviewDecision: vi.fn().mockResolvedValue(result),
      };
      await expect(
        undoAutonomousSourcingReviewDecision(port, undo),
      ).resolves.toBe(result);
    }
  });
});
