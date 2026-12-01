import { randomUUID } from "node:crypto";

import { cron, eventType, type Inngest } from "inngest";

import {
  requestDueRoleTalentStudies,
  requestRoleTargetRanking,
  runRoleTalentStudyStep,
  trackRoleTalentStudyFeeders,
  type MarketCompanyAsOfWorkerPort,
  type MarketCompanyTrackingWorkerPort,
  type RoleTalentSampleProviderPort,
  type RoleTalentStudyPeerCounts,
  type RoleTalentStudySweepCounts,
  type RoleTalentStudyWorkerPort,
  type RoleTargetWorkerPort,
  type TalentRoleBriefSource,
} from "@provena/application";
import {
  roleTalentStudyRequestedEnvelopeSchema,
  roleTalentStudyRequestedEventName,
} from "@provena/contracts";
import type { RoleTalentStudyStopReason } from "@provena/domain";

import { workflowsLogger } from "../observability";

export interface RunRoleTalentStudyDependencies {
  readonly correlationId: () => string;
  readonly now: () => Date;
}

const productionDependencies: RunRoleTalentStudyDependencies = Object.freeze({
  correlationId: randomUUID,
  now: () => new Date(),
});

/**
 * Hourly at minute 26 UTC, a minute no other function of the talent intelligence module uses (7, 11, 22, 37,
 * 47 and 52 are taken). The hour is when the Roles are walked for a brief that became ready or changed, and
 * when a study that waited on the cap or the daily share is tried again.
 */
export const roleTalentStudySchedule = "CRON_TZ=UTC 26 * * * *";

export const roleTalentStudyRequestedEvent = eventType(
  roleTalentStudyRequestedEventName,
  { schema: roleTalentStudyRequestedEnvelopeSchema, version: "1" },
);

/** Windows of a hundred Roles the sweep walks in one run; the walk's cursor keeps its place for the next. */
const maximumSweepRounds = 10;
/** Studies a run works. A study that is waited for is not one: a pacing wait counts in `maximumSleeps`. */
const maximumRounds = 10;
const maximumSleeps = 10;

type StudyCounts = Readonly<{
  studiesRan: number;
  studiesEnded: number;
  studiesSkipped: number;
  studiesQueued: number;
  completed: number;
  thin: number;
  failed: number;
  interrupted: number;
  peersRead: number;
  peersQueued: number;
  peersTracked: number;
  peersLimitReached: number;
}>;

const emptyStudyCounts: StudyCounts = Object.freeze({
  completed: 0,
  failed: 0,
  interrupted: 0,
  peersLimitReached: 0,
  peersQueued: 0,
  peersRead: 0,
  peersTracked: 0,
  studiesEnded: 0,
  studiesQueued: 0,
  studiesRan: 0,
  studiesSkipped: 0,
  thin: 0,
});

const emptySweepCounts: RoleTalentStudySweepCounts = Object.freeze({
  alreadyActive: 0,
  alreadyCurrent: 0,
  listed: 0,
  notReady: 0,
  otherFunction: 0,
  recentlyFailed: 0,
  refused: 0,
  requested: 0,
  roleNotFound: 0,
  scanned: 0,
});

function addSweep(
  total: RoleTalentStudySweepCounts,
  step: RoleTalentStudySweepCounts,
): RoleTalentStudySweepCounts {
  return Object.freeze({
    alreadyActive: total.alreadyActive + step.alreadyActive,
    alreadyCurrent: total.alreadyCurrent + step.alreadyCurrent,
    listed: total.listed + step.listed,
    notReady: total.notReady + step.notReady,
    otherFunction: total.otherFunction + step.otherFunction,
    recentlyFailed: total.recentlyFailed + step.recentlyFailed,
    refused: total.refused + step.refused,
    requested: total.requested + step.requested,
    roleNotFound: total.roleNotFound + step.roleNotFound,
    scanned: total.scanned + step.scanned,
  });
}

function addPeers(
  total: StudyCounts,
  peers: RoleTalentStudyPeerCounts,
): StudyCounts {
  return Object.freeze({
    ...total,
    peersLimitReached: total.peersLimitReached + peers.limitReached,
    peersQueued: total.peersQueued + peers.queued,
    peersRead: total.peersRead + peers.read,
    peersTracked: total.peersTracked + peers.tracked,
  });
}

type StudyStore = Pick<
  RoleTalentStudyWorkerPort,
  | "beginRoleTalentStudy"
  | "claimRoleTalentStudy"
  | "completeRoleTalentStudy"
  | "endRoleTalentStudy"
  | "readRoleTalentStudyCompanies"
  | "readRoleTalentStudyFeederPeers"
  | "requestRoleTalentStudy"
  | "walkRoleTalentStudyRoles"
> &
  TalentRoleBriefSource &
  MarketCompanyAsOfWorkerPort &
  Pick<MarketCompanyTrackingWorkerPort, "requestMarketCompanyPeerTracking"> &
  Pick<RoleTargetWorkerPort, "requestRoleTargetRanking">;

/**
 * PRO-760. Samples who holds a Role's kind of job at companies like the client's through one Crustdata
 * search, and keeps counts: the employers the people came from, the titles they use and how long they have
 * held the job. The profiles are read inside one step and never leave it: a step's output, a log record
 * and the event carry ids, codes and counts.
 *
 * Two triggers share one body. A Member's request wakes the function at once with the study's id. The
 * cron first walks the next windows of Roles from the cursor the database keeps and asks for a study of
 * each Role whose brief is ready and whose study is missing, old or for another fingerprint, then works
 * the studies that are due, a Member's first. A run that is woken by an event does not walk.
 *
 * The database fences each paid call before it is made: the reservation under the talent intelligence cap
 * and the sampling row are written together, so a step that runs again finds the study sampling and sends
 * nothing. At the cap or the daily share the run stops and the study waits, queued, for the next UTC day.
 * A call a crash left behind is settled by the next claim, 15 minutes later, as interrupted and charged its
 * reserve and is never sent again, which is why there is no `onFailure`. The account's Crustdata pacing
 * admits one call after another, so the function runs one at a time, and a wait for it is a sleep that does
 * not use up one of the ten studies a run works.
 *
 * After a study settles usable, a ranking of the Role's target companies is requested (PRO-762) with the
 * study's id as its key, so the same study asks once; the ranking function waits a few minutes for its other
 * triggers and rebuilds once. Then the top feeders nobody tracks are asked to be tracked as peers, within the
 * tracking door's own daily limit. Without `TALENT_INTELLIGENCE_ENABLED` and `CRUSTDATA_API_KEY` the
 * function answers `configuration_unavailable` without calling a door: nothing is claimed, reserved or
 * sent, and a study stays queued.
 */
export function createRunRoleTalentStudy(
  inngest: Inngest,
  database: StudyStore,
  provider: RoleTalentSampleProviderPort,
  available: boolean,
  dependencies: RunRoleTalentStudyDependencies = productionDependencies,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 1 }],
      id: "run-role-talent-study-v1",
      name: "Study who holds a role at similar companies",
      retries: 3,
      triggers: [roleTalentStudyRequestedEvent, cron(roleTalentStudySchedule)],
    },
    async ({ event, step }) => {
      if (!available) {
        await step.run("role-talent-study-unavailable", () => {
          workflowsLogger.info(
            { outcome: "configuration_unavailable" },
            "role_talent_study_unavailable",
          );
          return { outcome: "configuration_unavailable" as const };
        });
        return {
          outcome: "configuration_unavailable" as const,
          rounds: 0,
          stopReason: "configuration_unavailable" as const,
          studies: emptyStudyCounts,
          sweep: emptySweepCounts,
        };
      }

      const woken = event.name === roleTalentStudyRequestedEventName;
      const correlationId = await step.run("open-role-talent-study-run", () =>
        dependencies.correlationId(),
      );

      let sweep = emptySweepCounts;
      if (!woken) {
        for (let round = 0; round < maximumSweepRounds; round += 1) {
          const swept = await step.run(
            `request-due-role-talent-studies-${round}`,
            async () => {
              const result = await requestDueRoleTalentStudies(
                {
                  briefSource: database,
                  doors: database,
                  now: dependencies.now,
                },
                { correlationId },
              );
              workflowsLogger.info(
                {
                  already_active: result.counts.alreadyActive,
                  already_current: result.counts.alreadyCurrent,
                  lap_ended: result.lapEnded,
                  listed: result.counts.listed,
                  not_ready: result.counts.notReady,
                  other_function: result.counts.otherFunction,
                  outcome: result.outcome,
                  recently_failed: result.counts.recentlyFailed,
                  refused: result.counts.refused,
                  requested: result.counts.requested,
                  role_not_found: result.counts.roleNotFound,
                  round,
                  scanned: result.counts.scanned,
                },
                "role_talent_study_sweep",
              );
              return result;
            },
          );
          sweep = addSweep(sweep, swept.counts);
          if (swept.outcome === "busy" || swept.lapEnded) break;
        }
      }

      let named: string | null = woken ? event.data.recordId : null;
      let excluded: readonly string[] = [];
      let studies = emptyStudyCounts;
      let rounds = 0;
      let sleeps = 0;
      let stepIndex = 0;

      while (rounds < maximumRounds) {
        const index = stepIndex;
        stepIndex += 1;
        const target = named;
        named = null;
        const excludedNow = excluded;
        const result = await step.run(
          `run-role-talent-study-${index}`,
          async () => {
            const ran = await runRoleTalentStudyStep(
              {
                asOf: database,
                briefSource: database,
                doors: database,
                now: dependencies.now,
                provider,
              },
              { correlationId, excludedStudyIds: excludedNow, studyId: target },
            );
            workflowsLogger.info(
              {
                comparison_companies: ran.counts?.comparisonCompanies ?? null,
                dropped: ran.counts?.droppedCount ?? null,
                early_joiner_asked: ran.counts?.earlyJoinerAsked ?? null,
                early_joiner_known: ran.counts?.earlyJoinerKnown ?? null,
                feeders: ran.counts?.feeders ?? null,
                interrupted: ran.interrupted,
                outcome: ran.outcome,
                result_code: ran.resultCode,
                round: index,
                sample_size: ran.counts?.sampleSize ?? null,
                status: ran.status,
                stop_reason: ran.stopReason,
                study_id: ran.studyId,
                titles: ran.counts?.titles ?? null,
                widened: ran.counts?.widened ?? null,
              },
              "role_talent_study_step",
            );
            return ran;
          },
        );
        studies = Object.freeze({
          ...studies,
          interrupted: studies.interrupted + result.interrupted,
        });

        if (result.outcome === "sleep") {
          sleeps += 1;
          if (result.sleepUntil !== null && sleeps <= maximumSleeps) {
            await step.sleepUntil(
              `wait-for-crustdata-pacing-${index}`,
              new Date(result.sleepUntil),
            );
            // The same study is claimed again: a wait is not a study worked.
            named = result.studyId;
            continue;
          }
          return {
            outcome: "stopped" as const,
            rounds,
            stopReason: "sleep_limit" as const,
            studies,
            sweep,
          };
        }
        rounds += 1;

        if (result.studyId !== null) excluded = [...excluded, result.studyId];
        switch (result.outcome) {
          case "stopped":
            return {
              outcome: "stopped" as const,
              rounds,
              stopReason: result.stopReason,
              studies,
              sweep,
            };
          case "empty":
            if (target === null) {
              return {
                outcome: "done" as const,
                rounds,
                stopReason: "nothing_left" as const,
                studies,
                sweep,
              };
            }
            continue;
          case "busy":
          case "not_due":
          case "not_found":
            continue;
          case "skipped":
            studies = Object.freeze({
              ...studies,
              studiesSkipped: studies.studiesSkipped + 1,
            });
            continue;
          case "ended":
            studies = Object.freeze({
              ...studies,
              studiesEnded: studies.studiesEnded + 1,
            });
            continue;
          case "ran": {
            studies = Object.freeze({
              ...studies,
              completed:
                studies.completed + (result.status === "completed" ? 1 : 0),
              failed: studies.failed + (result.status === "failed" ? 1 : 0),
              studiesQueued:
                studies.studiesQueued + (result.status === "queued" ? 1 : 0),
              studiesRan: studies.studiesRan + 1,
              thin: studies.thin + (result.status === "thin" ? 1 : 0),
            });
            if (
              result.studyId !== null &&
              result.roleId !== null &&
              (result.status === "completed" || result.status === "thin")
            ) {
              const rankedRoleId = result.roleId;
              const rankedStudyId = result.studyId;
              await step.run(
                `request-role-target-ranking-${index}`,
                async () => {
                  const asked = await requestRoleTargetRanking(database, {
                    correlationId,
                    idempotencyKey: `study:${rankedStudyId}`,
                    reason: "study_completed",
                    roleId: rankedRoleId,
                  });
                  workflowsLogger.info(
                    {
                      outcome: asked.outcome,
                      round: index,
                      study_id: rankedStudyId,
                    },
                    "role_talent_study_ranking_request",
                  );
                  return { outcome: asked.outcome };
                },
              );
            }
            const limit = result.peerTrackingCount ?? 0;
            if (
              result.studyId !== null &&
              (result.status === "completed" || result.status === "thin") &&
              limit > 0
            ) {
              const studyId = result.studyId;
              const peers = await step.run(
                `track-role-talent-study-feeders-${index}`,
                async () => {
                  const counts = await trackRoleTalentStudyFeeders(
                    { doors: database, tracking: database },
                    { correlationId, limit, studyId },
                  );
                  workflowsLogger.info(
                    {
                      conflict: counts.conflict,
                      idempotency_conflict: counts.idempotencyConflict,
                      invalid: counts.invalid,
                      limit_reached: counts.limitReached,
                      queued: counts.queued,
                      read: counts.read,
                      round: index,
                      study_id: studyId,
                      tracked: counts.tracked,
                    },
                    "role_talent_study_peers",
                  );
                  return counts;
                },
              );
              studies = addPeers(studies, peers);
            }
            continue;
          }
        }
      }
      return {
        outcome: "stopped" as const,
        rounds,
        stopReason: "round_limit" as const satisfies
          RoleTalentStudyStopReason | "round_limit",
        studies,
        sweep,
      };
    },
  );
}
