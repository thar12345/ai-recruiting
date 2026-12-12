import { describe, expect, it } from "vitest";

import {
  annotateReplyLabelEventOutcomes,
  closeTriageThreadNotInterestedOutcomes,
  declineTriageThreadOutcomes,
  dismissUnmatchedReplyOutcomes,
  isUnmatchedLinkEligibleMembershipState,
  linkUnmatchedReplyOutcomes,
  messageDraftErrorCodes,
  messageDraftJobStatuses,
  messageDraftLeaseSeconds,
  messageDraftStatuses,
  messageDraftTriggerKinds,
  openTriageThreadOutcomes,
  relabelTriageThreadOutcomes,
  replyClassificationErrorCodes,
  replyClassificationLeaseSeconds,
  requestMessageDraftRefusals,
  requestReplyClassificationRefusals,
  roleSubmissionsAwaitingDeliveryLimit,
  sendingReplyAmbiguousCodes,
  sendingReplyRejectionCodes,
  submitFromTriageOutcomes,
  tagTriageThreadOutcomes,
  triageCloseReasonSources,
  triageClosingChipKinds,
  triageInboxPageLimit,
  triageInboxScopes,
  triageReplyHandoffStates,
  triageReplyProviderEffectName,
  triageReplySendClaimRefusals,
  triageReplySendFailureCodes,
  triageReplySendLostCode,
  triageReplySendRequestRefusals,
  triageReplySendStatuses,
  triageReplySendUnknownOutcomeCode,
  triageSubmissionReviewModes,
  triageSuppressionOutcomes,
  triageThreadMessageSenderKinds,
  unmatchedLinkCandidateQueryMaxLength,
  unmatchedLinkCandidateSearchLimit,
  unmatchedLinkEligibleMembershipStates,
  type CompleteMessageDraftPortResult,
  type LinkUnmatchedReplyCommand,
  type MessageDraftClaim,
  type ReplyClassificationJobStorePort,
  type RequestMessageDraftPortResult,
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
    ["declineTriageThreadOutcomes", declineTriageThreadOutcomes],
    [
      "closeTriageThreadNotInterestedOutcomes",
      closeTriageThreadNotInterestedOutcomes,
    ],
    ["submitFromTriageOutcomes", submitFromTriageOutcomes],
    ["triageSuppressionOutcomes", triageSuppressionOutcomes],
    ["triageSubmissionReviewModes", triageSubmissionReviewModes],
    ["messageDraftJobStatuses", messageDraftJobStatuses],
    ["messageDraftStatuses", messageDraftStatuses],
    ["messageDraftTriggerKinds", messageDraftTriggerKinds],
    ["triageClosingChipKinds", triageClosingChipKinds],
    ["triageCloseReasonSources", triageCloseReasonSources],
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
        "message_draft_input_unavailable",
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
      "publication_failed",
      "reply_unmatched",
      "retry_limit_reached",
    ]);
  });

  it("pins the message draft refusals, refusing an unmatched thread", () => {
    expect(requestMessageDraftRefusals).toStrictEqual([
      "actor_forbidden",
      "content_unavailable",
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
      "intro_not_approved",
      "intro_already_sent",
      "recipient_unverified",
      "channel_unsupported",
    ]);
    expect(triageReplySendClaimRefusals).toStrictEqual([
      "mailbox_daily_limit",
      "mailbox_unusable",
      "person_suppressed",
      "provider_disconnected",
      "recipient_unverified",
      "send_expired",
      "thread_closed",
      "channel_unsupported",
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

  it("fails a send with a rejection, the lost-evidence code or the dwell's", () => {
    expect(triageReplySendLostCode).toBe("provider_lost_no_evidence");
    expect(triageReplySendUnknownOutcomeCode).toBe("provider_outcome_unknown");
    expect(triageReplySendFailureCodes).toStrictEqual([
      ...sendingReplyRejectionCodes,
      "provider_lost_no_evidence",
      "provider_outcome_unknown",
    ]);
  });

  it("keeps the dwell's code out of every provider and worker vocabulary", () => {
    const providerAndWorkerCodes: readonly string[] = [
      ...sendingReplyRejectionCodes,
      ...sendingReplyAmbiguousCodes,
      ...triageReplySendClaimRefusals,
    ];

    expect(providerAndWorkerCodes).not.toContain(
      triageReplySendUnknownOutcomeCode,
    );
    expect(triageReplySendUnknownOutcomeCode).not.toBe(triageReplySendLostCode);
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

describe("triage decisions and unmatched replies", () => {
  it("pins the closing decision outcomes, with Decline never suppressing", () => {
    expect(declineTriageThreadOutcomes).toStrictEqual([
      "declined",
      "triage_conflict",
      "thread_closed",
      "thread_unmatched",
      "reason_required",
      "unknown_chip",
      "duplicate_chip",
      "text_too_long",
      "idempotency_conflict",
      "invalid_request",
      "not_found",
      "actor_forbidden",
    ]);
    expect(closeTriageThreadNotInterestedOutcomes).toStrictEqual([
      "closed_not_interested",
      ...declineTriageThreadOutcomes.slice(1, 4),
      "no_suppression_identifier",
      ...declineTriageThreadOutcomes.slice(4),
    ]);
    expect(triageSuppressionOutcomes).toStrictEqual([
      "created",
      "reactivated",
      "already_suppressed",
      "identifiers_added",
    ]);
  });

  it("pins the Submit outcomes and review modes", () => {
    expect(submitFromTriageOutcomes).toStrictEqual([
      "submitted",
      "submission_in_flight",
      "client_passed_for_role",
      "intro_already_sent",
      "triage_conflict",
      "thread_closed",
      "thread_unmatched",
      "role_brain_unapproved",
      "draft_not_usable",
      "draft_already_submitted",
      "channel_unsupported",
      "idempotency_conflict",
      "invalid_request",
      "not_found",
      "actor_forbidden",
    ]);
    expect(triageSubmissionReviewModes).toStrictEqual(["required", "bypassed"]);
    expect(roleSubmissionsAwaitingDeliveryLimit).toBe(50);
  });

  it("pins the unmatched reply outcomes and search bounds", () => {
    expect(linkUnmatchedReplyOutcomes).toStrictEqual([
      "linked",
      "already_linked",
      "not_unmatched",
      "candidate_not_on_role",
      "membership_not_eligible",
      "provider_connection_mismatch",
      "thread_closed",
      "triage_conflict",
      "idempotency_conflict",
      "invalid_request",
      "not_found",
      "actor_forbidden",
    ]);
    expect(dismissUnmatchedReplyOutcomes).toStrictEqual([
      "dismissed",
      "already_dismissed",
      "not_unmatched",
      "triage_conflict",
      "idempotency_conflict",
      "invalid_request",
      "not_found",
      "actor_forbidden",
    ]);
    expect(unmatchedLinkCandidateSearchLimit).toBe(20);
    expect(unmatchedLinkCandidateQueryMaxLength).toBe(200);
  });

  it("pins the draft job and draft vocabularies", () => {
    expect(messageDraftJobStatuses).toStrictEqual([
      "pending",
      "processing",
      "succeeded",
      "failed",
      "dead_lettered",
      "cancelled",
    ]);
    expect(messageDraftTriggerKinds).toStrictEqual([
      "first_draft",
      "regenerate",
    ]);
    expect(messageDraftStatuses).toStrictEqual([
      "suggested",
      "edited",
      "approved",
      "sent",
      "discarded",
    ]);
    expect(triageClosingChipKinds).toStrictEqual(["standard", "anti_pattern"]);
    expect(triageCloseReasonSources).toStrictEqual([
      "chip",
      "brain_item",
      "text",
    ]);
  });

  it("links by the reply, which survives the link, never by the thread", () => {
    const base = {
      actor: {
        actorAuthUserId: "00000000-0000-4000-8000-000000000c03",
        actorMemberId: "00000000-0000-4000-8000-000000000c04",
      },
      candidacyId: "00000000-0000-4000-8000-000000000c06",
      classifierEnabled: false,
      correlationId: "00000000-0000-4000-8000-000000000c01",
      expectedLockVersion: 0,
      idempotencyKey: "00000000-0000-4000-8000-000000000c07",
    };
    const commands: LinkUnmatchedReplyCommand[] = [
      { ...base, replyMessageId: "00000000-0000-4000-8000-000000000c02" },
      // @ts-expect-error The unmatched conversation is deleted by a link.
      { ...base, conversationId: "00000000-0000-4000-8000-000000000c02" },
    ];
    expect(commands).toHaveLength(2);
  });

  it("names no draft row before the job completes", () => {
    type HasDraftId<T> = "draftId" extends keyof T ? true : false;
    const claimHasDraft: HasDraftId<MessageDraftClaim> = false;
    const requestHasDraft: HasDraftId<
      Extract<RequestMessageDraftPortResult, { jobId: string }>
    > = false;
    const completionHasDraft: HasDraftId<CompleteMessageDraftPortResult> = true;
    expect([claimHasDraft, requestHasDraft, completionHasDraft]).toStrictEqual([
      false,
      false,
      true,
    ]);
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
