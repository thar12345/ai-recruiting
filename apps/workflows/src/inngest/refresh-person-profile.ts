import { randomUUID } from "node:crypto";

import { cron, eventType, type Inngest } from "inngest";

import {
  endAbandonedPersonProfileRefreshes,
  queueReadyPoolProfileRefreshes,
  runPersonProfileRefreshStep,
  type PersonProfileRefreshProviderPort,
  type PersonProfileRefreshStepCounts,
  type PersonProfileRefreshWorkerPort,
} from "@provena/application";
import {
  personProfileRefreshRequestedEnvelopeSchema,
  personProfileRefreshRequestedEventName,
} from "@provena/contracts";
import type { PersonProfileRefreshStopReason } from "@provena/domain";

import { workflowsLogger } from "../observability";

export interface RefreshPersonProfileDependencies {
  readonly correlationId: () => string;
  readonly now: () => Date;
}

const productionDependencies: RefreshPersonProfileDependencies = Object.freeze({
  correlationId: randomUUID,
  now: () => new Date(),
});

/**
 * Hourly at minute 11 UTC, a minute no other function of the talent intelligence module or the sourcing
 * label sampler uses (7, 17, 22, 23, 37, 41, 47 and 52). The hour is when the Ready pool is looked at for
 * stale profiles and when a request that waited on the cap or the daily share is tried again.
 */
export const personProfileRefreshSchedule = "CRON_TZ=UTC 11 * * * *";

const requested = eventType(personProfileRefreshRequestedEventName, {
  schema: personProfileRefreshRequestedEnvelopeSchema,
  version: "1",
});

/**
 * Each round is one step of at most five requests. Twenty rounds are a hundred requests, more than the
 * daily share pays for, so a run that has not stopped by then ends with `round_limit` and the next hour
 * picks up the rest, instead of running on with nothing to bound it.
 */
const maximumRounds = 20;

const emptyCounts: PersonProfileRefreshStepCounts = Object.freeze({
  admitted: 0,
  ambiguous: 0,
  changed: 0,
  claimed: 0,
  ended: 0,
  failed: 0,
  interrupted: 0,
  moveNotStored: 0,
  moved: 0,
  notFound: 0,
  released: 0,
  unchanged: 0,
});

function add(
  total: PersonProfileRefreshStepCounts,
  step: PersonProfileRefreshStepCounts,
): PersonProfileRefreshStepCounts {
  return Object.freeze({
    admitted: total.admitted + step.admitted,
    ambiguous: total.ambiguous + step.ambiguous,
    changed: total.changed + step.changed,
    claimed: total.claimed + step.claimed,
    ended: total.ended + step.ended,
    failed: total.failed + step.failed,
    interrupted: total.interrupted + step.interrupted,
    moveNotStored: total.moveNotStored + step.moveNotStored,
    moved: total.moved + step.moved,
    notFound: total.notFound + step.notFound,
    released: total.released + step.released,
    unchanged: total.unchanged + step.unchanged,
  });
}

/**
 * PRO-765. Refreshes a stored profile through one Crustdata lookup by LinkedIn URL when the talent pool is
 * about to match the person, when they wait in a Ready pool and the profile is stale, and when a Member
 * asks. The database fences every paid call before it is made: the request row, the reservation under the
 * talent intelligence cap and the one paid attempt a person may have in a UTC day are written together, so
 * a step that runs again finds the request already dispatching and sends nothing. When the cap or the
 * refresh daily share is reached the run stops and the requests wait, still pending, for the next hour.
 *
 * Two triggers share one body. The event wakes the function at once for a Member's request and the pool's;
 * the cron also tops up the Ready pool's requests, ends the calls a crash left behind and expires requests
 * nobody worked in 14 days, so a request is never lost when an event is. Either way the run claims what the
 * database names, so the event carries nothing but ids.
 *
 * Without `TALENT_INTELLIGENCE_ENABLED` and `CRUSTDATA_API_KEY` the function answers
 * `configuration_unavailable`. It calls only the claim door, for its upkeep: the attempts a crash left
 * behind end and the requests nobody worked in 14 days expire, so an unavailable provider does not hold
 * requests open for ever. Nothing is queued, begun, reserved or sent.
 *
 * One run at a time, because the account's Crustdata pacing admits one call after another and two runs
 * would only contend for it. Retries are 3 and cover a crash and a provider that is down. A call a crash
 * left behind is ended by the next claim, 15 minutes later, as interrupted and charged its reserve, which
 * is why there is no `onFailure` to settle it. A step's output is ids, codes and counts: a person's name,
 * URL, employers and profile are read inside the step and never leave it.
 */
export function createRefreshPersonProfile(
  inngest: Inngest,
  database: Pick<
    PersonProfileRefreshWorkerPort,
    | "beginPersonProfileRefresh"
    | "claimPersonProfileRefreshes"
    | "queueReadyPoolProfileRefreshes"
    | "readProfileCareerHistory"
    | "recordPersonProfileRefresh"
  >,
  provider: PersonProfileRefreshProviderPort,
  available: boolean,
  dependencies: RefreshPersonProfileDependencies = productionDependencies,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 1 }],
      id: "refresh-person-profile-v1",
      name: "Refresh stale and requested person profiles",
      retries: 3,
      triggers: [requested, cron(personProfileRefreshSchedule)],
    },
    async ({ step }) => {
      if (!available) {
        const upkeep = await step.run(
          "end-abandoned-person-profile-refreshes",
          async () => {
            const result = await endAbandonedPersonProfileRefreshes({
              doors: database,
            });
            workflowsLogger.info(
              {
                interrupted: result.interruptedCount,
                outcome: "configuration_unavailable",
              },
              "person_profile_refresh_unavailable",
            );
            return { interrupted: result.interruptedCount };
          },
        );
        return {
          counts: { ...emptyCounts, interrupted: upkeep.interrupted },
          outcome: "configuration_unavailable" as const,
          queued: 0,
          rounds: 0,
          stopReason: "configuration_unavailable" as const,
        };
      }

      const correlationId = await step.run(
        "open-person-profile-refresh-run",
        () => dependencies.correlationId(),
      );
      const queued = await step.run(
        "queue-ready-pool-profile-refreshes",
        async () => {
          const result = await queueReadyPoolProfileRefreshes(
            { doors: database },
            { correlationId },
          );
          workflowsLogger.info(
            { outcome: result.outcome, queued: result.queuedCount },
            "person_profile_refresh_queue",
          );
          return result.queuedCount;
        },
      );
      let excluded: readonly string[] = [];
      let counts = emptyCounts;

      for (let round = 0; round < maximumRounds; round += 1) {
        const excludedNow = excluded;
        const batch = await step.run(
          `person-profile-refresh-batch-${round}`,
          async () => {
            const result = await runPersonProfileRefreshStep(
              { doors: database, now: dependencies.now, provider },
              { correlationId, excludedRefreshIds: excludedNow },
            );
            workflowsLogger.info(
              {
                admitted: result.counts.admitted,
                ambiguous: result.counts.ambiguous,
                changed: result.counts.changed,
                claimed: result.counts.claimed,
                ended: result.counts.ended,
                failed: result.counts.failed,
                interrupted: result.counts.interrupted,
                move_not_stored: result.counts.moveNotStored,
                moved: result.counts.moved,
                not_found: result.counts.notFound,
                outcome: result.outcome,
                released: result.counts.released,
                round,
                stop_reason: result.stopReason,
                unchanged: result.counts.unchanged,
              },
              "person_profile_refresh_step",
            );
            return result;
          },
        );
        excluded = batch.excluded;
        counts = add(counts, batch.counts);

        if (batch.outcome === "continue") continue;
        if (batch.outcome === "sleep") {
          if (batch.sleepUntil !== null) {
            await step.sleepUntil(
              `wait-for-crustdata-pacing-${round}`,
              new Date(batch.sleepUntil),
            );
          }
          continue;
        }
        return {
          counts,
          outcome: batch.outcome,
          queued,
          rounds: round + 1,
          stopReason: batch.stopReason,
        };
      }
      return {
        counts,
        outcome: "stopped" as const,
        queued,
        rounds: maximumRounds,
        stopReason:
          "round_limit" as const satisfies PersonProfileRefreshStopReason,
      };
    },
  );
}
