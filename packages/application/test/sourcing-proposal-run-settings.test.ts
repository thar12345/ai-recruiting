import { sourcingRunDefaultCostCapMicroUsd } from "@provena/contracts";
import { describe, expect, it } from "vitest";

import { sourcingProposalRunSettings } from "../src/sourcing-proposal-approval.ts";

describe("sourcingProposalRunSettings", () => {
  // The old chat's proposal check cannot import the settings (a cycle through
  // the workspace module), so it holds a proposal to the contract's default
  // cap. This keeps the two the same number.
  it("starts every run at the default cost cap the proposal checks use", () => {
    expect(sourcingProposalRunSettings.costCapMicroUsd).toBe(
      sourcingRunDefaultCostCapMicroUsd,
    );
  });
});
