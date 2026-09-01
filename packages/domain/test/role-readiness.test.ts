import { describe, expect, it } from "vitest";

import {
  projectRoleReadiness,
  rolePublishChecklistIds,
  type RoleBrainApprovalOperand,
} from "../src/role-readiness.js";

const unavailable = Object.freeze({ availability: "unavailable" as const });

function projectWithBrain(brainApproval: RoleBrainApprovalOperand) {
  return projectRoleReadiness({
    brainApproval,
    jobDescription: Object.freeze({
      availability: "available",
      met: true,
    }),
    slackChannel: Object.freeze({
      availability: "available",
      met: false,
    }),
    warmedInbox: unavailable,
  });
}

describe("Role readiness policy", () => {
  it("projects exactly the ordered publish checklist and freezes every layer", () => {
    const result = projectWithBrain({
      availability: "available",
      currentVersionId: "brain-version-2",
      latestApprovedVersionId: "brain-version-2",
    });

    expect(rolePublishChecklistIds).toEqual([
      "job_description",
      "slack_channel",
      "warmed_inbox",
    ]);
    expect(result).toEqual({
      checklist: [
        { id: "job_description", state: "met" },
        { id: "slack_channel", state: "unmet" },
        { id: "warmed_inbox", state: "unavailable" },
      ],
      tabGate: { state: "unlocked" },
    });
    expect(Object.isFrozen(rolePublishChecklistIds)).toBe(true);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.checklist)).toBe(true);
    expect(result.checklist.every(Object.isFrozen)).toBe(true);
    expect(Object.isFrozen(result.tabGate)).toBe(true);
  });

  it.each([
    [null, null],
    ["brain-version-1", null],
    [null, "brain-version-1"],
    ["brain-version-2", "brain-version-1"],
  ] as const)(
    "locks when the current and approved versions are %s and %s",
    (currentVersionId, latestApprovedVersionId) => {
      expect(
        projectWithBrain({
          availability: "available",
          currentVersionId,
          latestApprovedVersionId,
        }).tabGate,
      ).toEqual({ reason: "brain_not_approved", state: "locked" });
    },
  );

  it("relocks when a newer current Brain version has not been approved", () => {
    const initiallyApproved = projectWithBrain({
      availability: "available",
      currentVersionId: "brain-version-1",
      latestApprovedVersionId: "brain-version-1",
    });
    const changed = projectWithBrain({
      availability: "available",
      currentVersionId: "brain-version-2",
      latestApprovedVersionId: "brain-version-1",
    });

    expect(initiallyApproved.tabGate).toEqual({ state: "unlocked" });
    expect(changed.tabGate).toEqual({
      reason: "brain_not_approved",
      state: "locked",
    });
  });

  it("distinguishes unavailable Brain approval data and fails closed", () => {
    expect(projectWithBrain(unavailable).tabGate).toEqual({
      reason: "brain_unavailable",
      state: "locked",
    });
  });
});
