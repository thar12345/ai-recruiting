import { describe, expect, it } from "vitest";

import {
  isTerminalSendingEnrollmentStatus,
  planOutboundAttribution,
  planSendConfirmation,
  planSequenceCompletion,
  type ObservedSendFact,
  type OutboundEvidenceRecord,
  type SendEnrollmentSnapshot,
  type SendExecutionCandidate,
  type SendingEnrollmentStatus,
} from "../../src/index.js";

const timeZone = "America/New_York";
const observationId = "obs-1";

/**
 * 03:30 UTC on the 15th is still the 14th in New York. Every send-day assertion
 * below uses a time whose UTC date and policy date differ, so a plan that read
 * the instant instead of the policy zone would fail rather than coincide.
 */
const occurredAt = new Date("2026-09-15T03:30:00Z");
const policyDay = "2026-09-14";

const fact = (overrides: Partial<ObservedSendFact> = {}): ObservedSendFact => ({
  externalMessageId: "provider-message-1",
  mailboxAddress: "ada@warp-talent.com",
  occurredAt,
  providerStepOrdinal: 1,
  resourceCreatedAt: new Date("2026-09-16T09:00:00Z"),
  sentBodyText: null,
  ...overrides,
});

const enrollment = (
  overrides: Partial<SendEnrollmentSnapshot> = {},
): SendEnrollmentSnapshot => ({
  firstSentAt: null,
  mailboxAddress: "ada@warp-talent.com",
  status: "active",
  timeZone,
  ...overrides,
});

const candidate = (
  overrides: Partial<SendExecutionCandidate> = {},
): SendExecutionCandidate => ({
  campaignVersionId: "version-1",
  claimedByObservationId: null,
  position: 1,
  sequenceStepExecutionId: "execution-1",
  status: "scheduled",
  ...overrides,
});

const plan = (
  input: Partial<Parameters<typeof planSendConfirmation>[0]> = {},
) =>
  planSendConfirmation({
    candidates: [candidate()],
    enrollment: enrollment(),
    fact: fact(),
    observationId,
    ...input,
  });

const value = (result: ReturnType<typeof planSendConfirmation>) => {
  if (result.status === "unavailable") {
    throw new Error(`expected a plan, got ${result.reason}`);
  }
  return result.value;
};

describe("the sending day comes from occurrence and nothing else", () => {
  it("counts a send against the policy day of its occurrence, not its UTC date", () => {
    expect(value(plan()).sendingDay).toBe(policyDay);
  });

  it("ignores the provider's resource creation time entirely", () => {
    // Creation is two days later. If it leaked into the day calculation this
    // would read 2026-09-16.
    const later = value(
      plan({
        fact: fact({ resourceCreatedAt: new Date("2026-09-16T23:00:00Z") }),
      }),
    ).sendingDay;
    const earlier = value(
      plan({
        fact: fact({ resourceCreatedAt: new Date("2026-01-02T00:00:00Z") }),
      }),
    ).sendingDay;
    expect(later).toBe(policyDay);
    expect(earlier).toBe(policyDay);
  });

  it("moves the day with occurrence, proving the day is computed rather than fixed", () => {
    expect(
      value(
        plan({ fact: fact({ occurredAt: new Date("2026-09-15T13:00:00Z") }) }),
      ).sendingDay,
    ).toBe("2026-09-15");
  });

  it("refuses a policy zone it cannot resolve rather than defaulting to UTC", () => {
    const result = plan({
      enrollment: enrollment({ timeZone: "Mars/Olympus" }),
    });
    expect(result).toEqual({ status: "unavailable", reason: "invalid_policy" });
  });
});

describe("a late send records without reopening a terminal enrollment", () => {
  const terminal: readonly SendingEnrollmentStatus[] = [
    "replied",
    "stopped",
    "bounced",
    "completed_no_response",
  ];

  it.each(terminal)("records a send arriving after %s", (status) => {
    const result = value(plan({ enrollment: enrollment({ status }) }));
    expect(result.enrollmentStatusChange).toBeNull();
    expect(result.sendingDay).toBe(policyDay);
  });

  it.each(terminal)(
    "still freezes first-send and contacted on a %s enrollment that has neither",
    (status) => {
      // The send physically happened, so the person was contacted. Refusing to
      // record that because the enrollment moved on would lose a true fact.
      const result = value(plan({ enrollment: enrollment({ status }) }));
      expect(result.freezeFirstSentAt).toEqual(occurredAt);
    },
  );

  it("agrees with the terminal-status predicate the handlers share", () => {
    for (const status of terminal) {
      expect(isTerminalSendingEnrollmentStatus(status)).toBe(true);
    }
    for (const status of [
      "active",
      "pending",
      "paused",
      "stopping",
    ] as const satisfies readonly SendingEnrollmentStatus[]) {
      expect(isTerminalSendingEnrollmentStatus(status)).toBe(false);
    }
  });
});

describe("first-send and mailbox identity freeze once", () => {
  it("freezes the first send", () => {
    expect(value(plan()).freezeFirstSentAt).toEqual(occurredAt);
  });

  it("freezes nothing when it is already set, whatever the new occurrence", () => {
    const result = value(
      plan({
        enrollment: enrollment({
          firstSentAt: new Date("2026-09-01T10:00:00Z"),
        }),
      }),
    );
    expect(result.freezeFirstSentAt).toBeNull();
  });

  it("freezes an earlier occurrence than the one already stored without rewriting it", () => {
    // A reordered delivery whose occurrence predates the stored freeze must not
    // rewrite it: the freeze is once, not lowest-wins.
    const result = value(
      plan({
        enrollment: enrollment({
          firstSentAt: new Date("2026-09-20T10:00:00Z"),
        }),
        fact: fact({ occurredAt: new Date("2026-09-02T10:00:00Z") }),
      }),
    );
    expect(result.freezeFirstSentAt).toBeNull();
  });

  it("offers no second freeze for contacted, which is derived not stored", () => {
    // `contacted_at` exists on no table; M13 counts contacted members from
    // first_sent_at. A second freeze field would be a value with no destination,
    // and modelling the two independently would invent a second source of truth.
    expect(Object.keys(value(plan()))).not.toContain("freezeContactedAt");
  });

  it("refuses attribution when the provider names a different mailbox", () => {
    const result = value(
      plan({ fact: fact({ mailboxAddress: "grace@warp-talent.com" }) }),
    );
    expect(result.attribution).toEqual({
      reasonCode: "mailbox_identity_conflict",
      state: "unavailable",
    });
  });

  it("attributes when the mailbox differs only by case and surrounding space", () => {
    const result = value(
      plan({ fact: fact({ mailboxAddress: "  Ada@Warp-Talent.com " }) }),
    );
    expect(result.attribution).toEqual({
      campaignVersionId: "version-1",
      sequenceStepExecutionId: "execution-1",
      state: "resolved",
    });
  });

  it("does not treat an unstated mailbox as a conflict", () => {
    const result = value(plan({ fact: fact({ mailboxAddress: null }) }));
    expect(result.attribution).toMatchObject({ state: "resolved" });
  });
});

describe("two distinct sends never collapse onto one execution", () => {
  it("attributes when exactly one unclaimed candidate exists", () => {
    expect(value(plan()).attribution).toEqual({
      campaignVersionId: "version-1",
      sequenceStepExecutionId: "execution-1",
      state: "resolved",
    });
  });

  it("refuses when two candidates share the provider's current step ordinal", () => {
    // This is the collapse the acceptance names. Both executions are live and
    // the provider reports one current position for the lead; picking either
    // would attribute two distinct sends to one execution.
    const result = value(
      plan({
        candidates: [
          candidate({ position: 1, sequenceStepExecutionId: "execution-1" }),
          candidate({ position: 1, sequenceStepExecutionId: "execution-2" }),
        ],
      }),
    );
    expect(result.attribution).toEqual({
      reasonCode: "ambiguous_candidate_execution",
      state: "unavailable",
    });
  });

  it("attributes the second send once the first has claimed its execution", () => {
    const result = value(
      plan({
        candidates: [
          candidate({
            claimedByObservationId: "obs-earlier",
            sequenceStepExecutionId: "execution-1",
          }),
          candidate({ position: 2, sequenceStepExecutionId: "execution-2" }),
        ],
        observationId: "obs-2",
      }),
    );
    expect(result.attribution).toEqual({
      campaignVersionId: "version-1",
      sequenceStepExecutionId: "execution-2",
      state: "resolved",
    });
  });

  it("lands a replayed fact back on the execution it already claimed", () => {
    const result = value(
      plan({
        candidates: [
          candidate({
            claimedByObservationId: observationId,
            sequenceStepExecutionId: "execution-1",
            status: "sent",
          }),
          candidate({ position: 2, sequenceStepExecutionId: "execution-2" }),
        ],
      }),
    );
    expect(result.attribution).toEqual({
      campaignVersionId: "version-1",
      sequenceStepExecutionId: "execution-1",
      state: "resolved",
    });
  });

  it("refuses when every candidate belongs to another observation", () => {
    const result = value(
      plan({
        candidates: [candidate({ claimedByObservationId: "obs-earlier" })],
        observationId: "obs-2",
      }),
    );
    expect(result.attribution).toEqual({
      reasonCode: "no_unclaimed_candidate_execution",
      state: "unavailable",
    });
  });

  it("refuses when the enrollment has no candidate execution at all", () => {
    expect(value(plan({ candidates: [] })).attribution).toEqual({
      reasonCode: "no_unclaimed_candidate_execution",
      state: "unavailable",
    });
  });

  it("does not attribute to a cancelled execution", () => {
    const result = value(
      plan({ candidates: [candidate({ status: "cancelled" })] }),
    );
    expect(result.attribution).toEqual({
      reasonCode: "no_unclaimed_candidate_execution",
      state: "unavailable",
    });
  });

  it("takes the version from the chosen execution, never from a second candidate", () => {
    const result = value(
      plan({
        candidates: [
          candidate({
            campaignVersionId: "version-old",
            claimedByObservationId: "obs-earlier",
            sequenceStepExecutionId: "execution-1",
          }),
          candidate({
            campaignVersionId: "version-new",
            sequenceStepExecutionId: "execution-2",
          }),
        ],
        observationId: "obs-2",
      }),
    );
    expect(result.attribution).toMatchObject({
      campaignVersionId: "version-new",
    });
  });
});

describe("a provisional send stays explicitly unavailable", () => {
  it("refuses attribution without an external message id even with one candidate", () => {
    const result = value(plan({ fact: fact({ externalMessageId: null }) }));
    expect(result.attribution).toEqual({
      reasonCode: "provisional_message_id",
      state: "unavailable",
    });
    expect(result.externalMessageId).toBeNull();
  });

  it("marks content unavailable rather than passing an empty body off as sent copy", () => {
    const result = value(plan({ fact: fact({ externalMessageId: null }) }));
    expect(result.content).toEqual({
      reasonCode: "provisional_message_id",
      state: "unavailable",
    });
  });

  it("marks content unavailable when the provider supplied no body", () => {
    expect(value(plan()).content).toEqual({
      reasonCode: "body_not_supplied",
      state: "unavailable",
    });
  });

  it("carries the body only when the provider actually supplied one", () => {
    const result = value(plan({ fact: fact({ sentBodyText: "Hi Ada" }) }));
    expect(result.content).toEqual({ bodyText: "Hi Ada", state: "available" });
  });

  it("preserves an empty string the provider genuinely sent as available content", () => {
    // Distinct from the unavailable case above: this body is known and empty,
    // which readers must be able to tell apart from a body nobody has.
    expect(value(plan({ fact: fact({ sentBodyText: "" }) })).content).toEqual({
      bodyText: "",
      state: "available",
    });
  });

  it("rejects a blank external message id rather than treating it as identity", () => {
    expect(plan({ fact: fact({ externalMessageId: "  " }) })).toEqual({
      status: "unavailable",
      reason: "evidence_incomplete",
    });
  });

  it("rejects a blank observation id", () => {
    expect(plan({ observationId: "" })).toEqual({
      status: "unavailable",
      reason: "evidence_incomplete",
    });
  });
});

describe("per-lead completion needs supported final-step evidence and no reply", () => {
  const evidence = {
    enrollmentStatus: "active" as SendingEnrollmentStatus,
    allStepsSent: true,
    hasRecordedReply: false,
    occurredAt,
  };

  it("completes when both operands hold", () => {
    expect(planSequenceCompletion(evidence)).toEqual({
      completedAt: occurredAt,
      decision: "complete",
    });
  });

  it("refuses without final-step send evidence", () => {
    expect(
      planSequenceCompletion({ ...evidence, allStepsSent: false }),
    ).toEqual({
      decision: "refuse",
      reasonCode: "final_step_evidence_unsupported",
    });
  });

  it("refuses when a reply is recorded", () => {
    expect(
      planSequenceCompletion({ ...evidence, hasRecordedReply: true }),
    ).toEqual({ decision: "refuse", reasonCode: "reply_recorded" });
  });

  it("reports a replied enrollment as a reply rather than as not-active", () => {
    expect(
      planSequenceCompletion({ ...evidence, enrollmentStatus: "replied" }),
    ).toEqual({ decision: "refuse", reasonCode: "reply_recorded" });
  });

  it.each(["pending", "paused", "stopping", "stopped", "bounced"] as const)(
    "refuses a %s enrollment",
    (enrollmentStatus) => {
      expect(planSequenceCompletion({ ...evidence, enrollmentStatus })).toEqual(
        {
          decision: "refuse",
          reasonCode: "enrollment_not_active",
        },
      );
    },
  );

  it("completes no member twice", () => {
    expect(
      planSequenceCompletion({
        ...evidence,
        enrollmentStatus: "completed_no_response",
      }),
    ).toEqual({ decision: "refuse", reasonCode: "already_completed" });
  });

  it("refuses when the only missing operand is the final-step send", () => {
    // The point of the separate reason: a lead the provider calls Completed
    // whose last step never sent is not a completion, and the refusal has to
    // say which operand failed.
    expect(
      planSequenceCompletion({
        ...evidence,
        allStepsSent: false,
        hasRecordedReply: false,
      }),
    ).toEqual({
      decision: "refuse",
      reasonCode: "final_step_evidence_unsupported",
    });
  });
});

describe("binding a provisional send to the provider's own outbound history", () => {
  const record = (
    overrides: Partial<OutboundEvidenceRecord> = {},
  ): OutboundEvidenceRecord => ({
    bodyText: "Hello Ada",
    createdAt: new Date("2026-09-16T09:00:00Z"),
    externalMessageId: "provider-message-1",
    mailboxAddress: "ada@warp-talent.com",
    occurredAt,
    providerCampaignId: "campaign-1",
    providerResourceId: "provider-resource-1",
    providerStep: "0_0_0",
    recipientAddress: "lead@example.com",
    subject: "A role",
    ...overrides,
  });

  const provisional = {
    mailboxAddress: "ada@warp-talent.com",
    occurredAt,
    providerCampaignId: "campaign-1",
    providerResourceId: null,
    recipientAddress: "lead@example.com",
  };

  const bind = (
    input: Partial<Parameters<typeof planOutboundAttribution>[0]> = {},
  ) =>
    planOutboundAttribution({
      boundExternalMessageId: null,
      candidates: [record()],
      occurrenceToleranceMs: 60_000,
      provisional,
      ...input,
    });

  it("binds the one identity-consistent record", () => {
    expect(bind()).toEqual({
      decision: "bind",
      evidence: record(),
    });
  });

  it.each([
    ["campaign", { providerCampaignId: "campaign-2" }],
    ["mailbox", { mailboxAddress: "grace@warp-talent.com" }],
    ["recipient", { recipientAddress: "other@example.com" }],
  ])("refuses when the %s disagrees", (_axis, overrides) => {
    expect(bind({ candidates: [record(overrides)] })).toEqual({
      decision: "refuse",
      reasonCode: "evidence_not_found",
    });
  });

  it("refuses a provider row whose campaign identity is absent", () => {
    expect(
      bind({ candidates: [record({ providerCampaignId: null })] }),
    ).toEqual({
      decision: "refuse",
      reasonCode: "evidence_not_found",
    });
  });

  it("refuses a record outside the occurrence tolerance", () => {
    expect(
      bind({
        candidates: [
          record({ occurredAt: new Date(occurredAt.getTime() + 60_001) }),
        ],
      }),
    ).toEqual({ decision: "refuse", reasonCode: "evidence_not_found" });
  });

  it("accepts a record exactly at the tolerance boundary", () => {
    expect(
      bind({
        candidates: [
          record({ occurredAt: new Date(occurredAt.getTime() - 60_000) }),
        ],
      }),
    ).toMatchObject({ decision: "bind" });
  });

  describe("when the callback names the provider email", () => {
    const named = { ...provisional, providerResourceId: "provider-resource-1" };

    it("binds the exact email even though its callback arrived minutes late", () => {
      const late = record({
        occurredAt: new Date(occurredAt.getTime() - 278_000),
      });
      expect(bind({ candidates: [late], provisional: named })).toEqual({
        decision: "bind",
        evidence: late,
      });
    });

    it("never binds a different email, even inside the tolerance", () => {
      expect(
        bind({
          candidates: [record({ providerResourceId: "provider-resource-2" })],
          provisional: named,
        }),
      ).toEqual({ decision: "refuse", reasonCode: "evidence_not_found" });
    });

    it("chooses the named email over a different one inside the tolerance", () => {
      const exact = record({
        occurredAt: new Date(occurredAt.getTime() - 278_000),
      });
      expect(
        bind({
          candidates: [
            record({
              externalMessageId: "provider-message-2",
              providerResourceId: "provider-resource-2",
            }),
            exact,
          ],
          provisional: named,
        }),
      ).toEqual({ decision: "bind", evidence: exact });
    });

    it.each([
      ["campaign", { providerCampaignId: "campaign-2" }],
      ["mailbox", { mailboxAddress: "grace@warp-talent.com" }],
      ["recipient", { recipientAddress: "other@example.com" }],
    ])("still refuses when the %s disagrees", (_axis, overrides) => {
      expect(
        bind({ candidates: [record(overrides)], provisional: named }),
      ).toEqual({ decision: "refuse", reasonCode: "evidence_not_found" });
    });
  });

  it("refuses two distinct messages inside the tolerance rather than picking one", () => {
    expect(
      bind({
        candidates: [
          record(),
          record({
            externalMessageId: "provider-message-2",
            occurredAt: new Date(occurredAt.getTime() + 30_000),
          }),
        ],
      }),
    ).toEqual({ decision: "refuse", reasonCode: "evidence_ambiguous" });
  });

  it("treats a repeated page of the same message as one match", () => {
    expect(bind({ candidates: [record(), record()] })).toMatchObject({
      decision: "bind",
    });
  });

  it.each([
    ["campaign", { providerCampaignId: null }],
    ["mailbox", { mailboxAddress: null }],
    ["recipient", { recipientAddress: null }],
  ])(
    "refuses when the provisional side has no %s, rather than matching anything",
    (_axis, overrides) => {
      expect(bind({ provisional: { ...provisional, ...overrides } })).toEqual({
        decision: "refuse",
        reasonCode: "evidence_not_found",
      });
    },
  );

  it("refuses to rebind an observation that already carries a message id", () => {
    expect(bind({ boundExternalMessageId: "provider-message-9" })).toEqual({
      decision: "refuse",
      reasonCode: "observation_already_bound",
    });
  });

  it("revalidates the same bound message after settlement but before acknowledgement", () => {
    expect(bind({ boundExternalMessageId: "provider-message-1" })).toEqual({
      decision: "bind",
      evidence: record(),
    });
  });

  it("does not use an out-of-scope bound candidate to admit another message", () => {
    expect(
      bind({
        boundExternalMessageId: "bound-message",
        candidates: [
          record({
            externalMessageId: "bound-message",
            recipientAddress: "other@example.test",
          }),
          record(),
        ],
      }),
    ).toEqual({
      decision: "refuse",
      reasonCode: "observation_already_bound",
    });
  });

  it("refuses a negative tolerance rather than treating it as exact", () => {
    expect(bind({ occurrenceToleranceMs: -1 })).toEqual({
      decision: "refuse",
      reasonCode: "evidence_not_found",
    });
  });
});
