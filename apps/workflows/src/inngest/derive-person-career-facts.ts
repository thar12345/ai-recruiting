import { cron, type Inngest } from "inngest";

import {
  runPersonCareerFactsBatch,
  type PersonCareerFactsBatchCounts,
  type PersonCareerFactsWorkerPort,
} from "@provena/application";
import { careerFactsClaimExcludedMaximum } from "@provena/domain";

import { workflowsLogger } from "../observability";

/** Every quarter hour, off the minutes the redaction (23) and the talent intelligence sweep (47) use. */
export const personCareerFactsSchedule = "CRON_TZ=UTC 7,22,37,52 * * * *";

/**
 * Each round is one step of at most a hundred people. Forty rounds are four thousand people a run and
 * sixteen thousand an hour, so the backlog of everyone already stored is the same loop as the people a new
 * snapshot adds. A run that has not finished by then ends with `round_limit` and the next one resumes.
 */
const maximumRounds = 40;

export type DerivePersonCareerFactsStopReason =
  "exclusion_limit" | "nothing_left" | "round_limit";

const emptyCounts: PersonCareerFactsBatchCounts = Object.freeze({
  claimed: 0,
  deleted: 0,
  invalidRequest: 0,
  kept: 0,
  merged: 0,
  notFound: 0,
  olderRule: 0,
  snapshotRedacted: 0,
  staleSnapshot: 0,
  unchanged: 0,
  unreadable: 0,
  written: 0,
});

function add(
  total: PersonCareerFactsBatchCounts,
  step: PersonCareerFactsBatchCounts,
): PersonCareerFactsBatchCounts {
  return Object.freeze({
    claimed: total.claimed + step.claimed,
    deleted: total.deleted + step.deleted,
    invalidRequest: total.invalidRequest + step.invalidRequest,
    kept: total.kept + step.kept,
    merged: total.merged + step.merged,
    notFound: total.notFound + step.notFound,
    olderRule: total.olderRule + step.olderRule,
    snapshotRedacted: total.snapshotRedacted + step.snapshotRedacted,
    staleSnapshot: total.staleSnapshot + step.staleSnapshot,
    unchanged: total.unchanged + step.unchanged,
    unreadable: total.unreadable + step.unreadable,
    written: total.written + step.written,
  });
}

/**
 * PRO-759. Turns the work history stored with each person's current profile into one summary and one dated
 * stint per job, linked to a tracked company by an exact identifier. The claim is a predicate over the
 * database, not a queue: a person is due when their facts are missing, name an older snapshot, were built by
 * an older rule version or count figures to an earlier month, and a person who is merged or has no usable
 * snapshot loses their facts. So a run that stops, or a step that is retried, claims again whatever is still
 * due, and nothing needs to be handed from one run to the next.
 *
 * It calls no provider and spends nothing, so it runs without `TALENT_INTELLIGENCE_ENABLED`: the data is
 * already held, and it is deleted with its snapshot's redaction. The profile never leaves a step: it is read
 * inside the claim, built, and written whole, and a step's output and log are ids, codes and counts.
 *
 * One run at a time, because every write is a compare-and-set of one person's rows and a second run would
 * only repeat the first's claim. Retries are 5: the work is idempotent database work, so a retry costs a
 * claim and nothing else.
 */
export function createDerivePersonCareerFacts(
  inngest: Inngest,
  database: Pick<
    PersonCareerFactsWorkerPort,
    | "claimPeopleForCareerFacts"
    | "deletePersonCareerFacts"
    | "writePersonCareerFacts"
  >,
  now: () => Date = () => new Date(),
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 1 }],
      id: "derive-person-career-facts-v1",
      name: "Derive career facts from stored work histories",
      retries: 5,
      triggers: [cron(personCareerFactsSchedule)],
    },
    async ({ step }) => {
      let excluded: readonly string[] = [];
      let counts = emptyCounts;

      for (let round = 0; round < maximumRounds; round += 1) {
        const excludedNow = excluded;
        const batch = await step.run(
          `derive-career-facts-${round}`,
          async () => {
            const result = await runPersonCareerFactsBatch(
              { doors: database, now },
              { excludedPersonIds: excludedNow },
            );
            workflowsLogger.info(
              {
                claimed: result.counts.claimed,
                deleted: result.counts.deleted,
                invalid_request: result.counts.invalidRequest,
                kept: result.counts.kept,
                merged: result.counts.merged,
                not_found: result.counts.notFound,
                older_rule: result.counts.olderRule,
                outcome: result.outcome,
                round,
                snapshot_redacted: result.counts.snapshotRedacted,
                stale_snapshot: result.counts.staleSnapshot,
                unchanged: result.counts.unchanged,
                unreadable: result.counts.unreadable,
                written: result.counts.written,
              },
              "person_career_facts_step",
            );
            return result;
          },
        );
        excluded = batch.excludedPersonIds;
        counts = add(counts, batch.counts);

        if (batch.outcome === "done") {
          return {
            counts,
            outcome: "done" as const,
            rounds: round + 1,
            stopReason: "nothing_left" as const,
          };
        }
        if (excluded.length > careerFactsClaimExcludedMaximum) {
          return {
            counts,
            outcome: "stopped" as const,
            rounds: round + 1,
            stopReason:
              "exclusion_limit" as const satisfies DerivePersonCareerFactsStopReason,
          };
        }
      }
      return {
        counts,
        outcome: "stopped" as const,
        rounds: maximumRounds,
        stopReason:
          "round_limit" as const satisfies DerivePersonCareerFactsStopReason,
      };
    },
  );
}
