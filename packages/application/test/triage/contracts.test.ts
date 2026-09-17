import { describe, expect, it } from "vitest";

import {
  annotateReplyLabelEventOutcomes,
  dismissUnmatchedReplyOutcomes,
  isUnmatchedLinkEligibleMembershipState,
  linkUnmatchedReplyOutcomes,
  messageDraftErrorCodes,
  messageDraftLeaseSeconds,
  openTriageThreadOutcomes,
  relabelTriageThreadOutcomes,
  replyClassificationErrorCodes,
  replyClassificationLeaseSeconds,
  requestMessageDraftRefusals,
  requestReplyClassificationRefusals,
  sendingReplyAmbiguousCodes,
  sendingReplyRejectionCodes,
  tagTriageThreadOutcomes,
  triageInboxPageLimit,
  triageInboxScopes,
  triageReplyHandoffStates,
  triageReplyProviderEffectName,
  triageReplySendClaimRefusals,
  triageReplySendFailureCodes,
  triageReplySendLostCode,
  triageReplySendRequestRefusals,
  triageReplySendStatuses,
  triageThreadMessageSenderKinds,
  unmatchedLinkEligibleMembershipStates,
  type ReplyClassificationJobStorePort,
  type RequestReplyClassificationCommand,
} from "../../src/index.ts";

const providerCodes = [
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "workflow_retries_exhausted",
];

describe("triage closed sets", () => {
  it.each([
    ["replyClassificationErrorCodes", replyClassificationErrorCodes],
    ["messageDraftErrorCodes", messageDraftErrorCodes],
    ["requestReplyClassificationRefusals", requestReplyClassificationRefusals],
    ["requestMessageDraftRefusals", requestMessageDraftRefusals],
    ["triageReplySendStatuses", triageReplySendStatuses],
    ["triageReplySendRequestRefusals", triageReplySendRequestRefusals],
    ["triageReplySendClaimRefusals", triageReplySendClaimRefusals],
    ["triageReplySendFailureCodes", triageReplySendFailureCodes],
    ["sendingReplyRejectionCodes", sendingReplyRejectionCodes],
    ["sendingReplyAmbiguousCodes", sendingReplyAmbiguousCodes],
    [
      "unmatchedLinkEligibleMembershipStates",
      unmatchedLinkEligibleMembershipStates,
    ],
    ["linkUnmatchedReplyOutcomes", linkUnmatchedReplyOutcomes],
    ["dismissUnmatchedReplyOutcomes", dismissUnmatchedReplyOutcomes],
    ["openTriageThreadOutcomes", openTriageThreadOutcomes],
    ["relabelTriageThreadOutcomes", relabelTriageThreadOutcomes],
    ["annotateReplyLabelEventOutcomes", annotateReplyLabelEventOutcomes],
    ["tagTriageThreadOutcomes", tagTriageThreadOutcomes],
    ["triageInboxScopes", triageInboxScopes],
    ["triageReplyHandoffStates", triageReplyHandoffStates],
    ["triageThreadMessageSenderKinds", triageThreadMessageSenderKinds],
  ] as const)("%s is frozen and has no duplicates", (_name, values) => {
    expect(Object.isFrozen(values)).toBe(true);
    expect(new Set(values).size).toBe(values.length);
  });

  it("classification shares campaign copy's provider taxonomy plus its own output code", () => {
    expect([...replyClassificationErrorCodes].sort()).toStrictEqual(
      [
        ...providerCodes,
        "prompt_unavailable",
        "reply_classification_output_invalid",
      ].sort(),
    );
  });

  it("drafting adds its output and grounding codes to the same taxonomy", () => {
    expect([...messageDraftErrorCodes].sort()).toStrictEqual(
      [
        ...providerCodes,
        "draft_grounding_refused",
        "message_draft_output_invalid",
      ].sort(),
    );
  });

  it("pins the classification refusals", () => {
    expect(requestReplyClassificationRefusals).toStrictEqual([
      "actor_forbidden",
      "already_labelled",
      "classification_in_progress",
      "content_unavailable",
      "label_set_by_member",
      "not_enabled",
      "not_found",
      "prompt_unavailable",
      "reply_unmatched",
      "retry_limit_reached",
    ]);
  });

  it("pins the message draft refusals, refusing an unmatched thread", () => {
    expect(requestMessageDraftRefusals).toStrictEqual([
      "actor_forbidden",
      "draft_in_progress",
      "idempotency_conflict",
      "invalid_request",
      "no_profile_snapshot",
      "not_found",
      "prompt_unavailable",
      "thread_closed",
      "thread_unmatched",
    ]);
  });

  it("pins the reply send vocabulary", () => {
    expect(triageReplySendStatuses).toStrictEqual([
      "queued",
      "claimed",
      "sent",
      "ambiguous",
      "refused",
      "failed",
    ]);
    expect(triageReplySendRequestRefusals).toStrictEqual([
      "mailbox_unusable",
      "provider_disconnected",
      "reply_send_disabled",
      "person_suppressed",
      "send_in_flight",
      "thread_closed",
      "thread_unmatched",
      "no_inbound_to_answer",
    ]);
    expect(triageReplySendClaimRefusals).toStrictEqual([
      "mailbox_unusable",
      "person_suppressed",
      "provider_disconnected",
    ]);
    expect(triageReplyProviderEffectName).toBe("instantly_email_reply");
  });

  it("keeps a malformed provider answer ambiguous, never a rejection", () => {
    expect(sendingReplyAmbiguousCodes).toStrictEqual([
      "provider_response_malformed",
      "provider_timeout",
      "provider_unavailable",
    ]);
    expect(sendingReplyRejectionCodes).toStrictEqual([
      "provider_conflict",
      "provider_rate_limited",
      "provider_request_invalid",
      "provider_unauthorized",
    ]);
    expect(
      sendingReplyRejectionCodes.filter((code) =>
        (sendingReplyAmbiguousCodes as readonly string[]).includes(code),
      ),
    ).toStrictEqual([]);
  });

  it("fails a send with a rejection or the lost-evidence code alone", () => {
    expect(triageReplySendLostCode).toBe("provider_lost_no_evidence");
    expect(triageReplySendFailureCodes).toStrictEqual([
      ...sendingReplyRejectionCodes,
      "provider_lost_no_evidence",
    ]);
  });

  it("pins the thread command outcomes", () => {
    expect(openTriageThreadOutcomes).toStrictEqual([
      "opened",
      "already_open",
      "not_found",
      "actor_forbidden",
    ]);
    expect(relabelTriageThreadOutcomes).toStrictEqual([
      "relabelled",
      "triage_conflict",
      "label_unchanged",
      "thread_unmatched",
      "awaiting_content",
      "idempotency_conflict",
      "invalid_request",
      "not_found",
      "actor_forbidden",
    ]);
    expect(annotateReplyLabelEventOutcomes).toStrictEqual([
      "annotated",
      "already_annotated",
      "not_your_correction",
      "invalid_request",
      "not_found",
      "actor_forbidden",
    ]);
    expect(tagTriageThreadOutcomes).toStrictEqual([
      "tagged",
      "triage_conflict",
      "thread_unmatched",
      "invalid_tag",
      "idempotency_conflict",
      "invalid_request",
      "not_found",
      "actor_forbidden",
    ]);
  });

  it("pins the inbox read vocabulary", () => {
    expect(triageInboxScopes).toStrictEqual(["my_roles", "all_roles"]);
    expect(triageInboxPageLimit).toBe(50);
    expect(triageReplyHandoffStates).toStrictEqual([
      "pending",
      "accepted",
      "failed",
    ]);
    expect(triageThreadMessageSenderKinds).toStrictEqual([
      "candidate",
      "unmatched_sender",
      "mailbox",
      "member",
    ]);
  });

  it("uses a 120 second lease for both agent jobs", () => {
    expect(replyClassificationLeaseSeconds).toBe(120);
    expect(messageDraftLeaseSeconds).toBe(120);
  });
});

describe("RequestReplyClassificationCommand", () => {
  const base = Object.freeze({
    classifierEnabled: true,
    correlationId: "00000000-0000-4000-8000-000000000c01",
    messageId: "00000000-0000-4000-8000-000000000c02",
  });
  const actor = Object.freeze({
    actorAuthUserId: "00000000-0000-4000-8000-000000000c03",
    actorMemberId: "00000000-0000-4000-8000-000000000c04",
  });

  it("requires a Member for retry and refuses one for content arrival", () => {
    const commands: RequestReplyClassificationCommand[] = [
      { ...base, actor, triggerKind: "retry" },
      { ...base, triggerKind: "content_arrived" },
      // @ts-expect-error A retry is a Member's "Classify again".
      { ...base, triggerKind: "retry" },
      // @ts-expect-error Content arrival acts for no Member.
      { ...base, actor, triggerKind: "content_arrived" },
      // @ts-expect-error Intake is requested inside accepting the handoff.
      { ...base, triggerKind: "intake" },
    ];
    expect(commands).toHaveLength(5);
  });
});

describe("ReplyClassificationJobStorePort", () => {
  it("claims by job alone because the database clock owns the lease", () => {
    const claim: Parameters<
      ReplyClassificationJobStorePort["claimReplyClassification"]
    >[0][] = [
      { jobId: "00000000-0000-4000-8000-000000000c05" },
      {
        jobId: "00000000-0000-4000-8000-000000000c05",
        // @ts-expect-error The lease is granted from the database clock.
        now: new Date(0),
      },
    ];
    expect(claim).toHaveLength(2);
  });
});

describe("isUnmatchedLinkEligibleMembershipState", () => {
  it.each(["email_eligible", "enrolled", "completed"])(
    "accepts %s",
    (state) => {
      expect(isUnmatchedLinkEligibleMembershipState(state)).toBe(true);
    },
  );

  it.each(["pending", "released", "", null, undefined, 1])(
    "refuses %s",
    (state) => {
      expect(isUnmatchedLinkEligibleMembershipState(state)).toBe(false);
    },
  );
});
