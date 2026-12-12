import type { GetStepTools, Inngest } from "inngest";

import {
  recomputeMarketSignalBatch,
  type MarketSignalPort,
} from "@provena/application";

import { workflowsLogger } from "../observability";

/**
 * The signals of at most 5,000 companies are evaluated in one pass: 200 steps of 25. A company the
 * pass did not reach is picked up by the next one, because a company is due until it is scored for
 * the day, and the pass says how many are left.
 */
const recomputePageSize = 25;
const maximumRecomputePages = 200;

export type MarketSignalRecomputePassResult = Readonly<{
  expired: number;
  gained: number;
  lost: number;
  refused: number;
  scored: number;
  stale: number;
  unscoredRemaining: number;
  vestingNoDepth: number;
}>;

/**
 * PRO-655, PRO-753. The daily evaluation of every market company's signals and openness score, as the
 * steps of the function that runs it: the 03:37 refresh and a manual refresh run the same pass. It
 * calls no provider and spends nothing: it reads the stored headcount points, funding and signals,
 * works out which signals are live and the score in the domain, and writes them through the apply
 * door, one company at a time in pages of 25. A signal a rule says has ended, or that has faded under
 * the policy's current fade months, is lost here, so a fade is applied by this pass and no SQL
 * evaluates it.
 *
 * The prefix is put before each step id. The 03:37 refresh passes none, so the steps a run already
 * memoised keep their ids; a manual refresh passes its own, so its steps never meet the cron's.
 */
export async function runMarketSignalRecomputePass(
  step: GetStepTools<Inngest>,
  database: MarketSignalPort,
  stepPrefix: string,
): Promise<MarketSignalRecomputePassResult> {
  let scored = 0;
  let gained = 0;
  let lost = 0;
  let stale = 0;
  let expired = 0;
  let refused = 0;
  let vestingNoDepth = 0;
  let after: string | null = null;
  for (let page = 0; page < maximumRecomputePages; page += 1) {
    const cursor: string | null = after;
    const result = await step.run(
      `${stepPrefix}recompute-market-signals-${page}`,
      async () => {
        const batch = await recomputeMarketSignalBatch(database, {
          after: cursor,
          limit: recomputePageSize,
        });
        workflowsLogger.info(
          {
            expired: batch.expired,
            gained: batch.gained,
            has_more: batch.hasMore,
            lost: batch.lost,
            page,
            refused: batch.refused,
            remaining_count: batch.remainingCount,
            scored: batch.scored,
            stale: batch.stale,
            vesting_no_depth: batch.vestingNoDepth,
          },
          "market_signals_recomputed",
        );
        return batch;
      },
    );
    scored += result.scored;
    gained += result.gained;
    lost += result.lost;
    stale += result.stale;
    expired += result.expired;
    refused += result.refused;
    vestingNoDepth += result.vestingNoDepth;
    after = result.nextAfter;
    if (!result.hasMore) break;
  }
  const unscoredRemaining = await step.run(
    `${stepPrefix}count-unscored-market-signals`,
    async () => {
      const rest = await database.readMarketSignalInputs({
        afterId: null,
        limit: 1,
        marketCompanyId: null,
      });
      if (rest.outcome !== "read") {
        throw new Error("market_signal_recompute_read_refused");
      }
      return rest.remainingCount;
    },
  );
  return {
    expired,
    gained,
    lost,
    refused,
    scored,
    stale,
    unscoredRemaining,
    vestingNoDepth,
  };
}
