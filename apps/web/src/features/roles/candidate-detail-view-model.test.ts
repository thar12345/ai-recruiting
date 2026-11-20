import { describe, expect, it } from "vitest";

import {
  candidatePipelineStates,
  candidateTransitionsFrom,
  isLegalCandidateTransition,
  type CandidatePipelineState,
} from "@provena/domain";

import {
  candidateDetailResponseSchema,
  type CandidateDetailResponse,
} from "./candidate-detail-contract";
import {
  candidateAddress,
  candidateDetailPath,
  candidateHeaderFromRow,
  candidatePipelineEndings,
  candidatePipelineMainPath,
  candidatePipelineSteps,
  parseCandidateSelection,
  toCandidateDetailView,
} from "./candidate-detail-view-model";

/** A candidacy that entered every state, so no earlier step reads as skipped. */
const everyState: ReadonlySet<CandidatePipelineState> = new Set(
  candidatePipelineStates,
);
const roleId = "11111111-1111-4111-8111-111111111111";
const candidacyId = "22222222-2222-4222-8222-222222222222";

describe("candidate selection in the address", () => {
  it("reads a candidacy id and lowercases it", () => {
    expect(parseCandidateSelection(candidacyId.toUpperCase())).toBe(
      candidacyId,
    );
  });

  it.each([
    ["absent", undefined],
    ["not an id", "nope"],
    ["empty", ""],
    ["repeated", [candidacyId, candidacyId]],
  ])("reads %s as none selected", (_name, value) => {
    expect(parseCandidateSelection(value)).toBeNull();
  });

  it("sets the candidate and keeps the filter and the page", () => {
    expect(
      candidateAddress(
        `/roles/${roleId}/candidates`,
        "?state=in_sequence&candidatesPage=2",
        candidacyId,
      ),
    ).toBe(
      `/roles/${roleId}/candidates?state=in_sequence&candidatesPage=2&candidate=${candidacyId}`,
    );
  });

  it("replaces a candidate already in the address", () => {
    expect(
      candidateAddress(
        `/roles/${roleId}/candidates`,
        `?candidate=${roleId}`,
        candidacyId,
      ),
    ).toBe(`/roles/${roleId}/candidates?candidate=${candidacyId}`);
  });

  it("clears the candidate and keeps the rest", () => {
    expect(
      candidateAddress(
        `/roles/${roleId}/candidates`,
        `?state=replied&candidate=${candidacyId}`,
        null,
      ),
    ).toBe(`/roles/${roleId}/candidates?state=replied`);
  });

  it("leaves a bare path when nothing else is in the address", () => {
    expect(
      candidateAddress(
        `/roles/${roleId}/candidates`,
        `?candidate=${candidacyId}`,
        null,
      ),
    ).toBe(`/roles/${roleId}/candidates`);
  });

  it("names the detail route for one Role and candidacy", () => {
    expect(candidateDetailPath(roleId, candidacyId)).toBe(
      `/api/roles/${roleId}/candidates/detail?candidacy=${candidacyId}`,
    );
  });
});

describe("the pipeline's main path", () => {
  it("leads from each step to the next through an edge of the domain graph", () => {
    candidatePipelineMainPath.slice(1).forEach((step, index) => {
      const previous = candidatePipelineMainPath[index];
      expect(
        previous !== undefined && isLegalCandidateTransition(previous, step),
        `${previous} -> ${step}`,
      ).toBe(true);
    });
  });

  it("starts where every candidacy starts and ends where a hire ends", () => {
    expect(candidatePipelineMainPath[0]).toBe("surfaced");
    expect(candidatePipelineMainPath.at(-1)).toBe("hired");
  });

  it("names no step twice", () => {
    expect(new Set(candidatePipelineMainPath).size).toBe(
      candidatePipelineMainPath.length,
    );
  });

  it("leaves exactly the endings off the path", () => {
    expect([...candidatePipelineEndings].sort()).toEqual([
      "client_passed",
      "cpl_rejected",
      "offer_declined",
      "rejected_by_client",
    ]);
    expect(
      candidatePipelineStates.filter(
        (state) =>
          !(candidatePipelineMainPath as readonly string[]).includes(state),
      ),
    ).toEqual(candidatePipelineEndings);
  });

  it("is reachable: every main-path state after the first has a predecessor on the path", () => {
    for (const step of candidatePipelineMainPath.slice(1)) {
      expect(
        candidatePipelineMainPath.some((from) =>
          candidateTransitionsFrom(from).includes(step),
        ),
        step,
      ).toBe(true);
    }
  });
});

describe("candidatePipelineSteps", () => {
  it.each(candidatePipelineMainPath)(
    "marks %s current, the steps before it done and the rest upcoming",
    (state) => {
      const steps = candidatePipelineSteps(state, null, everyState);
      const position = candidatePipelineMainPath.indexOf(state);

      expect(steps.map((step) => step.state)).toEqual([
        ...candidatePipelineMainPath,
      ]);
      expect(steps.map((step) => step.status)).toEqual(
        candidatePipelineMainPath.map((_step, index) =>
          index < position
            ? "done"
            : index === position
              ? "current"
              : "upcoming",
        ),
      );
    },
  );

  it("marks a step the candidacy never entered as skipped, not done", () => {
    const visited = new Set<CandidatePipelineState>([
      "surfaced",
      "cpl_approved",
      "published",
      "replied",
    ]);

    const steps = candidatePipelineSteps("replied", "published", visited);

    expect(steps.slice(0, 5).map((step) => [step.state, step.status])).toEqual([
      ["surfaced", "done"],
      ["cpl_approved", "done"],
      ["published", "done"],
      ["in_sequence", "skipped"],
      ["replied", "current"],
    ]);
    expect(steps.slice(5).every((step) => step.status === "upcoming")).toBe(
      true,
    );
  });

  it("marks the client approval skipped when the submission went straight to the introduction", () => {
    const visited = new Set<CandidatePipelineState>([
      "surfaced",
      "cpl_approved",
      "published",
      "in_sequence",
      "replied",
      "submitted",
      "introduced",
    ]);

    const steps = candidatePipelineSteps("introduced", "submitted", visited);

    expect(steps.find((step) => step.state === "client_approved")).toEqual({
      state: "client_approved",
      status: "skipped",
    });
    expect(steps.filter((step) => step.status === "skipped")).toHaveLength(1);
    expect(steps.find((step) => step.state === "submitted")?.status).toBe(
      "done",
    );
  });

  it("marks skipped steps before an ending too", () => {
    const visited = new Set<CandidatePipelineState>([
      "surfaced",
      "cpl_approved",
      "published",
      "replied",
      "submitted",
      "introduced",
      "rejected_by_client",
    ]);

    const steps = candidatePipelineSteps(
      "rejected_by_client",
      "introduced",
      visited,
    );

    expect(
      steps.filter((step) => step.status === "skipped").map((s) => s.state),
    ).toEqual(["in_sequence", "client_approved"]);
    expect(steps.at(-1)).toEqual({
      state: "rejected_by_client",
      status: "ended",
    });
  });

  it("only ever skips a step before the current or ending one", () => {
    for (const state of candidatePipelineStates) {
      const steps = candidatePipelineSteps(state, null, new Set());
      const markerIndex = steps.findIndex(
        (step) => step.status === "current" || step.status === "ended",
      );
      expect(markerIndex, state).toBeGreaterThanOrEqual(0);
      expect(
        steps.slice(markerIndex).some((step) => step.status === "skipped"),
      ).toBe(false);
    }
  });

  it("ends the path where an ending was reached and shows no later step", () => {
    const rejected = candidatePipelineSteps(
      "cpl_rejected",
      "surfaced",
      everyState,
    );

    expect(rejected).toEqual([
      { state: "surfaced", status: "done" },
      { state: "cpl_rejected", status: "ended" },
    ]);
  });

  it("ends a client pass after the submission", () => {
    expect(
      candidatePipelineSteps("client_passed", "submitted", everyState).map(
        (step) => step.state,
      ),
    ).toEqual([
      "surfaced",
      "cpl_approved",
      "published",
      "in_sequence",
      "replied",
      "submitted",
      "client_passed",
    ]);
  });

  it("ends a client pass after the approval it corrected", () => {
    const steps = candidatePipelineSteps(
      "client_passed",
      "client_approved",
      everyState,
    );

    expect(steps.at(-2)).toEqual({ state: "client_approved", status: "done" });
    expect(steps.at(-1)).toEqual({ state: "client_passed", status: "ended" });
  });

  it("ends a declined offer after the offer", () => {
    const steps = candidatePipelineSteps("offer_declined", "offer", everyState);

    expect(steps.at(-2)).toEqual({ state: "offer", status: "done" });
    expect(steps.at(-1)).toEqual({ state: "offer_declined", status: "ended" });
  });

  it.each(["introduced", "scheduled", "interviewing", "offer"] as const)(
    "ends a client rejection after %s, the step it left from",
    (from) => {
      const steps = candidatePipelineSteps(
        "rejected_by_client",
        from,
        everyState,
      );

      expect(steps.at(-2)).toEqual({ state: from, status: "done" });
      expect(steps.at(-1)).toEqual({
        state: "rejected_by_client",
        status: "ended",
      });
      expect(steps.filter((step) => step.status === "ended")).toHaveLength(1);
    },
  );

  it.each(candidatePipelineEndings)(
    "draws %s as the one ending, after done steps only",
    (ending) => {
      for (const cameFrom of [null, ...candidatePipelineStates]) {
        const steps = candidatePipelineSteps(ending, cameFrom, everyState);

        expect(steps.at(-1)).toEqual({ state: ending, status: "ended" });
        expect(steps.slice(0, -1).every((step) => step.status === "done")).toBe(
          true,
        );
        expect(steps.filter((step) => step.status === "current")).toHaveLength(
          0,
        );
        const anchor = steps.at(-2)?.state;
        expect(anchor, `${ending} from ${cameFrom}`).toBeDefined();
        expect(
          anchor !== undefined && isLegalCandidateTransition(anchor, ending),
        ).toBe(true);
      }
    },
  );

  it("falls back to the first step that leads to the ending when it is not told where it came from", () => {
    expect(
      candidatePipelineSteps("rejected_by_client", null, everyState).at(-2)
        ?.state,
    ).toBe("introduced");
    expect(
      candidatePipelineSteps("cpl_rejected", null, everyState).at(-2)?.state,
    ).toBe("surfaced");
  });

  it("ignores a came-from state the graph does not allow", () => {
    expect(
      candidatePipelineSteps("cpl_rejected", "hired", everyState).at(-2)?.state,
    ).toBe("surfaced");
  });

  it("draws every pipeline state with exactly one current or ended step", () => {
    for (const state of candidatePipelineStates as readonly CandidatePipelineState[]) {
      const steps = candidatePipelineSteps(state, null, everyState);
      expect(
        steps.filter(
          (step) => step.status === "current" || step.status === "ended",
        ),
        state,
      ).toHaveLength(1);
    }
  });
});

const response: CandidateDetailResponse = {
  candidacyId,
  currentCompanyName: "Northwind",
  currentState: "published",
  currentTitle: "Staff Engineer",
  foundBy: {
    source: "crust_search",
    threadId: "44444444-4444-4444-8444-444444444444",
    threadNumber: 2,
    title: "SDRs from competitors",
  },
  fullName: "Ada Pipeline",
  headline: "Builds distributed systems",
  history: [
    {
      actorDisplayName: null,
      actorKind: "system",
      fromState: null,
      occurredAt: "2026-09-01T10:00:00.000Z",
      sequenceNumber: 1,
      toState: "surfaced",
    },
    {
      actorDisplayName: "Detail Member",
      actorKind: "member",
      fromState: "surfaced",
      occurredAt: "2026-09-01T11:00:00.000Z",
      sequenceNumber: 2,
      toState: "cpl_approved",
    },
    {
      actorDisplayName: null,
      actorKind: "provider",
      fromState: "cpl_approved",
      occurredAt: "2026-09-01T12:00:00.000Z",
      sequenceNumber: 3,
      toState: "published",
    },
  ],
  linkedinOnly: true,
  origin: "sourcing",
  profile: null,
  score: "87.5000",
  stateSince: "2026-09-01T12:00:00.000Z",
  tier: 1,
};

describe("toCandidateDetailView", () => {
  const now = new Date("2026-10-21T16:00:00Z");

  it("lists the history newest first with each actor", () => {
    const view = toCandidateDetailView(response, now);

    expect(
      view.history.map((item) => [item.sequenceNumber, item.state, item.actor]),
    ).toEqual([
      [3, "published", { kind: "provider" }],
      [2, "cpl_approved", { kind: "member", name: "Detail Member" }],
      [1, "surfaced", { kind: "system" }],
    ]);
    expect(view.history[0]?.occurredAt).toEqual(
      new Date("2026-09-01T12:00:00Z"),
    );
  });

  it("keeps a Member's event when the name is missing", () => {
    const view = toCandidateDetailView(
      {
        ...response,
        history: response.history.map((event) =>
          event.actorKind === "member"
            ? { ...event, actorDisplayName: null }
            : event,
        ),
      },
      now,
    );

    expect(view.history[1]?.actor).toEqual({ kind: "member", name: null });
  });

  it("reads a candidacy no search found as having no chat", () => {
    expect(
      toCandidateDetailView({ ...response, foundBy: null }, now).header.foundBy,
    ).toEqual({ kind: "none" });
  });

  it("carries the header facts, the score as a number and the state's start", () => {
    const view = toCandidateDetailView(response, now);

    expect(view.header).toEqual({
      currentCompanyName: "Northwind",
      currentTitle: "Staff Engineer",
      foundBy: {
        kind: "chat",
        threadId: "44444444-4444-4444-8444-444444444444",
        title: "SDRs from competitors",
      },
      fullName: "Ada Pipeline",
      headline: "Builds distributed systems",
      linkedinOnly: true,
      score: 87.5,
      state: "published",
      tier: 1,
    });
    expect(view.stateSince).toEqual(new Date("2026-09-01T12:00:00Z"));
    expect(view.candidacyId).toBe(candidacyId);
  });

  it("tells an autonomous candidacy's header from its origin, not its chat", () => {
    expect(
      toCandidateDetailView({ ...response, origin: "autonomous_sourcing" }, now)
        .header.foundBy,
    ).toEqual({ kind: "autonomous" });
    expect(toCandidateDetailView(response, now).header.foundBy).toMatchObject({
      kind: "chat",
    });
  });

  it("reads today's UTC day once from the clock it is given", () => {
    expect(toCandidateDetailView(response, now).asOfUtc).toBe("2026-10-21");
  });

  it("draws the path to the current state", () => {
    const steps = toCandidateDetailView(response, now).steps;

    expect(steps.find((step) => step.status === "current")?.state).toBe(
      "published",
    );
  });

  it("draws a client rejection after the step the candidacy left", () => {
    const steps = toCandidateDetailView(
      {
        ...response,
        currentState: "rejected_by_client",
        history: [
          ...response.history,
          {
            actorDisplayName: null,
            actorKind: "system",
            fromState: "submitted",
            occurredAt: "2026-09-02T11:00:00.000Z",
            sequenceNumber: 4,
            toState: "introduced",
          },
          {
            actorDisplayName: null,
            actorKind: "external_user",
            fromState: "introduced",
            occurredAt: "2026-09-02T12:00:00.000Z",
            sequenceNumber: 5,
            toState: "rejected_by_client",
          },
        ],
        stateSince: "2026-09-02T12:00:00.000Z",
      },
      now,
    ).steps;

    expect(steps.slice(-2)).toEqual([
      { state: "introduced", status: "done" },
      { state: "rejected_by_client", status: "ended" },
    ]);
  });

  it("marks the in-sequence step skipped for a LinkedIn-only candidate published straight to replied", () => {
    const view = toCandidateDetailView(
      {
        ...response,
        currentState: "replied",
        history: [
          ...response.history,
          {
            actorDisplayName: null,
            actorKind: "person",
            fromState: "published",
            occurredAt: "2026-09-02T12:00:00.000Z",
            sequenceNumber: 4,
            toState: "replied",
          },
        ],
        linkedinOnly: true,
        stateSince: "2026-09-02T12:00:00.000Z",
      },
      now,
    );

    expect(
      view.steps.map((step) => [step.state, step.status]).slice(0, 5),
    ).toEqual([
      ["surfaced", "done"],
      ["cpl_approved", "done"],
      ["published", "done"],
      ["in_sequence", "skipped"],
      ["replied", "current"],
    ]);
  });

  it("marks the client approval skipped when a submission went straight to the introduction", () => {
    const path = [
      "surfaced",
      "cpl_approved",
      "published",
      "in_sequence",
      "replied",
      "submitted",
      "introduced",
    ] as const;
    const view = toCandidateDetailView(
      {
        ...response,
        currentState: "introduced",
        history: path.map((toState, index) => ({
          actorDisplayName: null,
          actorKind: "system" as const,
          fromState: index === 0 ? null : (path[index - 1] ?? null),
          occurredAt: "2026-09-01T10:00:00.000Z",
          sequenceNumber: index + 1,
          toState,
        })),
        stateSince: "2026-09-01T10:00:00.000Z",
      },
      now,
    );

    expect(view.steps.filter((step) => step.status === "skipped")).toEqual([
      { state: "client_approved", status: "skipped" },
    ]);
  });

  it("has no profile when none is saved or this build cannot read it", () => {
    expect(toCandidateDetailView(response, now).profile).toBeNull();
    expect(
      toCandidateDetailView(
        { ...response, profile: { status: "unsupported_profile" } },
        now,
      ).profile,
    ).toBeNull();
  });

  it("passes a loaded profile through", () => {
    const evidence = {
      invalidWithinLimitCount: 0,
      omittedByLimitCount: 0,
      receivedCount: 0,
    };
    const profile = {
      collectionEvidence: {
        currentEmployment: evidence,
        pastEmployment: evidence,
        schools: evidence,
      },
      currentCompanyName: null,
      currentEmployment: [],
      currentTitle: null,
      fullName: "Ada Pipeline",
      headline: null,
      linkedinUrl: null,
      location: null,
      pastEmployment: [],
      photoUrl: null,
      richerDetailsSaved: true,
      schools: [],
    };

    expect(
      toCandidateDetailView(
        {
          ...response,
          profile: { profile, schemaVersion: 4, status: "loaded" },
        },
        now,
      ).profile,
    ).toEqual(profile);
  });

  it("leaves a candidacy that has not scored without a score", () => {
    expect(
      toCandidateDetailView({ ...response, score: null, tier: null }, now)
        .header,
    ).toMatchObject({ score: null, tier: null });
  });
});

describe("the candidate detail contract", () => {
  it("refuses an origin it does not know and one that is missing", () => {
    expect(candidateDetailResponseSchema.safeParse(response).success).toBe(
      true,
    );
    expect(
      candidateDetailResponseSchema.safeParse({ ...response, origin: "other" })
        .success,
    ).toBe(false);
    const withoutOrigin: Partial<CandidateDetailResponse> = { ...response };
    delete withoutOrigin.origin;
    expect(candidateDetailResponseSchema.safeParse(withoutOrigin).success).toBe(
      false,
    );
  });
});

describe("candidateHeaderFromRow", () => {
  it("draws a table row's facts and no headline", () => {
    expect(
      candidateHeaderFromRow({
        candidacyId,
        currentCompanyName: "Northwind",
        currentTitle: null,
        foundBy: { kind: "none" },
        fullName: "Ada Pipeline",
        linkedinOnly: false,
        score: 87.5,
        state: "surfaced",
        tier: 1,
      }),
    ).toEqual({
      currentCompanyName: "Northwind",
      currentTitle: null,
      foundBy: { kind: "none" },
      fullName: "Ada Pipeline",
      headline: null,
      linkedinOnly: false,
      score: 87.5,
      state: "surfaced",
      tier: 1,
    });
  });
});
