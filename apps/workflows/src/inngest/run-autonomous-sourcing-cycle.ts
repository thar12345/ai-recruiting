import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  deadLetterAutonomousSourcingCycle,
  finalizeAutonomousSourcingCycleStep,
  runAutonomousSourcingTargetStep,
  type AutonomousSourcingCycleWorkerPort,
  type AutonomousSourcingStopReason,
  type DeadLetterAutonomousSourcingCyclePortResult,
  type SourcingChatExaAdmission,
  type SourcingCompanyLookupPort,
} from "@provena/application";
import {
  autonomousSourcingCycleRequestedEnvelopeSchema,
  autonomousSourcingCycleRequestedEventName,
} from "@provena/contracts";

import { workflowsLogger } from "../observability";

export const autonomousSourcingCycleRequestedEvent = eventType(
  autonomousSourcingCycleRequestedEventName,
  { schema: autonomousSourcingCycleRequestedEnvelopeSchema, version: "1" },
);

type AutonomousSourcingCycleWorkerStore = AutonomousSourcingCycleWorkerPort &
  SourcingChatExaAdmission;

/**
 * Each round is one step of at most about 200 seconds of lookups, so a cycle of
 * the most companies one cycle reads (50) fits several rounds. A cycle still
 * unfinished after the last round ends with `lookup_budget_exhausted`, and its
 * remaining companies wait for the next cycle.
 */
const maximumTargetRounds = 4;

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * A failure handler has one SDK attempt. While the cycle's job run still holds a
 * live claim it waits through each lease before terminalising, so a claimant that
 * finishes during the wait wins and an abandoned final claim becomes visible as
 * retries exhausted instead of a cycle that never ends.
 */
export async function settleAutonomousSourcingCycleFailure(
  deadLetter: (
    attempt: number,
  ) => Promise<DeadLetterAutonomousSourcingCyclePortResult>,
  sleepUntil: (date: Date, attempt: number) => Promise<unknown>,
) {
  for (let attempt = 0; ; attempt += 1) {
    const result = await deadLetter(attempt);
    if (result.outcome !== "busy") return result;
    await sleepUntil(afterLease(result.retryAt), attempt);
  }
}

/**
 * PRO-632. One manual autonomous sourcing cycle as far as its target list: the
 * companies of the Role's approved Role Brain are looked up in Exa and the cycle
 * is finalized. Personas, searches and judging are inserted between the rounds
 * and the final step by later tickets.
 *
 * Retries are 3 and cover crashes only. Every paid lookup is fenced in
 * PostgreSQL: the intent is written before the provider is called, so a re-run
 * step never sends a company twice, and a lookup a crash left behind is settled
 * as interrupted by the next claim. Concurrency is one cycle per Role, with two
 * cycles at a time overall because each holds a provider gate slot.
 *
 * The claim token never leaves a step. Each round claims, looks up, and releases;
 * the final step claims again and finalizes. Step outputs carry ids, counts and
 * codes: a company's text is reloaded from PostgreSQL inside the claim.
 */
export function createRunAutonomousSourcingCycle(
  inngest: Inngest,
  database: AutonomousSourcingCycleWorkerStore,
  companyLookup: SourcingCompanyLookupPort,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 2 }, { key: "event.data.roleId", limit: 1 }],
      id: "run-autonomous-sourcing-cycle-v1",
      name: "Run an autonomous sourcing cycle",
      onFailure: async ({ event, step }) => {
        return settleAutonomousSourcingCycleFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(
              `dead-letter-autonomous-sourcing-cycle${suffix}`,
              () =>
                deadLetterAutonomousSourcingCycle(
                  database,
                  event.data.event.data,
                ),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-autonomous-sourcing-cycle-lease"
                : `wait-for-autonomous-sourcing-cycle-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 3,
      triggers: [autonomousSourcingCycleRequestedEvent],
    },
    async ({ event, step }) => {
      const cycleId = event.data.recordId;
      let stopReason: AutonomousSourcingStopReason | null = null;

      for (let round = 0; ; round += 1) {
        const built = await step.run(`build-target-list-${round}`, async () => {
          const attempt = await runAutonomousSourcingTargetStep(
            { admission: database, doors: database, lookup: companyLookup },
            { correlationId: event.data.correlationId, cycleId },
          );
          if (attempt.outcome === "busy") {
            if (attempt.retryAt === null) {
              throw new Error("autonomous_sourcing_cycle_claim_busy");
            }
            throw new RetryAfterError(
              "autonomous_sourcing_cycle_claim_busy",
              afterLease(attempt.retryAt),
            );
          }
          workflowsLogger.info(
            {
              cycle_id: cycleId,
              lookups_sent: attempt.lookupsSent,
              outcome: attempt.outcome,
              pending: attempt.pending,
              resolved: attempt.resolved,
              round,
              stop_reason: attempt.stopReason,
              unresolved: attempt.unresolved,
            },
            "autonomous_sourcing_cycle_target_step",
          );
          return attempt;
        });

        // A claim that found the cycle gone or already ended, and a cycle the
        // provider's refusal failed, are terminal: nothing is left to finalize.
        if (
          built.outcome === "stale" ||
          built.outcome === "not_found" ||
          built.outcome === "cycle_failed"
        ) {
          return {
            cycleId,
            outcome: built.outcome,
            stopReason: built.stopReason,
          };
        }
        if (built.outcome === "targets_done") {
          stopReason = built.stopReason;
          break;
        }
        if (round + 1 >= maximumTargetRounds) {
          stopReason = "lookup_budget_exhausted";
          break;
        }
      }

      return step.run("finalize-cycle", async () => {
        const finalized = await finalizeAutonomousSourcingCycleStep(database, {
          cycleId,
          stopReason,
        });
        if (finalized.outcome === "busy") {
          throw new RetryAfterError(
            "autonomous_sourcing_cycle_claim_busy",
            afterLease(finalized.retryAt),
          );
        }
        workflowsLogger.info(
          {
            cycle_id: cycleId,
            outcome: finalized.outcome,
            stop_reason: stopReason,
          },
          "autonomous_sourcing_cycle_finalized",
        );
        return { cycleId, ...finalized, stopReason };
      });
    },
  );
}
