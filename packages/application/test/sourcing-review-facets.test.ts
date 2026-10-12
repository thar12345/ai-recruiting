import { describe, expect, it, vi } from "vitest";
import {
  loadSourcingRunReviewFacets,
  type SourcingReviewFacetsCommand,
  type SourcingReviewFacetsOutcome,
  type SourcingReviewFacetsPort,
} from "../src/sourcing-review-facets.ts";

const command: SourcingReviewFacetsCommand = Object.freeze({
  actorAuthUserId: "00000000-0000-4000-8000-000000000001",
  actorMemberId: "00000000-0000-4000-8000-000000000002",
  includeProfiles: false,
  includeCriteria: false,
  resultIds: Object.freeze(["00000000-0000-4000-8000-000000000005"]),
  roleId: "00000000-0000-4000-8000-000000000003",
  runId: "00000000-0000-4000-8000-000000000004",
});

function portReturning(outcome: SourcingReviewFacetsOutcome) {
  const loadSourcingRunReviewFacetsMock = vi
    .fn<SourcingReviewFacetsPort["loadSourcingRunReviewFacets"]>()
    .mockResolvedValue(outcome);
  return {
    port: {
      loadSourcingRunReviewFacets: loadSourcingRunReviewFacetsMock,
    } satisfies SourcingReviewFacetsPort,
    loadSourcingRunReviewFacetsMock,
  };
}

describe("loadSourcingRunReviewFacets", () => {
  it("passes the exact command to the port and returns a loaded outcome unchanged", async () => {
    const loaded: SourcingReviewFacetsOutcome = Object.freeze({
      outcome: "loaded",
      rows: Object.freeze([]),
      run: Object.freeze({
        approvedCount: 1,
        readyCount: 1,
        rejectedCount: 0,
        rejectionReasons: Object.freeze({
          brain: Object.freeze([]),
          brainVersionId: null,
          standardCatalogVersion: 1,
          standards: Object.freeze(["too_senior" as const]),
        }),
        roleActive: true,
        roleBrainApproved: true,
        runId: command.runId,
        runSuperseded: false,
        undecidedCount: 2,
        unavailableCount: 0,
      }),
    });
    const { port, loadSourcingRunReviewFacetsMock } = portReturning(loaded);
    await expect(loadSourcingRunReviewFacets(port, command)).resolves.toBe(
      loaded,
    );
    expect(loadSourcingRunReviewFacetsMock).toHaveBeenCalledExactlyOnceWith(
      command,
    );
  });

  it("returns a refusal unchanged", async () => {
    const refusal: SourcingReviewFacetsOutcome = Object.freeze({
      outcome: "run_not_found",
    });
    const { port } = portReturning(refusal);
    await expect(loadSourcingRunReviewFacets(port, command)).resolves.toBe(
      refusal,
    );
  });
});
