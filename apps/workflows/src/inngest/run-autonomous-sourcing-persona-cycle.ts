import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  autonomousSourcingPersonaCycleStageDoors,
  autonomousSourcingPersonaCycleTargetDoors,
  autonomousSourcingPersonaCycleUpkeepNext,
  autonomousSourcingPersonaCycleWriterStop,
  checkAutonomousSourcingPersonaCycleWriter,
  closeAutonomousSourcingFitJudgeStageStep,
  closeAutonomousSourcingMoveReadStageStep,
  deadLetterAutonomousSourcingPersonaCycle,
  finalizeAutonomousSourcingPersonaCycleStep,
  handOverAutonomousSourcingPersonaCycleToJudging,
  pinAutonomousSourcingFitJudgePrompt,
  planAutonomousSourcingPersonaCycleStep,
  runAutonomousSourcingFitJudgeStep,
  runAutonomousSourcingMoveReadStep,
  runAutonomousSourcingPersonaCycleSearchRound,
  runAutonomousSourcingRolePersonaUpkeep,
  runAutonomousSourcingStageStep,
  runAutonomousSourcingTargetStep,
  type AutonomousSourcingCycleWorkerPort,
  type AutonomousSourcingFitJudgePort,
  type AutonomousSourcingFitJudgeWorkerPort,
  type AutonomousSourcingMoveReaderPort,
  type AutonomousSourcingMoveReadWorkerPort,
  type AutonomousSourcingMoveSignalSource,
  type AutonomousSourcingPersonaCycleWorkerPort,
  type AutonomousSourcingPersonaSearchPlanPort,
  type AutonomousSourcingPersonaSearchWorkerPort,
  type AutonomousSourcingRolePersonaUpkeepPort,
  type AutonomousSourcingStageWorkerPort,
  type AutonomousSourcingStopReason,
  type CompanyGrowthPort,
  type ExaSourcingRunSearchPort,
  type SourcingChatExaAdmission,
  type SourcingCompanyLookupPort,
  type SourcingExaRunScanStore,
} from "@provena/application";
import {
  autonomousSourcingPersonaCycleRequestedEnvelopeSchema,
  autonomousSourcingPersonaCycleRequestedEventName,
  autonomousSourcingSearchQueryMentionsProtectedAttribute,
} from "@provena/contracts";

import type { AutonomousSourcingMoveReadSkipReason } from "@provena/domain";

import { workflowsLogger } from "../observability";
import { settleAutonomousSourcingCycleFailure } from "./run-autonomous-sourcing-cycle";

export const autonomousSourcingPersonaCycleRequestedEvent = eventType(
  autonomousSourcingPersonaCycleRequestedEventName,
  {
    schema: autonomousSourcingPersonaCycleRequestedEnvelopeSchema,
    version: "1",
  },
);

type AutonomousSourcingPersonaCycleStore = AutonomousSourcingCycleWorkerPort &
  AutonomousSourcingStageWorkerPort &
  AutonomousSourcingPersonaCycleWorkerPort &
  AutonomousSourcingFitJudgeWorkerPort &
  AutonomousSourcingMoveReadWorkerPort &
  AutonomousSourcingPersonaSearchPlanPort &
  AutonomousSourcingPersonaSearchWorkerPort &
  Pick<
    AutonomousSourcingRolePersonaUpkeepPort,
    "applyAutonomousSourcingRolePersonaUpkeep"
  > &
  SourcingChatExaAdmission &
  Pick<
    SourcingExaRunScanStore,
    | "admitExaRequest"
    | "ensureGlobalProviderConnectionId"
    | "recordExaRateCooldown"
  >;

/**
 * Each round is one step of at most about 200 seconds of lookups, so the most companies one cycle
 * reads (50) fits several rounds. A round still unfinished after the last one ends with
 * `lookup_budget_exhausted`, and its remaining companies wait for the next cycle.
 */
const maximumTargetRounds = 4;

/**
 * The stage lookups of the targets run in rounds of their own: the first reads the facts of each
 * company, and a company whose headcount is above the client's gets its growth read in the next. A
 * round still unfinished after the last one plans without them: a company with no facts is held, and
 * the next cycle looks it up again.
 */
const maximumTargetStageRounds = 4;

/**
 * The same for the current employers of the people the searches found. A person whose employer has
 * no facts yet is not judged, and stays waiting for the next cycle.
 */
const maximumEmployerStageRounds = 6;

/**
 * Each search round is one step of at most about 200 seconds of searches, and a plan holds at most
 * the policy's search limit. A round still unfinished after the last one ends with
 * `search_budget_exhausted`, and the searches left are recorded as not reached.
 */
const maximumSearchRounds = 20;

/**
 * How many times the round sleeps five minutes for a normal sourcing search on the Role to finish
 * before it stops with `sourcing_search_active`.
 */
const maximumSearchWaits = 12;

/**
 * Each judge round is one step of up to about 450 seconds of single-profile calls, six profiles at a
 * time, so the most profiles one round judges (the policy's limit of 200 at most 1,000) fit well
 * inside sixty rounds. A round still unfinished after the last one ends with `judge_budget_exhausted`,
 * and the batches left are settled as not reached and judged by the next round.
 */
const maximumFitJudgeRounds = 60;

/**
 * Each willingness round is one step of up to about 450 seconds of reads, eight results at a time, so
 * the most results one round reads (at most 1,000) fit well inside thirty rounds. A round still
 * unfinished after the last one closes the stage with `budget_exhausted`, and the results left get a
 * skipped read.
 */
const maximumMoveReadRounds = 30;

/**
 * How many times, a minute apart, the round asks whether the persona writer it waits for has ended.
 * The writer runs in a function of its own with two attempts, so it ends well inside this budget; a
 * round that is still waiting then plans with the personas the Role already has.
 */
const maximumPersonaWritingChecks = 15;
const personaWritingCheckInterval = "1m";

/**
 * A stop that ends the round's paid stages before any persona is planned: the switch is off, the
 * Role is inactive or a cap is reached. The provider and a spent lookup budget leave identified
 * companies that can still be searched.
 */
const hardTargetStopReasons: ReadonlySet<AutonomousSourcingStopReason> =
  new Set([
    "not_enabled",
    "role_inactive",
    "cycle_cap_reached",
    "monthly_cap_reached",
  ]);

/**
 * A stop that ends the round before any search: the hard target stops, and an unavailable persona
 * prompt, which leaves a Role with no persona to search with.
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
 * A stop that is kept when a later stage stops for another reason, and that keeps the employers'
 * lookups from starting, since no more paid work follows.
 */
const hardEmployerStopReasons = hardSearchStopReasons;

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/** A claim held by another step: wait for its lease to end, as the per-company round does. */
function retryWhenBusy(retryAt: string | null): never {
  if (retryAt === null) {
    throw new Error("autonomous_sourcing_persona_cycle_claim_busy");
  }
  throw new RetryAfterError(
    "autonomous_sourcing_persona_cycle_claim_busy",
    afterLease(retryAt),
  );
}

/**
 * PRO-789. One round of a Role in the role_personas persona mode, from its target list to the
 * profiles stored and waiting for the judge. A worker command opened the round on a snapshot of the
 * Role's brief and wrote this function's event together with the cycle and its job run, so every pin
 * (policy, brief, Role Brain version, lessons version) was read before this function existed.
 *
 * The stages run in order: the gate is read once and the fit judge's prompt is pinned (a round with no
 * active fit prompt skips every stage and is closed, spending nothing); the target list is refreshed and its companies are
 * looked up, as in the per-company round, and their stage is resolved; the persona upkeep runs and,
 * when it asked for the persona writer, the round waits for that run (it is polled, since a step
 * cannot wait for another function's event); the plan saves every search before any is paid for; the
 * searches run; the employers of the people found are resolved; the round is handed to judging; the fit
 * judge ranks the results it may judge by title and judges the best ones up to the policy's limit, one
 * profile a call; the judge stage is closed; the willingness read scores how likely each result that
 * goes to the review queue is to move, as an extra signal that never changes a verdict (it runs only
 * after every judgement is final, so the rejections the reject sample will draw are known); its stage
 * is closed, writing a skipped read for what a cap or the budget left; and the round is closed. A stop (a cap, the Role paused,
 * sourcing switched off, the provider down, a spent budget, a fit judge prompt that is not active)
 * ends the round `completed` with that stop reason and keeps what was found; only a provider that
 * refuses the engine itself and exhausted retries fail it.
 *
 * Retries are 3 and cover crashes only. Every paid lookup and search is fenced in PostgreSQL: the
 * intent is written before the provider is called, so a re-run step never sends one twice, and one a
 * crash left behind is settled as interrupted by the next claim (a willingness read left open is
 * settled as interrupted, and charged, by the next begin of its result or the stage's close). Concurrency is one round per Role,
 * with two rounds at a time overall because each holds a provider gate slot, the per-company round's
 * own limits; the shared Exa admission gate throttles the provider calls of both functions.
 *
 * Only this function's claim doors claim a persona round and only the per-company function's claim
 * doors claim a per-company cycle: each filters on its own job type and the cycle's mode. The claim
 * token never leaves a step. Each stage claims, works and releases; the final step claims again and
 * closes the round. A step output and a log line carry ids, codes and counts: a persona, a query,
 * a company's name and a profile are reloaded from PostgreSQL inside the claim and never carried.
 */
export function createRunAutonomousSourcingPersonaCycle(
  inngest: Inngest,
  database: AutonomousSourcingPersonaCycleStore,
  companyLookup: SourcingCompanyLookupPort,
  peopleSearch: ExaSourcingRunSearchPort,
  companyGrowth: CompanyGrowthPort,
  rolePersonasEnabled: boolean,
  fitJudge: AutonomousSourcingFitJudgePort,
  moveReader: AutonomousSourcingMoveReaderPort,
  moveSignals: AutonomousSourcingMoveSignalSource,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 2 }, { key: "event.data.roleId", limit: 1 }],
      id: "run-autonomous-sourcing-persona-cycle-v1",
      name: "Run an autonomous sourcing persona round",
      onFailure: async ({ event, step }) => {
        return settleAutonomousSourcingCycleFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(
              `dead-letter-autonomous-sourcing-persona-cycle${suffix}`,
              () =>
                deadLetterAutonomousSourcingPersonaCycle(
                  database,
                  event.data.event.data,
                ),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-autonomous-sourcing-persona-cycle-lease"
                : `wait-for-autonomous-sourcing-persona-cycle-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 3,
      triggers: [autonomousSourcingPersonaCycleRequestedEvent],
    },
    async ({ event, step }) => {
      const cycleId = event.data.recordId;
      const { correlationId } = event.data;
      let stopReason: AutonomousSourcingStopReason | null = null;

      // The gate is read once, in a step, so a deploy that flips it during a run cannot change what a
      // replay does. With it off nothing is looked up, nothing is called and nothing is spent: the
      // round only closes, so a Role is never left with a round that nothing would end.
      const gate = await step.run("read-gate", () => ({
        enabled: rolePersonasEnabled,
      }));
      let stagesMayRun = gate.enabled;
      if (!gate.enabled) stopReason = "not_enabled";

      // The fit judge's prompt is pinned now, before anything is spent, so every call of the round
      // reads one version and a round that could not judge what it finds spends nothing on finding it.
      if (gate.enabled) {
        const pinned = await step.run("pin-fit-judge-prompt", async () => {
          const outcome = await pinAutonomousSourcingFitJudgePrompt(database, {
            cycleId,
          });
          workflowsLogger.info(
            { cycle_id: cycleId, outcome },
            "autonomous_sourcing_persona_cycle_fit_judge_gate",
          );
          return { outcome };
        });
        if (pinned.outcome === "stale" || pinned.outcome === "not_found") {
          return { cycleId, outcome: pinned.outcome, stopReason: null };
        }
        if (pinned.outcome === "unavailable") {
          stagesMayRun = false;
          stopReason = "judge_prompt_unavailable";
        }
      }

      const targetDoors = autonomousSourcingPersonaCycleTargetDoors(database);
      const stageDoors = autonomousSourcingPersonaCycleStageDoors(database);

      for (let round = 0; stagesMayRun; round += 1) {
        const built = await step.run(`build-target-list-${round}`, async () => {
          const attempt = await runAutonomousSourcingTargetStep(
            {
              admission: database,
              doors: targetDoors,
              lookup: companyLookup,
              stage: database,
            },
            { correlationId, cycleId },
          );
          if (attempt.outcome === "busy") retryWhenBusy(attempt.retryAt);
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
            "autonomous_sourcing_persona_cycle_target_step",
          );
          return attempt;
        });

        // A claim that found the round gone or already ended, and a round the provider's refusal
        // failed, are terminal: nothing is left to close.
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

      // A switch, a Role or a cap that stopped the lookups stops the stage lookups too.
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
                doors: stageDoors,
                growth: companyGrowth,
                lookup: companyLookup,
              },
              { correlationId, cycleId, scope: "targets" },
            );
            if (attempt.outcome === "busy") retryWhenBusy(attempt.retryAt);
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
              "autonomous_sourcing_persona_cycle_target_stage_step",
            );
            return attempt;
          },
        );

        if (staged.outcome === "stale" || staged.outcome === "not_found") {
          return { cycleId, outcome: staged.outcome, stopReason: null };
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

      // The upkeep decides, once for the round, which personas stay, which retire and whether the
      // persona writer must run, and asks for the run in the same transaction.
      let planMayRun =
        targetStageMayRun &&
        (stopReason === null || !hardTargetStopReasons.has(stopReason));
      if (planMayRun) {
        const upkeep = await step.run("apply-persona-upkeep", async () => {
          const result = await runAutonomousSourcingRolePersonaUpkeep(
            { doors: database, rolePersonasEnabled: gate.enabled },
            { correlationId, cycleId },
          );
          const next = autonomousSourcingPersonaCycleUpkeepNext(result);
          const counts =
            "counts" in result
              ? result.counts
              : { exhausted: 0, flagged: 0, retired: 0 };
          const summary = {
            exhausted: counts.exhausted,
            flagged: counts.flagged,
            next: next.next,
            outcome: result.outcome,
            reasonCount: "reasons" in result ? result.reasons.length : 0,
            retired: counts.retired,
            stopReason: next.next === "stop" ? next.stopReason : null,
          };
          workflowsLogger.info(
            { cycle_id: cycleId, ...snake(summary) },
            "autonomous_sourcing_persona_cycle_upkeep_step",
          );
          return summary;
        });
        if (upkeep.next === "ended") {
          return { cycleId, outcome: "stale" as const, stopReason: null };
        }
        if (upkeep.next === "stop") {
          stopReason = upkeep.stopReason;
          planMayRun = false;
        }

        if (upkeep.next === "wait_for_writer") {
          let writer: Awaited<
            ReturnType<typeof checkAutonomousSourcingPersonaCycleWriter>
          > | null = null;
          for (let check = 0; check < maximumPersonaWritingChecks; check += 1) {
            await step.sleep(
              `wait-for-persona-writing-${check}`,
              personaWritingCheckInterval,
            );
            writer = await step.run(
              `check-persona-writing-${check}`,
              async () => {
                const state = await checkAutonomousSourcingPersonaCycleWriter(
                  database,
                  { cycleId },
                );
                workflowsLogger.info(
                  {
                    active_persona_count:
                      "activePersonaCount" in state
                        ? state.activePersonaCount
                        : null,
                    check,
                    cycle_id: cycleId,
                    failure_reason:
                      "failureReason" in state ? state.failureReason : null,
                    outcome: state.outcome,
                  },
                  "autonomous_sourcing_persona_cycle_writer_check",
                );
                return state;
              },
            );
            if (writer.outcome !== "writing") break;
          }
          if (writer?.outcome === "not_found") {
            return { cycleId, outcome: "not_found" as const, stopReason: null };
          }
          if (writer !== null && "activePersonaCount" in writer) {
            if (writer.outcome === "failed") {
              const stop = autonomousSourcingPersonaCycleWriterStop(
                writer.failureReason,
              );
              // A failure that is not about the switch, the Role or a cap leaves the personas the
              // Role has: the round searches with them and only a Role with none records the stop.
              if (
                stop !== null &&
                (stop.hard || writer.activePersonaCount === 0)
              ) {
                stopReason = stop.stopReason;
                planMayRun = false;
              }
            } else if (writer.outcome === "writing") {
              // The writer is still running after every check: plan with the active personas, or
              // stop when there are none.
              if (writer.activePersonaCount === 0) {
                stopReason = "persona_budget_exhausted";
                planMayRun = false;
              }
            }
          }
        }
      }

      // A hard stop skips the plan and the searches.
      let searchesMayRun = false;
      if (
        planMayRun &&
        (stopReason === null || !hardSearchStopReasons.has(stopReason))
      ) {
        const planned = await step.run("plan-persona-searches", async () => {
          const attempt = await planAutonomousSourcingPersonaCycleStep(
            {
              doors: database,
              mentionsProtectedAttribute:
                autonomousSourcingSearchQueryMentionsProtectedAttribute,
              plan: database,
            },
            { correlationId, cycleId },
          );
          if (attempt.outcome === "busy") retryWhenBusy(attempt.retryAt);
          workflowsLogger.info(
            {
              cycle_id: cycleId,
              exhausted_personas: attempt.exhaustedPersonaCount,
              not_sent: attempt.notSentCount,
              outcome: attempt.outcome,
              planned: attempt.plannedCount,
              stop_reason: attempt.stopReason,
            },
            "autonomous_sourcing_persona_cycle_plan_step",
          );
          return attempt;
        });
        if (planned.outcome === "stale" || planned.outcome === "not_found") {
          return { cycleId, outcome: planned.outcome, stopReason: null };
        }
        // A cap the plan stopped at is kept as the round's reason. With no search planned the round
        // has nothing to send and goes on to the employers and the hand-over.
        if (planned.stopReason !== null) stopReason = planned.stopReason;
        searchesMayRun = planned.outcome === "planned";
      }

      // Each round runs searches until they are all handled, a stop reason ends them, or the rounds
      // run out. A normal sourcing search on the Role makes the stage sleep and ask again.
      let waits = 0;
      for (let round = 0; searchesMayRun; round += 1) {
        const searched = await step.run(
          `run-persona-searches-${round}`,
          async () => {
            const attempt = await runAutonomousSourcingPersonaCycleSearchRound(
              {
                doors: database,
                gate: database,
                rolePersonasEnabled: gate.enabled,
                search: peopleSearch,
              },
              { cycleId },
            );
            if (attempt.outcome === "busy") retryWhenBusy(attempt.retryAt);
            workflowsLogger.info(
              {
                cycle_id: cycleId,
                duplicates: attempt.duplicates,
                outcome: attempt.outcome,
                round,
                searched: attempt.searched,
                stop_reason: attempt.stopReason,
                stored: attempt.stored,
                suppressed: attempt.suppressed,
              },
              "autonomous_sourcing_persona_cycle_search_step",
            );
            return attempt;
          },
        );

        if (searched.outcome === "stale" || searched.outcome === "not_found") {
          return { cycleId, outcome: searched.outcome, stopReason: null };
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
            `persona-search-cooldown-${round}`,
            new Date(searched.retryAt),
          );
        }
        if (round + 1 >= maximumSearchRounds) {
          stopReason = "search_budget_exhausted";
          break;
        }
      }

      // The profiles are paid for, so a switch-off or a cap does not stop them being handed on. An
      // inactive Role does.
      const handOverMayRun = stagesMayRun && stopReason !== "role_inactive";
      // The employer of each person waiting is looked up before the judge reads them, so the judge
      // sees only people whose employer is not above the client. A stop that already ended the paid
      // work keeps the lookups from starting.
      const employerStageMayRun =
        handOverMayRun &&
        (stopReason === null || !hardEmployerStopReasons.has(stopReason));
      for (let round = 0; employerStageMayRun; round += 1) {
        const staged = await step.run(
          `resolve-employer-stage-${round}`,
          async () => {
            const attempt = await runAutonomousSourcingStageStep(
              {
                admission: database,
                doors: stageDoors,
                growth: companyGrowth,
                lookup: companyLookup,
              },
              { correlationId, cycleId, scope: "employers" },
            );
            if (attempt.outcome === "busy") retryWhenBusy(attempt.retryAt);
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
              "autonomous_sourcing_persona_cycle_employer_stage_step",
            );
            return attempt;
          },
        );

        if (staged.outcome === "stale" || staged.outcome === "not_found") {
          return { cycleId, outcome: staged.outcome, stopReason: null };
        }
        if (staged.outcome === "stage_done") {
          // A stage stop is kept unless a harder one already says why the round ended.
          if (
            staged.stopReason !== null &&
            (stopReason === null || !hardEmployerStopReasons.has(stopReason))
          ) {
            stopReason = staged.stopReason;
          }
          break;
        }
        if (round + 1 >= maximumEmployerStageRounds) {
          if (stopReason === null || !hardEmployerStopReasons.has(stopReason)) {
            stopReason = "lookup_budget_exhausted";
          }
          break;
        }
      }

      if (handOverMayRun) {
        const handedOver = await step.run("hand-over-to-judging", async () => {
          const attempt = await handOverAutonomousSourcingPersonaCycleToJudging(
            database,
            { cycleId },
          );
          if (attempt.outcome === "busy") retryWhenBusy(attempt.retryAt);
          workflowsLogger.info(
            {
              cycle_id: cycleId,
              not_reached:
                "notReachedCount" in attempt ? attempt.notReachedCount : null,
              outcome: attempt.outcome,
            },
            "autonomous_sourcing_persona_cycle_hand_over",
          );
          return attempt;
        });
        if (
          handedOver.outcome === "stale" ||
          handedOver.outcome === "not_found"
        ) {
          return { cycleId, outcome: handedOver.outcome, stopReason: null };
        }
      }

      // The profiles are paid for, so a switch-off or a cap does not stop them being judged: the begin
      // door refuses a call a cap would not allow. A round whose Role is inactive, or whose prompt is
      // not available, never reached judging.
      let backoffs = 0;
      for (let round = 0; handOverMayRun; round += 1) {
        const judged = await step.run(`judge-fit-${round}`, async () => {
          const attempt = await runAutonomousSourcingFitJudgeStep(
            { doors: database, judge: fitJudge },
            { cycleId },
          );
          if (attempt.outcome === "busy") retryWhenBusy(attempt.retryAt);
          workflowsLogger.info(
            {
              calls: attempt.calls,
              cycle_id: cycleId,
              hidden: attempt.hidden,
              invalid: attempt.invalid,
              judged: attempt.judged,
              not_judged: attempt.notJudged,
              outcome: attempt.outcome,
              pending: attempt.pending,
              planned: attempt.planned,
              queued: attempt.queued,
              repair_turns: attempt.repairTurns,
              round,
              stop_reason: attempt.stopReason,
            },
            "autonomous_sourcing_persona_cycle_fit_judge_step",
          );
          return attempt;
        });

        if (judged.outcome === "stale" || judged.outcome === "not_found") {
          return { cycleId, outcome: judged.outcome, stopReason: null };
        }
        if (judged.stopReason !== null) {
          // A judge stop replaces a soft stop and never a hard one, which says why the round really
          // ended.
          if (stopReason === null || !hardEmployerStopReasons.has(stopReason)) {
            stopReason = judged.stopReason;
          }
          break;
        }
        if (judged.outcome === "fit_done") break;
        if (judged.outcome === "fit_backoff" && judged.retryAt !== null) {
          backoffs += 1;
          await step.sleepUntil(
            `fit-judge-backoff-${String(backoffs)}`,
            new Date(judged.retryAt),
          );
        }
        if (round + 1 >= maximumFitJudgeRounds) {
          if (stopReason === null || !hardEmployerStopReasons.has(stopReason)) {
            stopReason = "judge_budget_exhausted";
          }
          break;
        }
      }

      // What the round did not reach waits for the next round's plan.
      if (handOverMayRun) {
        const closed = await step.run("close-fit-judge-stage", async () => {
          const attempt = await closeAutonomousSourcingFitJudgeStageStep(
            database,
            { cycleId },
          );
          if (attempt.outcome === "busy") retryWhenBusy(attempt.retryAt);
          workflowsLogger.info(
            {
              cycle_id: cycleId,
              not_reached:
                "notReachedCount" in attempt ? attempt.notReachedCount : null,
              outcome: attempt.outcome,
            },
            "autonomous_sourcing_persona_cycle_fit_judge_closed",
          );
          return attempt;
        });
        if (closed.outcome === "stale" || closed.outcome === "not_found") {
          return { cycleId, outcome: closed.outcome, stopReason: null };
        }
      }

      // The willingness read runs once the fit judgements are final: every result that goes to the
      // review queue has its verdict and the rejections the reject sample will draw are known. It is
      // an extra signal for the Client Placement Lead and never changes a verdict or the round's stop
      // reason: a cap or a spent budget here only leaves the rest of the reads skipped.
      let moveSkipReason: AutonomousSourcingMoveReadSkipReason | null = null;
      let moveBackoffs = 0;
      for (let round = 0; handOverMayRun; round += 1) {
        const moved = await step.run(`read-moves-${round}`, async () => {
          const attempt = await runAutonomousSourcingMoveReadStep(
            { doors: database, reader: moveReader, signals: moveSignals },
            { cycleId },
          );
          if (attempt.outcome === "busy") retryWhenBusy(attempt.retryAt);
          workflowsLogger.info(
            {
              calls: attempt.calls,
              cycle_id: cycleId,
              invalid: attempt.invalid,
              not_enough_data: attempt.notEnoughData,
              outcome: attempt.outcome,
              remaining: attempt.remaining,
              round,
              scored: attempt.scored,
              skipped: attempt.skipped,
              stop_reason: attempt.stopReason,
            },
            "autonomous_sourcing_persona_cycle_move_read_step",
          );
          return attempt;
        });

        if (moved.outcome === "stale" || moved.outcome === "not_found") {
          return { cycleId, outcome: moved.outcome, stopReason: null };
        }
        if (moved.stopReason !== null) {
          moveSkipReason =
            moved.stopReason === "disabled" ? null : moved.stopReason;
          break;
        }
        if (moved.outcome === "moves_done") break;
        if (moved.outcome === "moves_backoff" && moved.retryAt !== null) {
          moveBackoffs += 1;
          await step.sleepUntil(
            `move-read-backoff-${String(moveBackoffs)}`,
            new Date(moved.retryAt),
          );
        }
        if (round + 1 >= maximumMoveReadRounds) {
          moveSkipReason = "budget_exhausted";
          break;
        }
      }

      // What the stage did not reach is written as skipped, so the card can say the score is not
      // available.
      if (handOverMayRun) {
        const closed = await step.run("close-move-read-stage", async () => {
          const attempt = await closeAutonomousSourcingMoveReadStageStep(
            database,
            { cycleId, skipReason: moveSkipReason },
          );
          if (attempt.outcome === "busy") retryWhenBusy(attempt.retryAt);
          workflowsLogger.info(
            {
              cycle_id: cycleId,
              outcome: attempt.outcome,
              skip_reason: moveSkipReason,
              skipped: "skippedCount" in attempt ? attempt.skippedCount : null,
            },
            "autonomous_sourcing_persona_cycle_move_read_closed",
          );
          return attempt;
        });
        if (closed.outcome === "stale" || closed.outcome === "not_found") {
          return { cycleId, outcome: closed.outcome, stopReason: null };
        }
      }

      return step.run("finalize-cycle", async () => {
        const finalized = await finalizeAutonomousSourcingPersonaCycleStep(
          database,
          { cycleId, stopReason },
        );
        if (finalized.outcome === "busy") retryWhenBusy(finalized.retryAt);
        workflowsLogger.info(
          {
            counts: "counts" in finalized ? finalized.counts : null,
            cycle_id: cycleId,
            outcome: finalized.outcome,
            stop_reason: stopReason,
          },
          "autonomous_sourcing_persona_cycle_finalized",
        );
        return { cycleId, ...finalized, stopReason };
      });
    },
  );
}

/** Log fields are snake_case; the step summary is camelCase. */
function snake(fields: Readonly<Record<string, unknown>>) {
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      key.replace(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`),
      value,
    ]),
  );
}
