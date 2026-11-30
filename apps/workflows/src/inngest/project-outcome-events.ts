import { cron, type Inngest } from "inngest";

import {
  projectOutcomeSourceWindow,
  restampOutcomeEventWindow,
  type OutcomeProjectionWorkerPort,
} from "@provena/application";
import {
  outcomeEventSourceKinds,
  outcomeProjectionRoundsPerKind,
  outcomeRestampKinds,
  outcomeRestampRoundsPerKind,
  type OutcomeEventSourceKind,
  type OutcomeRestampKind,
} from "@provena/domain";

import { workflowsLogger } from "../observability";

/** Every five minutes, off the minutes the other talent intelligence jobs and the redaction use. */
export const outcomeProjectionSchedule =
  "CRON_TZ=UTC 4,9,14,19,24,29,34,39,44,49,54,59 * * * *";

/** Why a walk ended its turn in this run. */
export type OutcomeProjectionStop =
  "busy" | "invalid_request" | "lap_done" | "round_limit";

/** `changed` is the events a source walk projected or a restamp walk stamped again. */
export type OutcomeProjectionWalkCounts = Readonly<{
  changed: number;
  dropped: number;
  rounds: number;
  scanned: number;
  skipped: number;
  stop: OutcomeProjectionStop;
  superseded: number;
}>;

type Walk = OutcomeEventSourceKind | OutcomeRestampKind;

/**
 * PRO-766. Copies every decision and result of every search into the outcome record, one window of one
 * table at a time, and stamps the employer and the client's training-use flag again where they were
 * unknown or have changed. A walk reads the next rows of its table by primary key, so one window is bounded
 * however large the table is, and it keeps its place in PostgreSQL: a run that has not finished a table by its
 * round limit ends with `round_limit` and the next run resumes at the cursor. Reaching the end of a table
 * ends that walk's turn and the cursor starts the table again on the next run, which is also how a row that
 * became eligible late, or committed behind the cursor, is found. The first runs are the backfill.
 *
 * It calls no provider and spends nothing, so it runs without `TALENT_INTELLIGENCE_ENABLED`: every row it
 * reads is one the app already stores. The mapping runs in SQL, so nothing about a person reaches a step: a
 * window's output and log are counts and a reason the walk stopped.
 *
 * One run at a time, because a walk takes its cursor with skip locked and a second run would only answer
 * busy. Retries are 5: the work is idempotent database work, an event is identified by the source row it
 * copies, and a retried window resumes from the stored cursor, so a retry costs a window and nothing else.
 */
export function createProjectOutcomeEvents(
  inngest: Inngest,
  database: Pick<
    OutcomeProjectionWorkerPort,
    "projectOutcomeEvents" | "restampOutcomeEvents"
  >,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 1 }],
      id: "project-outcome-events-v1",
      name: "Project decisions and results into the outcome record",
      retries: 5,
      triggers: [cron(outcomeProjectionSchedule)],
    },
    async ({ step }) => {
      const walks = {} as Record<Walk, OutcomeProjectionWalkCounts>;

      for (const sourceKind of outcomeEventSourceKinds) {
        let counts = emptyCounts("round_limit");
        for (
          let round = 0;
          round < outcomeProjectionRoundsPerKind;
          round += 1
        ) {
          const result = await step.run(
            `project-${sourceKind}-${round}`,
            async () => {
              const window = await projectOutcomeSourceWindow(
                { doors: database },
                { sourceKind },
              );
              workflowsLogger.info(
                window.outcome === "projected"
                  ? {
                      dropped_code_count: window.droppedCodeCount,
                      kind: sourceKind,
                      lap_done: window.lapDone,
                      outcome: window.outcome,
                      projected_count: window.projectedCount,
                      round,
                      scanned_count: window.scannedCount,
                      superseded_count: window.supersededCount,
                    }
                  : { kind: sourceKind, outcome: window.outcome, round },
                "outcome_projection_step",
              );
              return window;
            },
          );
          if (result.outcome !== "projected") {
            counts = { ...counts, rounds: round + 1, stop: result.outcome };
            break;
          }
          counts = {
            changed: counts.changed + result.projectedCount,
            dropped: counts.dropped + result.droppedCodeCount,
            rounds: round + 1,
            scanned: counts.scanned + result.scannedCount,
            skipped: 0,
            stop: result.lapDone ? "lap_done" : "round_limit",
            superseded: counts.superseded + result.supersededCount,
          };
          if (result.lapDone) break;
        }
        walks[sourceKind] = Object.freeze(counts);
      }

      for (const kind of outcomeRestampKinds) {
        let counts = emptyCounts("round_limit");
        for (let round = 0; round < outcomeRestampRoundsPerKind; round += 1) {
          const result = await step.run(
            `restamp-${kind}-${round}`,
            async () => {
              const window = await restampOutcomeEventWindow(
                { doors: database },
                { kind },
              );
              workflowsLogger.info(
                window.outcome === "restamped"
                  ? {
                      kind,
                      lap_done: window.lapDone,
                      outcome: window.outcome,
                      restamped_count: window.restampedCount,
                      round,
                      scanned_count: window.scannedCount,
                      skipped_count: window.skippedCount,
                    }
                  : { kind, outcome: window.outcome, round },
                "outcome_projection_step",
              );
              return window;
            },
          );
          if (result.outcome !== "restamped") {
            counts = { ...counts, rounds: round + 1, stop: result.outcome };
            break;
          }
          counts = {
            changed: counts.changed + result.restampedCount,
            dropped: 0,
            rounds: round + 1,
            scanned: counts.scanned + result.scannedCount,
            skipped: counts.skipped + result.skippedCount,
            stop: result.lapDone ? "lap_done" : "round_limit",
            superseded: 0,
          };
          if (result.lapDone) break;
        }
        walks[kind] = Object.freeze(counts);
      }

      return {
        stopReason: Object.values(walks).some(
          (walk) => walk.stop === "round_limit",
        )
          ? ("round_limit" as const)
          : ("caught_up" as const),
        walks,
      };
    },
  );
}

function emptyCounts(stop: OutcomeProjectionStop): OutcomeProjectionWalkCounts {
  return {
    changed: 0,
    dropped: 0,
    rounds: 0,
    scanned: 0,
    skipped: 0,
    stop,
    superseded: 0,
  };
}
