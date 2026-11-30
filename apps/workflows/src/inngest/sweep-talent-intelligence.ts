import { cron, type Inngest } from "inngest";

import {
  advanceCareerFactsWalkCursor,
  readCareerFactsWalkCursor,
  recordTalentRoleKindsPage,
  runPersonEmploymentStintRelink,
  summarizeUnlinkedEmployers,
  type OutcomeStatsWorkerPort,
  type PersonCareerFactsWorkerPort,
} from "@provena/application";
import { talentRoleKindRoundsPerSweep } from "@provena/domain";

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
 * Then it records each Role's kind of job (its function and seniority range), because the outcome stats keep
 * their figures inside one kind of role and only TypeScript's title rules know a Role's function. Roles are
 * read in pages of 500 by key from a cursor the database keeps, so a run that stops at its round limit (twenty
 * rounds, ten thousand Roles) is continued by the next one and every Role is reached whatever their number.
 * A run ends when a page is short, which finishes a lap, or when another run holds the cursor, which is
 * reported as busy. A Role whose kind changed or went is written again or removed; one that did not change is
 * left as it is.
 *
 * All three steps are idempotent database work and compute only: no provider, no spend, so it runs without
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
  > &
    Pick<
      OutcomeStatsWorkerPort,
      "loadTalentRoleKindInputs" | "recordTalentRoleKinds"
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

      const roleKinds = {
        busy: false,
        lapFinished: false,
        missing: 0,
        read: 0,
        recorded: 0,
        removed: 0,
        rounds: 0,
        unchanged: 0,
      };
      for (let round = 0; round < talentRoleKindRoundsPerSweep; round += 1) {
        const page = await step.run(`record-role-kinds-${round}`, async () => {
          const result = await recordTalentRoleKindsPage({ doors: database });
          if (result.outcome === "invalid_request") {
            throw new Error("The role kind page was refused.");
          }
          if (result.outcome === "busy") {
            workflowsLogger.info(
              { outcome: result.outcome, round },
              "talent_intelligence_sweep_role_kinds",
            );
            return result;
          }
          workflowsLogger.info(
            {
              lap_finished: result.lapFinished,
              missing: result.missingCount,
              outcome: result.outcome,
              read: result.readCount,
              recorded: result.recordedCount,
              removed: result.removedCount,
              round,
              unchanged: result.unchangedCount,
            },
            "talent_intelligence_sweep_role_kinds",
          );
          return result;
        });
        roleKinds.rounds = round + 1;
        if (page.outcome === "busy") {
          roleKinds.busy = true;
          break;
        }
        roleKinds.read += page.readCount;
        roleKinds.recorded += page.recordedCount;
        roleKinds.removed += page.removedCount;
        roleKinds.unchanged += page.unchangedCount;
        roleKinds.missing += page.missingCount;
        if (page.lapFinished) {
          roleKinds.lapFinished = true;
          break;
        }
      }

      return {
        relinkComplete: walkEnded && skipped === 0,
        relinked,
        resumed: resumedFrom !== null,
        roleKinds,
        rounds,
        scanned,
        skipped,
        unlinked,
      };
    },
  );
}
