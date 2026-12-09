import { sourcingRunDefaultCostCapMicroUsd } from "@provena/contracts";
import { describe, expect, it, vi } from "vitest";

import {
  requestExaSourcingRun,
  sourcingProposalRunSettings,
} from "../src/sourcing-proposal-approval.ts";
import type { SourcingRunPort } from "../src/sourcing-run.ts";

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

it("pins the confirmed compensation policy independently of the search spend cap", async () => {
  const requestSourcingRun = vi
    .fn<SourcingRunPort["requestSourcingRun"]>()
    .mockResolvedValue({ outcome: "not_approved" });
  const policy = {
    source: "search_override",
    roleBrainVersionId: null,
    budgets: [
      {
        basis: "base",
        period: "annual",
        currency: "CAD",
        min: null,
        max: 190_000,
      },
    ],
  } as const;
  const id = "10000000-0000-4000-8000-000000000001";
  await requestExaSourcingRun(
    { requestSourcingRun },
    {
      actorAuthUserId: id,
      actorMemberId: id,
      correlationId: id,
      idempotencyKey: id,
      roleId: id,
      strategyId: id,
      versionId: id,
      versionLockVersion: 1n,
      compensationPolicy: { ...policy, budgets: [...policy.budgets] },
    },
    { now: () => new Date("2026-11-30T00:00:00Z") },
  );
  expect(requestSourcingRun).toHaveBeenCalledWith(
    expect.objectContaining({
      compensationPolicy: policy,
      costCapMicroUsd: sourcingProposalRunSettings.costCapMicroUsd,
      requestedMatchCount: sourcingProposalRunSettings.requestedMatchCount,
    }),
  );
});
