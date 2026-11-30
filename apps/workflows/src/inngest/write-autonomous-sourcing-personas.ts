import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  deadLetterAutonomousSourcingPersonaWriting,
  runAutonomousSourcingPersonaWritingAttemptStep,
  type AutonomousSourcingPersonaSearchHintsPort,
  type AutonomousSourcingPersonaWritingAttemptStepResult,
  type AutonomousSourcingPersonaWritingWorkerPort,
  type AutonomousSourcingRolePersonaWriterAgentPort,
} from "@provena/application";
import {
  autonomousSourcingRolePersonasWriteRequestedEnvelopeSchema,
  autonomousSourcingRolePersonasWriteRequestedEventName,
} from "@provena/contracts";

import { workflowsLogger } from "../observability";
import { settleAutonomousSourcingCycleFailure } from "./run-autonomous-sourcing-cycle";

export const autonomousSourcingRolePersonasWriteRequestedEvent = eventType(
  autonomousSourcingRolePersonasWriteRequestedEventName,
  {
    schema: autonomousSourcingRolePersonasWriteRequestedEnvelopeSchema,
    version: "1",
  },
);

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * PRO-784. Writes a Role's personas for a round: one model call that reads the brief, the offered
 * companies, the lessons, the current personas and the search hints, and a second call, only when
 * code refused the first answer, that repairs it with the reasons. The accepted set is handed to
 * the persona store in one transaction. The run, its job run and this event were written together
 * by the request door before this function existed.
 *
 * Retries are 2 and cover crashes only; the ticket asks for two. Every paid attempt is fenced in
 * PostgreSQL: the AI run is written before the call, so a re-run step never calls the model a
 * second time as the same attempt, a call a crash left behind is charged its reserve by the next
 * claim and never repeated, and a run that has made two paid calls makes no third. The second
 * attempt is its own step, taken only when the first settled as `retry`, so it can start from the
 * repair the first one stored. Concurrency is 2 overall, to bound the model spend of a burst of
 * rounds, and 1 for a Role, which the store's one open run per Role already enforces.
 *
 * Each attempt reads, before its AI run is written, the feedback the persona upkeep froze for the run:
 * the numbers and the rewrite reasons of each persona, as codes and counts. A run no upkeep asked for,
 * such as a Member's, has none and the model sees the stored counters and no reasons.
 *
 * A step holds the brief, the companies, the lessons, the labels and the model's answer, so each
 * attempt is one `step.run`: Inngest persists step inputs and outputs, and the claim token never
 * leaves a step. Step outputs and logs carry ids, codes and counts. A brief, a company, a lesson, a
 * label, a rationale or a hint is never in a step, an event or a log.
 */
export function createWriteAutonomousSourcingPersonas(
  inngest: Inngest,
  database: AutonomousSourcingPersonaWritingWorkerPort,
  agent: AutonomousSourcingRolePersonaWriterAgentPort,
  hints: AutonomousSourcingPersonaSearchHintsPort,
  rolePersonasEnabled: boolean,
) {
  const attempt = async (
    runId: string,
  ): Promise<AutonomousSourcingPersonaWritingAttemptStepResult> => {
    const result = await runAutonomousSourcingPersonaWritingAttemptStep(
      { agent, doors: database, hints, rolePersonasEnabled },
      { runId },
    );
    if (result.outcome === "busy") {
      if (result.retryAt === null) {
        throw new Error("autonomous_sourcing_persona_writing_busy");
      }
      throw new RetryAfterError(
        "autonomous_sourcing_persona_writing_busy",
        afterLease(result.retryAt),
      );
    }
    workflowsLogger.info(
      {
        agent_called: result.agentCalled,
        counts: result.counts,
        error_code: result.errorCode,
        feedback_loaded: result.feedbackLoaded,
        hints_unavailable: result.hintsUnavailable,
        lessons_for_inactive_personas: result.lessonsForInactivePersonas,
        outcome: result.outcome,
        run_id: runId,
      },
      "autonomous_sourcing_persona_writing_attempt_step",
    );
    return result;
  };

  return inngest.createFunction(
    {
      concurrency: [{ limit: 2 }, { key: "event.data.roleId", limit: 1 }],
      id: "write-autonomous-sourcing-personas-v1",
      name: "Write a Role's autonomous sourcing personas",
      // The same wait through a live lease as a cycle's: a claimant that finishes during the wait
      // wins, and an abandoned final claim becomes visible as retries exhausted instead of a run
      // that stays writing.
      onFailure: async ({ event, step }) => {
        return settleAutonomousSourcingCycleFailure(
          (attemptNumber) => {
            const suffix =
              attemptNumber === 0 ? "" : `-after-lease-${attemptNumber}`;
            return step.run(
              `dead-letter-autonomous-sourcing-persona-writing${suffix}`,
              () =>
                deadLetterAutonomousSourcingPersonaWriting(
                  database,
                  event.data.event.data,
                ),
            );
          },
          (date, attemptNumber) =>
            step.sleepUntil(
              attemptNumber === 0
                ? "wait-for-autonomous-sourcing-persona-writing-lease"
                : `wait-for-autonomous-sourcing-persona-writing-lease-${attemptNumber}`,
              date,
            ),
        );
      },
      retries: 2,
      triggers: [autonomousSourcingRolePersonasWriteRequestedEvent],
    },
    async ({ event, step }) => {
      const runId = event.data.recordId;

      const first = await step.run("write-personas-attempt-1", () =>
        attempt(runId),
      );
      if (first.outcome !== "retry") {
        return { errorCode: first.errorCode, outcome: first.outcome, runId };
      }

      const second = await step.run("write-personas-attempt-2", () =>
        attempt(runId),
      );
      // The door ends the run on a second refused answer, so a run asked for again after that is a
      // database that broke its own rule: fail the step and let the retries and the dead letter
      // settle the run.
      if (second.outcome === "retry") {
        throw new Error("autonomous_sourcing_persona_writing_retried_twice");
      }
      return { errorCode: second.errorCode, outcome: second.outcome, runId };
    },
  );
}
