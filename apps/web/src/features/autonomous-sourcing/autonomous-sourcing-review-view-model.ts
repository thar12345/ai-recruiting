import type {
  AutonomousSourcingReviewQueue,
  LoadAutonomousSourcingTargetMarketSignalsPortResult,
} from "@provena/application";

import { toTargetMarketCells } from "@/features/market-signals/market-signals-view-model";

import type { AutonomousSourcingReviewView } from "./autonomous-sourcing-review-state";

/**
 * Projects the queue into what the page draws. The database already orders the
 * cards, strong first, then maybe, then the drawn judge rejections, each by the
 * oldest judgement, so the order is kept as it came. Dates become ISO text so the view can cross to a client component.
 * Each card takes the market cell the read named for the company that found the person; a read that
 * failed leaves every card's market unavailable and never untracked.
 */
export function toAutonomousSourcingReviewView(
  roleId: string,
  queue: AutonomousSourcingReviewQueue,
  now: Date,
  marketRead: LoadAutonomousSourcingTargetMarketSignalsPortResult | null,
): AutonomousSourcingReviewView {
  const { summary } = queue;
  const marketOf = toTargetMarketCells(marketRead);
  return Object.freeze({
    asOfUtc: now.toISOString().slice(0, 10),
    cards: Object.freeze(
      queue.cards.map((card) =>
        Object.freeze({
          antiPatterns: Object.freeze(
            card.antiPatterns.map((hit) =>
              Object.freeze({
                evidence: hit.evidence,
                stableKey: hit.stableKey,
                text: hit.text,
              }),
            ),
          ),
          foundBy: Object.freeze({
            companyName: card.company.name,
            group: card.company.sourceGroup,
            targetCompanyId: card.company.targetCompanyId,
          }),
          fullName: card.person.fullName,
          headline: card.person.headline,
          linkedinUrl: card.person.linkedinUrl,
          market: marketOf(card.company.targetCompanyId),
          mustHaves: Object.freeze(
            card.mustHaves.map((mustHave) =>
              Object.freeze({
                evidence: mustHave.evidence,
                reading: mustHave.reading,
                stableKey: mustHave.stableKey,
                text: mustHave.text,
              }),
            ),
          ),
          reason: card.reason,
          rejectSample: card.rejectSample,
          resultId: card.resultId,
          verdict: card.verdict,
        }),
      ),
    ),
    decided: Object.freeze(
      queue.decided.map((entry) =>
        Object.freeze({
          canApprove: entry.canApprove,
          decidedAt: entry.decidedAt.toISOString(),
          decidedByName: entry.decidedByName,
          decision: entry.decision,
          decisionId: entry.decisionId,
          fullName: entry.fullName,
          note: entry.note,
          quickPicks: entry.quickPicks,
          rejectSample: entry.rejectSample,
          resultId: entry.resultId,
        }),
      ),
    ),
    inPipelineCount: summary.inPipelineCount,
    maybeCount: summary.maybeCount,
    rejectSampleCount: summary.rejectSampleCount,
    roleId,
    strongCount: summary.strongCount,
    suppressedCount: summary.suppressedCount,
    truncated: summary.truncated,
    waitingCount: summary.waitingCount,
  });
}
