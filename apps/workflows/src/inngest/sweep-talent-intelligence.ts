import { cron, type Inngest } from "inngest";

import {
  advanceCareerFactsWalkCursor,
  readCareerFactsWalkCursor,
  runPersonEmploymentStintRelink,
  summarizeUnlinkedEmployers,
  type PersonCareerFactsWorkerPort,
} from "@provena/application";

import { workflowsLogger } from "../observability";

/** Hourly, at minute 47, away from the redaction (23) and the quarter-hour derive run. */
export const talentIntelligenceSweepSchedule = "CRON_TZ=UTC 47 * * * *";

/**
 * Stints looked at per round, and the most rounds one run takes: a million stints an hour. Every round takes
 * a window of at most the limit by primary key, so no round grows with the table, and the walk's cursor is
 * kept in `app.career_facts_walks`, so the next run resumes where this one stopped and the whole table is
 * covered over successive runs.
 */
const relinkLimit = 10_000;
const maximumRelinkRounds = 100;
const walk = "stint_relink" as const;
/** An employer is worth tracking when this many people list it; the sweep reports how many there are. */
const unlinkedEmployerLimit = 200;
const unlinkedEmployerMinimumPeople = 10;

/**
 * PRO-759. The talent intelligence project's own sweep: work that keeps derived rows in step with what the
 * database now knows, and reports counts. Later sweep steps of this project belong here and never in
 * `sweep-context-requests-v1`, which is MCP Connect's.
 *
 * First it relinks employment stints: a company that gained or lost an identifier since a stint was written
 * changes what that stint links to, and the exact identifiers are read again for each window of 10000
 * stints in id order after the walk's cursor, until a window is empty, when the cursor goes back to the
 * start, or the round limit. A stint another transaction held is counted as skipped and read again by the
 * next lap. Then it counts the employers that at least ten people list and no tracked company holds, so the most common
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
    | "advanceCareerFactsWalk"
    | "readCareerFactsWalk"
    | "readUnlinkedEmployerCounts"
    | "relinkPersonEmploymentStints"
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
      const resumedFrom = await step.run("read-relink-walk", () =>
        readCareerFactsWalkCursor({ doors: database }, { walk }),
      );
      let relinked = 0;
      let scanned = 0;
      let skipped = 0;
      let after: string | null = resumedFrom;
      let rounds = 0;
      let walkEnded = false;
      for (let round = 0; round < maximumRelinkRounds; round += 1) {
        const afterNow: string | null = after;
        const result = await step.run(
          `relink-employment-stints-${round}`,
          async () => {
            const outcome = await runPersonEmploymentStintRelink(
              { doors: database },
              { after: afterNow, limit: relinkLimit },
            );
            const moved = await advanceCareerFactsWalkCursor(
              { doors: database },
              {
                from: afterNow,
                to: outcome.outcome === "empty" ? null : outcome.lastId,
                walk,
              },
            );
            workflowsLogger.info(
              {
                outcome: outcome.outcome,
                relinked: outcome.relinkedCount,
                round,
                scanned: outcome.scannedCount,
                skipped: outcome.skippedCount,
                walk: moved.outcome,
              },
              "talent_intelligence_sweep_step",
            );
            return {
              nextAfter: moved.after,
              outcome: outcome.outcome,
              relinkedCount: outcome.relinkedCount,
              scannedCount: outcome.scannedCount,
              skippedCount: outcome.skippedCount,
            };
          },
        );
        rounds = round + 1;
        relinked += result.relinkedCount;
        scanned += result.scannedCount;
        skipped += result.skippedCount;
        after = result.nextAfter;
        if (result.outcome === "empty") {
          walkEnded = true;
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

      return {
        relinkComplete: walkEnded && skipped === 0,
        relinked,
        resumed: resumedFrom !== null,
        rounds,
        scanned,
        skipped,
        unlinked,
      };
    },
  );
}
