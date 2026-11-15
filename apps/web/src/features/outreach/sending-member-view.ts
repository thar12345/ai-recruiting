import type {
  SendingMemberFacetRow,
  SendingMemberHold,
  SendingMemberTriageOutcome,
} from "@provena/application";
import { triageDeclineChips, type TriageDeclineChip } from "@provena/domain";

type ResumeDisabledReason =
  | "mailbox_not_releasable"
  | "campaign_paused"
  | "other_hold"
  | "sending_unavailable";

type SendingActions = Readonly<{
  stop: boolean;
  resume: Readonly<{
    disabledReason: ResumeDisabledReason | null;
  }> | null;
  /** The reviewed provider capability is still unavailable. */
  reassignUnavailable: boolean;
}>;

type SendingFacts = Readonly<{
  enrollmentId: string;
  mailbox: string | null;
  senderName: string | null;
  stepPosition: number | null;
  stepCount: number | null;
  holdCodes: readonly string[];
  unknownCodes: readonly string[];
  evidence: "pending_attribution" | "identity_conflict" | null;
  actions: SendingActions;
}>;

/**
 * The Triage outcome a replied row describes (T29). Only a submission and a
 * decline or confirmed Not interested decision read as a line; a dismissal
 * belongs to an unmatched thread no row carries.
 */
export type SendingMemberTriageLine =
  | Readonly<{ kind: "not_interested"; handledAt: string }>
  | Readonly<{ kind: "submitted"; handledAt: string }>
  | Readonly<{
      kind: "declined";
      handledAt: string;
      reason:
        | Readonly<{ kind: "chip"; code: TriageDeclineChip }>
        | Readonly<{ kind: "text"; text: string }>
        | null;
    }>;

export type SendingMemberView =
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{
      kind: "queued";
      reason: "allowance" | "campaign_paused" | "no_mailbox" | "no_first_name";
    }>
  | (SendingFacts &
      Readonly<{
        kind: "starting";
        detail: "provider_checking" | "operator" | null;
      }>)
  | (SendingFacts & Readonly<{ kind: "in_sequence"; campaignPaused: boolean }>)
  | (SendingFacts &
      Readonly<{
        kind: "waiting";
        reason:
          | "mailbox_unusable"
          | "mailbox_health"
          | "replied_on_other_role"
          | "reply_ownership_pending"
          | "reply_ownership_reviewed"
          | "other";
        otherRoleTitle: string | null;
      }>)
  | (SendingFacts & Readonly<{ kind: "stopping" }>)
  | (SendingFacts & Readonly<{ kind: "resuming" }>)
  | (SendingFacts &
      Readonly<{
        kind: "replied";
        receivedAt: string | null;
        triage:
          | "pending"
          | "processing"
          | "needs_review"
          | "accepted"
          | "unavailable";
        outcome: SendingMemberTriageLine | null;
      }>)
  | (SendingFacts & Readonly<{ kind: "completed" }>)
  | (SendingFacts &
      Readonly<{
        kind: "stopped";
        actorName: string | null;
        settledAt: string | null;
        cause: string | null;
      }>)
  | (SendingFacts & Readonly<{ kind: "unknown"; rawCode: string }>);

function isDeclineChip(code: string): code is TriageDeclineChip {
  return triageDeclineChips.some((chip) => chip === code);
}

/** The catalogue line ends the sentence, so the reason's own full stop goes. */
function withoutClosingStop(text: string): string {
  let end = text.length;
  while (end > 0 && (text[end - 1] === "." || text[end - 1]?.trim() === ""))
    end -= 1;
  return text.slice(0, end);
}

function declineReason(
  outcome: SendingMemberTriageOutcome,
): Extract<SendingMemberTriageLine, { kind: "declined" }>["reason"] {
  const summary = outcome.reasonSummary;
  const source = outcome.reasonSource;
  if (summary === null || source?.kind !== "known") return null;
  // A chip is stored as its code; a code this build cannot name is left out
  // rather than shown raw, and the decline still reads.
  if (source.value === "chip")
    return isDeclineChip(summary) ? { kind: "chip", code: summary } : null;
  const text = withoutClosingStop(summary);
  return text === "" ? null : { kind: "text", text };
}

function triageLine(
  outcome: SendingMemberTriageOutcome | null,
): SendingMemberTriageLine | null {
  if (outcome === null || outcome.outcome.kind !== "known") return null;
  if (outcome.outcome.value === "not_interested")
    return { kind: "not_interested", handledAt: outcome.handledAt };
  if (outcome.outcome.value === "submitted")
    return { kind: "submitted", handledAt: outcome.handledAt };
  if (outcome.outcome.value !== "declined") return null;
  return {
    kind: "declined",
    handledAt: outcome.handledAt,
    reason: declineReason(outcome),
  };
}

function holdCode(hold: SendingMemberHold): string {
  return hold.cause.kind === "known" ? hold.cause.value : hold.cause.raw;
}

function facts(
  row: SendingMemberFacetRow,
  actions: SendingActions,
): SendingFacts | null {
  const enrollment = row.enrollment;
  if (enrollment === null) return null;
  const senderName = [enrollment.senderFirstName, enrollment.senderLastName]
    .filter((part): part is string => part !== null)
    .join(" ");
  const unknownCodes = [
    enrollment.state.kind === "unknown" ? enrollment.state.raw : null,
    ...enrollment.activeHolds.map((hold) =>
      hold.cause.kind === "unknown" ? hold.cause.raw : null,
    ),
    enrollment.latestControl?.kind.kind === "unknown"
      ? enrollment.latestControl.kind.raw
      : null,
    enrollment.latestControl?.cause.kind === "unknown"
      ? enrollment.latestControl.cause.raw
      : null,
    enrollment.latestControl?.state.kind === "unknown"
      ? enrollment.latestControl.state.raw
      : null,
    enrollment.reply?.matchStatus.kind === "unknown"
      ? enrollment.reply.matchStatus.raw
      : null,
    enrollment.reply?.triageStatus.kind === "unknown"
      ? enrollment.reply.triageStatus.raw
      : null,
    enrollment.reply?.handoffState?.kind === "unknown"
      ? enrollment.reply.handoffState.raw
      : null,
  ].filter((code): code is string => code !== null);
  return Object.freeze({
    enrollmentId: enrollment.enrollmentId,
    mailbox: enrollment.mailboxEmail,
    senderName: senderName.length > 0 ? senderName : null,
    stepPosition: enrollment.stepPosition,
    stepCount: enrollment.stepCount,
    holdCodes: Object.freeze(enrollment.activeHolds.map(holdCode)),
    unknownCodes: Object.freeze(unknownCodes),
    evidence: enrollment.identityConflict
      ? "identity_conflict"
      : enrollment.pendingAttribution
        ? "pending_attribution"
        : null,
    actions,
  });
}

const noActions: SendingActions = Object.freeze({
  stop: false,
  resume: null,
  reassignUnavailable: false,
});

function hasOpenControl(row: SendingMemberFacetRow): boolean {
  const state = row.enrollment?.latestControl?.state;
  return (
    state?.kind === "known" &&
    ["pending", "running", "ambiguous"].includes(state.value)
  );
}

function hasUnsupportedControl(row: SendingMemberFacetRow): boolean {
  const control = row.enrollment?.latestControl;
  return (
    control !== null &&
    control !== undefined &&
    (control.kind.kind !== "known" ||
      control.cause.kind !== "known" ||
      control.state.kind !== "known")
  );
}

/**
 * Project the reviewed M13 DTO without deriving provider facts or dates. The
 * database-selected current/successor enrollment is already authoritative;
 * Publish only decides which signed Sending state its exact evidence can show.
 */
export function projectSendingMember(
  row: SendingMemberFacetRow,
): SendingMemberView {
  if (row.enrollment === null) {
    if (row.baseStatus !== "email_eligible") return { kind: "unavailable" };
    return {
      kind: "queued",
      reason:
        row.candidateFirstName === null
          ? "no_first_name"
          : row.campaignPaused
            ? "campaign_paused"
            : !row.anyMailboxReleasable
              ? "no_mailbox"
              : "allowance",
    };
  }

  // M13 intentionally preserves future transition values. Publish cannot
  // interpret a provider-level halt or any other future control as a Member
  // action, and must not leak its raw persistence code into product copy.
  if (hasUnsupportedControl(row)) return { kind: "unavailable" };

  const enrollment = row.enrollment;
  if (enrollment.state.kind === "unknown") {
    return {
      ...facts(row, noActions)!,
      kind: "unknown",
      rawCode: enrollment.state.raw,
    };
  }
  const state = enrollment.state.value;
  const control = enrollment.latestControl;
  if (
    hasOpenControl(row) &&
    control?.kind.kind === "known" &&
    control.kind.value === "stop"
  )
    return { ...facts(row, noActions)!, kind: "stopping" };

  // A reply can arrive after the final send or a manual stop. The reducer
  // preserves that historical execution disposition; the member outcome must
  // still show the independently persisted, matched reply.
  const replyMatch = enrollment.reply?.matchStatus;
  const hasCompletedMemberReply =
    row.baseStatus === "completed" &&
    replyMatch?.kind === "known" &&
    ["matched", "manually_matched"].includes(replyMatch.value);
  if (state === "replied" || hasCompletedMemberReply) {
    const handoff = enrollment.reply?.handoffState;
    const classification = enrollment.reply?.classificationState;
    const classificationState =
      classification?.kind === "known" ? classification.value : null;
    return {
      ...facts(row, noActions)!,
      kind: "replied",
      receivedAt: enrollment.reply?.receivedAt ?? null,
      triage:
        handoff?.kind === "known" && handoff.value === "pending"
          ? "pending"
          : handoff?.kind === "known" && handoff.value === "accepted"
            ? classificationState === "labelled"
              ? "accepted"
              : classificationState === "requested" ||
                  classificationState === "awaiting_content"
                ? "processing"
                : classificationState === "failed" ||
                    classificationState === "not_enabled" ||
                    classificationState === "not_requested"
                  ? "needs_review"
                  : "unavailable"
            : "unavailable",
      outcome:
        enrollment.triageOutcome?.outcome.kind === "known" &&
        enrollment.triageOutcome.outcome.value === "not_interested" &&
        !(
          enrollment.reply?.triageStatus.kind === "known" &&
          enrollment.reply.triageStatus.value === "handled"
        )
          ? null
          : triageLine(enrollment.triageOutcome),
    };
  }
  if (state === "completed_no_response")
    return { ...facts(row, noActions)!, kind: "completed" };
  if (state === "suppressed" || state === "stopped") {
    return {
      ...facts(row, noActions)!,
      kind: "stopped",
      actorName: control?.actorDisplayName ?? null,
      settledAt: control?.settledAt ?? null,
      cause:
        control?.cause.kind === "known"
          ? control.cause.value
          : (control?.cause.raw ?? null),
    };
  }
  if (state === "bounced" || state === "failed") {
    return {
      ...facts(row, noActions)!,
      kind: "unknown",
      rawCode: state,
    };
  }

  if (enrollment.campaignPaused || row.campaignPaused) {
    return {
      ...facts(row, noActions)!,
      kind: "in_sequence",
      campaignPaused: true,
    };
  }
  if (
    hasOpenControl(row) &&
    control?.kind.kind === "known" &&
    control.kind.value === "resume"
  )
    return { ...facts(row, noActions)!, kind: "resuming" };
  if (state === "pending") {
    return {
      ...facts(row, noActions)!,
      kind: "starting",
      detail: enrollment.identityConflict
        ? "operator"
        : enrollment.pendingAttribution || hasOpenControl(row)
          ? "provider_checking"
          : null,
    };
  }
  if (state === "stopping")
    return { ...facts(row, noActions)!, kind: "stopping" };
  if (state === "active") {
    return {
      ...facts(row, {
        stop: !hasOpenControl(row),
        resume: null,
        reassignUnavailable: false,
      })!,
      kind: "in_sequence",
      campaignPaused: false,
    };
  }

  const holds = enrollment.activeHolds;
  const codes = holds.map(holdCode);
  const singleKnown =
    holds.length === 1 && holds[0]?.cause.kind === "known"
      ? holds[0].cause.value
      : null;
  const ownershipHold = holds.find(
    (hold) =>
      hold.cause.kind === "known" &&
      hold.cause.value === "reply_ownership_ambiguous",
  );
  const ownershipReviewPending =
    ownershipHold !== undefined && ownershipHold.reviewPending !== false;
  const reason =
    ownershipHold !== undefined
      ? ownershipReviewPending
        ? "reply_ownership_pending"
        : "reply_ownership_reviewed"
      : codes.includes("mailbox_health")
        ? "mailbox_health"
        : codes.includes("mailbox_unusable")
          ? "mailbox_unusable"
          : codes.includes("replied_on_other_role")
            ? "replied_on_other_role"
            : "other";
  const reviewedReplyHoldPair =
    holds.length === 2 &&
    ownershipHold !== undefined &&
    !ownershipReviewPending &&
    codes.includes("replied_on_other_role");
  const canResumeCause =
    reviewedReplyHoldPair ||
    singleKnown === "mailbox_unusable" ||
    singleKnown === "replied_on_other_role" ||
    (singleKnown === "reply_ownership_ambiguous" && !ownershipReviewPending);
  const resume =
    reason === "mailbox_unusable" ||
    reason === "replied_on_other_role" ||
    reason === "reply_ownership_reviewed"
      ? {
          disabledReason: !canResumeCause
            ? ("other_hold" as const)
            : !enrollment.mailboxReleasable
              ? ("mailbox_not_releasable" as const)
              : null,
        }
      : null;
  const exactReassignFacts =
    reason === "mailbox_unusable" &&
    singleKnown === "mailbox_unusable" &&
    enrollment.mailboxEmail !== null &&
    enrollment.senderFirstName !== null &&
    enrollment.senderLastName !== null &&
    enrollment.stepPosition !== null &&
    enrollment.stepCount !== null;
  return {
    ...facts(row, {
      stop: !hasOpenControl(row),
      resume: hasOpenControl(row) ? null : resume,
      reassignUnavailable: !hasOpenControl(row) && exactReassignFacts,
    })!,
    kind: "waiting",
    reason,
    otherRoleTitle: enrollment.repliedOnOtherRoleTitle,
  };
}
