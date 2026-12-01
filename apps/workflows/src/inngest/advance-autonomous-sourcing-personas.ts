import { randomUUID } from "node:crypto";

import { cron, eventType, type Inngest } from "inngest";

import {
  advanceAutonomousSourcingPersonaRole,
  advanceAutonomousSourcingPersonaRoles,
  type AutonomousSourcingBriefSnapshotStore,
  type AutonomousSourcingBriefSource,
  type AutonomousSourcingPersonaAdvancePort,
} from "@provena/application";
import {
  autonomousSourcingPersonaAdvanceRequestedEnvelopeSchema,
  autonomousSourcingPersonaAdvanceRequestedEventName,
} from "@provena/contracts";

import { workflowsLogger } from "../observability";

export const autonomousSourcingPersonaAdvanceRequestedEvent = eventType(
  autonomousSourcingPersonaAdvanceRequestedEventName,
  {
    schema: autonomousSourcingPersonaAdvanceRequestedEnvelopeSchema,
    version: "1",
  },
);

/**
 * The next round of a Role of the role_personas persona mode (PRO-800). Every five minutes it visits
 * each switched-on Role of that mode and opens the next threshold round for the ones every rule
 * allows: the 80 percent rule, the existing pauses, a Member's pause and the weekly approval target.
 * A Member's Resume or extra round writes an event, and the same function then visits that one Role
 * at once. The visit reads every rule from PostgreSQL and opens nothing; a Role that is ready is read
 * through its brief and opened by the next-round door, which asks the rules again under the Role's
 * locks. The event's schema is strict, so a malformed envelope fails the run before any step and is
 * never visited. With the gate off the function returns before it reads anything.
 *
 * Concurrency 1 keeps one sweeper: every Role's door takes its locks without waiting and answers busy
 * for a Role a Member holds, so a second sweeper would only repeat the first. Retries 2 cover a crash
 * of a step. A step opens at most one round for a Role and can be repeated safely: the open is keyed
 * by a fresh request, and a round that is already open turns the next visit into a wait, since the
 * state is no longer a threshold start. It is its own function, not part of the enrolment sweep,
 * because the two start different rounds, one for a new Role and one for a Role whose last round was
 * reviewed, and an event wakes only this one. No step result or log line holds a title, a brief or a
 * person: counts and, for a Role that failed, its id and the error's name.
 */
export function createAdvanceAutonomousSourcingPersonas(
  inngest: Inngest,
  database: AutonomousSourcingPersonaAdvancePort &
    AutonomousSourcingBriefSource &
    AutonomousSourcingBriefSnapshotStore,
  rolePersonasEnabled: boolean,
) {
  return inngest.createFunction(
    {
      concurrency: { limit: 1 },
      id: "advance-autonomous-sourcing-personas-v1",
      name: "Advance autonomous sourcing persona rounds",
      retries: 2,
      triggers: [
        autonomousSourcingPersonaAdvanceRequestedEvent,
        cron("*/5 * * * *"),
      ],
    },
    async ({ event, step }) => {
      if (!rolePersonasEnabled) return { enabled: false };
      const dependencies = {
        briefs: { source: database, store: database },
        createRequestKey: randomUUID,
        port: database,
      };

      if (event.name === autonomousSourcingPersonaAdvanceRequestedEventName) {
        // The trigger's schema has validated the envelope: a malformed event never reaches here.
        const { correlationId, roleId } = event.data;
        const visited = await step.run("advance-persona-role", async () => {
          const result = await advanceAutonomousSourcingPersonaRole(
            dependencies,
            { correlationId, roleId },
            { rolePersonasEnabled },
          );
          workflowsLogger.info(
            { outcome: result.outcome, role_id: roleId },
            "autonomous_sourcing_persona_role_advanced",
          );
          return { outcome: result.outcome };
        });
        return { enabled: true, ...visited };
      }

      const swept = await step.run("advance-persona-roles", async () => {
        const result = await advanceAutonomousSourcingPersonaRoles(
          dependencies,
          {
            correlationId: randomUUID(),
            onFailure: (failure) =>
              workflowsLogger.error(
                { error_name: failure.errorName, role_id: failure.roleId },
                "autonomous_sourcing_persona_advance_role_failed",
              ),
            rolePersonasEnabled,
          },
        );
        workflowsLogger.info(
          {
            busy: result.busy,
            failed: result.failed,
            held: result.held,
            not_ready: result.notReady,
            paused: result.paused,
            roles: result.roles,
            skipped: result.skipped,
            started: result.started,
            waiting: result.waiting,
          },
          "autonomous_sourcing_persona_roles_advanced",
        );
        return {
          busy: result.busy,
          failed: result.failed,
          held: result.held,
          not_ready: result.notReady,
          paused: result.paused,
          roles: result.roles,
          skipped: result.skipped,
          started: result.started,
          waiting: result.waiting,
        };
      });
      return { enabled: true, ...swept };
    },
  );
}
