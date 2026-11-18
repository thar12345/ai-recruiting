import { describe, expect, it, vi } from "vitest";
import {
  candidateDecisionSwitchesMaximumResultIds,
  candidateDecisionSwitchUnavailableReasons,
  loadCandidateDecisionSwitches,
  switchReviewedCandidateToApproved,
  switchReviewedCandidateToRejected,
  type CandidateDecisionSwitchPort,
  type LoadCandidateDecisionSwitchesCommand,
  type SwitchReviewedCandidateToApprovedCommand,
  type SwitchReviewedCandidateToRejectedCommand,
} from "../src/candidate-decision-switch.ts";

function port(): CandidateDecisionSwitchPort {
  return {
    loadCandidateDecisionSwitches: vi
      .fn()
      .mockResolvedValue({ outcome: "loaded", rows: [] }),
    switchReviewedCandidateToApproved: vi
      .fn()
      .mockResolvedValue({ outcome: "state_conflict" }),
    switchReviewedCandidateToRejected: vi
      .fn()
      .mockResolvedValue({ outcome: "candidate_published" }),
  };
}

describe("candidate decision switch commands", () => {
  it("hands each command to its own port method unchanged", async () => {
    const target = port();
    const approve = {
      reason: "approve",
    } as unknown as SwitchReviewedCandidateToApprovedCommand;
    const reject = {
      reason: "reject",
    } as unknown as SwitchReviewedCandidateToRejectedCommand;
    const load = {
      roleId: "role",
    } as unknown as LoadCandidateDecisionSwitchesCommand;
    await expect(
      switchReviewedCandidateToApproved(target, approve),
    ).resolves.toEqual({ outcome: "state_conflict" });
    await expect(
      switchReviewedCandidateToRejected(target, reject),
    ).resolves.toEqual({ outcome: "candidate_published" });
    await expect(loadCandidateDecisionSwitches(target, load)).resolves.toEqual({
      outcome: "loaded",
      rows: [],
    });
    expect(target.switchReviewedCandidateToApproved).toHaveBeenCalledWith(
      approve,
    );
    expect(target.switchReviewedCandidateToRejected).toHaveBeenCalledWith(
      reject,
    );
    expect(target.loadCandidateDecisionSwitches).toHaveBeenCalledWith(load);
  });

  it("names the reasons a decided result cannot be switched, in a closed list", () => {
    expect([...candidateDecisionSwitchUnavailableReasons]).toEqual([
      "candidate_published",
      "run_superseded",
      "role_inactive",
      "role_brain_not_approved",
      "ineligible",
      "candidate_changed",
      "suppressed",
    ]);
    expect(candidateDecisionSwitchesMaximumResultIds).toBe(100);
  });
});
