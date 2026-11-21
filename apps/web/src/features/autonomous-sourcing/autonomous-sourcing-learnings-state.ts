import type {
  AutonomousSourcingLearningOriginKind,
  AutonomousSourcingLearningSource,
  AutonomousSourcingReviewDecision,
  AutonomousSourcingReviewReasonCode,
  AutonomousSourcingVerdict,
} from "@provena/domain";

/**
 * One decision a learning cites, as the screen draws it: what was decided and why.
 * There is no candidate name, profile or link, so the screen stays about patterns.
 */
export type AutonomousSourcingLearningDecisionView = Readonly<{
  decisionId: string;
  decision: AutonomousSourcingReviewDecision;
  quickPicks: readonly AutonomousSourcingReviewReasonCode[];
  /** The Member's own words; it can name people. */
  note: string | null;
  /** When it was decided, as an ISO time, so the view stays serialisable. */
  decidedAt: string;
  judgeVerdict: AutonomousSourcingVerdict | null;
  /** True when a later decision changed the Member's mind about the same person. */
  superseded: boolean;
}>;

export type AutonomousSourcingLearningLineView = Readonly<{
  lineId: string;
  /** Follows the line from one version to the next, so a draft survives a refresh. */
  stableKey: string;
  /** Zero-based; the screen numbers lines from one. */
  ordinal: number;
  text: string;
  originKind: AutonomousSourcingLearningOriginKind;
  /** True when a person changed a line that came from an earlier one. */
  edited: boolean;
  decisions: readonly AutonomousSourcingLearningDecisionView[];
}>;

/** What the Learnings screen shows. Serialisable, for client components. */
export type AutonomousSourcingLearningsScreenView = Readonly<{
  roleId: string;
  /** Null for a Role that has no learnings yet. */
  versionId: string | null;
  versionNumber: number | null;
  /** The lock version as digits, which a save sends back; "0" before the first save. */
  lockVersion: string;
  source: AutonomousSourcingLearningSource | null;
  /** When the version was saved, as an ISO time. */
  savedAt: string | null;
  /** Who saved a Member's version; null for an agent's version. */
  savedByName: string | null;
  /** The most lines a Role may keep right now. */
  lineLimit: number;
  /** The most characters a line may hold. */
  lineMaxLength: number;
  lines: readonly AutonomousSourcingLearningLineView[];
}>;

/** Unavailable is never drawn as an empty list: an honest empty list is a ready view with no lines. */
export type AutonomousSourcingLearningsState =
  | Readonly<{ status: "ready"; view: AutonomousSourcingLearningsScreenView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;
