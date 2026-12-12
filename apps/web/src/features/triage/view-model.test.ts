import type {
  TriageThreadView,
  TriageEmailThreadView,
  TriageEmailInboxRow,
  TriageThreadActionRow,
} from "@provena/application";
import type { TriageThreadFacts } from "@provena/domain";
import { describe, expect, it } from "vitest";

import type {
  LinkedInReplyBlockReason,
  LinkedInReplyPanel,
} from "./linkedin-reply-view-model";

import {
  groupTriageInboxRows,
  introSendButton,
  isTriageInboxEmpty,
  recogniseTriageThreadFacts,
  resolveTriageInboxScope,
  toTriageBadgeCount,
  toTriageClassificationFailureReason,
  toTriageInboxRowView,
  toTriageInboxView,
  toTriageStatePill,
  toTriageTabs,
  toTriageThreadView,
  triageCandidateFirstName,
  type TriageCountsView,
  type TriageRegionData,
} from "./view-model";

const generatedAt = "2026-09-16T10:00:00.000000+00:00";

/** What migration 2's thread read says is available. */
const phaseTwo = Object.freeze({
  closingDetails: true,
  replySend: false,
  submission: true,
  unmatchedLinking: true,
});

/** What migration 3's thread read says is available. */
const phaseThree = Object.freeze({ ...phaseTwo, replySend: true });

const sendId = "c0000000-0000-4000-8000-0000000000aa";

/** The action row of a thread a reply can be sent from. */
const replyReady = Object.freeze({
  latestReplySend: null,
  introSendEligible: false,
  mailboxUsable: true,
  providerConnected: true,
  recipientSuppressed: false,
  recipientUnverified: false,
  replyComposer: Object.freeze({
    answerableReplyMessageId: "c0000000-0000-4000-8000-000000000004",
    sender: Object.freeze({
      address: "sarah@warpcareers.example",
      firstName: "Sarah",
      lastName: "Chen",
      title: "Head of Talent",
    }),
    subject: "Re: Synthetic subject",
  }),
  replySendBlockedBySiblingThread: false,
  submissionInFlight: false,
});

function send(
  overrides: Partial<
    NonNullable<TriageThreadActionRow["latestReplySend"]>
  > = {},
): NonNullable<TriageThreadActionRow["latestReplySend"]> {
  return {
    ambiguous: false,
    bodyText: null,
    isIntro: false,
    createdAt: generatedAt,
    errorCode: null,
    live: false,
    onThisThread: true,
    sendId,
    sentAt: null,
    sentByMemberDisplayName: "Hayk",
    status: "queued",
    ...overrides,
  };
}

function facts(overrides: Partial<TriageThreadFacts> = {}): TriageThreadFacts {
  return {
    classificationJobLive: false,
    classificationState: "labelled",
    closeOutcome: null,
    currentLabel: "interested",
    currentLabelSource: "ai",
    edgeTag: null,
    handledAt: null,
    latestInboundContentAvailable: true,
    latestReplyFromDifferentAddress: false,
    providerStopPending: false,
    reopenedAt: null,
    status: "open",
    triageState: "open",
    ...overrides,
  };
}

function thread(
  factOverrides: Partial<TriageThreadFacts> = {},
  overrides: Partial<TriageEmailThreadView> = {},
): TriageEmailThreadView {
  const threadFacts = facts(factOverrides);
  return {
    acknowledgement: {
      handoffState: "accepted",
      outcome: "accepted",
      refused: false,
    },
    actionRow: {
      latestReplySend: null,
      introSendEligible: false,
      mailboxUsable: null,
      providerConnected: null,
      recipientSuppressed: null,
      recipientUnverified: null,
      replyComposer: null,
      replySendBlockedBySiblingThread: null,
      submissionInFlight: null,
    },
    availability: {
      closingDetails: false,
      replySend: false,
      submission: false,
      unmatchedLinking: false,
    },
    candidacyId: "c0000000-0000-4000-8000-000000000001",
    roleSchedulingUrl: null,
    introSentAt: null,
    candidate: {
      currentCompanyName: "Plaid",
      currentTitle: "SDR II",
      name: "Synthetic Candidate",
      suppressed: false,
    },
    classification: {
      attemptNumber: 1,
      errorCode: null,
      jobLive: threadFacts.classificationJobLive,
      predictedLabel: threadFacts.currentLabel,
      rationale: "asks about availability",
      state: threadFacts.classificationState,
    },
    closing: {
      chips: null,
      closeOutcome: threadFacts.closeOutcome,
      closeReasonSummary: null,
      closeReasonSource: null,
      handledAt: threadFacts.handledAt,
      handledByDisplayName: null,
      reopenedAt: threadFacts.reopenedAt,
      reopenedFromOutcome: null,
      submissionId: null,
      submissionNote: null,
      text: null,
    },
    companyId: "c0000000-0000-4000-8000-000000000002",
    companyName: "Synthetic Co",
    companySlug: null,
    conversationId: "c0000000-0000-4000-8000-000000000003",
    declineAntiPatterns: null,
    edgeTag: null,
    facts: threadFacts,
    label: {
      current: threadFacts.currentLabel,
      latestMemberLabelEventId: null,
      setAt: null,
      setByMemberDisplayName: null,
      source: threadFacts.currentLabelSource,
    },
    latestReplyMessageId: "c0000000-0000-4000-8000-000000000004",
    messages: [],
    operatorTasks: {
      acknowledgementRefusedOpen: false,
      handoffBudgetExhaustedOpen: false,
      intakeFailedOpen: false,
      stopUnconfirmedOpen: null,
      threadIdentityConflictOpen: false,
      unattributedInboundOpen: false,
    },
    ownerActive: true,
    personId: "c0000000-0000-4000-8000-000000000005",
    channel: "email",
    receivingMailboxAddress: "sender@example.test",
    roleId: "c0000000-0000-4000-8000-000000000006",
    roleTitle: "Sr SDR",
    sequence: { heldRoles: [], stoppedAt: null },
    status: threadFacts.status,
    subject: "Synthetic subject",
    triageLockVersion: 1,
    triageState: threadFacts.triageState,
    ...overrides,
  };
}

function row(
  overrides: Partial<TriageEmailInboxRow> = {},
  factOverrides: Partial<TriageThreadFacts> = {},
): TriageEmailInboxRow {
  return {
    candidateName: "Synthetic Candidate",
    companyId: "c0000000-0000-4000-8000-000000000002",
    companyName: "Synthetic Co",
    conversationId: crypto.randomUUID(),
    facts: facts(factOverrides),
    lastActivityAt: generatedAt,
    latestMessageDirection: "inbound",
    channel: "email",
    receivingMailboxAddress: "sender@example.test",
    roleId: "c0000000-0000-4000-8000-000000000006",
    roleTitle: "Sr SDR",
    senderAddress: "candidate@example.test",
    snippet: "Happy to talk",
    subject: "Re: Synthetic subject",
    unread: true,
    ...overrides,
  };
}

const closed = {
  closeOutcome: "declined",
  handledAt: generatedAt,
  triageState: "handled",
} as const;

describe("§B row pills", () => {
  it.each([
    [
      "1 content not yet available (TS7)",
      facts({
        latestInboundContentAvailable: false,
        classificationState: "awaiting_content",
        currentLabel: null,
        currentLabelSource: null,
      }),
      { kind: "content_not_available", tone: "destructive" },
    ],
    [
      "2 needs a label (TS8)",
      facts({
        classificationState: "failed",
        currentLabel: null,
        currentLabelSource: null,
      }),
      { kind: "needs_label", tone: "warning" },
    ],
    [
      "3 classifying",
      facts({
        classificationState: "requested",
        classificationJobLive: true,
        currentLabel: null,
        currentLabelSource: null,
      }),
      { kind: "classifying", tone: "info" },
    ],
    [
      "4 unmatched (TS9)",
      facts({
        status: "unmatched",
        currentLabel: null,
        currentLabelSource: null,
        classificationState: "not_requested",
        triageState: "unread",
      }),
      { kind: "unmatched", tone: "warning" },
    ],
    [
      "5 reopened (TS6)",
      facts({
        triageState: "unread",
        closeOutcome: "declined",
        handledAt: "2026-09-01T00:00:00Z",
        reopenedAt: "2026-09-02T00:00:00Z",
      }),
      { kind: "reopened", tone: "info" },
    ],
    [
      "6 different address",
      facts({ latestReplyFromDifferentAddress: true }),
      { kind: "different_address", tone: "info" },
    ],
    [
      "7 stopping at provider (TS10)",
      facts({
        ...closed,
        closeOutcome: "not_interested",
        providerStopPending: true,
      }),
      { kind: "stopping_at_provider", tone: "info" },
    ],
    [
      "8 submitted",
      facts({ ...closed, closeOutcome: "submitted" }),
      { kind: "closed", outcome: "submitted", tone: "success" },
    ],
    [
      "8 declined",
      facts(closed),
      { kind: "closed", outcome: "declined", tone: "neutral" },
    ],
    [
      "8 not interested",
      facts({ ...closed, closeOutcome: "not_interested" }),
      { kind: "closed", outcome: "not_interested", tone: "destructive" },
    ],
    [
      "8 dismissed",
      facts({
        ...closed,
        closeOutcome: "dismissed",
        status: "unmatched",
        currentLabel: null,
        currentLabelSource: null,
      }),
      { kind: "closed", outcome: "dismissed", tone: "neutral" },
    ],
    [
      "9 tagged",
      facts({ edgeTag: "referral" }),
      { kind: "tagged", tag: "referral", tone: "neutral" },
    ],
  ] as const)("maps priority %s", (_name, rowFacts, expected) => {
    expect(toTriageStatePill(rowFacts, { showClosed: true })).toEqual(expected);
  });

  it("draws no pill for an ordinary unread row (TS5) or a hidden closed row", () => {
    expect(toTriageStatePill(facts(), { showClosed: false })).toBeNull();
    expect(toTriageStatePill(facts(closed), { showClosed: false })).toBeNull();
  });
});

describe("TS56 unknown state", () => {
  it.each([
    ["status", { status: "archived" }, "status=archived"],
    ["reserved closed status", { status: "closed" }, "status=closed"],
    ["triage state", { triageState: "snoozed" }, "triage_state=snoozed"],
    ["outcome", { closeOutcome: "hired" }, "close_outcome=hired"],
    [
      "handled without outcome",
      { triageState: "handled", closeOutcome: null },
      "close_outcome=null",
    ],
    [
      "classification",
      { classificationState: "paused" },
      "classification_state=paused",
    ],
    ["label", { currentLabel: "maybe" }, "current_label=maybe"],
    [
      "label source",
      { currentLabelSource: "robot" },
      "current_label_source=robot",
    ],
    ["edge tag", { edgeTag: "legacy" }, "edge_tag=legacy"],
    [
      "labelled unmatched",
      { status: "unmatched", currentLabel: "other" },
      "current_label=other",
    ],
    [
      "submitted unmatched",
      {
        status: "unmatched",
        currentLabel: null,
        triageState: "handled",
        closeOutcome: "submitted",
      },
      "close_outcome=submitted",
    ],
    [
      "declined unmatched",
      {
        status: "unmatched",
        currentLabel: null,
        triageState: "handled",
        closeOutcome: "declined",
      },
      "close_outcome=declined",
    ],
    [
      "not interested unmatched",
      {
        status: "unmatched",
        currentLabel: null,
        triageState: "handled",
        closeOutcome: "not_interested",
      },
      "close_outcome=not_interested",
    ],
    [
      "dismissed matched",
      { triageState: "handled", closeOutcome: "dismissed" },
      "close_outcome=dismissed",
    ],
    ["unsafe raw value", { status: "<b>x</b>" }, "status=unrecognised"],
  ])("recognises nothing for an unknown %s", (_name, overrides, rawCode) => {
    const unknownFacts = { ...facts(), ...overrides } as TriageThreadFacts;
    expect(recogniseTriageThreadFacts(unknownFacts)).toEqual({
      kind: "unrecognised",
      rawCode,
    });
    expect(toTriageStatePill(unknownFacts, { showClosed: true })).toEqual({
      kind: "status_unavailable",
      rawCode,
      tone: "neutral",
    });
    const view = toTriageThreadView(
      { ...thread(), facts: unknownFacts },
      generatedAt,
    );
    expect(view.tab).toBeNull();
    expect(view.banners).toEqual([]);
    expect(view.classifyAgainOffered).toBe(false);
    expect(view.labelControl).toMatchObject({
      kind: "disabled",
      reason: { kind: "unknown_state" },
    });
    expect(view.footer).toEqual({
      kind: "action_row",
      buttons: {
        decline: { enabled: false, reason: { kind: "unknown_state" } },
        not_interested: { enabled: false, reason: { kind: "unknown_state" } },
        reply: { enabled: false, reason: { kind: "unknown_state" } },
        submit: { enabled: false, reason: { kind: "unknown_state" } },
      },
    });
  });
});

describe("§E banners", () => {
  const unlabelled = { currentLabel: null, currentLabelSource: null } as const;

  it("TS19 names the AI label and its rationale", () => {
    expect(toTriageThreadView(thread(), generatedAt).banners).toEqual([
      {
        kind: "ai_label",
        label: "interested",
        rationale: "asks about availability",
      },
    ]);
    expect(
      toTriageThreadView(thread({ currentLabelSource: "member" }), generatedAt)
        .banners,
    ).toEqual([]);
  });

  it("TS20 classifying", () => {
    const view = toTriageThreadView(
      thread({
        ...unlabelled,
        classificationState: "requested",
        classificationJobLive: true,
      }),
      generatedAt,
    );
    expect(view.banners).toEqual([{ kind: "classifying" }]);
  });

  it("TS21 waiting for content", () => {
    const view = toTriageThreadView(
      thread({
        ...unlabelled,
        classificationState: "awaiting_content",
        latestInboundContentAvailable: false,
      }),
      generatedAt,
    );
    expect(view.banners).toEqual([{ kind: "awaiting_content" }]);
  });

  it("TS22 failed, with Try again only while Classify again is offered", () => {
    const failed = thread({ ...unlabelled, classificationState: "failed" });
    const view = toTriageThreadView(
      {
        ...failed,
        classification: {
          ...failed.classification,
          errorCode: "provider_timeout",
        },
      },
      generatedAt,
    );
    expect(view.banners).toEqual([
      {
        kind: "classification_failed",
        reason: "timed_out",
        tryAgainOffered: true,
      },
    ]);
    expect(view.classifyAgainOffered).toBe(true);
    const inactive = toTriageThreadView(
      {
        ...failed,
        availability: { ...phaseTwo, submission: false },
        ownerActive: false,
        classification: {
          ...failed.classification,
          errorCode: "provider_timeout",
        },
      },
      generatedAt,
    );
    expect(inactive.classifyAgainOffered).toBe(false);
    expect(inactive.banners).toMatchObject([
      { kind: "classification_failed", tryAgainOffered: false },
    ]);
    const conflicted = toTriageThreadView(
      {
        ...failed,
        classification: {
          ...failed.classification,
          errorCode: "provider_timeout",
        },
      },
      generatedAt,
      { conflict: { changedByDisplayName: "Omar" } },
    );
    expect(conflicted.classifyAgainOffered).toBe(false);
    expect(conflicted.banners).toEqual([
      {
        kind: "classification_failed",
        reason: "timed_out",
        tryAgainOffered: false,
      },
    ]);
  });

  it.each([
    ["configuration_unavailable", "not_configured"],
    ["prompt_unavailable", "not_configured"],
    ["provider_credits_exhausted", "out_of_credit"],
    ["provider_refused", "declined"],
    ["provider_timeout", "timed_out"],
    ["reply_classification_output_invalid", "output_unusable"],
    ["workflow_retries_exhausted", "retries_exhausted"],
    ["provider_authentication_failed", "could_not_finish"],
    ["provider_permission_denied", "could_not_finish"],
    ["provider_rate_limited", "could_not_finish"],
    ["provider_unavailable", "could_not_finish"],
    ["provider_unknown_failure", "could_not_finish"],
    [null, "could_not_finish"],
  ] as const)("TS22 reason for %s is %s", (code, reason) => {
    expect(toTriageClassificationFailureReason(code)).toBe(reason);
  });

  it("TS23 not enabled; a never-requested reply has no banner", () => {
    expect(
      toTriageThreadView(
        thread({ ...unlabelled, classificationState: "not_enabled" }),
        generatedAt,
      ).banners,
    ).toEqual([{ kind: "classification_not_enabled" }]);
    expect(
      toTriageThreadView(
        thread({ ...unlabelled, classificationState: "not_requested" }),
        generatedAt,
      ).banners,
    ).toEqual([]);
  });

  const reopened = {
    ...unlabelled,
    classificationState: "not_requested",
    currentLabelSource: "member",
    currentLabel: "other",
    handledAt: "2026-09-01T00:00:00Z",
    reopenedAt: "2026-09-02T00:00:00Z",
    triageState: "unread",
  } as const;

  function reopenedFrom(
    outcome: "declined" | "dismissed" | "not_interested" | "submitted",
  ) {
    const base = thread({ ...reopened, closeOutcome: outcome });
    return {
      ...base,
      closing: {
        ...base.closing,
        handledByDisplayName: "Hayk",
        reopenedFromOutcome: outcome,
      },
    };
  }

  it("TS24 reopened after Declined", () => {
    expect(
      toTriageThreadView(reopenedFrom("declined"), generatedAt).banners,
    ).toEqual([
      {
        candidateName: "Synthetic Candidate",
        handledAt: "2026-09-01T00:00:00Z",
        handledByDisplayName: "Hayk",
        kind: "reopened",
        outcome: "declined",
      },
    ]);
  });

  it("TS25 reopened after Not interested carries the suppression fact", () => {
    const base = reopenedFrom("not_interested");
    const view = toTriageThreadView(
      {
        ...base,
        availability: phaseTwo,
        candidate: { ...base.candidate!, suppressed: true },
      },
      generatedAt,
    );
    expect(view.banners).toEqual([
      expect.objectContaining({
        companyId: base.companyId,
        companyName: "Synthetic Co",
        companySlug: null,
        kind: "reopened_after_not_interested",
        suppressed: true,
      }),
    ]);
    // Reply stays off, and Not interested says why it is off (TS25).
    expect(view.footer).toMatchObject({
      buttons: {
        not_interested: {
          enabled: false,
          reason: { companyName: "Synthetic Co", kind: "already_suppressed" },
        },
        reply: { enabled: false, reason: { kind: "not_available_yet" } },
      },
      kind: "action_row",
    });
  });

  it("TS26 closed as Submitted and reopened after it", () => {
    expect(
      toTriageThreadView(
        thread({
          ...closed,
          closeOutcome: "submitted",
          currentLabelSource: "member",
        }),
        generatedAt,
      ).banners,
    ).toEqual([
      {
        handledAt: generatedAt,
        handledByDisplayName: null,
        kind: "submitted",
        note: null,
      },
    ]);
    const reopened = reopenedFrom("submitted");
    expect(
      toTriageThreadView(
        {
          ...reopened,
          closing: { ...reopened.closing, submissionNote: "Strong SDR." },
        },
        generatedAt,
      ).banners,
    ).toEqual([
      expect.objectContaining({ kind: "submitted", note: "Strong SDR." }),
    ]);
  });

  it("TS27 stopping, and TS28 in its place once the stop is unconfirmed", () => {
    const stopping = thread({
      ...closed,
      closeOutcome: "not_interested",
      currentLabelSource: "member",
      providerStopPending: true,
    });
    expect(toTriageThreadView(stopping, generatedAt).banners).toEqual([
      { kind: "stopping_at_provider" },
    ]);
    const unconfirmed = {
      ...stopping,
      operatorTasks: { ...stopping.operatorTasks, stopUnconfirmedOpen: true },
    } as unknown as TriageThreadView;
    expect(toTriageThreadView(unconfirmed, generatedAt).banners).toEqual([
      { kind: "stop_unconfirmed" },
    ]);
  });

  it("TS30 tag, and never more than two banners in §E order", () => {
    const tagged = thread(
      {
        edgeTag: "alternate_email",
        classificationState: "failed",
        ...unlabelled,
      },
      {
        edgeTag: {
          alternateAddress: "home@example.test",
          detail: null,
          taggedAt: generatedAt,
          taggedByDisplayName: "Hayk",
          type: "alternate_email",
        },
      },
    );
    expect(toTriageThreadView(tagged, generatedAt).banners).toEqual([
      expect.objectContaining({ kind: "classification_failed" }),
      {
        alternateAddress: "home@example.test",
        detail: null,
        kind: "tagged",
        tag: "alternate_email",
      },
    ]);
    const crowded = { ...reopenedFrom("declined") };
    const withAiLabel = {
      ...crowded,
      facts: { ...crowded.facts, currentLabelSource: "ai" as const },
      label: { ...crowded.label, current: "other" as const },
      edgeTag: tagged.edgeTag,
    };
    expect(
      toTriageThreadView(withAiLabel, generatedAt).banners.map(
        (banner) => banner.kind,
      ),
    ).toEqual(["ai_label", "reopened"]);
  });
});

describe("§F action row, §C label control and §K footer", () => {
  it("phase 1 disables all four decisions as not available yet", () => {
    const view = toTriageThreadView(thread(), generatedAt);
    const off = { enabled: false, reason: { kind: "not_available_yet" } };
    expect(view.footer).toEqual({
      kind: "action_row",
      buttons: { decline: off, not_interested: off, reply: off, submit: off },
    });
    expect(view.labelControl).toEqual({
      current: "interested",
      kind: "enabled",
      setAt: null,
      setByMemberDisplayName: null,
      source: "ai",
    });
    expect(view.tab).toBe("interested");
  });

  it("TS33 a conflict disables every decision and the label with its actor", () => {
    const view = toTriageThreadView(thread(), generatedAt, {
      conflict: { changedByDisplayName: "Omar" },
    });
    const off = {
      enabled: false,
      reason: { changedByDisplayName: "Omar", kind: "conflict" },
    };
    expect(view.footer).toEqual({
      kind: "action_row",
      buttons: { decline: off, not_interested: off, reply: off, submit: off },
    });
    expect(view.labelControl).toMatchObject({
      kind: "disabled",
      reason: { changedByDisplayName: "Omar", kind: "conflict" },
    });
  });

  it("TS14 label disabled while content is awaited", () => {
    expect(
      toTriageThreadView(
        thread({ latestInboundContentAvailable: false }),
        generatedAt,
      ).labelControl,
    ).toEqual({
      current: "interested",
      kind: "disabled",
      reason: { kind: "awaiting_content" },
    });
  });

  it("TS35 a closed thread replaces the row with its outcome", () => {
    const base = thread(closed);
    expect(
      toTriageThreadView(
        { ...base, closing: { ...base.closing, handledByDisplayName: "Hayk" } },
        generatedAt,
      ).footer,
    ).toEqual({
      handledAt: generatedAt,
      handledByDisplayName: "Hayk",
      kind: "closed",
      outcome: "declined",
      reason: null,
      recordedReasons: null,
    });
  });

  it("TS35 names the close reason and offers every recorded reason", () => {
    const base = thread(closed, {
      availability: { ...phaseTwo },
    });
    const withReasons = (
      closing: Partial<TriageThreadView["closing"]>,
      closeOutcome: "declined" | "not_interested" | "submitted" = "declined",
    ) =>
      toTriageThreadView(
        {
          ...base,
          closing: { ...base.closing, closeOutcome, ...closing },
          facts: { ...base.facts, closeOutcome },
        },
        generatedAt,
      ).footer;

    expect(
      withReasons({
        chips: [
          { code: "too_senior", kind: "standard", label: null },
          {
            code: "c0000000-0000-4000-8000-000000000009",
            kind: "anti_pattern",
            label: "Agency background only",
          },
          { code: "retired_code", kind: "standard", label: null },
        ],
        closeReasonSource: "chip",
        closeReasonSummary: "too_senior",
        text: "  Strong AE, the Role needs an SDR.  ",
      }),
    ).toMatchObject({
      reason: { code: "too_senior", kind: "chip" },
      recordedReasons: {
        chips: [
          { code: "too_senior", kind: "standard" },
          { kind: "anti_pattern", label: "Agency background only" },
        ],
        text: "Strong AE, the Role needs an SDR.",
      },
    });
    expect(
      withReasons({
        chips: [],
        closeReasonSource: "brain_item",
        closeReasonSummary: "Agency background only",
      }),
    ).toMatchObject({
      reason: { kind: "brain_item", text: "Agency background only" },
      recordedReasons: null,
    });
    expect(
      withReasons(
        {
          chips: [],
          closeReasonSource: "text",
          closeReasonSummary: "Happy where I am",
          text: "Happy where I am",
        },
        "not_interested",
      ),
    ).toMatchObject({
      reason: { kind: "text", text: "Happy where I am" },
      recordedReasons: { chips: [], text: "Happy where I am" },
    });
    // A chip code the screen cannot label is not echoed.
    expect(
      withReasons({ closeReasonSource: "chip", closeReasonSummary: "unknown" }),
    ).toMatchObject({ reason: null });
    // Submitted records a note, not reasons.
    expect(
      withReasons(
        { closeReasonSource: null, closeReasonSummary: null, text: "Note" },
        "submitted",
      ),
    ).toMatchObject({ reason: null, recordedReasons: null });
  });

  it("phase 2 offers Submit, Decline and Not interested by the read's facts", () => {
    const view = toTriageThreadView(
      thread(
        {},
        {
          actionRow: { ...thread().actionRow, submissionInFlight: false },
          availability: phaseTwo,
        },
      ),
      generatedAt,
    );
    const on = { enabled: true };
    expect(view.footer).toEqual({
      kind: "action_row",
      buttons: {
        decline: on,
        not_interested: on,
        reply: { enabled: false, reason: { kind: "not_available_yet" } },
        submit: on,
      },
    });

    const inFlight = toTriageThreadView(
      thread(
        {},
        {
          actionRow: { ...thread().actionRow, submissionInFlight: true },
          availability: phaseTwo,
        },
      ),
      generatedAt,
    );
    expect(inFlight.footer).toMatchObject({
      buttons: {
        decline: on,
        submit: { enabled: false, reason: { kind: "submission_in_flight" } },
      },
    });

    // A late reply to an archived Role is closed here but never submitted.
    const inactiveOwner = toTriageThreadView(
      thread(
        {},
        {
          availability: { ...phaseTwo, submission: false },
          ownerActive: false,
        },
      ),
      generatedAt,
    );
    expect(inactiveOwner.footer).toEqual({
      kind: "action_row",
      buttons: {
        decline: on,
        not_interested: on,
        reply: { enabled: false, reason: { kind: "not_available_yet" } },
        submit: { enabled: false, reason: { kind: "owner_inactive" } },
      },
    });
    expect(inactiveOwner.labelControl).toMatchObject({
      kind: "disabled",
      reason: { kind: "owner_inactive" },
    });

    const introduced = toTriageThreadView(
      thread({}, { availability: phaseTwo, introSentAt: generatedAt }),
      generatedAt,
    );
    expect(introduced.footer).toMatchObject({
      buttons: {
        reply: { enabled: false, reason: { kind: "not_available_yet" } },
        submit: { enabled: false, reason: { kind: "intro_already_sent" } },
      },
    });

    const conflicted = toTriageThreadView(
      thread({}, { availability: phaseTwo }),
      generatedAt,
      { conflict: { changedByDisplayName: null } },
    );
    const conflict = {
      enabled: false,
      reason: { changedByDisplayName: null, kind: "conflict" },
    };
    expect(conflicted.footer).toEqual({
      kind: "action_row",
      buttons: {
        decline: conflict,
        not_interested: conflict,
        reply: conflict,
        submit: conflict,
      },
    });
  });

  it("T24 offers Reply by the read's send facts, each block with its reason", () => {
    const reply = (
      actionRow: Partial<TriageThreadActionRow>,
      options: Readonly<{
        replySendEnabled?: boolean;
        suppressed?: boolean;
        availability?: TriageThreadView["availability"];
      }> = {},
    ) => {
      const base = thread();
      const view = toTriageThreadView(
        thread(
          {},
          {
            actionRow: { ...replyReady, ...actionRow },
            availability: options.availability ?? phaseThree,
            candidate: {
              ...(base.candidate ?? {
                currentCompanyName: null,
                currentTitle: null,
                name: "",
                suppressed: false,
              }),
              suppressed: options.suppressed ?? false,
            },
          },
        ),
        generatedAt,
        { replySendEnabled: options.replySendEnabled ?? true },
      );
      return view.footer.kind === "action_row"
        ? view.footer.buttons.reply
        : null;
    };
    const off = (reason: Readonly<Record<string, unknown>>) => ({
      enabled: false,
      reason,
    });

    // A health halt and a paused campaign leave the mailbox usable (T24).
    expect(reply({})).toEqual({ enabled: true });
    expect(reply({}, { availability: phaseTwo })).toEqual(
      off({ kind: "not_available_yet" }),
    );
    // The gate carries the mailbox a send would have left from, so the reason
    // can name the inbox to answer from by hand rather than dead-ending.
    expect(reply({}, { replySendEnabled: false })).toEqual(
      off({
        kind: "reply_send_disabled",
        mailboxAddress: "sarah@warpcareers.example",
      }),
    );
    expect(reply({ replyComposer: null }, { replySendEnabled: false })).toEqual(
      off({ kind: "reply_send_disabled", mailboxAddress: null }),
    );
    expect(reply({ mailboxUsable: false })).toEqual(
      off({ kind: "mailbox_unusable" }),
    );
    expect(reply({ providerConnected: false })).toEqual(
      off({ kind: "provider_disconnected" }),
    );
    expect(reply({}, { suppressed: true })).toEqual(
      off({ companyName: "Synthetic Co", kind: "person_suppressed" }),
    );
    // The claim also refuses a suppressed linked from-address, which leaves the
    // Person unsuppressed; the button reads the fact the command enforces.
    expect(reply({ recipientSuppressed: true }, { suppressed: false })).toEqual(
      off({ companyName: "Synthetic Co", kind: "person_suppressed" }),
    );
    expect(reply({ recipientUnverified: true })).toEqual(
      off({ kind: "recipient_unverified" }),
    );
    expect(
      reply({ replyComposer: { ...replyReady.replyComposer, subject: "" } }),
    ).toEqual({ enabled: true });
    expect(
      reply({ replyComposer: { ...replyReady.replyComposer, subject: null } }),
    ).toEqual(off({ kind: "no_inbound_to_answer" }));
    for (const status of ["queued", "claimed"] as const) {
      expect(reply({ latestReplySend: send({ live: true, status }) })).toEqual(
        off({ kind: "reply_in_flight" }),
      );
    }
    expect(
      reply({
        latestReplySend: send({
          ambiguous: true,
          live: true,
          status: "ambiguous",
        }),
      }),
    ).toEqual(off({ kind: "reply_in_flight" }));
    expect(
      reply({
        latestReplySend: send({
          live: true,
          onThisThread: false,
          status: "queued",
        }),
        replySendBlockedBySiblingThread: true,
      }),
    ).toEqual(off({ kind: "reply_in_flight_elsewhere" }));
    // A send in flight outranks what would refuse the next one.
    expect(
      reply(
        { latestReplySend: send({ live: true, status: "queued" }) },
        { suppressed: true },
      ),
    ).toEqual(off({ kind: "reply_in_flight" }));
    expect(
      reply({ latestReplySend: send({ status: "sent", sentAt: generatedAt }) }),
    ).toEqual({ enabled: true });
  });

  it("TS57, TS29 and TS58 lead the banners and a refused send keeps its text", () => {
    const view = (latestReplySend: ReturnType<typeof send>) =>
      toTriageThreadView(
        thread(
          {},
          {
            actionRow: { ...replyReady, latestReplySend },
            availability: phaseThree,
          },
        ),
        generatedAt,
        { replySendEnabled: true },
      );

    const queued = view(send({ live: true, status: "queued" }));
    expect(queued.banners.map((banner) => banner.kind)).toEqual([
      "reply_sending",
      "ai_label",
    ]);
    expect(queued.keptReply).toBeNull();
    expect(
      view(send({ ambiguous: true, live: true, status: "ambiguous" }))
        .banners[0],
    ).toEqual({ kind: "reply_may_have_sent" });

    const refused = view(
      send({
        bodyText: "Tuesday works.",
        errorCode: "person_suppressed",
        status: "refused",
      }),
    );
    expect(refused.banners[0]).toEqual({
      candidateName: "Synthetic Candidate",
      companyName: "Synthetic Co",
      kind: "reply_not_sent",
      reason: "person_suppressed",
      sendId,
      textKept: true,
    });
    expect(refused.keptReply).toEqual({ sendId, text: "Tuesday works." });

    for (const [errorCode, reason] of [
      ["send_expired", "expired"],
      ["provider_lost_no_evidence", "lost"],
      ["provider_request_invalid", "provider_refused"],
      ["mailbox_daily_limit", "mailbox_daily_limit"],
      ["mailbox_unusable", "mailbox_unusable"],
      ["recipient_unverified", "recipient_unverified"],
      ["thread_closed", "thread_closed"],
      [null, "could_not_send"],
    ] as const) {
      expect(
        view(send({ bodyText: "Hi", errorCode, status: "failed" })).banners[0],
      ).toMatchObject({ kind: "reply_not_sent", reason });
    }

    const sent = view(send({ sentAt: generatedAt, status: "sent" }));
    expect(sent.banners.map((banner) => banner.kind)).toEqual(["ai_label"]);
    expect(sent.keptReply).toBeNull();

    // A closed thread draws no composer, so the banner keeps no text (F6).
    const onClosed = toTriageThreadView(
      thread(closed, {
        actionRow: {
          ...replyReady,
          latestReplySend: send({
            bodyText: "Tuesday works.",
            errorCode: "thread_closed",
            status: "refused",
          }),
        },
        availability: phaseThree,
      }),
      generatedAt,
      { replySendEnabled: true },
    );
    expect(onClosed.banners[0]).toEqual({
      candidateName: "Synthetic Candidate",
      companyName: "Synthetic Co",
      kind: "reply_not_sent",
      reason: "thread_closed",
      sendId,
      textKept: false,
    });

    // A sibling thread's send is that thread's to show.
    const elsewhere = view(
      send({ bodyText: "Hi", onThisThread: false, status: "failed" }),
    );
    expect(elsewhere.banners.map((banner) => banner.kind)).toEqual([
      "ai_label",
    ]);
    expect(elsewhere.keptReply).toBeNull();
  });

  it("an inactive owner still replies and resends, but sends no intro", () => {
    const inactive = (latestReplySend: ReturnType<typeof send> | null) =>
      thread(
        {},
        {
          actionRow: { ...replyReady, latestReplySend },
          availability: { ...phaseThree, submission: false },
          ownerActive: false,
        },
      );
    const view = toTriageThreadView(inactive(null), generatedAt, {
      replySendEnabled: true,
    });
    expect(view.footer).toMatchObject({
      buttons: {
        reply: { enabled: true },
        submit: { enabled: false, reason: { kind: "owner_inactive" } },
      },
    });
    expect(introSendButton(inactive(null), true)).toEqual({
      enabled: false,
      reason: { kind: "owner_inactive" },
    });
    expect(
      toTriageThreadView(
        inactive(
          send({
            bodyText: "Tuesday works.",
            errorCode: "mailbox_unusable",
            status: "refused",
          }),
        ),
        generatedAt,
        { replySendEnabled: true },
      ).keptReply,
    ).toEqual({ sendId, text: "Tuesday works." });
  });

  it("an unknown outcome draws its own banner and offers no one-press resend", () => {
    const view = toTriageThreadView(
      thread(
        {},
        {
          actionRow: {
            ...replyReady,
            latestReplySend: send({
              bodyText: "Tuesday works.",
              errorCode: "provider_outcome_unknown",
              status: "failed",
            }),
          },
          availability: phaseThree,
        },
      ),
      generatedAt,
      { replySendEnabled: true },
    );

    // Never TS58: "your reply was not sent" is a claim nobody can make here.
    expect(view.banners[0]).toEqual({
      candidateName: "Synthetic Candidate",
      kind: "reply_outcome_unknown",
    });
    // The candidate may already hold the first copy, so the kept text and its
    // Edit and resend are withheld; Reply itself is on again.
    expect(view.keptReply).toBeNull();
    expect(
      view.footer.kind === "action_row" ? view.footer.buttons.reply : null,
    ).toEqual({ enabled: true });
  });

  it("first names come from the full name's first word", () => {
    expect(triageCandidateFirstName(" Dana  Fox ")).toBe("Dana");
    expect(triageCandidateFirstName("Cher")).toBe("Cher");
    expect(triageCandidateFirstName("  ")).toBeNull();
    expect(triageCandidateFirstName(null)).toBeNull();
  });

  it("TS59 an unmatched thread has no label control and linking is not available yet", () => {
    const view = toTriageThreadView(
      thread({
        status: "unmatched",
        currentLabel: null,
        currentLabelSource: null,
        classificationState: "not_requested",
        triageState: "unread",
      }),
      generatedAt,
    );
    expect(view.labelControl).toEqual({ kind: "absent" });
    expect(view.footer).toEqual({
      kind: "unmatched",
      linking: { enabled: false, reason: { kind: "not_available_yet" } },
    });
    expect(view.statePill).toEqual({ kind: "unmatched", tone: "warning" });
    expect(view.tab).toBe("unmatched");
  });

  it("TS45 offers linking and dismissal once the read says they are available, off on a conflict", () => {
    const unmatched = thread(
      {
        status: "unmatched",
        currentLabel: null,
        currentLabelSource: null,
        classificationState: "not_requested",
      },
      { availability: phaseTwo },
    );
    expect(toTriageThreadView(unmatched, generatedAt).footer).toEqual({
      kind: "unmatched",
      linking: { enabled: true },
    });
    expect(
      toTriageThreadView(unmatched, generatedAt, {
        conflict: { changedByDisplayName: "Avery Stone" },
      }).footer,
    ).toEqual({
      kind: "unmatched",
      linking: {
        enabled: false,
        reason: { changedByDisplayName: "Avery Stone", kind: "conflict" },
      },
    });
  });
});

describe("list, counts, badge and scope", () => {
  it("T18 defaults to My roles and to All roles for a Member with none", () => {
    expect(resolveTriageInboxScope(null, true)).toBe("my_roles");
    expect(resolveTriageInboxScope(null, false)).toBe("all_roles");
    expect(resolveTriageInboxScope("all_roles", true)).toBe("all_roles");
    expect(resolveTriageInboxScope("my_roles", false)).toBe("my_roles");
  });

  it("groups consecutive rows by Company and Role and shapes each second line", () => {
    const otherRole = "c0000000-0000-4000-8000-000000000009";
    const groups = groupTriageInboxRows(
      [
        row(),
        row({
          latestMessageDirection: "outbound",
          snippet: "Following up",
          unread: false,
        }),
        row(
          { roleId: otherRole, roleTitle: "AE" },
          { latestInboundContentAvailable: false },
        ),
        row(
          { companyId: null, companyName: null, roleId: null, roleTitle: null },
          { status: "unmatched", currentLabel: null, currentLabelSource: null },
        ),
      ],
      { showClosed: false },
    );
    expect(groups.map((group) => [group.roleTitle, group.rows.length])).toEqual(
      [
        ["Sr SDR", 2],
        ["AE", 1],
        [null, 1],
      ],
    );
    expect(groups[0]!.rows.map((item) => item.secondLine)).toEqual([
      { kind: "snippet", outbound: false, snippet: "Happy to talk" },
      { kind: "snippet", outbound: true, snippet: "Following up" },
    ]);
    expect(groups[1]!.rows[0]!.secondLine).toEqual({
      kind: "content_not_available",
    });
    expect(groups[2]!.rows[0]).toMatchObject({
      pill: { kind: "unmatched" },
      receivingMailboxAddress: "sender@example.test",
      secondLine: { kind: "subject", subject: "Re: Synthetic subject" },
      unmatched: true,
    });
  });

  it("TS49 and TS3 empty states", () => {
    const page = {
      actorHasAssignedRoles: true,
      generatedAt,
      nextCursor: null,
      outcome: "loaded" as const,
      rows: [],
    };
    const query = {
      cursor: null,
      includeClosed: false,
      scope: "my_roles" as const,
      tab: "other" as const,
    };
    expect(
      toTriageInboxView(page, { ...query, search: null }).emptyState,
    ).toEqual({
      kind: "tab_empty",
      tab: "other",
    });
    expect(
      toTriageInboxView(page, { ...query, search: " zhang " }).emptyState,
    ).toEqual({
      kind: "no_search_results",
      search: "zhang",
      tab: "other",
    });
    const cursor = {
      companyId: null,
      conversationId: "c0000000-0000-4000-8000-000000000003",
      groupLastActivityAt: generatedAt,
      lastInboundAt: generatedAt,
      roleId: null,
      unread: false,
    };
    expect(
      toTriageInboxView(page, { ...query, cursor, search: null }).emptyState,
    ).toEqual({
      kind: "none",
    });
    expect(
      toTriageInboxView(page, { ...query, cursor, search: "zhang" }).emptyState,
    ).toEqual({
      kind: "none",
    });
  });

  const readyCounts = (
    counts: TriageCountsView["counts"],
    scope: TriageCountsView["scope"] = "all_roles",
    linkedinReviewCount = 0,
  ): TriageRegionData<TriageCountsView> => ({
    status: "ready",
    view: {
      actorHasAssignedRoles: true,
      counts,
      generatedAt,
      linkedinReviewCount,
      scope,
    },
  });
  const zero = { interested: 0, not_interested: 0, other: 0, unmatched: 0 };
  const unfiltered = {
    companyId: null,
    includeClosed: false,
    roleId: null,
    search: null,
  };

  it("TS55 unavailable and TS51 loading counts are never a zero; zero draws no number", () => {
    const names = { count: null, linkedinReviewCount: null };
    expect(
      toTriageTabs({ correlationId: "id", status: "unavailable" }),
    ).toEqual([
      { ...names, tab: "interested" },
      { ...names, tab: "not_interested" },
      { ...names, tab: "other" },
      { ...names, tab: "unmatched" },
    ]);
    expect(toTriageTabs(null).every((tab) => tab.count === null)).toBe(true);
    expect(
      toTriageTabs(
        readyCounts({
          interested: 2,
          not_interested: 0,
          other: 5,
          unmatched: 0,
        }),
      ).map((tab) => tab.count),
    ).toEqual([2, null, 5, null]);
  });

  it("draws pending LinkedIn reviews beside Unmatched and never inside its count", () => {
    const tabs = toTriageTabs(
      readyCounts(
        { interested: 2, not_interested: 0, other: 0, unmatched: 3 },
        "all_roles",
        2,
      ),
    );
    expect(tabs).toEqual([
      { count: 2, linkedinReviewCount: null, tab: "interested" },
      { count: null, linkedinReviewCount: null, tab: "not_interested" },
      { count: null, linkedinReviewCount: null, tab: "other" },
      { count: 3, linkedinReviewCount: 2, tab: "unmatched" },
    ]);
    expect(
      isTriageInboxEmpty(readyCounts(zero, "all_roles", 1), unfiltered),
    ).toBe(false);
  });

  it("keeps email-only tab counts exactly as before when no review is pending", () => {
    expect(
      toTriageTabs(
        readyCounts({
          interested: 1,
          not_interested: 4,
          other: 0,
          unmatched: 2,
        }),
      ),
    ).toEqual([
      { count: 1, linkedinReviewCount: null, tab: "interested" },
      { count: 4, linkedinReviewCount: null, tab: "not_interested" },
      { count: null, linkedinReviewCount: null, tab: "other" },
      { count: 2, linkedinReviewCount: null, tab: "unmatched" },
    ]);
  });

  it("TS50 only when every count is known to be zero with nothing narrowing it", () => {
    expect(isTriageInboxEmpty(readyCounts(zero), unfiltered)).toBe(true);
    expect(
      isTriageInboxEmpty(readyCounts({ ...zero, unmatched: 1 }), unfiltered),
    ).toBe(false);
    expect(
      isTriageInboxEmpty(
        { correlationId: "id", status: "unavailable" },
        unfiltered,
      ),
    ).toBe(false);
    expect(isTriageInboxEmpty(null, unfiltered)).toBe(false);
  });

  it.each([
    ["a search (TS3)", { search: "zhang" }, "all_roles"],
    [
      "a Company filter (TS49)",
      { companyId: "c0000000-0000-4000-8000-000000000002" },
      "all_roles",
    ],
    [
      "a Role filter (TS49)",
      { roleId: "c0000000-0000-4000-8000-000000000006" },
      "all_roles",
    ],
    ["Show closed on (TS49)", { includeClosed: true }, "all_roles"],
    ["My roles (TS49)", {}, "my_roles"],
  ] as const)(
    "zero counts under %s are not TS50",
    (_name, narrowing, scope) => {
      expect(
        isTriageInboxEmpty(readyCounts(zero, scope), {
          ...unfiltered,
          ...narrowing,
        }),
      ).toBe(false);
    },
  );

  it("the badge is absent at zero and whenever it is not ready", () => {
    expect(
      toTriageBadgeCount({ status: "ready", view: { count: 3, generatedAt } }),
    ).toBe(3);
    expect(
      toTriageBadgeCount({ status: "ready", view: { count: 0, generatedAt } }),
    ).toBeNull();
    expect(
      toTriageBadgeCount({ correlationId: "id", status: "unavailable" }),
    ).toBeNull();
    expect(toTriageBadgeCount(null)).toBeNull();
  });
});

describe("the LinkedIn channel (PRO-618)", () => {
  function linkedIn(
    overrides: Partial<TriageEmailThreadView> = {},
    ownerActive = true,
  ): TriageThreadView {
    return {
      ...thread(
        {},
        {
          ...overrides,
          availability: {
            closingDetails: true,
            replySend: false,
            submission: true,
            unmatchedLinking: false,
          },
        },
      ),
      actionRow: null,
      channel: "linkedin",
      ownerActive,
      receivingMailboxAddress: null,
      subject: null,
      submissionInFlight: false,
    };
  }

  const panel = (
    block: LinkedInReplyBlockReason | null,
  ): LinkedInReplyPanel => ({
    block,
    latestMessageId: null,
    lockVersion: 1,
    originalSenderDisplayName: "Hana Manager",
    sends: [],
    status: "ready",
  });

  it("keeps Reply off with state_unavailable when the reply state was not read", () => {
    for (const replySendEnabled of [true, false]) {
      for (const options of [
        {},
        { linkedInReply: null },
        { linkedInReply: { status: "unavailable" } as const },
      ]) {
        const view = toTriageThreadView(linkedIn(), generatedAt, {
          ...options,
          replySendEnabled,
        });
        expect(view.footer).toMatchObject({
          buttons: {
            reply: {
              enabled: false,
              reason: {
                kind: "linkedin_reply_blocked",
                reason: "state_unavailable",
              },
            },
            submit: { enabled: true },
          },
          kind: "action_row",
        });
        expect(view.keptReply).toBeNull();
        expect(
          view.banners.some((banner) => banner.kind.startsWith("reply_")),
        ).toBe(false);
      }
    }
  });

  it("offers Submit on a LinkedIn thread and holds it while a submission is with the client", () => {
    const open = toTriageThreadView(linkedIn(), generatedAt, {
      replySendEnabled: false,
    });
    expect(open.footer).toMatchObject({
      buttons: { submit: { enabled: true } },
    });
    const inFlight = linkedIn();
    if (inFlight.channel !== "linkedin") throw new Error("Expected LinkedIn");
    const held = toTriageThreadView(
      { ...inFlight, submissionInFlight: true },
      generatedAt,
      { replySendEnabled: false },
    );
    expect(held.footer).toMatchObject({
      buttons: {
        submit: { enabled: false, reason: { kind: "submission_in_flight" } },
      },
    });
  });

  it("offers Reply from the LinkedIn reply state alone, never the email gate", () => {
    for (const replySendEnabled of [true, false]) {
      const view = toTriageThreadView(linkedIn(), generatedAt, {
        linkedInReply: panel(null),
        replySendEnabled,
      });
      expect(view.footer).toMatchObject({
        buttons: { reply: { enabled: true } },
      });
      expect(view.linkedInReply).toEqual(panel(null));
    }
  });

  it.each([
    "reply_disabled",
    "authority_unavailable",
    "original_sender_unavailable",
    "sender_incident_open",
    "person_suppressed",
    "inbound_unreviewed",
    "thread_contested",
    "send_in_flight",
    "send_outcome_unknown",
  ] as const)("turns Reply off with the %s line", (block) => {
    const view = toTriageThreadView(linkedIn(), generatedAt, {
      linkedInReply: panel(block),
    });
    expect(view.footer).toMatchObject({
      buttons: {
        reply: {
          enabled: false,
          reason: {
            kind: "linkedin_reply_blocked",
            reason: block,
            senderName: "Hana Manager",
          },
        },
      },
    });
  });

  it("lets an inactive owner's thread reply by the LinkedIn reply state", () => {
    const view = toTriageThreadView(linkedIn({}, false), generatedAt, {
      linkedInReply: panel(null),
    });
    expect(view.footer).toMatchObject({
      buttons: { reply: { enabled: true } },
    });
    expect(
      toTriageThreadView(linkedIn({}, false), generatedAt, {
        linkedInReply: panel("send_in_flight"),
      }).footer,
    ).toMatchObject({
      buttons: {
        reply: {
          enabled: false,
          reason: { kind: "linkedin_reply_blocked", reason: "send_in_flight" },
        },
      },
    });
  });

  it("keeps only Submit and the label off for an inactive owner", () => {
    const view = toTriageThreadView(linkedIn({}, false), generatedAt, {
      linkedInReply: panel(null),
    });
    const on = { enabled: true };
    expect(view.footer).toEqual({
      buttons: {
        decline: on,
        not_interested: on,
        reply: on,
        submit: { enabled: false, reason: { kind: "owner_inactive" } },
      },
      kind: "action_row",
    });
    expect(view.labelControl).toMatchObject({
      kind: "disabled",
      reason: { kind: "owner_inactive" },
    });
  });

  it("never carries a LinkedIn reply state on an email thread (Email Triage unchanged)", () => {
    const email = thread({}, { availability: phaseTwo });
    const plain = toTriageThreadView(email, generatedAt, {
      replySendEnabled: true,
    });
    const withPanel = toTriageThreadView(email, generatedAt, {
      linkedInReply: panel("authority_unavailable"),
      replySendEnabled: true,
    });
    expect(withPanel).toEqual(plain);
    expect(withPanel.linkedInReply).toBeNull();
  });

  it("keeps Decline and Not interested as they are on email", () => {
    const linked = toTriageThreadView(linkedIn(), generatedAt);
    const email = toTriageThreadView(
      thread({}, { availability: phaseTwo }),
      generatedAt,
    );
    if (
      linked.footer.kind !== "action_row" ||
      email.footer.kind !== "action_row"
    )
      throw new Error("expected action rows");
    expect(linked.footer.buttons.decline).toEqual(email.footer.buttons.decline);
    expect(linked.footer.buttons.not_interested).toEqual(
      email.footer.buttons.not_interested,
    );
  });

  it("carries the row's channel and leaves an email row's view unchanged", () => {
    const email = row();
    expect(toTriageInboxRowView(email, { showClosed: false })).toMatchObject({
      channel: "email",
      receivingMailboxAddress: email.receivingMailboxAddress,
      senderAddress: email.senderAddress,
    });
    expect(
      toTriageInboxRowView(
        {
          ...email,
          channel: "linkedin",
          receivingMailboxAddress: null,
          senderAddress: null,
          subject: null,
        },
        { showClosed: false },
      ),
    ).toMatchObject({
      channel: "linkedin",
      receivingMailboxAddress: null,
      senderAddress: null,
    });
  });
});
