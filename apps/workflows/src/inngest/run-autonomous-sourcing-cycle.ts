import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  checkAutonomousSourcingPersonaPrompt,
  deadLetterAutonomousSourcingCycle,
  finalizeAutonomousSourcingCycleStep,
  pinAutonomousSourcingJudgementPrompt,
  runAutonomousSourcingJudgementStep,
  runAutonomousSourcingPersonaStep,
  runAutonomousSourcingSearchStep,
  runAutonomousSourcingStageStep,
  runAutonomousSourcingTargetStep,
  type AutonomousSourcingCycleWorkerPort,
  type AutonomousSourcingJudgementWorkerPort,
  type AutonomousSourcingPersonaAgentPort,
  type AutonomousSourcingPersonaWorkerPort,
  type AutonomousSourcingProfileJudgePort,
  type AutonomousSourcingSearchWorkerPort,
  type AutonomousSourcingStageWorkerPort,
  type AutonomousSourcingStopReason,
  type CompanyGrowthPort,
  type DeadLetterAutonomousSourcingCyclePortResult,
  type ExaSourcingRunSearchPort,
  type SourcingChatExaAdmission,
  type SourcingCompanyLookupPort,
  type SourcingExaRunScanStore,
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
  AutonomousSourcingSearchWorkerPort &
  AutonomousSourcingJudgementWorkerPort &
  AutonomousSourcingStageWorkerPort &
  SourcingChatExaAdmission &
  Pick<
    SourcingExaRunScanStore,
    | "admitExaRequest"
    | "ensureGlobalProviderConnectionId"
    | "recordExaRateCooldown"
  >;

/**
 * Each round is one step of at most about 200 seconds of lookups, so a cycle of
 * the most companies one cycle reads (50) fits several rounds. A cycle still
 * unfinished after the last round ends with `lookup_budget_exhausted`, and its
 * remaining companies wait for the next cycle.
 */
const maximumTargetRounds = 4;

/**
 * The stage lookups of the targets run in rounds of their own: the first reads the
 * facts of each company, and a company whose headcount is above the client's gets its
 * growth read in the next. A cycle still unfinished after the last round plans without
 * them: a company with no facts is held, and the next cycle looks it up again.
 */
const maximumTargetStageRounds = 4;

/**
 * The same for the current employers of the people the searches found. A person whose
 * employer has no facts yet is not judged, and stays waiting for the next cycle.
 */
const maximumEmployerStageRounds = 6;

/**
 * Each persona round is one step of at most about 200 seconds of agent calls, so
 * a cycle of the most companies one cycle plans (200) fits several rounds. A
 * cycle still unfinished after the last round ends with
 * `persona_budget_exhausted`, and the companies left are recorded as not reached.
 */
const maximumPersonaRounds = 6;

/**
 * Each search round is one step of at most about 200 seconds of searches, so a
 * cycle of the most companies one cycle plans (200) would not fit, but the
 * default policy's 15 do. A cycle still unfinished after the last round ends
 * with `search_budget_exhausted`, and the searches left are recorded as not
 * reached.
 */
const maximumSearchRounds = 20;

/**
 * How many times the engine sleeps five minutes for a normal sourcing search on
 * the Role to finish before it gives up and completes the cycle.
 */
const maximumSearchWaits = 12;

/**
 * Each judge round is one step of up to four batches of about 150 seconds of
 * model calls at once, so the most results one cycle plans (750 at the default
 * policy) fit well inside forty rounds. A cycle still unfinished after the last
 * round ends with `judge_budget_exhausted`, and the batches left are recorded as
 * not reached and judged by the next cycle.
 */
const maximumJudgeRounds = 40;

/**
 * A stop that is kept as the cycle's reason when the judge stage stops for
 * another one: the switch is off, the Role is inactive, a cap is reached, or the
 * persona prompt is not available. A softer earlier stop (the provider, a spent
 * budget, an unavailable agent, a search wait) is replaced by the judge's own.
 */
const hardJudgeStopReasons: ReadonlySet<AutonomousSourcingStopReason> = new Set(
  [
    "not_enabled",
    "role_inactive",
    "cycle_cap_reached",
    "monthly_cap_reached",
    "persona_prompt_unavailable",
  ],
);

/**
 * A stop that ends the whole cycle before any search: the switch is off, the
 * Role is inactive, a cap is reached, or the persona prompt is not available.
 * Every other earlier stop (the provider, a spent budget, an unavailable agent)
 * leaves companies with a ready persona that can still be searched.
 */
const hardSearchStopReasons: ReadonlySet<AutonomousSourcingStopReason> =
  new Set([
    "not_enabled",
    "role_inactive",
    "cycle_cap_reached",
    "monthly_cap_reached",
    "persona_prompt_unavailable",
  ]);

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
 * PRO-632, PRO-633, PRO-634, PRO-635. One manual autonomous sourcing cycle, from
 * its target list to the judged profiles.
 * The first steps check the persona prompt and pin the judge prompt: with either
 * not active the cycle ends as not available before any lookup or model call is
 * paid for. Otherwise the companies of the Role's approved Role Brain are looked
 * up in Exa, the persona agent writes one search persona for each company the
 * cycle plans, one capped Exa people search runs for each persona, the judge
 * reads every stored profile that waits against the pinned Role Brain, and the
 * cycle is finalized. A normal sourcing search active on the Role makes the
 * search rounds wait. Judging runs after a switch-off or a cap too, because the
 * profiles are already paid for; only an inactive Role or a prompt that is not
 * active skips it.
 *
 * Retries are 3 and cover crashes only. Every paid lookup, persona attempt,
 * search and judge call is fenced in PostgreSQL: the intent is written before the
 * provider is called, so a re-run step never sends one twice as the same attempt,
 * and one a crash left behind is settled as interrupted by the next claim.
 * Concurrency is one cycle per Role, with two cycles at a time overall because
 * each holds a provider gate slot.
 *
 * The claim token never leaves a step. Each round claims, works, and releases;
 * the final step claims again and finalizes. Step outputs carry ids, counts and
 * codes: a company's text and a persona are reloaded from PostgreSQL inside the
 * claim and never carried by a step, and a judge's reason and evidence are never
 * read here at all.
 */
export function createRunAutonomousSourcingCycle(
  inngest: Inngest,
  database: AutonomousSourcingCycleWorkerStore,
  companyLookup: SourcingCompanyLookupPort,
  personaAgent: AutonomousSourcingPersonaAgentPort,
  peopleSearch: ExaSourcingRunSearchPort,
  profileJudge: AutonomousSourcingProfileJudgePort,
  companyGrowth: CompanyGrowthPort,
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

      // The judge prompt is pinned now so every batch of the cycle reads one
      // version, and so a cycle that could not judge what it finds spends nothing
      // on finding it.
      let judgementPromptAvailable = false;
      if (gate.outcome === "available") {
        const pinned = await step.run("pin-judgement-prompt", async () => {
          const outcome = await pinAutonomousSourcingJudgementPrompt(database, {
            cycleId,
          });
          workflowsLogger.info(
            { cycle_id: cycleId, outcome },
            "autonomous_sourcing_cycle_judgement_gate",
          );
          return { outcome };
        });
        if (pinned.outcome === "stale" || pinned.outcome === "not_found") {
          return { cycleId, outcome: pinned.outcome, stopReason: null };
        }
        judgementPromptAvailable = pinned.outcome === "available";
        if (pinned.outcome === "unavailable") {
          stopReason = "judge_prompt_unavailable";
        }
      }

      const stagesMayRun =
        gate.outcome === "available" && judgementPromptAvailable;
      for (let round = 0; stagesMayRun; round += 1) {
        const built = await step.run(`build-target-list-${round}`, async () => {
          const attempt = await runAutonomousSourcingTargetStep(
            {
              admission: database,
              doors: database,
              lookup: companyLookup,
              stage: database,
            },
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

      // A switch, a Role or a cap that stopped the lookups stops the stage lookups and
      // the personas too.
      const targetStageMayRun =
        stagesMayRun &&
        (stopReason === null || !hardTargetStopReasons.has(stopReason));
      for (let round = 0; targetStageMayRun; round += 1) {
        const staged = await step.run(
          `resolve-target-stage-${round}`,
          async () => {
            const attempt = await runAutonomousSourcingStageStep(
              {
                admission: database,
                doors: database,
                growth: companyGrowth,
                lookup: companyLookup,
              },
              {
                correlationId: event.data.correlationId,
                cycleId,
                scope: "targets",
              },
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
                found: attempt.found,
                lookups_sent: attempt.lookupsSent,
                outcome: attempt.outcome,
                pending: attempt.pending,
                round,
                stop_reason: attempt.stopReason,
              },
              "autonomous_sourcing_cycle_target_stage_step",
            );
            return attempt;
          },
        );

        if (staged.outcome === "stale" || staged.outcome === "not_found") {
          return {
            cycleId,
            outcome: staged.outcome,
            stopReason: staged.stopReason,
          };
        }
        if (staged.outcome === "stage_done") {
          // A stage stop replaces a softer one from the lookups.
          if (staged.stopReason !== null) stopReason = staged.stopReason;
          break;
        }
        if (round + 1 >= maximumTargetStageRounds) {
          stopReason = "lookup_budget_exhausted";
          break;
        }
      }

      const personasMayRun =
        targetStageMayRun &&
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

      // A hard stop skips the searches. Otherwise each round runs searches until
      // they are all handled, a stop reason ends them, or the rounds run out. A
      // normal sourcing search on the Role makes the stage sleep and ask again.
      const searchesMayRun =
        personasMayRun &&
        (stopReason === null || !hardSearchStopReasons.has(stopReason));
      let waits = 0;
      for (let round = 0; searchesMayRun; round += 1) {
        const searched = await step.run(`run-searches-${round}`, async () => {
          const attempt = await runAutonomousSourcingSearchStep(
            { doors: database, gate: database, search: peopleSearch },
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
              cycle_id: cycleId,
              outcome: attempt.outcome,
              pending: attempt.pending,
              round,
              searched: attempt.searched,
              stop_reason: attempt.stopReason,
              stored: attempt.stored,
              suppressed: attempt.suppressed,
            },
            "autonomous_sourcing_cycle_search_step",
          );
          return attempt;
        });

        if (searched.outcome === "stale" || searched.outcome === "not_found") {
          return {
            cycleId,
            outcome: searched.outcome,
            stopReason: searched.stopReason,
          };
        }
        if (searched.outcome === "searches_done") {
          // A search stop replaces a softer one from an earlier stage.
          if (searched.stopReason !== null) stopReason = searched.stopReason;
          break;
        }
        if (searched.outcome === "searches_waiting") {
          if (waits >= maximumSearchWaits) {
            stopReason = "sourcing_search_active";
            break;
          }
          waits += 1;
          await step.sleep(`wait-for-sourcing-search-${waits}`, "5m");
        } else if (searched.retryAt !== null) {
          await step.sleepUntil(
            `search-cooldown-${round}`,
            new Date(searched.retryAt),
          );
        }
        if (round + 1 >= maximumSearchRounds) {
          stopReason = "search_budget_exhausted";
          break;
        }
      }

      // The profiles are paid for, so a switch-off or a cap does not stop them
      // being judged. An inactive Role, or a prompt that is not active, does.
      const judgementMayRun =
        stagesMayRun &&
        stopReason !== "role_inactive" &&
        stopReason !== "judge_prompt_unavailable";
      // The employer of each person waiting is looked up before the judge reads them, so
      // the judge sees only people whose employer is not above the client. A stop that
      // already ended the paid work keeps the lookups from starting.
      const employerStageMayRun =
        judgementMayRun &&
        (stopReason === null || !hardJudgeStopReasons.has(stopReason));
      for (let round = 0; employerStageMayRun; round += 1) {
        const staged = await step.run(
          `resolve-employer-stage-${round}`,
          async () => {
            const attempt = await runAutonomousSourcingStageStep(
              {
                admission: database,
                doors: database,
                growth: companyGrowth,
                lookup: companyLookup,
              },
              {
                correlationId: event.data.correlationId,
                cycleId,
                scope: "employers",
              },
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
                found: attempt.found,
                lookups_sent: attempt.lookupsSent,
                outcome: attempt.outcome,
                pending: attempt.pending,
                round,
                stop_reason: attempt.stopReason,
              },
              "autonomous_sourcing_cycle_employer_stage_step",
            );
            return attempt;
          },
        );

        if (staged.outcome === "stale" || staged.outcome === "not_found") {
          return {
            cycleId,
            outcome: staged.outcome,
            stopReason: staged.stopReason,
          };
        }
        if (staged.outcome === "stage_done") {
          // A stage stop is kept unless a harder one already says why the cycle ended.
          if (
            staged.stopReason !== null &&
            (stopReason === null || !hardJudgeStopReasons.has(stopReason))
          ) {
            stopReason = staged.stopReason;
          }
          break;
        }
        if (round + 1 >= maximumEmployerStageRounds) {
          if (stopReason === null || !hardJudgeStopReasons.has(stopReason)) {
            stopReason = "lookup_budget_exhausted";
          }
          break;
        }
      }

      let backoffs = 0;
      for (let round = 0; judgementMayRun; round += 1) {
        const judged = await step.run(`judge-results-${round}`, async () => {
          const attempt = await runAutonomousSourcingJudgementStep(
            { doors: database, judge: profileJudge },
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
              calls: attempt.calls,
              cycle_id: cycleId,
              hidden: attempt.hidden,
              judged: attempt.judged,
              not_judged: attempt.notJudged,
              outcome: attempt.outcome,
              pending: attempt.pending,
              queued: attempt.queued,
              round,
              stop_reason: attempt.stopReason,
            },
            "autonomous_sourcing_cycle_judgement_step",
          );
          return attempt;
        });

        if (judged.outcome === "stale" || judged.outcome === "not_found") {
          return {
            cycleId,
            outcome: judged.outcome,
            stopReason: judged.stopReason,
          };
        }
        if (judged.stopReason !== null) {
          // A judge stop replaces a soft stop from an earlier stage and never a
          // hard one, which says why the cycle really ended.
          if (stopReason === null || !hardJudgeStopReasons.has(stopReason)) {
            stopReason = judged.stopReason;
          }
          break;
        }
        if (judged.outcome === "judgement_done") break;
        if (judged.outcome === "judgement_backoff" && judged.retryAt !== null) {
          backoffs += 1;
          await step.sleepUntil(
            `judge-backoff-${String(backoffs)}`,
            new Date(judged.retryAt),
          );
        }
        if (round + 1 >= maximumJudgeRounds) {
          if (stopReason === null || !hardJudgeStopReasons.has(stopReason)) {
            stopReason = "judge_budget_exhausted";
          }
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
