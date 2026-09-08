import { describe, expect, it } from "vitest";

import {
  enrichmentBatchFixture,
  enrichmentDetailFixture,
  enrichmentRetryableBatchFixture,
  enrichmentFacetsFixture,
  membersBatchId,
} from "@/test/members-fixture";
import {
  projectEnrichmentBatch,
  projectEnrichmentFacet,
  projectEnrichmentMember,
} from "./enrichment-facet";

const membershipId = "10000000-0000-4000-8000-000000000001";

describe("member projection", () => {
  it("names the reason a work failure carries", () => {
    expect(
      projectEnrichmentMember(
        enrichmentDetailFixture(membershipId, {
          failure: { kind: "work", reasonCode: "retries_exhausted" },
          currentGenerationAttemptCount: 5,
        }),
        15,
        null,
      ),
    ).toMatchObject({ failureReason: "retries_exhausted", failureAttempts: 5 });
  });

  it("names the reason an attempt failure carries", () => {
    expect(
      projectEnrichmentMember(
        enrichmentDetailFixture(membershipId, {
          failure: {
            kind: "attempt",
            attemptId: "00000000-0000-4000-8000-000000000701",
            reasonCode: "provider_credits_exhausted",
          },
        }),
        15,
        null,
      ).failureReason,
    ).toBe("provider_credits_exhausted");
  });

  it("leaves the reason unnamed when the facet proves no failure", () => {
    expect(
      projectEnrichmentMember(enrichmentDetailFixture(membershipId), 15, null)
        .failureReason,
    ).toBeNull();
  });

  it("reads a LinkedIn-only reason from the current work row", () => {
    expect(
      projectEnrichmentMember(
        enrichmentDetailFixture(membershipId, {
          currentWork: {
            workItemId: "00000000-0000-4000-8000-000000000801",
            membershipId,
            generation: 1,
            requestOutboxId: "00000000-0000-4000-8000-000000000601",
            state: "miss",
            reasonCode: "work_only",
            currentAttemptId: null,
            nextEligibleAt: null,
            leaseExpiresAt: null,
            updatedAt: "2026-09-07T11:50:00.000Z",
          },
        }),
        15,
        null,
      ).missReason,
    ).toBe("work_only");
  });

  it("falls back to an uncertain identity only when no work row names a miss", () => {
    expect(
      projectEnrichmentMember(
        enrichmentDetailFixture(membershipId, {
          latestAttempt: {
            attemptId: "00000000-0000-4000-8000-000000000701",
            membershipId,
            workItemId: "00000000-0000-4000-8000-000000000801",
            generation: 1,
            attemptNumber: 1,
            status: "succeeded",
            outcome: "unverified",
            errorCode: null,
            identityMatch: "uncertain",
            requestedAt: "2026-09-07T11:45:00.000Z",
            completedAt: "2026-09-07T11:46:00.000Z",
          },
        }),
        15,
        null,
      ).missReason,
    ).toBe("identity_uncertain");
  });

  it("signals slowness only at or past the stored threshold", () => {
    const detail = enrichmentDetailFixture(membershipId);
    expect(projectEnrichmentMember(detail, 15, 14).slowPending).toBe(false);
    expect(projectEnrichmentMember(detail, 15, 15).slowPending).toBe(true);
    // An unknown pending age is never a slowness claim.
    expect(projectEnrichmentMember(detail, 15, null).slowPending).toBe(false);
  });

  it("honours a stored threshold that is not fifteen minutes", () => {
    const detail = enrichmentDetailFixture(membershipId);
    expect(projectEnrichmentMember(detail, 40, 22).slowPending).toBe(false);
    expect(projectEnrichmentMember(detail, 5, 6).slowPending).toBe(true);
  });
});

describe("batch projection", () => {
  it("carries an allowed retry with its exact expected generation", () => {
    expect(
      projectEnrichmentBatch(
        enrichmentRetryableBatchFixture({
          kind: "allowed",
          expectedGeneration: 4,
          reasonCode: null,
          retryAfter: null,
        }),
      ).retry,
    ).toEqual({ kind: "allowed", expectedGeneration: 4 });
  });

  it("keeps a deferred retry's server-supplied boundary and reason", () => {
    expect(
      projectEnrichmentBatch(
        enrichmentRetryableBatchFixture({
          kind: "after",
          expectedGeneration: 2,
          reasonCode: "retry_budget",
          retryAfter: "2026-09-07T13:00:00.000Z",
        }),
      ).retry,
    ).toEqual({
      kind: "after",
      expectedGeneration: 2,
      reason: "retry_budget",
      retryAfter: "2026-09-07T13:00:00.000Z",
    });
  });

  it("keeps an unavailable retry without inventing a time", () => {
    expect(
      projectEnrichmentBatch(
        enrichmentBatchFixture({
          retryEligibility: {
            kind: "unavailable",
            expectedGeneration: 2,
            reasonCode: "batch_in_progress",
            retryAfter: null,
          },
        }),
      ).retry,
    ).toEqual({ kind: "unavailable", reason: "batch_in_progress" });
  });

  it("projects a halt with its stored reason and time", () => {
    expect(
      projectEnrichmentBatch(
        enrichmentBatchFixture({
          halt: {
            reasonCode: "provider_credits_exhausted",
            haltedAt: "2026-09-07T11:55:00.000Z",
          },
        }),
      ).halt,
    ).toEqual({
      reason: "provider_credits_exhausted",
      haltedAt: "2026-09-07T11:55:00.000Z",
    });
  });
});

describe("facet projection", () => {
  it("indexes details and batches by their own identifiers", () => {
    const projection = projectEnrichmentFacet(
      enrichmentFacetsFixture({
        pendingSlowAfterMinutes: 20,
        details: [enrichmentDetailFixture(membershipId)],
      }),
    );
    expect(projection?.pendingSlowAfterMinutes).toBe(20);
    expect(projection?.members.get(membershipId)?.membershipId).toBe(
      membershipId,
    );
    expect(projection?.batches.get(membersBatchId)?.generation).toBe(1);
  });

  it("refuses a duplicated membership rather than picking one", () => {
    expect(
      projectEnrichmentFacet(
        enrichmentFacetsFixture({
          details: [
            enrichmentDetailFixture(membershipId),
            enrichmentDetailFixture(membershipId),
          ],
        }),
      ),
    ).toBeNull();
  });

  it("refuses a duplicated batch rather than picking one", () => {
    expect(
      projectEnrichmentFacet(
        enrichmentFacetsFixture({
          batches: [enrichmentBatchFixture(), enrichmentBatchFixture()],
        }),
      ),
    ).toBeNull();
  });
});
