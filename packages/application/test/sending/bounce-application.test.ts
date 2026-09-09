import { describe, expect, it } from "vitest";

import type {
  ContactBounceApplication,
  ContactInvalidationResult,
} from "../../src/contact-invalidation.ts";
import {
  applyHardBounceObservation,
  createHardBounceFactHandler,
  parseHardBounceEvidenceResult,
  parseSendingObservationApplicationResult,
  type HardBounceFactDependencies,
  type RecordedHardBounceEvidence,
} from "../../src/sending/bounce-application.ts";
import type { MatchedSendingFactContext } from "../../src/sending/observation-router.ts";

const observationId = "11111111-1111-4111-8111-111111111111";
const enrollmentId = "22222222-2222-4222-8222-222222222222";
const correlationId = "33333333-3333-4333-8333-333333333333";
const deliveryEventId = "44444444-4444-4444-8444-444444444444";
const contactMethodId = "55555555-5555-4555-8555-555555555555";
const membershipId = "66666666-6666-4666-8666-666666666666";
const applicationId = "77777777-7777-4777-8777-777777777777";

// Deliberately distinct instants. The stored occurrence is the one Enrichment
// matches, so a reducer that reached for the clock instead would fail loudly.
const occurredAt = "2026-09-08T09:15:00.000Z";
const now = new Date("2026-09-08T11:45:30.000Z");

const context: MatchedSendingFactContext = {
  correlationId,
  envelope: {
    eventType: "email_bounced",
    leadEmail: "candidate@example.test",
    mailboxAddress: "sender@example.test",
    occurredAt: new Date(occurredAt),
    providerCampaignId: "provider-campaign",
    providerEmailId: null,
    provenaEnrollmentId: enrollmentId,
    replyHtml: null,
    replySenderEmail: null,
    replySubject: null,
    replyText: null,
    stepOrdinal: 0,
    workspaceId: null,
  },
  match: {
    campaignMembershipId: membershipId,
    channel: "email",
    companyId: "company-1",
    leadEmail: "candidate@example.test",
    mailboxAddress: "sender@example.test",
    personId: "person-1",
    providerCampaignId: "provider-campaign",
    providerCampaignInternalId: "provider-campaign-internal",
    providerConnectionId: "connection-1",
    providerLeadId: null,
    sendingInboxId: "inbox-1",
    sequenceEnrollmentId: enrollmentId,
  },
  observationId,
  observationState: "pending",
  processedAt: now,
};

const evidence: RecordedHardBounceEvidence = {
  campaignMembershipId: membershipId,
  contactMethodId,
  deliveryEventId,
  observedAt: occurredAt,
  outcome: "recorded",
  sequenceEnrollmentId: enrollmentId,
};

function receipt(
  overrides: Partial<ContactBounceApplication> = {},
): ContactBounceApplication {
  return {
    appliedAt: "2026-09-08T11:45:31.000Z",
    applicationId,
    blockedOtherEligibleCount: 0,
    campaignMembershipId: membershipId,
    contactMethodId,
    deliveryEventId,
    invalidatedAt: occurredAt,
    observedAt: occurredAt,
    outcome: "invalidated",
    replayed: false,
    untouchedEnrolledCount: 0,
    ...overrides,
  };
}

type Call = Readonly<{ command: unknown; name: string }>;

/** A store answer, or a thunk that produces one (or throws in its place). */
type Answer = unknown;
type InvalidationAnswer =
  ContactInvalidationResult | (() => ContactInvalidationResult);

function answer(value: Answer): unknown {
  return typeof value === "function" ? (value as () => unknown)() : value;
}

function invalidationAnswer(
  value: InvalidationAnswer,
): ContactInvalidationResult {
  return typeof value === "function" ? value() : value;
}

/** Scripted answers in order. Exhaustion is a test defect, and says so. */
function queue<T>(...values: readonly T[]): () => T {
  const remaining = [...values];
  return () => {
    if (remaining.length === 0)
      throw new Error("scripted store answers exhausted");
    return remaining.shift() as T;
  };
}

/**
 * One call log across all three collaborators. Every scenario asserts the exact
 * sequence, which is what makes "no bounce suppresses the Person" observable:
 * any fourth interaction, on any port, breaks every scenario at once.
 */
function harness(
  script: Readonly<{
    evidence?: Answer;
    invalidation?: InvalidationAnswer;
    marker?: Answer;
    operator?: Answer;
  }>,
): Readonly<{ calls: Call[]; dependencies: HardBounceFactDependencies }> {
  const calls: Call[] = [];
  const dependencies: HardBounceFactDependencies = {
    evidence: {
      recordHardBounceEvidence: async (command) => {
        calls.push({ command, name: "recordHardBounceEvidence" });
        return answer(script.evidence ?? evidence);
      },
    },
    invalidation: {
      invalidateContactMethodForBounce: async (command) => {
        calls.push({ command, name: "invalidateContactMethodForBounce" });
        return invalidationAnswer(script.invalidation ?? receipt());
      },
    },
    observations: {
      markSendingObservationApplied: async (command) => {
        calls.push({ command, name: "markSendingObservationApplied" });
        return answer(script.marker ?? { outcome: "applied" });
      },
    },
    operator: {
      raise: async (command) => {
        calls.push({ command, name: "raiseOperatorEvidence" });
        answer(script.operator);
      },
    },
  };
  return { calls, dependencies };
}

function names(calls: readonly Call[]): string[] {
  return calls.map((call) => call.name);
}

describe("hard bounce reduction", () => {
  it("persists evidence, invalidates the exact stored address, then marks the observation", async () => {
    const { calls, dependencies } = harness({});

    const result = await applyHardBounceObservation(dependencies, context);

    expect(result).toEqual({ outcome: "applied" });
    expect(names(calls)).toEqual([
      "recordHardBounceEvidence",
      "invalidateContactMethodForBounce",
      "markSendingObservationApplied",
    ]);
    // Two values, not three: the command resolves the enrollment from the
    // observation, so a third would be sent and silently discarded.
    expect(calls[0]?.command).toEqual({ correlationId, observationId });
    // Exactly the evidence's identifiers and its stored occurrence: not the
    // matched membership, not the clock, and no address the reducer chose.
    expect(calls[1]?.command).toEqual({
      campaignMembershipId: membershipId,
      contactMethodId,
      correlationId,
      deliveryEventId,
      observedAt: occurredAt,
    });
    expect(calls[2]?.command).toEqual({
      now: "2026-09-08T11:45:30.000Z",
      observationId,
    });
  });

  it("never invalidates an address whose evidence did not persist", async () => {
    const { calls, dependencies } = harness({
      evidence: () => {
        throw new Error("connection reset");
      },
    });

    const result = await applyHardBounceObservation(dependencies, context);

    expect(result).toEqual({
      errorCode: "bounce_evidence_unavailable",
      outcome: "rejected",
      permanent: false,
    });
    expect(names(calls)).toEqual(["recordHardBounceEvidence"]);
  });

  it("does nothing at all when this exact fact already reduced", async () => {
    const { calls, dependencies } = harness({});

    const result = await applyHardBounceObservation(dependencies, {
      ...context,
      observationState: "applied",
    });

    expect(result).toEqual({ outcome: "applied" });
    expect(calls).toEqual([]);
  });

  it("retries a bounce with no identifiable execution on the bounded inbox schedule", async () => {
    const { calls, dependencies } = harness({
      evidence: { outcome: "execution_unresolved" },
    });

    const result = await applyHardBounceObservation(dependencies, context);

    expect(result).toEqual({
      errorCode: "bounce_execution_unresolved",
      outcome: "rejected",
      permanent: false,
    });
    expect(names(calls)).toEqual(["recordHardBounceEvidence"]);
  });

  it("retries nullable external identity when multiple messages remain ambiguous", async () => {
    const { calls, dependencies } = harness({
      evidence: { outcome: "message_unresolved" },
    });

    const result = await applyHardBounceObservation(dependencies, context);

    expect(result).toEqual({
      errorCode: "bounce_message_unresolved",
      outcome: "rejected",
      permanent: false,
    });
    expect(names(calls)).toEqual(["recordHardBounceEvidence"]);
  });

  it("makes an observation mismatch permanent before contact invalidation", async () => {
    const { calls, dependencies } = harness({
      evidence: { outcome: "observation_mismatch" },
    });

    const result = await applyHardBounceObservation(dependencies, context);

    expect(result).toEqual({
      errorCode: "bounce_observation_mismatch",
      outcome: "rejected",
      permanent: true,
    });
    expect(names(calls)).toEqual(["recordHardBounceEvidence"]);
  });

  it("never invalidates a contact when the writer did not establish a permanent failure", async () => {
    const { calls, dependencies } = harness({
      evidence: { outcome: "severity_unestablished" },
    });

    const result = await applyHardBounceObservation(dependencies, context);

    expect(result).toEqual({
      errorCode: "bounce_severity_unestablished",
      outcome: "rejected",
      permanent: true,
    });
    expect(names(calls)).toEqual(["recordHardBounceEvidence"]);
  });

  it("refuses evidence resolved against a different enrollment", async () => {
    // Enrichment would accept it: its join proves the chain is internally
    // consistent, not that it describes the enrollment this fact named. So a
    // third party's address would be invalidated with every layer agreeing.
    const { calls, dependencies } = harness({
      evidence: {
        ...evidence,
        sequenceEnrollmentId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      },
    });

    const result = await applyHardBounceObservation(dependencies, context);

    expect(result).toEqual({
      errorCode: "bounce_observation_mismatch",
      outcome: "rejected",
      permanent: true,
    });
    expect(names(calls)).toEqual(["recordHardBounceEvidence"]);
  });

  it("dead-letters a vanished enrollment rather than retrying forever", async () => {
    const { calls, dependencies } = harness({
      evidence: { outcome: "not_found" },
    });

    const result = await applyHardBounceObservation(dependencies, context);

    expect(result).toEqual({
      errorCode: "bounce_enrollment_unavailable",
      outcome: "rejected",
      permanent: true,
    });
    expect(names(calls)).toEqual(["recordHardBounceEvidence"]);
  });
});

describe("terminal history and reassignment", () => {
  const cases: readonly ContactBounceApplication["outcome"][] = [
    "invalidated",
    "already_terminal",
    "selection_mismatch",
    "status_conflict",
  ];

  for (const outcome of cases)
    it(`applies the fact and marks the observation when the named member projection is ${outcome}`, async () => {
      const { calls, dependencies } = harness({
        invalidation: receipt({ outcome }),
      });

      const result = await applyHardBounceObservation(dependencies, context);

      expect(result).toEqual({ outcome: "applied" });
      expect(names(calls)).toEqual([
        "recordHardBounceEvidence",
        "invalidateContactMethodForBounce",
        ...(outcome === "selection_mismatch" || outcome === "status_conflict"
          ? ["raiseOperatorEvidence"]
          : []),
        "markSendingObservationApplied",
      ]);
      if (outcome === "selection_mismatch" || outcome === "status_conflict") {
        expect(calls[2]?.command).toEqual({
          dedupeKey: `bounce_invalidation_mismatch:${applicationId}`,
          reasonCode: "invalidation_mismatch",
          subjectId: deliveryEventId,
          subjectType: "provider_effect",
          type: "provider_failure",
        });
      }
    });

  it("does not mark a mismatch applied until operator evidence is durable", async () => {
    const { calls, dependencies } = harness({
      invalidation: receipt({ outcome: "selection_mismatch" }),
      operator: () => {
        throw new Error("operator store unavailable");
      },
    });

    await expect(
      applyHardBounceObservation(dependencies, context),
    ).resolves.toEqual({
      errorCode: "bounce_operator_evidence_unavailable",
      outcome: "rejected",
      permanent: false,
    });
    expect(names(calls)).toEqual([
      "recordHardBounceEvidence",
      "invalidateContactMethodForBounce",
      "raiseOperatorEvidence",
    ]);
  });

  it("invalidates the address a reassigned membership no longer selects", async () => {
    // The successor selects a new address, so the member projection is a
    // mismatch while the dead address is still invalidated globally.
    const { calls, dependencies } = harness({
      invalidation: receipt({
        blockedOtherEligibleCount: 0,
        outcome: "selection_mismatch",
        untouchedEnrolledCount: 0,
      }),
    });

    const result = await applyHardBounceObservation(dependencies, context);

    expect(result).toEqual({ outcome: "applied" });
    expect(calls[1]?.command).toMatchObject({ contactMethodId });
  });

  it("still calls the use case for a second Company after the address was already invalidated", async () => {
    const secondMembershipId = "88888888-8888-4888-8888-888888888888";
    const secondDeliveryEventId = "99999999-9999-4999-8999-999999999999";
    const secondObservationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const secondOccurredAt = "2026-09-08T10:05:00.000Z";
    const { calls, dependencies } = harness({
      evidence: queue<RecordedHardBounceEvidence>(evidence, {
        campaignMembershipId: secondMembershipId,
        contactMethodId,
        deliveryEventId: secondDeliveryEventId,
        observedAt: secondOccurredAt,
        outcome: "recorded",
        sequenceEnrollmentId: enrollmentId,
      }),
      invalidation: queue<ContactInvalidationResult>(
        receipt(),
        receipt({
          applicationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          campaignMembershipId: secondMembershipId,
          deliveryEventId: secondDeliveryEventId,
          // The first invalidation stands; the later fact does not rewind it.
          invalidatedAt: occurredAt,
          observedAt: secondOccurredAt,
        }),
      ),
    });

    const first = await applyHardBounceObservation(dependencies, context);
    const second = await applyHardBounceObservation(dependencies, {
      ...context,
      observationId: secondObservationId,
    });

    expect(first).toEqual({ outcome: "applied" });
    expect(second).toEqual({ outcome: "applied" });
    expect(names(calls)).toEqual([
      "recordHardBounceEvidence",
      "invalidateContactMethodForBounce",
      "markSendingObservationApplied",
      "recordHardBounceEvidence",
      "invalidateContactMethodForBounce",
      "markSendingObservationApplied",
    ]);
    expect(calls[4]?.command).toEqual({
      campaignMembershipId: secondMembershipId,
      contactMethodId,
      correlationId,
      deliveryEventId: secondDeliveryEventId,
      observedAt: secondOccurredAt,
    });
    expect(calls[5]?.command).toEqual({
      now: "2026-09-08T11:45:30.000Z",
      observationId: secondObservationId,
    });
  });
});

describe("replaying the pair", () => {
  it("re-applies both halves after the receipt failed, minting no new identifiers", async () => {
    const markerAnswers = queue<Answer>(
      () => {
        throw new Error("statement timeout");
      },
      { outcome: "applied" },
    );
    const { calls, dependencies } = harness({
      evidence: queue<RecordedHardBounceEvidence>(evidence, {
        ...evidence,
        outcome: "duplicate",
      }),
      invalidation: queue<ContactInvalidationResult>(
        receipt(),
        receipt({ replayed: true }),
      ),
      marker: () => answer(markerAnswers()),
    });

    const first = await applyHardBounceObservation(dependencies, context);
    const second = await applyHardBounceObservation(dependencies, context);

    expect(first).toEqual({
      errorCode: "bounce_receipt_unavailable",
      outcome: "rejected",
      permanent: false,
    });
    expect(second).toEqual({ outcome: "applied" });
    // The replay reuses the same evidence identifiers, so the provider fact is
    // applied once however many times the delivery is retried.
    expect(calls[1]?.command).toEqual(calls[4]?.command);
    expect(names(calls)).toEqual([
      "recordHardBounceEvidence",
      "invalidateContactMethodForBounce",
      "markSendingObservationApplied",
      "recordHardBounceEvidence",
      "invalidateContactMethodForBounce",
      "markSendingObservationApplied",
    ]);
  });

  it("accepts a marker that a crashed predecessor already wrote", async () => {
    const { dependencies } = harness({
      evidence: { ...evidence, outcome: "duplicate" },
      invalidation: receipt({ replayed: true }),
      marker: { outcome: "already_applied" },
    });

    expect(await applyHardBounceObservation(dependencies, context)).toEqual({
      outcome: "applied",
    });
  });

  it("returns the delivery to the queue when the use case is unavailable", async () => {
    const { calls, dependencies } = harness({
      invalidation: { outcome: "unavailable" },
    });

    const result = await applyHardBounceObservation(dependencies, context);

    expect(result).toEqual({
      errorCode: "bounce_invalidation_unavailable",
      outcome: "rejected",
      permanent: false,
    });
    expect(names(calls)).toEqual([
      "recordHardBounceEvidence",
      "invalidateContactMethodForBounce",
    ]);
  });

  it("creates operator evidence when Enrichment cannot prove the delivery Sending stored", async () => {
    const { calls, dependencies } = harness({
      invalidation: { outcome: "not_found" },
    });

    const result = await applyHardBounceObservation(dependencies, context);

    expect(result).toEqual({
      errorCode: "bounce_evidence_unprovable",
      outcome: "rejected",
      permanent: true,
    });
    expect(names(calls)).toEqual([
      "recordHardBounceEvidence",
      "invalidateContactMethodForBounce",
    ]);
  });

  it("creates operator evidence when the use case refuses the command", async () => {
    const { calls, dependencies } = harness({
      invalidation: { outcome: "invalid_request" },
    });

    expect(await applyHardBounceObservation(dependencies, context)).toEqual({
      errorCode: "bounce_invalidation_refused",
      outcome: "rejected",
      permanent: true,
    });
    expect(names(calls)).toEqual([
      "recordHardBounceEvidence",
      "invalidateContactMethodForBounce",
    ]);
  });
});

describe("unreadable store answers", () => {
  it("retries an unparseable evidence answer without calling the use case", async () => {
    const { calls, dependencies } = harness({
      evidence: { ...evidence, observedAt: "2026-09-08 09:15:00+00" },
    });

    expect(await applyHardBounceObservation(dependencies, context)).toEqual({
      errorCode: "bounce_evidence_unavailable",
      outcome: "rejected",
      permanent: false,
    });
    expect(names(calls)).toEqual(["recordHardBounceEvidence"]);
  });

  it("never invalidates on an evidence outcome it does not recognize", async () => {
    // A refusal this reducer has never heard of must not fall through into the
    // dangerous branch: unreadable is not proof of a bounce.
    const { calls, dependencies } = harness({
      evidence: { outcome: "mailbox_retired" },
    });

    expect(await applyHardBounceObservation(dependencies, context)).toEqual({
      errorCode: "bounce_evidence_unavailable",
      outcome: "rejected",
      permanent: false,
    });
    expect(names(calls)).toEqual(["recordHardBounceEvidence"]);
  });

  it("retries an unparseable marker answer", async () => {
    const { dependencies } = harness({ marker: { outcome: "written" } });

    expect(await applyHardBounceObservation(dependencies, context)).toEqual({
      errorCode: "bounce_receipt_unavailable",
      outcome: "rejected",
      permanent: false,
    });
  });

  it("retries a marker that throws", async () => {
    const { dependencies } = harness({
      marker: () => {
        throw new Error("deadlock detected");
      },
    });

    expect(await applyHardBounceObservation(dependencies, context)).toEqual({
      errorCode: "bounce_receipt_unavailable",
      outcome: "rejected",
      permanent: false,
    });
  });

  for (const outcome of ["not_applicable", "not_found"] as const)
    it(`dead-letters a ${outcome} observation rather than reporting a reduction`, async () => {
      const { dependencies } = harness({ marker: { outcome } });

      expect(await applyHardBounceObservation(dependencies, context)).toEqual({
        errorCode: "bounce_observation_unmarkable",
        outcome: "rejected",
        permanent: true,
      });
    });
});

describe("registration", () => {
  it("registers for hard bounces and declines to reduce an unmatched one", async () => {
    const { calls, dependencies } = harness({});
    const handler = createHardBounceFactHandler(dependencies);

    expect(handler.factKind).toBe("hard_bounce");
    expect(handler.unresolvedFactKind).toBeNull();
    expect(await handler.applyMatched(context)).toEqual({ outcome: "applied" });
    expect(names(calls)).toEqual([
      "recordHardBounceEvidence",
      "invalidateContactMethodForBounce",
      "markSendingObservationApplied",
    ]);
  });
});

describe("store answer contracts", () => {
  it("accepts a complete recorded answer and freezes it", () => {
    const parsed = parseHardBounceEvidenceResult(evidence);

    expect(parsed).toEqual(evidence);
    expect(Object.isFrozen(parsed)).toBe(true);
  });

  it("accepts each exact refusal without nullable SQL result columns", () => {
    for (const outcome of [
      "execution_unresolved",
      "message_unresolved",
      "not_found",
      "observation_mismatch",
      "severity_unestablished",
    ] as const) {
      expect(parseHardBounceEvidenceResult({ outcome })).toEqual({ outcome });
    }
  });

  it("rejects an answer that is not canonical", () => {
    expect(
      parseHardBounceEvidenceResult({ ...evidence, contactMethodId: "abc" }),
    ).toBeNull();
    expect(
      parseHardBounceEvidenceResult({
        ...evidence,
        observedAt: "2026-09-08T09:15:00Z",
      }),
    ).toBeNull();
    expect(
      parseHardBounceEvidenceResult({ ...evidence, outcome: "written" }),
    ).toBeNull();
    expect(
      parseHardBounceEvidenceResult({ ...evidence, extra: true }),
    ).toBeNull();
    expect(parseHardBounceEvidenceResult({ outcome: "recorded" })).toBeNull();
  });

  it("rejects an answer with a field omitted rather than corrupted", () => {
    // A corrupted value is rejected by a parser that would happily substitute a
    // missing one, so absence has to be tested as absence: every one of these
    // is the answer a writer that forgot a field would actually produce.
    for (const field of [
      "campaignMembershipId",
      "contactMethodId",
      "deliveryEventId",
      "observedAt",
      "sequenceEnrollmentId",
    ] as const) {
      const withoutField: Record<string, unknown> = { ...evidence };
      delete withoutField[field];

      expect(parseHardBounceEvidenceResult(withoutField)).toBeNull();
    }
  });

  it("accepts the four marker outcomes and nothing else", () => {
    for (const outcome of [
      "applied",
      "already_applied",
      "not_applicable",
      "not_found",
    ])
      expect(parseSendingObservationApplicationResult({ outcome })).toEqual({
        outcome,
      });
    expect(
      parseSendingObservationApplicationResult({ outcome: "pending" }),
    ).toBeNull();
    expect(parseSendingObservationApplicationResult(null)).toBeNull();
  });
});
