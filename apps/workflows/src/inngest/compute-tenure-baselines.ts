import { cron, type Inngest } from "inngest";

import {
  runTenureBaselineBatch,
  type TenureBaselineBatchCounts,
  type TenureBaselineWorkerPort,
} from "@provena/application";
import { tenureBaselineExcludedMaximum } from "@provena/domain";

import { workflowsLogger } from "../observability";

/** Mondays at 02:29 UTC, off the minutes the other talent intelligence jobs use (7, 22, 37, 47, 52; 23). */
export const tenureBaselinesSchedule = "CRON_TZ=UTC 29 2 * * 1";

/**
 * Each round is one step of at most 500 groups. Twenty rounds are ten thousand groups a run, so the first
 * run over everything already stored is the same loop as the few groups a later week changes. A run that
 * has not finished by then ends with `round_limit` and the next one resumes.
 */
const maximumRounds = 20;

export type ComputeTenureBaselinesStopReason =
  "exclusion_limit" | "nothing_left" | "round_limit";

const emptyCounts: TenureBaselineBatchCounts = Object.freeze({
  claimed: 0,
  deleted: 0,
  insufficient: 0,
  invalidRequest: 0,
  policyChanged: 0,
  skippedCompanyMissing: 0,
  skippedOlderRule: 0,
  usable: 0,
  written: 0,
});

function add(
  total: TenureBaselineBatchCounts,
  step: TenureBaselineBatchCounts,
): TenureBaselineBatchCounts {
  return Object.freeze({
    claimed: total.claimed + step.claimed,
    deleted: total.deleted + step.deleted,
    insufficient: total.insufficient + step.insufficient,
    invalidRequest: total.invalidRequest + step.invalidRequest,
    policyChanged: total.policyChanged + step.policyChanged,
    skippedCompanyMissing:
      total.skippedCompanyMissing + step.skippedCompanyMissing,
    skippedOlderRule: total.skippedOlderRule + step.skippedOlderRule,
    usable: total.usable + step.usable,
    written: total.written + step.written,
  });
}

/**
 * PRO-761. Works out how long people usually stay at each tracked company and team, and at the companies of
 * each size band and team, from the completed employer stays Provena already holds. Weekly, because the
 * stays change slowly. The claim is a predicate over the database, not a queue: a group is due when it has no
 * baseline, its stays, the policy or the rule version differ from its baseline's, or its stays are gone. So
 * only the groups that changed are recomputed, and a run that stops, or a step that is retried, claims again
 * whatever is still due, with nothing handed from one run to the next.
 *
 * It calls no provider and spends nothing, so it runs without `TALENT_INTELLIGENCE_ENABLED`: the data is
 * already held. A step's output and log are group keys' counts and nothing else, and nothing about a person
 * leaves the database.
 *
 * One run at a time, because every write is a compare-and-set of one group's row and a second run would only
 * repeat the first's claim. Retries are 5: the work is idempotent database work, so a retry costs a claim and
 * nothing else.
 */
export function createComputeTenureBaselines(
  inngest: Inngest,
  database: Pick<
    TenureBaselineWorkerPort,
    "claimTenureBaselineGroups" | "writeTenureBaselines"
  >,
  now: () => Date = () => new Date(),
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 1 }],
      id: "compute-tenure-baselines-v1",
      name: "Compute tenure baselines from completed stays",
      retries: 5,
      triggers: [cron(tenureBaselinesSchedule)],
    },
    async ({ step }) => {
      let excluded: readonly string[] = [];
      let counts = emptyCounts;

      for (let round = 0; round < maximumRounds; round += 1) {
        const excludedNow = excluded;
        const batch = await step.run(
          `compute-tenure-baselines-${round}`,
          async () => {
            const result = await runTenureBaselineBatch(
              { doors: database, now },
              { excludedKeys: excludedNow },
            );
            workflowsLogger.info(
              {
                claimed: result.counts.claimed,
                deleted: result.counts.deleted,
                insufficient: result.counts.insufficient,
                invalid_request: result.counts.invalidRequest,
                outcome: result.outcome,
                policy_changed: result.counts.policyChanged,
                round,
                skipped_company_missing: result.counts.skippedCompanyMissing,
                skipped_older_rule: result.counts.skippedOlderRule,
                usable: result.counts.usable,
                written: result.counts.written,
              },
              "tenure_baselines_step",
            );
            return result;
          },
        );
        excluded = batch.excludedKeys;
        counts = add(counts, batch.counts);

        if (batch.outcome === "done") {
          return {
            counts,
            outcome: "done" as const,
            rounds: round + 1,
            stopReason: "nothing_left" as const,
          };
        }
        if (excluded.length > tenureBaselineExcludedMaximum) {
          return {
            counts,
            outcome: "stopped" as const,
            rounds: round + 1,
            stopReason:
              "exclusion_limit" as const satisfies ComputeTenureBaselinesStopReason,
          };
        }
      }
      return {
        counts,
        outcome: "stopped" as const,
        rounds: maximumRounds,
        stopReason:
          "round_limit" as const satisfies ComputeTenureBaselinesStopReason,
      };
    },
  );
}
