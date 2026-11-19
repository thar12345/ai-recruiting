import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  checkAutonomousSourcingPersonaPrompt,
  deadLetterAutonomousSourcingCycle,
  finalizeAutonomousSourcingCycleStep,
  runAutonomousSourcingPersonaStep,
  runAutonomousSourcingTargetStep,
  type AutonomousSourcingCycleWorkerPort,
  type AutonomousSourcingPersonaAgentPort,
  type AutonomousSourcingPersonaWorkerPort,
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
  AutonomousSourcingPersonaWorkerPort &
  SourcingChatExaAdmission;

/**
 * Each round is one step of at most about 200 seconds of lookups, so a cycle of
 * the most companies one cycle reads (50) fits several rounds. A cycle still
 * unfinished after the last round ends with `lookup_budget_exhausted`, and its
 * remaining companies wait for the next cycle.
 */
const maximumTargetRounds = 4;

/**
 * Each persona round is one step of at most about 200 seconds of agent calls, so
 * a cycle of the most companies one cycle plans (200) fits several rounds. A
 * cycle still unfinished after the last round ends with
 * `persona_budget_exhausted`, and the companies left are recorded as not reached.
 */
const maximumPersonaRounds = 6;

/**
 * A target stop that ends the whole cycle: the switch is off, the Role is
 * inactive or a cap is reached, so no persona call may follow. Every other target
 * stop (the provider, or a spent lookup budget) leaves identified companies that
 * can still get a persona.
 */
const hardTargetStopReasons: ReadonlySet<AutonomousSourcingStopReason> =
  new Set([
    "not_enabled",
    "role_inactive",
    "cycle_cap_reached",
    "monthly_cap_reached",
  ]);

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
 * PRO-632, PRO-633. One manual autonomous sourcing cycle as far as its personas.
 * The first step checks the persona prompt: with none active the cycle ends as
 * not available before any lookup or model call is paid for. Otherwise the
 * companies of the Role's approved Role Brain are looked up in Exa, the persona
 * agent writes one search persona for each company the cycle plans, and the
 * cycle is finalized. Searches and judging are inserted between the persona
 * rounds and the final step by later tickets.
 *
 * Retries are 3 and cover crashes only. Every paid lookup and every paid persona
 * attempt is fenced in PostgreSQL: the intent is written before the provider is
 * called, so a re-run step never sends a company twice as the same attempt, and
 * one a crash left behind is settled as interrupted by the next claim.
 * Concurrency is one cycle per Role, with two cycles at a time overall because
 * each holds a provider gate slot.
 *
 * The claim token never leaves a step. Each round claims, works, and releases;
 * the final step claims again and finalizes. Step outputs carry ids, counts and
 * codes: a company's text and a persona are reloaded from PostgreSQL inside the
 * claim and never carried by a step.
 */
export function createRunAutonomousSourcingCycle(
  inngest: Inngest,
  database: AutonomousSourcingCycleWorkerStore,
  companyLookup: SourcingCompanyLookupPort,
  personaAgent: AutonomousSourcingPersonaAgentPort,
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

      // With no active persona prompt the cycle ends as not available: nothing
      // is looked up, nothing is called, and nothing is spent.
      const gate = await step.run("check-persona-prompt", async () => {
        const outcome = await checkAutonomousSourcingPersonaPrompt(database, {
          cycleId,
        });
        workflowsLogger.info(
          { cycle_id: cycleId, outcome },
          "autonomous_sourcing_cycle_persona_gate",
        );
        return { outcome };
      });
      if (gate.outcome === "stale" || gate.outcome === "not_found") {
        return { cycleId, outcome: gate.outcome, stopReason: null };
      }
      if (gate.outcome === "unavailable") {
        stopReason = "persona_prompt_unavailable";
      }

      for (let round = 0; gate.outcome === "available"; round += 1) {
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

      // A switch, a Role or a cap that stopped the lookups stops the personas too.
      const personasMayRun =
        gate.outcome === "available" &&
        (stopReason === null || !hardTargetStopReasons.has(stopReason));
      for (let round = 0; personasMayRun; round += 1) {
        const written = await step.run(`write-personas-${round}`, async () => {
          const attempt = await runAutonomousSourcingPersonaStep(
            { agent: personaAgent, doors: database },
            { cycleId },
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
              attempts: attempt.attempts,
              cycle_id: cycleId,
              drafted: attempt.drafted,
              outcome: attempt.outcome,
              pending: attempt.pending,
              round,
              skipped: attempt.skipped,
              stop_reason: attempt.stopReason,
            },
            "autonomous_sourcing_cycle_persona_step",
          );
          return attempt;
        });

        if (written.outcome === "stale" || written.outcome === "not_found") {
          return {
            cycleId,
            outcome: written.outcome,
            stopReason: written.stopReason,
          };
        }
        if (written.outcome === "personas_done") {
          // A persona stop replaces a provider stop from the lookups.
          if (written.stopReason !== null) stopReason = written.stopReason;
          break;
        }
        if (round + 1 >= maximumPersonaRounds) {
          stopReason = "persona_budget_exhausted";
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
