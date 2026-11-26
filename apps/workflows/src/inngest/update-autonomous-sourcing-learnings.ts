import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  deadLetterAutonomousSourcingLearningRun,
  runAutonomousSourcingLearningAttemptStep,
  type AutonomousSourcingLearningAgentPort,
  type AutonomousSourcingLearningAttemptStepResult,
  type AutonomousSourcingLearningRunWorkerPort,
} from "@provena/application";
import {
  autonomousSourcingLearningsUpdateRequestedEnvelopeSchema,
  autonomousSourcingLearningsUpdateRequestedEventName,
} from "@provena/contracts";

import { workflowsLogger } from "../observability";
import { settleAutonomousSourcingCycleFailure } from "./run-autonomous-sourcing-cycle";

export const autonomousSourcingLearningsUpdateRequestedEvent = eventType(
  autonomousSourcingLearningsUpdateRequestedEventName,
  {
    schema: autonomousSourcingLearningsUpdateRequestedEnvelopeSchema,
    version: "1",
  },
);

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * PRO-647. Drafts a Role's learnings from the decisions its Members made since
 * the last learnings version: one agent call, or two when the first answer is not
 * valid, and a new `agent` learnings version when the answer passes the code
 * checks and the database's own. The run was written, with the decisions the agent
 * reads, by the cron's enqueue door before this event existed.
 *
 * Retries are 3 and cover crashes only. Every paid attempt is fenced in
 * PostgreSQL: the AI run is written before the call, so a re-run step never calls
 * the agent a second time as the same attempt, a call a crash left behind is
 * charged its reserve by the next claim and never repeated, and a run that has
 * made two paid calls makes no third. A second attempt is its own step, taken
 * only when the first settled as `retry`. One run per Role at a time.
 *
 * A step holds the decisions, their notes and the agent's answer, so each attempt
 * is one `step.run`: Inngest persists step inputs and outputs, and the claim token
 * never leaves a step. Step outputs and logs carry ids, codes and counts. A
 * decision, a note, a Role Brain item or a line is never in a step, an event or a
 * log.
 */
export function createUpdateAutonomousSourcingLearnings(
  inngest: Inngest,
  database: AutonomousSourcingLearningRunWorkerPort,
  agent: AutonomousSourcingLearningAgentPort,
) {
  const attempt = async (
    runId: string,
  ): Promise<AutonomousSourcingLearningAttemptStepResult> => {
    const result = await runAutonomousSourcingLearningAttemptStep(
      { agent, doors: database },
      { runId },
    );
    if (result.outcome === "busy") {
      if (result.retryAt === null) {
        throw new Error("autonomous_sourcing_learning_run_busy");
      }
      throw new RetryAfterError(
        "autonomous_sourcing_learning_run_busy",
        afterLease(result.retryAt),
      );
    }
    workflowsLogger.info(
      {
        agent_called: result.agentCalled,
        counts: result.counts,
        error_code: result.errorCode,
        outcome: result.outcome,
        run_id: runId,
      },
      "autonomous_sourcing_learning_attempt_step",
    );
    return result;
  };

  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      id: "update-autonomous-sourcing-learnings-v1",
      name: "Update a Role's autonomous sourcing learnings",
      // The same wait through a live lease as a cycle's: a claimant that finishes
      // during the wait wins, and an abandoned final claim becomes visible as
      // retries exhausted instead of a run that stays drafting.
      onFailure: async ({ event, step }) => {
        return settleAutonomousSourcingCycleFailure(
          (attemptNumber) => {
            const suffix =
              attemptNumber === 0 ? "" : `-after-lease-${attemptNumber}`;
            return step.run(
              `dead-letter-autonomous-sourcing-learning-run${suffix}`,
              () =>
                deadLetterAutonomousSourcingLearningRun(
                  database,
                  event.data.event.data,
                ),
            );
          },
          (date, attemptNumber) =>
            step.sleepUntil(
              attemptNumber === 0
                ? "wait-for-autonomous-sourcing-learning-run-lease"
                : `wait-for-autonomous-sourcing-learning-run-lease-${attemptNumber}`,
              date,
            ),
        );
      },
      retries: 3,
      triggers: [autonomousSourcingLearningsUpdateRequestedEvent],
    },
    async ({ event, step }) => {
      const runId = event.data.recordId;

      const first = await step.run("draft-learnings-attempt-1", () =>
        attempt(runId),
      );
      if (first.outcome !== "retry") {
        return { errorCode: first.errorCode, outcome: first.outcome, runId };
      }

      const second = await step.run("draft-learnings-attempt-2", () =>
        attempt(runId),
      );
      // The door ends the run on a second invalid answer, so a run asked for
      // again after that is a database that broke its own rule: fail the step and
      // let the retries and the dead letter settle the run.
      if (second.outcome === "retry") {
        throw new Error("autonomous_sourcing_learning_run_retried_twice");
      }
      return { errorCode: second.errorCode, outcome: second.outcome, runId };
    },
  );
}
