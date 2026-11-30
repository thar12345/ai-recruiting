import { cron, type Inngest } from "inngest";

import {
  runPersonEmploymentStintRelink,
  summarizeUnlinkedEmployers,
  type PersonCareerFactsWorkerPort,
} from "@provena/application";

import { workflowsLogger } from "../observability";

/** Hourly, at minute 47, away from the redaction (23) and the quarter-hour derive run. */
export const talentIntelligenceSweepSchedule = "CRON_TZ=UTC 47 * * * *";

/**
 * Stints looked at per round, and the most rounds one run takes: a million stints an hour. The cursor only
 * moves forward and every round looks at no more than the limit, so no round grows with the table.
 */
const relinkLimit = 10_000;
const maximumRelinkRounds = 100;
/** An employer is worth tracking when this many people list it; the sweep reports how many there are. */
const unlinkedEmployerLimit = 200;
const unlinkedEmployerMinimumPeople = 10;

/**
 * PRO-759. The talent intelligence project's own sweep: work that keeps derived rows in step with what the
 * database now knows, and reports counts. Later sweep steps of this project belong here and never in
 * `sweep-context-requests-v1`, which is MCP Connect's.
 *
 * First it relinks employment stints: a company that gained or lost an identifier since a stint was written
 * changes what that stint links to, and the exact identifiers are read again for the stints the database
 * names in id order after the cursor, 10000 at a time, until a round finds none left or the round limit. Then
 * it counts the employers that at least ten people list and no tracked company holds, so the most common
 * ones can be tracked later; only the counts are logged.
 *
 * Both steps are idempotent database work and compute only: no provider, no spend, so it runs without
 * `TALENT_INTELLIGENCE_ENABLED`. One run at a time. Retries are 8: it is cheap, and an hour is a long wait
 * for a failed round.
 */
export function createSweepTalentIntelligence(
  inngest: Inngest,
  database: Pick<
    PersonCareerFactsWorkerPort,
    "readUnlinkedEmployerCounts" | "relinkPersonEmploymentStints"
  >,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 1 }],
      id: "sweep-talent-intelligence-v1",
      name: "Sweep talent intelligence",
      retries: 8,
      triggers: [cron(talentIntelligenceSweepSchedule)],
    },
    async ({ step }) => {
      let relinked = 0;
      let scanned = 0;
      let after: string | null = null;
      let rounds = 0;
      let relinkComplete = false;
      for (let round = 0; round < maximumRelinkRounds; round += 1) {
        const afterNow: string | null = after;
        const result = await step.run(
          `relink-employment-stints-${round}`,
          async () => {
            const outcome = await runPersonEmploymentStintRelink(
              { doors: database },
              { after: afterNow, limit: relinkLimit },
            );
            workflowsLogger.info(
              {
                outcome: outcome.outcome,
                relinked: outcome.relinkedCount,
                round,
                scanned: outcome.scannedCount,
              },
              "talent_intelligence_sweep_step",
            );
            return outcome;
          },
        );
        rounds = round + 1;
        relinked += result.relinkedCount;
        scanned += result.scannedCount;
        after = result.lastId;
        if (result.outcome === "empty") {
          relinkComplete = true;
          break;
        }
      }

      const unlinked = await step.run("count-unlinked-employers", async () => {
        const summary = await summarizeUnlinkedEmployers(
          { doors: database },
          {
            limit: unlinkedEmployerLimit,
            minimumPeople: unlinkedEmployerMinimumPeople,
          },
        );
        workflowsLogger.info(
          {
            conflict_groups: summary.conflictGroups,
            groups: summary.groups,
            top_group_people: summary.topGroupPeople,
          },
          "talent_intelligence_sweep_unlinked_employers",
        );
        return summary;
      });

      return { relinkComplete, relinked, rounds, scanned, unlinked };
    },
  );
}
