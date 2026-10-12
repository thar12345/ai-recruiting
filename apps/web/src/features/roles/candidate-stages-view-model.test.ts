import { describe, expect, it } from "vitest";

import type { RoleCandidateStage } from "@provena/application";

import { toCandidateStagesView } from "./candidate-stages-view-model";

function stage(
  currentState: RoleCandidateStage["currentState"],
  fullName: string,
): RoleCandidateStage {
  return {
    candidacyId: `00000000-0000-4000-8000-0000000000${currentState.length}`,
    currentState,
    fullName,
    lockVersion: "4",
    stateEventId: "00000000-0000-4000-8000-000000000099",
    stateSince: new Date("2026-10-01T09:30:00Z"),
  };
}

describe("toCandidateStagesView", () => {
  it("is empty for no candidacies", () => {
    expect(toCandidateStagesView([])).toEqual({ rows: [] });
  });

  it("offers the next stage and ends at offer", () => {
    const view = toCandidateStagesView([
      stage("introduced", "Ada"),
      stage("scheduled", "Bea"),
      stage("interviewing", "Cy"),
      stage("offer", "Di"),
    ]);

    expect(view.rows.map((row) => [row.fullName, row.nextState])).toEqual([
      ["Ada", "scheduled"],
      ["Bea", "interviewing"],
      ["Cy", "offer"],
      ["Di", null],
    ]);
  });

  it("serialises the time and keeps the version as text", () => {
    const [row] = toCandidateStagesView([stage("introduced", "Ada")]).rows;

    expect(row).toMatchObject({
      lockVersion: "4",
      stateSince: "2026-10-01T09:30:00.000Z",
    });
  });
});
