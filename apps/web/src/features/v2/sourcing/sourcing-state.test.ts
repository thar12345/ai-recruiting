import { describe, expect, it } from "vitest";

import { sampleSourcingByRole } from "../sample-data/sourcing";
import {
  addExclusion,
  addTarget,
  awaitingReview,
  canResume,
  clampDwellMs,
  createInitialSourcingState,
  decide,
  isValidDecision,
  orderQueue,
  parseList,
  pinTarget,
  removeTarget,
  resolveSuggestion,
  resume,
  retryView,
  savePersona,
  setTarget,
  sourcingReducer,
  undo,
  type RoleSourcingState,
} from "./sourcing-state";

const initial = createInitialSourcingState();
const founding = initial.fe;

function approve(role: RoleSourcingState, resultId: string) {
  return decide(role, {
    resultId,
    outcome: "approved",
    quickPicks: [],
    note: "",
    shownAtMs: 1_000,
    nowMs: 5_000,
  });
}

describe("orderQueue", () => {
  it("puts strong first, then maybe, then second look, keeping sample order inside a group", () => {
    const sampleOrder = sampleSourcingByRole.fe.queue.map(
      (result) => result.id,
    );

    expect(sampleOrder).toEqual(["c3", "c4", "c2", "c1"]);
    expect(orderQueue(sampleSourcingByRole.fe.queue).map((r) => r.id)).toEqual([
      "c2",
      "c1",
      "c3",
      "c4",
    ]);
  });
});

describe("decide", () => {
  it("records the picks, note, dwell time and the judgement that was shown", () => {
    const next = decide(founding, {
      resultId: "c3",
      outcome: "rejected",
      quickPicks: ["wrong_level", "other"],
      note: "  Too junior for the brief  ",
      shownAtMs: 10_000,
      nowMs: 14_250,
    });

    expect(next.decisions).toEqual([
      {
        resultId: "c3",
        outcome: "rejected",
        quickPicks: ["wrong_level", "other"],
        note: "Too junior for the brief",
        dwellMs: 4_250,
        decidedAt: 14_250,
        judgementShown: {
          verdict: "maybe",
          checks: [
            {
              reading: "met",
              mustHave: "Shipped production TypeScript in a product team",
            },
            {
              reading: "met",
              mustHave: "3+ years building user-facing product",
            },
            {
              reading: "unclear",
              mustHave: "Worked at a seed or Series A startup",
            },
          ],
        },
      },
    ]);
  });

  it("removes the decided result from the queue and counts it as approved", () => {
    const next = approve(founding, "c2");

    expect(awaitingReview(next).map((result) => result.id)).toEqual([
      "c1",
      "c3",
      "c4",
    ]);
    expect(next.decisions[0]?.outcome).toBe("approved");
    expect(next.decisions[0]?.quickPicks).toEqual([]);
  });

  it("refuses a rejection with no reason", () => {
    const next = decide(founding, {
      resultId: "c3",
      outcome: "rejected",
      quickPicks: [],
      note: "",
      shownAtMs: 0,
      nowMs: 1,
    });

    expect(next).toBe(founding);
  });

  it("refuses Other without a note, and accepts it with one", () => {
    const refused = decide(founding, {
      resultId: "c3",
      outcome: "rejected",
      quickPicks: ["other"],
      note: "   ",
      shownAtMs: 0,
      nowMs: 1,
    });
    const accepted = decide(founding, {
      resultId: "c3",
      outcome: "rejected",
      quickPicks: ["other"],
      note: "Not a fit",
      shownAtMs: 0,
      nowMs: 1,
    });

    expect(refused).toBe(founding);
    expect(accepted.decisions).toHaveLength(1);
    expect(isValidDecision("rejected", ["other"], "")).toBe(false);
    expect(isValidDecision("rejected", ["location"], "")).toBe(true);
    expect(isValidDecision("approved", [], "")).toBe(true);
  });

  it("ignores a result that does not exist or was already decided", () => {
    expect(approve(founding, "nobody")).toBe(founding);

    const decided = approve(founding, "c2");
    expect(approve(decided, "c2")).toBe(decided);
  });

  it("clamps the dwell time to between zero and one hour", () => {
    expect(clampDwellMs(5_000, 1_000)).toBe(0);
    expect(clampDwellMs(0, 3 * 60 * 60 * 1000)).toBe(60 * 60 * 1000);
    expect(clampDwellMs(1_000, 1_400)).toBe(400);
  });
});

describe("undo", () => {
  it("puts the result back in its sorted place", () => {
    const decided = approve(approve(founding, "c2"), "c1");
    const restored = undo(decided, "c2");

    expect(awaitingReview(restored).map((result) => result.id)).toEqual([
      "c2",
      "c3",
      "c4",
    ]);
    expect(restored.decisions.map((entry) => entry.resultId)).toEqual(["c1"]);
  });

  it("does nothing for a result that was not decided", () => {
    expect(undo(founding, "c2")).toBe(founding);
  });
});

describe("resume", () => {
  it("resumes only the two pauses a Member may override", () => {
    expect(canResume({ reason: "queue_full", count: 160, limit: 150 })).toBe(
      true,
    );
    expect(canResume({ reason: "low_approval" })).toBe(true);
    expect(canResume({ reason: "targets_exhausted" })).toBe(false);
    expect(
      canResume({ reason: "monthly_cap_reached", date: "1 Dec 2026" }),
    ).toBe(false);
    expect(canResume({ reason: "role_inactive" })).toBe(false);
    expect(canResume({ reason: "role_brain_not_approved" })).toBe(false);
    expect(canResume(null)).toBe(false);
  });

  it("clears a resumable pause and refuses the others", () => {
    expect(resume(initial.pe).pause).toBeNull();
    expect(resume(initial.hod)).toBe(initial.hod);
    expect(resume(founding)).toBe(founding);
  });
});

describe("the weekly approval target", () => {
  it("stays between 1 and 50", () => {
    expect(setTarget(founding, 0).weeklyApprovalTarget).toBe(1);
    expect(setTarget(founding, 51).weeklyApprovalTarget).toBe(50);
    expect(setTarget(founding, 12).weeklyApprovalTarget).toBe(12);
    expect(setTarget(founding, 10)).toBe(founding);
  });
});

describe("targets and exclusions", () => {
  it("pins and unpins, and removes", () => {
    const pinned = pinTarget(founding, "t1");
    expect(pinned.targets.find((target) => target.id === "t1")?.pinned).toBe(
      true,
    );
    expect(
      pinTarget(pinned, "t1").targets.find((target) => target.id === "t1")
        ?.pinned,
    ).toBe(false);
    expect(
      removeTarget(founding, "t1").targets.map((target) => target.id),
    ).not.toContain("t1");
  });

  it("adds a Member pick at the next rank and refuses a duplicate", () => {
    const added = addTarget(founding, " Mosaic Data ", "Growing team");
    const target = added.targets.at(-1);

    expect(target).toMatchObject({
      company: "Mosaic Data",
      source: "member",
      status: "queued",
      rank: 7,
      approved: null,
      pinned: false,
    });
    expect(addTarget(added, "mosaic data", "again")).toBe(added);
    expect(addTarget(founding, "   ", "")).toBe(founding);
  });

  it("gives each added row its own id", () => {
    const twice = addTarget(addTarget(founding, "One", ""), "Two", "");
    const ids = twice.targets.map((target) => target.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it("adds an exclusion as a Member and refuses a duplicate", () => {
    const added = addExclusion(founding, "Mosaic Data", "Competitor");

    expect(added.exclusions.at(-1)).toMatchObject({
      company: "Mosaic Data",
      kind: "member",
      note: "Competitor",
    });
    expect(addExclusion(added, "MOSAIC DATA", "")).toBe(added);
    expect(addExclusion(founding, "northwind", "")).toBe(founding);
  });
});

describe("savePersona", () => {
  it("makes a new version written by the editor", () => {
    const next = savePersona(
      founding,
      "p1",
      {
        titles: ["Staff Engineer"],
        locations: ["Leeds"],
        rationale: "A new angle",
      },
      "Your Name",
    );
    const persona = next.personas.find((entry) => entry.id === "p1");

    expect(persona).toMatchObject({
      version: 3,
      titles: ["Staff Engineer"],
      locations: ["Leeds"],
      rationale: "A new angle",
      origin: { kind: "member", name: "Your Name" },
    });
  });

  it("splits a comma list into trimmed values", () => {
    expect(parseList(" A ,B,, C ")).toEqual(["A", "B", "C"]);
  });
});

describe("suggestions and view retries", () => {
  it("resolves a suggestion once", () => {
    const accepted = resolveSuggestion(founding, "accepted");

    expect(accepted.suggestionOutcome).toBe("accepted");
    expect(resolveSuggestion(accepted, "dismissed")).toBe(accepted);
  });

  it("marks a view as retried once", () => {
    const retried = retryView(initial.hod, "cycles");

    expect(retried.retriedViews).toEqual(["cycles"]);
    expect(retryView(retried, "cycles")).toBe(retried);
  });
});

describe("sourcingReducer", () => {
  it("changes only the role the action names", () => {
    const next = sourcingReducer(initial, {
      roleId: "ae",
      type: "setEnabled",
      enabled: false,
    });

    expect(next.ae.enabled).toBe(false);
    expect(next.fe).toBe(initial.fe);
    expect(next.pe).toBe(initial.pe);
  });

  it("returns the same state when an action changes nothing", () => {
    expect(sourcingReducer(initial, { roleId: "hod", type: "resume" })).toBe(
      initial,
    );
    expect(
      sourcingReducer(initial, {
        roleId: "fe",
        type: "setEnabled",
        enabled: true,
      }),
    ).toBe(initial);
  });

  it("sets the cap and the target", () => {
    const capped = sourcingReducer(initial, {
      roleId: "fe",
      type: "setCap",
      monthlyCapUsd: null,
    });
    const stepped = sourcingReducer(capped, {
      roleId: "fe",
      type: "setTarget",
      value: 11,
    });

    expect(stepped.fe.monthlyCapUsd).toBeNull();
    expect(stepped.fe.weeklyApprovalTarget).toBe(11);
  });
});
