import { describe, expect, it } from "vitest";

import {
  autonomousSourcingTargetListBuildActiveStatuses,
  autonomousSourcingTargetListBuildCycleStartOutcomes,
  autonomousSourcingTargetListBuildErrorCodes,
  autonomousSourcingTargetListBuildStatuses,
  autonomousSourcingTargetListBuildTriggerKinds,
  autonomousSourcingTargetProposalConfirmationStatuses,
  autonomousSourcingTargetProposalDropCodes,
  autonomousSourcingTargetProposalKinds,
  autonomousSourcingTargetProposalMergeOutcomes,
} from "../src/index.js";

describe("autonomous sourcing target list build vocabulary", () => {
  it("names who can ask for a build", () => {
    expect([...autonomousSourcingTargetListBuildTriggerKinds]).toEqual([
      "switch_on",
      "member_refresh",
      "inputs_changed",
    ]);
  });

  it("orders the statuses from queued to ended, and names the active ones", () => {
    expect([...autonomousSourcingTargetListBuildStatuses]).toEqual([
      "queued",
      "researching",
      "confirming",
      "completed",
      "failed",
    ]);
    expect([...autonomousSourcingTargetListBuildActiveStatuses]).toEqual(
      autonomousSourcingTargetListBuildStatuses.slice(0, 3),
    );
  });

  it("has no repeated code in any list", () => {
    for (const list of [
      autonomousSourcingTargetListBuildErrorCodes,
      autonomousSourcingTargetListBuildCycleStartOutcomes,
      autonomousSourcingTargetProposalDropCodes,
      autonomousSourcingTargetProposalConfirmationStatuses,
      autonomousSourcingTargetProposalKinds,
      autonomousSourcingTargetProposalMergeOutcomes,
    ] as readonly (readonly string[])[]) {
      expect(new Set(list).size).toBe(list.length);
    }
  });

  it("starts the cycle outcomes with opened, then the gate's reasons", () => {
    expect(autonomousSourcingTargetListBuildCycleStartOutcomes[0]).toBe(
      "opened",
    );
    expect(autonomousSourcingTargetListBuildCycleStartOutcomes).toContain(
      "no_target_companies",
    );
  });

  it("only a recommended proposal is confirmed", () => {
    expect([...autonomousSourcingTargetProposalKinds]).toEqual([
      "recommended",
      "client_affiliate",
      "anti_pattern_exclusion",
    ]);
    expect([...autonomousSourcingTargetProposalConfirmationStatuses]).toEqual([
      "pending",
      "confirmed",
      "not_confirmed",
      "uncertain",
      "not_checked",
    ]);
  });
});
