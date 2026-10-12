import { describe, expect, it } from "vitest";

import type { RoleCandidateStage } from "@provena/application";

import {
  candidateStageCopyKey,
  toCandidateStagesView,
} from "./candidate-stages-view-model";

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

  it("offers the next stage and the outcomes the graph allows, then nothing", () => {
    const view = toCandidateStagesView([
      stage("introduced", "Ada"),
      stage("scheduled", "Bea"),
      stage("interviewing", "Cy"),
      stage("offer", "Di"),
      stage("hired", "Ed"),
      stage("offer_declined", "Flo"),
      stage("rejected_by_client", "Gus"),
    ]);

    expect(view.rows.map((row) => [row.fullName, row.nextStates])).toEqual([
      ["Ada", ["scheduled", "rejected_by_client"]],
      ["Bea", ["interviewing", "rejected_by_client"]],
      ["Cy", ["offer", "rejected_by_client"]],
      ["Di", ["hired", "offer_declined", "rejected_by_client"]],
      ["Ed", []],
      ["Flo", []],
      ["Gus", []],
    ]);
  });

  it("names the caption of a recorded outcome and none before it", () => {
    const view = toCandidateStagesView([
      stage("offer", "Di"),
      stage("hired", "Ed"),
      stage("offer_declined", "Flo"),
      stage("rejected_by_client", "Gus"),
    ]);

    expect(view.rows.map((row) => row.outcomeKey)).toEqual([
      null,
      "hired",
      "offerDeclined",
      "rejectedByClient",
    ]);
  });

  it("names a catalog key for every state the section shows", () => {
    expect(candidateStageCopyKey).toEqual({
      hired: "hired",
      interviewing: "interviewing",
      introduced: "introduced",
      offer: "offer",
      offer_declined: "offerDeclined",
      rejected_by_client: "rejectedByClient",
      scheduled: "scheduled",
    });
  });

  it("serialises the time and keeps the version as text", () => {
    const [row] = toCandidateStagesView([stage("introduced", "Ada")]).rows;

    expect(row).toMatchObject({
      lockVersion: "4",
      stateSince: "2026-10-01T09:30:00.000Z",
    });
  });
});
