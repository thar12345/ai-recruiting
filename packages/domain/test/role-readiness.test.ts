import { describe, expect, it } from "vitest";

import {
  classifyRoleBrainApproval,
  projectRoleReadiness,
  projectSourcingUnlock,
  roleBrainApprovalStates,
  rolePublishChecklistIds,
  sourcingLockReasons,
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

describe("Role Brain approval and the sourcing unlock gate", () => {
  it.each([
    [null, null, "absent"],
    [null, "brain-version-1", "absent"],
    ["brain-version-1", null, "not_approved"],
    ["brain-version-2", "brain-version-1", "changed_since_approval"],
    ["brain-version-1", "brain-version-1", "approved"],
  ] as const)(
    "classifies the current and approved versions %s and %s as %s",
    (currentVersionId, latestApprovedVersionId, expected) => {
      expect(
        classifyRoleBrainApproval(currentVersionId, latestApprovedVersionId),
      ).toBe(expected);
    },
  );

  it("unlocks only an approved Role Brain and names what is missing otherwise", () => {
    expect(roleBrainApprovalStates).toEqual([
      "absent",
      "not_approved",
      "approved",
      "changed_since_approval",
    ]);
    expect(sourcingLockReasons).toEqual([
      "role_brain_not_extracted",
      "role_brain_not_approved",
      "role_brain_changed_since_approval",
    ]);

    const gates = roleBrainApprovalStates.map((state) => ({
      gate: projectSourcingUnlock(state),
      state,
    }));
    expect(gates).toEqual([
      {
        gate: { missing: "role_brain_not_extracted", state: "locked" },
        state: "absent",
      },
      {
        gate: { missing: "role_brain_not_approved", state: "locked" },
        state: "not_approved",
      },
      { gate: { state: "unlocked" }, state: "approved" },
      {
        gate: {
          missing: "role_brain_changed_since_approval",
          state: "locked",
        },
        state: "changed_since_approval",
      },
    ]);
    expect(gates.every(({ gate }) => Object.isFrozen(gate))).toBe(true);
  });

  it("agrees with the Sourcing tab gate for every pair of version ids", () => {
    const ids = [null, "brain-version-1", "brain-version-2"] as const;
    for (const currentVersionId of ids) {
      for (const latestApprovedVersionId of ids) {
        const tab = projectWithBrain({
          availability: "available",
          currentVersionId,
          latestApprovedVersionId,
        }).tabGate;
        const sourcing = projectSourcingUnlock(
          classifyRoleBrainApproval(currentVersionId, latestApprovedVersionId),
        );
        expect(sourcing.state).toBe(tab.state);
      }
    }
  });
});
