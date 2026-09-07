import type {
  ClaimEnrichmentAttemptCommand,
  ClaimEnrichmentAttemptResult,
  ContactEnrichmentOutcome,
  EnrichmentPolicy,
  EnrichmentPublicationIntent,
} from "../src/index.ts";

export const ids = {
  batch: "10000000-0000-4000-8000-000000000001",
  work: "10000000-0000-4000-8000-000000000002",
  attempt: "10000000-0000-4000-8000-000000000003",
  token: "10000000-0000-4000-8000-000000000004",
  permit: "10000000-0000-4000-8000-000000000005",
  member: "10000000-0000-4000-8000-000000000006",
  auth: "10000000-0000-4000-8000-000000000007",
  company: "10000000-0000-4000-8000-000000000008",
  role: "10000000-0000-4000-8000-000000000009",
  outbox: "10000000-0000-4000-8000-000000000010",
  correlation: "10000000-0000-4000-8000-000000000011",
  membership: "10000000-0000-4000-8000-000000000012",
  contact: "10000000-0000-4000-8000-000000000013",
};
export const at = "2026-09-07T14:00:00.000Z";
export const later = "2026-09-07T14:00:40.000Z";
export const command: ClaimEnrichmentAttemptCommand = {
  workItemId: ids.work,
  expectedGeneration: 0,
  expectedDeliveryOrdinal: 0,
  expectedClaimToken: null,
  correlationId: ids.correlation,
};
export function admitted(): Extract<
  ClaimEnrichmentAttemptResult,
  { outcome: "admitted" }
> {
  return {
    outcome: "admitted",
    workItemId: ids.work,
    fence: {
      attemptId: ids.attempt,
      expectedGeneration: 0,
      claimToken: ids.token,
    },
    permit: { permitId: ids.permit, acquiredAt: at, expiresAt: later },
    profileUrl: "https://www.linkedin.com/in/synthetic-candidate",
  };
}
export function accepted(): Extract<
  ContactEnrichmentOutcome,
  { outcome: "accepted" }
> {
  return {
    outcome: "accepted",
    dispatched: true,
    metadata: {
      creditsUsed: 1.25,
      requestId: "synthetic-request",
      retryAfterMs: null,
      rateRemaining: 9,
    },
    value: {
      identityMatch: "matched",
      discardedBusinessCount: 0,
      unrecognizedStatusCount: 0,
      personalObservations: [
        {
          emailAddress: "Synthetic+role@example.test",
          normalizedValue: "synthetic@example.test",
          providerStatus: "deliverable",
          verification: "verified",
        },
      ],
    },
  };
}
export function policy(): EnrichmentPolicy {
  return {
    reuseFreshnessDays: 90,
    pendingSlowAfterMinutes: 15,
    retryBudgetAttempts: 5,
    retryBudgetHours: 24,
    attemptLeaseMinutes: 10,
    callSpacingSeconds: 6,
    callPermitSeconds: 40,
    personCallSpacingSeconds: 60,
    dispatchRecoveryLimit: 2,
    dispatchRecoveryAfterMinutes: 15,
    creditPriceMinor: null,
    currency: null,
    updatedByMemberId: null,
    updatedAt: at,
  };
}
export function initialIntent(): EnrichmentPublicationIntent {
  return {
    batchId: ids.batch,
    generation: 0,
    requestOutboxId: ids.outbox,
    eventType: "provena/publication.enrich.requested.v1",
    aggregateType: "campaign_publication_batch",
    aggregateId: ids.batch,
    idempotencyKey: `publication.enrich.requested.v1:${ids.batch}`,
    retryIdempotencyKey: null,
    envelope: {
      schemaVersion: 1,
      recordId: ids.batch,
      candidacyId: null,
      causationId: null,
      companyId: ids.company,
      roleId: ids.role,
      correlationId: ids.correlation,
      outboxEventId: ids.outbox,
    },
  };
}
