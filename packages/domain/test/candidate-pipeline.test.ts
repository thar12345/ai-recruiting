import { describe, expect, it } from "vitest";

import {
  candidatePipelineStates,
  candidateTransitionRequiresReason,
  candidateTransitionsFrom,
  evaluateCandidateTransition,
  initialCandidatePipelineState,
  isLegalCandidateTransition,
  isTerminalCandidatePipelineState,
  replayCandidateHistory,
  type CandidateHistoryEvent,
  type CandidatePipelineState,
  type CandidateTransitionActor,
} from "../src/index.js";

const member: CandidateTransitionActor = Object.freeze({
  kind: "member",
  memberId: "11111111-1111-4111-8111-111111111111",
});

/**
 * The graph restated independently of the implementation. A change to the
 * contract has to be made here too, which is what stops an accidental edge
 * from passing review.
 */
const expectedGraph: Readonly<
  Record<CandidatePipelineState, readonly CandidatePipelineState[]>
> = Object.freeze({
  client_approved: ["client_passed", "introduced"],
  client_passed: ["client_approved"],
  cpl_approved: ["published", "cpl_rejected"],
  cpl_rejected: ["cpl_approved"],
  hired: [],
  in_sequence: ["replied"],
  interviewing: ["offer", "rejected_by_client"],
  introduced: ["scheduled", "rejected_by_client"],
  offer: ["hired", "offer_declined", "rejected_by_client"],
  offer_declined: [],
  published: ["in_sequence", "replied"],
  rejected_by_client: [],
  replied: ["submitted"],
  scheduled: ["interviewing", "rejected_by_client"],
  submitted: ["client_approved", "client_passed", "introduced"],
  surfaced: ["cpl_approved", "cpl_rejected"],
});

/**
 * Representative paths from `surfaced` to a terminal state, including both
 * correction directions and the two documented shortcuts.
 */
const legalPaths: readonly (readonly CandidatePipelineState[])[] = [
  ["surfaced", "cpl_rejected"],
  ["surfaced", "cpl_rejected", "cpl_approved"],
  ["surfaced", "cpl_approved", "cpl_rejected", "cpl_approved", "cpl_rejected"],
  [
    "surfaced",
    "cpl_rejected",
    "cpl_approved",
    "published",
    "replied",
    "submitted",
    "introduced",
  ],
  [
    "surfaced",
    "cpl_approved",
    "published",
    "in_sequence",
    "replied",
    "submitted",
    "client_passed",
    "client_approved",
    "introduced",
    "scheduled",
    "interviewing",
    "offer",
  ],
  [
    "surfaced",
    "cpl_approved",
    "published",
    "in_sequence",
    "replied",
    "submitted",
    "client_approved",
    "client_passed",
    "client_approved",
    "introduced",
    "scheduled",
    "interviewing",
    "offer",
  ],
  [
    "surfaced",
    "cpl_approved",
    "published",
    "in_sequence",
    "replied",
    "submitted",
    "client_approved",
    "introduced",
    "scheduled",
    "interviewing",
    "offer",
  ],
  [
    "surfaced",
    "cpl_approved",
    "published",
    "replied",
    "submitted",
    "introduced",
    "scheduled",
    "interviewing",
    "offer",
  ],
  [
    "surfaced",
    "cpl_approved",
    "published",
    "replied",
    "submitted",
    "introduced",
    "scheduled",
    "interviewing",
    "offer",
    "hired",
  ],
  [
    "surfaced",
    "cpl_approved",
    "published",
    "replied",
    "submitted",
    "introduced",
    "scheduled",
    "interviewing",
    "offer",
    "offer_declined",
  ],
  [
    "surfaced",
    "cpl_approved",
    "published",
    "replied",
    "submitted",
    "introduced",
    "scheduled",
    "interviewing",
    "offer",
    "rejected_by_client",
  ],
  [
    "surfaced",
    "cpl_approved",
    "published",
    "replied",
    "submitted",
    "client_approved",
    "introduced",
    "scheduled",
    "rejected_by_client",
  ],
  [
    "surfaced",
    "cpl_approved",
    "published",
    "replied",
    "submitted",
    "introduced",
    "rejected_by_client",
  ],
];

function isDecisionSwitch(
  from: CandidatePipelineState,
  to: CandidatePipelineState,
): boolean {
  return (
    (from === "cpl_approved" && to === "cpl_rejected") ||
    (from === "cpl_rejected" && to === "cpl_approved")
  );
}

function reasonFor(to: CandidatePipelineState): string | null {
  return candidateTransitionRequiresReason(to) ? "Already an AE." : null;
}

function historyFor(
  path: readonly CandidatePipelineState[],
): readonly CandidateHistoryEvent[] {
  return path.map((to, index) => ({
    from: index === 0 ? null : (path[index - 1] ?? null),
    sequenceNumber: index + 1,
    to,
  }));
}

describe("candidate pipeline graph", () => {
  it("exposes all sixteen states of the checked enum", () => {
    expect(candidatePipelineStates).toEqual(Object.keys(expectedGraph).sort());
  });

  it("matches the independently stated legal graph", () => {
    for (const state of candidatePipelineStates) {
      expect(candidateTransitionsFrom(state)).toEqual(expectedGraph[state]);
    }
  });

  it("accepts exactly the legal edges and rejects every other pair", () => {
    for (const from of candidatePipelineStates) {
      for (const to of candidatePipelineStates) {
        expect(isLegalCandidateTransition(from, to)).toBe(
          expectedGraph[from].includes(to),
        );
      }
    }
  });

  it("rejects self transitions for every state", () => {
    for (const state of candidatePipelineStates) {
      expect(isLegalCandidateTransition(state, state)).toBe(false);
    }
  });

  it("never allows a move back into the initial state", () => {
    for (const state of candidatePipelineStates) {
      expect(
        isLegalCandidateTransition(state, initialCandidatePipelineState),
      ).toBe(false);
    }
  });

  it("keeps the three post-introduction outcomes terminal while either review decision and either client decision can be corrected", () => {
    const terminal = candidatePipelineStates.filter(
      isTerminalCandidatePipelineState,
    );
    expect(terminal).toEqual(["hired", "offer_declined", "rejected_by_client"]);
  });

  it("lets a review decision change only before publication", () => {
    expect(isLegalCandidateTransition("cpl_approved", "cpl_rejected")).toBe(
      true,
    );
    expect(isLegalCandidateTransition("cpl_rejected", "cpl_approved")).toBe(
      true,
    );
    for (const later of candidatePipelineStates.filter(
      (state) => !["surfaced", "cpl_approved", "cpl_rejected"].includes(state),
    )) {
      expect(isLegalCandidateTransition(later, "cpl_rejected")).toBe(false);
      expect(isLegalCandidateTransition(later, "cpl_approved")).toBe(false);
    }
    expect(isLegalCandidateTransition("cpl_rejected", "published")).toBe(false);
  });

  it("reaches every state from the initial state", () => {
    const reached = new Set<CandidatePipelineState>([
      initialCandidatePipelineState,
    ]);
    const queue: CandidatePipelineState[] = [initialCandidatePipelineState];
    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined) break;
      for (const next of candidateTransitionsFrom(current)) {
        if (!reached.has(next)) {
          reached.add(next);
          queue.push(next);
        }
      }
    }
    expect([...reached].sort()).toEqual([...candidatePipelineStates]);
  });
});

describe("evaluateCandidateTransition", () => {
  it("walks every legal path end to end", () => {
    for (const path of legalPaths) {
      for (let index = 1; index < path.length; index += 1) {
        const from = path[index - 1];
        const to = path[index];
        if (from === undefined || to === undefined) throw new Error("bad path");
        const sourceId =
          to === "published" || isDecisionSwitch(from, to)
            ? "22222222-2222-4222-8222-222222222222"
            : null;
        const sourceType =
          to === "published" ? "campaign_membership" : "review_action";
        const result = evaluateCandidateTransition({
          actor: member,
          from,
          reason: reasonFor(to),
          sourceId,
          sourceType,
          to,
        });
        expect(result).toEqual({
          ok: true,
          value: {
            actor: member,
            from,
            reason: reasonFor(to),
            sourceId,
            sourceType,
            to,
          },
        });
      }
    }
  });

  it("rejects every illegal edge loudly", () => {
    for (const from of candidatePipelineStates) {
      for (const to of candidatePipelineStates) {
        if (expectedGraph[from].includes(to)) continue;
        expect(
          evaluateCandidateTransition({
            actor: member,
            from,
            reason: "Any reason.",
            sourceId: null,
            sourceType: "review_action",
            to,
          }),
        ).toEqual({
          error: { code: "illegal_candidate_transition", kind: "validation" },
          ok: false,
        });
      }
    }
  });

  it("requires a reason for a rejection and a client pass", () => {
    expect(
      candidatePipelineStates.filter(candidateTransitionRequiresReason),
    ).toEqual(["client_passed", "cpl_rejected"]);

    for (const [from, to] of [
      ["surfaced", "cpl_rejected"],
      ["submitted", "client_passed"],
      ["client_approved", "client_passed"],
    ] as const) {
      for (const reason of [null, "", "   "]) {
        expect(
          evaluateCandidateTransition({
            actor: member,
            from,
            reason,
            sourceId: null,
            sourceType: "review_action",
            to,
          }),
        ).toEqual({
          error: {
            code: "candidate_transition_reason_required",
            kind: "validation",
          },
          ok: false,
        });
      }
    }
  });

  it("normalizes a whitespace-padded reason and source type", () => {
    const result = evaluateCandidateTransition({
      actor: member,
      from: "surfaced",
      reason: "\t Too senior for the band. \r\n",
      sourceId: "22222222-2222-4222-8222-222222222222",
      sourceType: "  review_action  ",
      to: "cpl_rejected",
    });

    expect(result).toEqual({
      ok: true,
      value: {
        actor: member,
        from: "surfaced",
        reason: "Too senior for the band.",
        sourceId: "22222222-2222-4222-8222-222222222222",
        sourceType: "review_action",
        to: "cpl_rejected",
      },
    });
  });

  it("drops a blank reason on a state that does not require one", () => {
    const result = evaluateCandidateTransition({
      actor: { kind: "system" },
      from: "cpl_approved",
      reason: "   ",
      sourceId: "22222222-2222-4222-8222-222222222222",
      sourceType: "campaign_membership",
      to: "published",
    });

    expect(result).toEqual({
      ok: true,
      value: {
        actor: { kind: "system" },
        from: "cpl_approved",
        reason: null,
        sourceId: "22222222-2222-4222-8222-222222222222",
        sourceType: "campaign_membership",
        to: "published",
      },
    });
  });

  it.each([
    {
      sourceType: "publication_batch",
      sourceId: "22222222-2222-4222-8222-222222222222",
    },
    { sourceType: "campaign_membership", sourceId: null },
    { sourceType: "campaign_membership", sourceId: " " },
  ])(
    "refuses publication without a membership source: $sourceType/$sourceId",
    (source) => {
      expect(
        evaluateCandidateTransition({
          actor: member,
          from: "cpl_approved",
          to: "published",
          reason: null,
          ...source,
        }),
      ).toEqual({
        ok: false,
        error: {
          kind: "validation",
          code: "candidate_transition_source_required",
        },
      });
    },
  );

  it.each([
    { sourceType: "review_action", sourceId: null },
    { sourceType: "review_action", sourceId: " " },
    {
      sourceType: "campaign_membership",
      sourceId: "22222222-2222-4222-8222-222222222222",
    },
    {
      sourceType: "slack_decision",
      sourceId: "22222222-2222-4222-8222-222222222222",
    },
  ])(
    "refuses a change of review decision without a review action source: $sourceType/$sourceId",
    (source) => {
      for (const [from, to] of [
        ["cpl_approved", "cpl_rejected"],
        ["cpl_rejected", "cpl_approved"],
      ] as const) {
        expect(
          evaluateCandidateTransition({
            actor: member,
            from,
            to,
            reason: "Changed my mind.",
            ...source,
          }),
        ).toEqual({
          ok: false,
          error: {
            kind: "validation",
            code: "candidate_transition_source_required",
          },
        });
      }
    },
  );

  it("still needs a reason to move a candidate back to rejected", () => {
    expect(
      evaluateCandidateTransition({
        actor: member,
        from: "cpl_approved",
        to: "cpl_rejected",
        reason: " ",
        sourceId: "22222222-2222-4222-8222-222222222222",
        sourceType: "review_action",
      }),
    ).toEqual({
      ok: false,
      error: {
        kind: "validation",
        code: "candidate_transition_reason_required",
      },
    });
  });

  it("requires a source type so every event stays attributable", () => {
    expect(
      evaluateCandidateTransition({
        actor: member,
        from: "surfaced",
        reason: null,
        sourceId: null,
        sourceType: "   ",
        to: "cpl_approved",
      }),
    ).toEqual({
      error: {
        code: "candidate_transition_source_required",
        kind: "validation",
      },
      ok: false,
    });
  });

  it("checks legality before it checks the reason", () => {
    expect(
      evaluateCandidateTransition({
        actor: member,
        from: "offer",
        reason: null,
        sourceId: null,
        sourceType: "review_action",
        to: "cpl_rejected",
      }),
    ).toEqual({
      error: { code: "illegal_candidate_transition", kind: "validation" },
      ok: false,
    });
  });
});

describe("replayCandidateHistory", () => {
  it("rebuilds the final state of every legal path from the log alone", () => {
    for (const path of legalPaths) {
      expect(replayCandidateHistory(historyFor(path))).toEqual({
        ok: true,
        value: { sequenceNumber: path.length, state: path.at(-1) },
      });
    }
  });

  it("rejects an empty log", () => {
    expect(replayCandidateHistory([])).toEqual({
      error: { code: "candidate_history_invalid_origin", kind: "validation" },
      ok: false,
    });
  });

  it("rejects a log that does not open at surfaced", () => {
    expect(
      replayCandidateHistory([
        { from: null, sequenceNumber: 1, to: "cpl_approved" },
      ]),
    ).toEqual({
      error: { code: "candidate_history_invalid_origin", kind: "validation" },
      ok: false,
    });
  });

  it("rejects a log whose first event claims a predecessor", () => {
    expect(
      replayCandidateHistory([
        { from: "cpl_approved", sequenceNumber: 1, to: "surfaced" },
      ]),
    ).toEqual({
      error: { code: "candidate_history_invalid_origin", kind: "validation" },
      ok: false,
    });
  });

  it("rejects a gap in the sequence numbers", () => {
    expect(
      replayCandidateHistory([
        { from: null, sequenceNumber: 1, to: "surfaced" },
        { from: "surfaced", sequenceNumber: 3, to: "cpl_approved" },
      ]),
    ).toEqual({
      error: { code: "candidate_history_out_of_sequence", kind: "validation" },
      ok: false,
    });
  });

  it("rejects a log whose events do not chain", () => {
    expect(
      replayCandidateHistory([
        { from: null, sequenceNumber: 1, to: "surfaced" },
        { from: "surfaced", sequenceNumber: 2, to: "cpl_approved" },
        { from: "published", sequenceNumber: 3, to: "in_sequence" },
      ]),
    ).toEqual({
      error: { code: "candidate_history_broken_chain", kind: "validation" },
      ok: false,
    });
  });

  it("rejects a chained log that walks an illegal edge", () => {
    expect(
      replayCandidateHistory([
        { from: null, sequenceNumber: 1, to: "surfaced" },
        { from: "surfaced", sequenceNumber: 2, to: "cpl_approved" },
        { from: "cpl_approved", sequenceNumber: 3, to: "offer" },
      ]),
    ).toEqual({
      error: {
        code: "candidate_history_illegal_transition",
        kind: "validation",
      },
      ok: false,
    });
  });
});
