import { describe, expect, it } from "vitest";

import {
  decideConversationThreadBinding,
  evaluateReplyAttribution,
  evaluateReplyHandoffAcknowledgement,
  planReplyHandoffRedispatch,
  replyHandoffMaximumAttempts,
  replyHandoffRetryDelaysMs,
  type ReplyEnrollmentFacts,
  type ReplyIdentityEvidence,
} from "../src/index.js";

const enrollmentId = "6d4f5f6a-1c7e-4f2a-9b3d-8e7c1a2b3c4d";
const otherEnrollmentId = "11111111-2222-3333-4444-555555555555";

function evidence(
  overrides: Partial<ReplyIdentityEvidence> = {},
): ReplyIdentityEvidence {
  return Object.freeze({
    fromAddress: null,
    leadEmail: "candidate@example.com",
    mailboxAddress: "sender@sending.example",
    providerCampaignId: "c1a2b3c4-d5e6-4f70-8192-a3b4c5d6e7f8",
    providerLeadId: "lead-9",
    provenaEnrollmentId: null,
    ...overrides,
  });
}

function facts(
  overrides: Partial<ReplyEnrollmentFacts> = {},
): ReplyEnrollmentFacts {
  return Object.freeze({
    channel: "email",
    mailboxAddress: "sender@sending.example",
    providerLeadId: "lead-9",
    sequenceEnrollmentId: enrollmentId,
    ...overrides,
  });
}

describe("evaluateReplyAttribution", () => {
  it("attributes a fact whose every stated identity agrees", () => {
    expect(evaluateReplyAttribution(evidence(), facts())).toEqual({
      addressDiffers: false,
      decision: "attribute",
    });
  });

  it("refuses a mailbox the enrollment does not send from", () => {
    // The address and campaign match; only the mailbox disagrees. This is the
    // shape of a cross-Company collision, where one person is in two Companies'
    // campaigns under the same address.
    const decision = evaluateReplyAttribution(
      evidence({ mailboxAddress: "someone-else@other.example" }),
      facts(),
    );

    expect(decision).toEqual({
      decision: "refuse",
      reasonCode: "reply_mailbox_mismatch",
    });
  });

  it("refuses a provider lead identifier that disagrees with our own", () => {
    expect(
      evaluateReplyAttribution(
        evidence({ providerLeadId: "lead-42" }),
        facts({ providerLeadId: "lead-9" }),
      ),
    ).toEqual({
      decision: "refuse",
      reasonCode: "reply_provider_lead_mismatch",
    });
  });

  it("refuses a round-tripped identifier naming a different enrollment", () => {
    expect(
      evaluateReplyAttribution(
        evidence({ provenaEnrollmentId: otherEnrollmentId }),
        facts({ sequenceEnrollmentId: enrollmentId }),
      ),
    ).toEqual({
      decision: "refuse",
      reasonCode: "reply_enrollment_id_mismatch",
    });
  });

  it("attributes when the round-tripped identifier agrees", () => {
    expect(
      evaluateReplyAttribution(
        evidence({ provenaEnrollmentId: enrollmentId }),
        facts({ sequenceEnrollmentId: enrollmentId }),
      ),
    ).toEqual({ addressDiffers: false, decision: "attribute" });
  });

  it("refuses an email fact matched onto a LinkedIn enrollment", () => {
    expect(
      evaluateReplyAttribution(
        evidence(),
        facts({ channel: "linkedin", mailboxAddress: null }),
      ),
    ).toEqual({ decision: "refuse", reasonCode: "reply_channel_mismatch" });
  });

  it("refuses an email enrollment carrying no mailbox at all", () => {
    expect(
      evaluateReplyAttribution(evidence(), facts({ mailboxAddress: null })),
    ).toEqual({ decision: "refuse", reasonCode: "reply_channel_mismatch" });
  });

  it("refuses a fact with no lead address to check", () => {
    expect(
      evaluateReplyAttribution(evidence({ leadEmail: null }), facts()),
    ).toEqual({ decision: "refuse", reasonCode: "reply_identity_incomplete" });
  });

  it("treats a blank lead address as absent rather than as a value", () => {
    expect(
      evaluateReplyAttribution(evidence({ leadEmail: "   " }), facts()),
    ).toEqual({ decision: "refuse", reasonCode: "reply_identity_incomplete" });
  });

  it("refuses a fact with no provider campaign to scope it to", () => {
    expect(
      evaluateReplyAttribution(evidence({ providerCampaignId: null }), facts()),
    ).toEqual({ decision: "refuse", reasonCode: "reply_identity_incomplete" });
  });

  describe("silence is not disagreement", () => {
    it("attributes when the provider states no mailbox", () => {
      expect(
        evaluateReplyAttribution(evidence({ mailboxAddress: null }), facts()),
      ).toEqual({ addressDiffers: false, decision: "attribute" });
    });

    it("attributes when the provider states no lead identifier", () => {
      expect(
        evaluateReplyAttribution(evidence({ providerLeadId: null }), facts()),
      ).toEqual({ addressDiffers: false, decision: "attribute" });
    });

    it("attributes when we hold no lead identifier of our own", () => {
      expect(
        evaluateReplyAttribution(
          evidence({ providerLeadId: "lead-42" }),
          facts({ providerLeadId: null }),
        ),
      ).toEqual({ addressDiffers: false, decision: "attribute" });
    });
  });

  describe("address comparison", () => {
    it("records a differing reply address as evidence", () => {
      expect(
        evaluateReplyAttribution(
          evidence({ fromAddress: "personal@gmail.example" }),
          facts(),
        ),
      ).toEqual({ addressDiffers: true, decision: "attribute" });
    });

    it("does not treat case or surrounding space as a different address", () => {
      expect(
        evaluateReplyAttribution(
          evidence({ fromAddress: "  Candidate@Example.COM " }),
          facts(),
        ),
      ).toEqual({ addressDiffers: false, decision: "attribute" });
    });

    it("does not claim a differing address when the provider states none", () => {
      // False here means "no differing address was observed", never "the same
      // address was confirmed". The distinction matters because the column is
      // not nullable and a guess would read as an observation.
      expect(
        evaluateReplyAttribution(evidence({ fromAddress: null }), facts()),
      ).toEqual({ addressDiffers: false, decision: "attribute" });
    });

    it("compares the mailbox case-insensitively before refusing", () => {
      expect(
        evaluateReplyAttribution(
          evidence({ mailboxAddress: "SENDER@Sending.Example" }),
          facts({ mailboxAddress: "sender@sending.example" }),
        ),
      ).toEqual({ addressDiffers: false, decision: "attribute" });
    });
  });

  it("prefers the identity refusal over the address comparison", () => {
    // A refused fact must not report an address finding: reporting one would
    // describe a comparison against an enrollment we just declined to believe.
    const decision = evaluateReplyAttribution(
      evidence({
        fromAddress: "personal@gmail.example",
        mailboxAddress: "someone-else@other.example",
      }),
      facts(),
    );

    expect(decision).toEqual({
      decision: "refuse",
      reasonCode: "reply_mailbox_mismatch",
    });
    expect(decision).not.toHaveProperty("addressDiffers");
  });
});

describe("decideConversationThreadBinding", () => {
  it("binds a stated thread identifier", () => {
    expect(decideConversationThreadBinding("thread-7")).toEqual({
      decision: "bind",
      externalThreadId: "thread-7",
    });
  });

  it("trims the identifier it binds", () => {
    expect(decideConversationThreadBinding("  thread-7  ")).toEqual({
      decision: "bind",
      externalThreadId: "thread-7",
    });
  });

  it("skips a null thread rather than binding one", () => {
    // A null thread is not a dedupe key. Binding it would collapse every
    // unthreaded conversation onto every other.
    expect(decideConversationThreadBinding(null)).toEqual({
      decision: "skip",
      reasonCode: "reply_thread_absent",
    });
  });

  it("skips a blank thread as though it were absent", () => {
    expect(decideConversationThreadBinding("   ")).toEqual({
      decision: "skip",
      reasonCode: "reply_thread_absent",
    });
  });
});

describe("planReplyHandoffRedispatch", () => {
  const now = new Date("2026-09-08T12:00:00.000Z");

  it("schedules the first retry at the first configured delay", () => {
    expect(planReplyHandoffRedispatch(1, now)).toEqual({
      attemptCount: 1,
      decision: "retry",
      nextRetryAt: new Date(now.getTime() + replyHandoffRetryDelaysMs[0]!),
    });
  });

  it("walks the configured delays in order", () => {
    for (const [index, delay] of replyHandoffRetryDelaysMs.entries()) {
      const attempt = index + 1;
      const plan = planReplyHandoffRedispatch(attempt, now);
      expect(plan).toEqual({
        attemptCount: attempt,
        decision: "retry",
        nextRetryAt: new Date(now.getTime() + delay),
      });
    }
  });

  it("exhausts the budget rather than retrying forever", () => {
    expect(
      planReplyHandoffRedispatch(replyHandoffMaximumAttempts, now),
    ).toEqual({
      attemptCount: replyHandoffMaximumAttempts,
      decision: "exhaust",
      reasonCode: "reply_handoff_attempt_budget_exhausted",
    });
  });

  it("keeps exhausting once past the budget", () => {
    expect(
      planReplyHandoffRedispatch(replyHandoffMaximumAttempts + 5, now).decision,
    ).toBe("exhaust");
  });

  it("bounds the delay table by the attempt budget", () => {
    // If the table ever grew past the budget its tail would be unreachable, and
    // a delay nobody can schedule reads as a policy that is not in force.
    expect(replyHandoffRetryDelaysMs.length).toBe(
      replyHandoffMaximumAttempts - 1,
    );
  });

  it("never schedules a retry in the past", () => {
    for (let attempt = 1; attempt < replyHandoffMaximumAttempts; attempt += 1) {
      const plan = planReplyHandoffRedispatch(attempt, now);
      if (plan.decision === "retry") {
        expect(plan.nextRetryAt.getTime()).toBeGreaterThan(now.getTime());
      }
    }
  });
});

describe("evaluateReplyHandoffAcknowledgement", () => {
  it("accepts an acknowledgement of the current generation", () => {
    expect(
      evaluateReplyHandoffAcknowledgement({
        acknowledgedGeneration: 3,
        currentGeneration: 3,
        state: "pending",
      }),
    ).toEqual({ decision: "accept" });
  });

  it("accepts an acknowledgement of the current generation while failed", () => {
    // A handoff whose redispatch budget ran out is still work Triage may answer.
    expect(
      evaluateReplyHandoffAcknowledgement({
        acknowledgedGeneration: 8,
        currentGeneration: 8,
        state: "failed",
      }),
    ).toEqual({ decision: "accept" });
  });

  it("refuses an acknowledgement of a superseded generation", () => {
    expect(
      evaluateReplyHandoffAcknowledgement({
        acknowledgedGeneration: 2,
        currentGeneration: 3,
        state: "pending",
      }),
    ).toEqual({
      decision: "refuse",
      reasonCode: "reply_handoff_generation_stale",
    });
  });

  it("refuses an acknowledgement running ahead of the dispatch", () => {
    expect(
      evaluateReplyHandoffAcknowledgement({
        acknowledgedGeneration: 4,
        currentGeneration: 3,
        state: "pending",
      }),
    ).toEqual({
      decision: "refuse",
      reasonCode: "reply_handoff_generation_stale",
    });
  });

  it("refuses a second acknowledgement of an accepted handoff", () => {
    expect(
      evaluateReplyHandoffAcknowledgement({
        acknowledgedGeneration: 3,
        currentGeneration: 3,
        state: "accepted",
      }),
    ).toEqual({
      decision: "refuse",
      reasonCode: "reply_handoff_already_accepted",
    });
  });

  it("reports acceptance before staleness on an accepted handoff", () => {
    expect(
      evaluateReplyHandoffAcknowledgement({
        acknowledgedGeneration: 1,
        currentGeneration: 9,
        state: "accepted",
      }),
    ).toEqual({
      decision: "refuse",
      reasonCode: "reply_handoff_already_accepted",
    });
  });
});
