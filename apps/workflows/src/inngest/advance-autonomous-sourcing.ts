import { randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  advanceAutonomousSourcing,
  enqueueDueAutonomousSourcingLearningRuns,
  raiseAutonomousSourcingRoleBrainSuggestions,
  type AutonomousSourcingAdvanceWorkerPort,
  type AutonomousSourcingLearningRunWorkerPort,
  type AutonomousSourcingRoleBrainSuggestionsWorkerPort,
} from "@provena/application";

import { workflowsLogger } from "../observability";

/**
 * The autonomous sourcing cron: every five minutes it queues one learning run for
 * each Role that is due (PRO-647), then visits every switched-on Role (PRO-649):
 * a Role is paused for the first reason that holds, has a pause cleared when its
 * cause is gone, waits, or has its next cycle opened. The doors decide everything
 * from PostgreSQL. The learning step queues nothing while the learning prompt is not
 * active, and the advance step opens a cycle only for a Role that is switched on and
 * ready, so a deployment spends nothing for a Role no Member switched on.
 *
 * Concurrency 1 keeps one sweeper at a time. Each Role's visit is its own door call
 * and its own transaction, and a visit never waits for a Role a Member holds: it
 * answers busy and the next tick visits it again. Retries 2 cover a crash of a step
 * that only writes durable intent; a replayed tick queues and opens nothing twice,
 * because a Role with a run in flight is not due and a Role with a cycle open waits.
 * The learning step comes first, so a run it queues is seen by the advance step in
 * the same tick, and the Role's next cycle waits for it. Each step returns counts: no
 * Role id, decision or line is in a step result. A visit that throws is counted and
 * logged by Role id and error class only.
 *
 * The last step looks for Roles whose Members keep disagreeing with the judge and
 * raises Role Brain suggestions (PRO-650). It reads decisions and judgements and no
 * prompt, so it runs whether or not the learning prompt is active, and it takes the
 * same Company, Role and Role Brain locks as a visit without waiting for any. It comes
 * after the other two because it is the only one that writes nothing the engine acts
 * on: a failure of it is retried by itself, and the queued runs and the opened cycles
 * of the earlier steps are already recorded and are not run again.
 */
export function createAdvanceAutonomousSourcing(
  inngest: Inngest,
  database: Pick<
    AutonomousSourcingLearningRunWorkerPort,
    "enqueueDueAutonomousSourcingLearningRuns"
  > &
    Pick<
      AutonomousSourcingAdvanceWorkerPort,
      "advanceAutonomousSourcingRole" | "listAutonomousSourcingRolesToAdvance"
    > &
    Pick<
      AutonomousSourcingRoleBrainSuggestionsWorkerPort,
      "raiseAutonomousSourcingRoleBrainSuggestions"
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
    async ({ step }) => {
      const enqueued = await step.run("enqueue-due-learning-runs", async () => {
        const result = await enqueueDueAutonomousSourcingLearningRuns(
          database,
          { correlationId: randomUUID() },
        );
        workflowsLogger.info(
          { enqueued_count: result.enqueuedCount },
          "autonomous_sourcing_learning_runs_enqueued",
        );
        return { enqueued_count: result.enqueuedCount };
      });
      const advanced = await step.run(
        "advance-autonomous-sourcing",
        async () => {
          const result = await advanceAutonomousSourcing(database, {
            correlationId: randomUUID(),
            onFailure: (failure) =>
              workflowsLogger.error(
                { error_name: failure.errorName, role_id: failure.roleId },
                "autonomous_sourcing_advance_role_failed",
              ),
          });
          workflowsLogger.info(
            {
              busy: result.busy,
              cleared: result.cleared,
              failed: result.failed,
              paused: result.paused,
              roles: result.roles,
              started: result.started,
              waiting: result.waiting,
            },
            "autonomous_sourcing_advanced",
          );
          return {
            busy: result.busy,
            cleared: result.cleared,
            failed: result.failed,
            paused: result.paused,
            roles: result.roles,
            started: result.started,
            waiting: result.waiting,
          };
        },
      );
      const suggested = await step.run(
        "raise-role-brain-suggestions",
        async () => {
          const result = await raiseAutonomousSourcingRoleBrainSuggestions(
            database,
            { correlationId: randomUUID() },
          );
          workflowsLogger.info(
            {
              evidence_added_count: result.evidenceAdded,
              out_of_date_count: result.outOfDate,
              raised_count: result.raised,
              roles_checked: result.rolesChecked,
            },
            "autonomous_sourcing_role_brain_suggestions_raised",
          );
          return {
            out_of_date_count: result.outOfDate,
            raised_count: result.raised,
            roles_checked: result.rolesChecked,
          };
        },
      );
      return { ...enqueued, ...advanced, ...suggested };
    },
  );
}
