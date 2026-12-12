import { cron, type Inngest } from "inngest";

import {
  refreshTalentPoolPage,
  type TalentPoolWorkerPort,
} from "@provena/application";
import { talentPoolRefreshRoundsPerRun } from "@provena/domain";

import { workflowsLogger } from "../observability";

/** Every fifteen minutes, off the minutes the other talent intelligence jobs and the redaction use. */
export const talentPoolRefreshSchedule = "CRON_TZ=UTC 13,28,43,58 * * * *";

/** Why a run ended its turn. */
export type TalentPoolRefreshStop =
  "busy" | "invalid_request" | "pass_complete" | "round_limit";

/** What a run did, counted over its pages. */
export type TalentPoolRefreshCounts = Readonly<{
  awaitingRecord: number;
  closed: number;
  opened: number;
  read: number;
  unchanged: number;
  updated: number;
}>;

/**
 * PRO-769. Keeps the talent pool in step with the outcome record: it walks every person who has a CPL review
 * or a triage close, or a pool entry, in id order, and has the database re-derive their entries, a page of 500
 * people a step, resuming from the cursor the database keeps. Re-deriving everyone, instead of following an
 * event, is how a late correction, a Role archived, a client's policy restamp, a hire, a complaint or an
 * erasure is seen: each is simply a different answer the next time the person is read, within one pass.
 * A pass that reaches the last person ends the run, and the next run starts again from the first.
 *
 * It calls no provider and spends nothing, so it runs without `TALENT_INTELLIGENCE_ENABLED`. The rules run in
 * SQL, so nothing about a person reaches a step: a step's output and log are counts and the reason the run
 * stopped. At most twenty pages a run: when a pass is longer, the run ends with `round_limit` and the next
 * resumes where it stopped.
 *
 * One run at a time, because the database takes its cursor with skip locked and a second run would only
 * answer busy. Retries are 5: every page is idempotent database work and a retried page resumes from the
 * stored cursor.
 */
export function createRefreshTalentPool(
  inngest: Inngest,
  database: Pick<TalentPoolWorkerPort, "refreshTalentPoolEntries">,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 1 }],
      id: "refresh-talent-pool-v1",
      name: "Refresh the talent pool",
      retries: 5,
      triggers: [cron(talentPoolRefreshSchedule)],
    },
    async ({ step }) => {
      let counts: TalentPoolRefreshCounts = {
        awaitingRecord: 0,
        closed: 0,
        opened: 0,
        read: 0,
        unchanged: 0,
        updated: 0,
      };
      let rounds = 0;
      let stopReason: TalentPoolRefreshStop = "round_limit";
      for (let round = 0; round < talentPoolRefreshRoundsPerRun; round += 1) {
        const page = await step.run(
          `refresh-talent-pool-${round}`,
          async () => {
            const result = await refreshTalentPoolPage({ doors: database });
            workflowsLogger.info(
              result.outcome === "refreshed"
                ? {
                    awaiting_record_count: result.awaitingRecordCount,
                    closed_count: result.closedCount,
                    opened_count: result.openedCount,
                    outcome: result.outcome,
                    pass_complete: result.passComplete,
                    read_count: result.readCount,
                    round,
                    unchanged_count: result.unchangedCount,
                    updated_count: result.updatedCount,
                  }
                : { outcome: result.outcome, round },
              "talent_pool_refresh_step",
            );
            return result;
          },
        );
        rounds = round + 1;
        if (page.outcome !== "refreshed") {
          stopReason = page.outcome;
          break;
        }
        counts = {
          awaitingRecord: counts.awaitingRecord + page.awaitingRecordCount,
          closed: counts.closed + page.closedCount,
          opened: counts.opened + page.openedCount,
          read: counts.read + page.readCount,
          unchanged: counts.unchanged + page.unchangedCount,
          updated: counts.updated + page.updatedCount,
        };
        if (page.passComplete) {
          stopReason = "pass_complete";
          break;
        }
      }
      return { counts, rounds, stopReason };
    },
  );
}
