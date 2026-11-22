import { randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  enqueueDueAutonomousSourcingLearningRuns,
  type AutonomousSourcingLearningRunWorkerPort,
} from "@provena/application";

import { workflowsLogger } from "../observability";

/**
 * PRO-647. The autonomous sourcing cron: every five minutes it queues one learning
 * run for each Role that is due, at most a batch. The enqueue door decides what is
 * due from PostgreSQL and queues nothing while the learning prompt is not active,
 * so a deployment that ships the prompt inactive spends nothing.
 *
 * Concurrency 1 keeps one sweeper at a time and the door's `skip locked` is the
 * second guard; retries 2 cover a crash of a step that only writes durable intent.
 * A replayed tick queues nothing twice, because a Role with a run in flight is not
 * due. The step returns a count: no Role id, decision or line is in a step or a
 * log.
 *
 * PRO-649 adds its own step after this one and widens the `Pick` of the database
 * port it takes; the function id stays.
 */
export function createAdvanceAutonomousSourcing(
  inngest: Inngest,
  database: Pick<
    AutonomousSourcingLearningRunWorkerPort,
    "enqueueDueAutonomousSourcingLearningRuns"
  >,
) {
  return inngest.createFunction(
    {
      concurrency: { limit: 1 },
      id: "advance-autonomous-sourcing-v1",
      name: "Advance autonomous sourcing",
      retries: 2,
      triggers: [cron("*/5 * * * *")],
    },
    async ({ step }) =>
      step.run("enqueue-due-learning-runs", async () => {
        const result = await enqueueDueAutonomousSourcingLearningRuns(
          database,
          { correlationId: randomUUID() },
        );
        workflowsLogger.info(
          { enqueued_count: result.enqueuedCount },
          "autonomous_sourcing_learning_runs_enqueued",
        );
        return { enqueued_count: result.enqueuedCount };
      }),
  );
}
