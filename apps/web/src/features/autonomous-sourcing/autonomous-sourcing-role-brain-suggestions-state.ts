import type {
  AutonomousSourcingReviewDecision,
  AutonomousSourcingReviewReasonCode,
  AutonomousSourcingRoleBrainSuggestionKind,
  AutonomousSourcingRoleBrainSuggestionRejectPick,
  AutonomousSourcingRoleBrainSuggestionStatus,
  AutonomousSourcingVerdict,
} from "@provena/domain";

/**
 * One decision a suggestion cites, as the screen draws it: what was decided and why.
 * There is no candidate name, profile or link, so the screen stays about patterns.
 */
export type AutonomousSourcingRoleBrainSuggestionDecisionView = Readonly<{
  decisionId: string;
  decision: AutonomousSourcingReviewDecision;
  quickPicks: readonly AutonomousSourcingReviewReasonCode[];
  /** The Member's own words; it can name people. */
  note: string | null;
  /** When it was decided, as an ISO time, so the view stays serialisable. */
  decidedAt: string;
  judgeVerdict: AutonomousSourcingVerdict | null;
  /** True when the judge turned the person away and the review showed them as a sample. */
  rejectSample: boolean;
  /** True when a later decision changed the Member's mind about the same person. */
  superseded: boolean;
}>;

export type AutonomousSourcingRoleBrainSuggestionView = Readonly<{
  suggestionId: string;
  kind: AutonomousSourcingRoleBrainSuggestionKind;
  status: AutonomousSourcingRoleBrainSuggestionStatus;
  /** The lock version as digits, which a Dismiss or Mark done sends back. */
  lockVersion: string;
  /** The approved Role Brain changed after this was raised. */
  outOfDate: boolean;
  /** The Role Brain version the evidence was judged under. */
  roleBrainVersionNumber: number;
  /** The must-have the Members argue with; null for the other kind. */
  mustHave: Readonly<{ stableKey: string; text: string }> | null;
  /** The reject quick pick the Members gave; null for the other kind. */
  quickPick: AutonomousSourcingRoleBrainSuggestionRejectPick | null;
  evidenceCount: number;
  /** Of the cited decisions, the ones no later decision replaced. */
  currentEvidenceCount: number;
  /** When it was raised, as an ISO time. */
  raisedAt: string;
  /** When it was closed, as an ISO time; null while it is open. */
  resolvedAt: string | null;
  /** The Member who dismissed it or marked it done; null otherwise. */
  resolvedByName: string | null;
  /** The newest cited decisions, at most 20. */
  decisions: readonly AutonomousSourcingRoleBrainSuggestionDecisionView[];
}>;

/** What the Suggestions section shows. Serialisable, for client components. */
export type AutonomousSourcingRoleBrainSuggestionsScreenView = Readonly<{
  roleId: string;
  /** A Role Brain edit waits for approval, so no cycle starts until it is approved. */
  editPending: boolean;
  /** The decisions that must agree before the engine raises a suggestion. */
  threshold: number;
  open: readonly AutonomousSourcingRoleBrainSuggestionView[];
  /** The ten newest suggestions that are no longer open. */
  earlier: readonly AutonomousSourcingRoleBrainSuggestionView[];
}>;

/**
 * Unavailable is never drawn as an empty list: an honest empty list is a ready view
 * with no suggestions.
 */
export type AutonomousSourcingRoleBrainSuggestionsState =
  | Readonly<{
      status: "ready";
      view: AutonomousSourcingRoleBrainSuggestionsScreenView;
    }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;
