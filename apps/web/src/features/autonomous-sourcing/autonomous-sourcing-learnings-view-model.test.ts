import { describe, expect, it } from "vitest";

import {
  applicationLearningsView,
  emptyApplicationLearningsView,
  emptyScreenLearningsView,
  learningsRoleId,
  screenLearningsView,
} from "./autonomous-sourcing-learnings-test-fixtures";
import { toAutonomousSourcingLearningsScreenView } from "./autonomous-sourcing-learnings-view-model";

describe("toAutonomousSourcingLearningsScreenView", () => {
  it("keeps the order, turns dates into ISO text and the lock version into digits", () => {
    expect(
      toAutonomousSourcingLearningsScreenView(
        learningsRoleId,
        applicationLearningsView,
      ),
    ).toEqual(screenLearningsView);
  });

  it("marks a human line that came from an earlier line as edited", () => {
    const view = toAutonomousSourcingLearningsScreenView(
      learningsRoleId,
      applicationLearningsView,
    );
    expect(view.lines.map((line) => [line.originKind, line.edited])).toEqual([
      ["agent", false],
      ["human", true],
      ["human", false],
    ]);
  });

  it("carries no person, candidacy or link from a decision", () => {
    const view = toAutonomousSourcingLearningsScreenView(
      learningsRoleId,
      applicationLearningsView,
    );
    expect(Object.keys(view.lines[0]!.decisions[0]!).sort()).toEqual([
      "decidedAt",
      "decision",
      "decisionId",
      "judgeVerdict",
      "note",
      "quickPicks",
      "superseded",
    ]);
  });

  it("projects a Role with no learnings as lock version 0 and no lines", () => {
    expect(
      toAutonomousSourcingLearningsScreenView(
        learningsRoleId,
        emptyApplicationLearningsView,
      ),
    ).toEqual(emptyScreenLearningsView);
  });

  it("is frozen, so a client component cannot change the server's view", () => {
    const view = toAutonomousSourcingLearningsScreenView(
      learningsRoleId,
      applicationLearningsView,
    );
    expect(Object.isFrozen(view)).toBe(true);
    expect(Object.isFrozen(view.lines)).toBe(true);
    expect(Object.isFrozen(view.lines[0])).toBe(true);
    expect(Object.isFrozen(view.lines[0]!.decisions)).toBe(true);
  });
});
