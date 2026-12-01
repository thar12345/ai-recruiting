import { randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  enrolAutonomousSourcingRoles,
  openAutonomousSourcingFirstRounds,
  type AutonomousSourcingBriefSnapshotStore,
  type AutonomousSourcingBriefSource,
  type AutonomousSourcingPersonaCycleWorkerPort,
  type AutonomousSourcingStartWorkerPort,
} from "@provena/application";

import { workflowsLogger } from "../observability";

/**
 * The automatic start (PRO-790): every five minutes it starts the Roles that are new since the
 * policy's go-live date and opens the first round of every start whose target list build has ended.
 * Both halves decide everything from PostgreSQL: the first lists only active Roles with no settings
 * row created on or after the date, so while the date is unset it starts nothing, and a Role with
 * settings of either mode, a Member's switch-off included, is never listed again; the second only
 * attempts starts the first half or a Member wrote. With the gate off the function returns before
 * it reads anything.
 *
 * Concurrency 1 keeps one sweeper: every Role's door takes its locks without waiting and answers
 * busy for a Role a Member holds, so a second sweeper would only repeat what the first is doing.
 * Retries 2 cover a crash of a step, and both steps write only durable intent and are idempotent by
 * state: a started Role has settings and is not listed again, and a start's first round is keyed by
 * the start's id, so a repeat of an attempt that opened a round replays it. Enrolling comes first
 * because a start's build cannot end in the same pass, so the order changes no outcome; a failure of
 * the second step is retried by itself and does not repeat the first. No step result or log line
 * holds a title, a brief or a person: counts and, for a Role that failed, its id and the error's
 * name.
 */
export function createEnrolAutonomousSourcingRoles(
  inngest: Inngest,
  database: AutonomousSourcingStartWorkerPort &
    AutonomousSourcingBriefSource &
    AutonomousSourcingBriefSnapshotStore &
    Pick<
      AutonomousSourcingPersonaCycleWorkerPort,
      "openAutonomousSourcingPersonaCycle"
    >,
  rolePersonasEnabled: boolean,
) {
  return inngest.createFunction(
    {
      concurrency: { limit: 1 },
      id: "enrol-autonomous-sourcing-roles-v1",
      name: "Enrol new Roles in autonomous sourcing",
      retries: 2,
      triggers: [cron("*/5 * * * *")],
    },
    async ({ step }) => {
      if (!rolePersonasEnabled) return { enabled: false };
      const enrolled = await step.run("enrol-new-roles", async () => {
        const result = await enrolAutonomousSourcingRoles(
          { briefs: database, starts: database },
          {
            correlationId: randomUUID(),
            onFailure: (failure) =>
              workflowsLogger.error(
                { error_name: failure.errorName, role_id: failure.roleId },
                "autonomous_sourcing_enrolment_role_failed",
              ),
          },
        );
        workflowsLogger.info(
          {
            busy: result.busy,
            candidates: result.candidates,
            failed: result.failed,
            not_ready_parts: result.notReadyParts,
            refused: result.refused,
            skipped_not_ready: result.skippedNotReady,
            started: result.started,
          },
          "autonomous_sourcing_roles_enrolled",
        );
        return {
          busy: result.busy,
          candidates: result.candidates,
          failed: result.failed,
          refused: result.refused,
          skipped_not_ready: result.skippedNotReady,
          started: result.started,
        };
      });
      const opened = await step.run("open-first-rounds", async () => {
        const result = await openAutonomousSourcingFirstRounds(
          {
            cycleStart: {
              briefs: { source: database, store: database },
              doors: database,
            },
            starts: database,
          },
          {
            correlationId: randomUUID(),
            onFailure: (failure) =>
              workflowsLogger.error(
                { error_name: failure.errorName, role_id: failure.roleId },
                "autonomous_sourcing_first_round_failed",
              ),
            rolePersonasEnabled,
          },
        );
        workflowsLogger.info(
          {
            already_settled: result.alreadySettled,
            cancelled: result.cancelled,
            failed: result.failed,
            first_rounds_opened: result.opened,
            starts: result.starts,
            stopped_by_gate: result.stoppedByGate,
            superseded: result.superseded,
            waiting: result.waiting,
          },
          "autonomous_sourcing_first_rounds_opened",
        );
        return {
          first_round_already_settled: result.alreadySettled,
          first_round_cancelled: result.cancelled,
          first_round_failed: result.failed,
          first_round_opened: result.opened,
          first_round_starts: result.starts,
          first_round_superseded: result.superseded,
          first_round_waiting: result.waiting,
        };
      });
      return { enabled: true, ...enrolled, ...opened };
    },
  );
}
