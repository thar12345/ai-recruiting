import type {
  AutonomousSourcingReviewDecision,
  AutonomousSourcingReviewReading,
  AutonomousSourcingReviewSourceGroup,
  AutonomousSourcingReviewVerdict,
} from "@provena/application";
import type { AutonomousSourcingReviewReasonCode } from "@provena/domain";

import type { TargetMarketCellView } from "@/features/market-signals/market-signals-state";

export type AutonomousSourcingReviewMustHaveView = Readonly<{
  stableKey: string;
  text: string;
  reading: AutonomousSourcingReviewReading;
  /** A quote of the profile; null when the judge could not tell. */
  evidence: string | null;
}>;

export type AutonomousSourcingReviewAntiPatternView = Readonly<{
  stableKey: string;
  text: string;
  evidence: string;
}>;

/** One card of the queue. Serialisable, for client components. */
export type AutonomousSourcingReviewCardView = Readonly<{
  resultId: string;
  fullName: string;
  headline: string | null;
  linkedinUrl: string | null;
  verdict: AutonomousSourcingReviewVerdict;
  /** True for a person the judge turned away, drawn into the reviewer sample. */
  rejectSample: boolean;
  /** One sentence, as the judge wrote it. */
  reason: string;
  mustHaves: readonly AutonomousSourcingReviewMustHaveView[];
  antiPatterns: readonly AutonomousSourcingReviewAntiPatternView[];
  /** The company whose search found the person, and that company's group. */
  foundBy: Readonly<{
    companyName: string;
    group: AutonomousSourcingReviewSourceGroup;
    /** The target company, which the market read is keyed by. */
    targetCompanyId: string;
  }>;
  /**
   * What the market shows of that company, read apart from the queue: its live signals with the
   * score beside them, that no tracked market company matches it, or that the read failed.
   */
  market: TargetMarketCellView;
}>;

export type AutonomousSourcingReviewDecidedView = Readonly<{
  decisionId: string;
  resultId: string;
  fullName: string;
  decision: AutonomousSourcingReviewDecision;
  quickPicks: readonly AutonomousSourcingReviewReasonCode[];
  note: string | null;
  /** ISO time. */
  decidedAt: string;
  decidedByName: string;
  /** True when the decision was on a person the judge turned away. */
  rejectSample: boolean;
  /** True for a rejection that can still be approved. */
  canApprove: boolean;
}>;

export type AutonomousSourcingReviewView = Readonly<{
  roleId: string;
  /** Today's UTC day, read once on the server, for the profile's durations. */
  asOfUtc: string;
  waitingCount: number;
  strongCount: number;
  maybeCount: number;
  /** Judge rejections drawn into the reviewer sample, among the waiting cards. */
  rejectSampleCount: number;
  suppressedCount: number;
  inPipelineCount: number;
  truncated: boolean;
  cards: readonly AutonomousSourcingReviewCardView[];
  decided: readonly AutonomousSourcingReviewDecidedView[];
}>;

/** Unavailable is never drawn as an empty queue: an honest empty queue is a ready view with no cards. */
export type AutonomousSourcingReviewState =
  | Readonly<{ status: "ready"; view: AutonomousSourcingReviewView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;
