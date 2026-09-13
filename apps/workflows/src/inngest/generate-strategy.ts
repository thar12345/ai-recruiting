import { randomUUID } from "node:crypto";

import { eventType, type Inngest } from "inngest";

import {
  completeStrategyGenerationCandidate,
  failStrategyGenerationAfterRefusals,
  generateStrategyCandidate,
  probeStrategyCandidatePools,
  runStrategyGeneration,
  strategyGenerationRefinementMaximumIterations,
  type StrategyCandidatePoolStepResult,
  type StrategyGenerationCandidateCommand,
  type StrategyGenerationCandidateStepResult,
  type StrategyGenerationRefinementStore,
  type StrategyGenerationStore,
  type StrategyGenerator,
  type StrategyPoolProbePort,
} from "@provena/application";
import { strategyGenerationRequestedEnvelopeSchema } from "@provena/contracts";

import { crustAdmissionWaitSeconds } from "./crust-admission-wait";

/**
 * Pool probes share the Search permit with Runs, preflights and other probes:
 * its reviewed spacing, and any cooldown a settled probe reported, can leave a
 * route waiting. The wait budget grows with the route count: each route gets
 * the backoff of 5, 5, 15, 30 and 65 seconds, which outlasts a one-minute
 * cooldown, a reported cooldown sets the next wait, and the backoff restarts
 * whenever a retry counts another route.
 */
const strategyPoolProbeWaitsPerRoute = 5;
const strategyPoolProbeWaitSecondsPerRoute = 130;
const strategyPoolProbeWaitMaximumSeconds = 65;

function measuredRouteCount(pools: StrategyCandidatePoolStepResult): number {
  return pools.routes.filter((route) => route.totalCount !== null).length;
}

export const strategyGenerationRequestedEvent = eventType(
  "provena/strategy.generate.requested.v1",
  { schema: strategyGenerationRequestedEnvelopeSchema, version: "1" },
);

export interface GenerateStrategyDependencies {
  readonly claimToken: () => string;
  readonly now?: () => Date;
}

const productionDependencies: GenerateStrategyDependencies = Object.freeze({
  claimToken: randomUUID,
  now: () => new Date(),
});

/**
 * Present only when the pool-size probe is enabled: generated candidates are
 * counted per route before one is persisted.
 */
export type StrategyGenerationRefinementRuntime = Readonly<{
  provider: StrategyPoolProbePort;
  store: StrategyGenerationRefinementStore;
}>;

export type StrategyGenerationFailureCommand = Readonly<{
  correlationId: string;
  jobId: string;
  outboxEventId: string;
  workflowRunId: string;
}>;

/**
 * Parse the failed main run, whose ID is retained when the derived handler is
 * rerun. The derived handler's own context run ID must never replace this ID.
 */
export function parseStrategyGenerationFailureCommand(
  input: Readonly<{
    failedMainWorkflowRunId: string;
    payload: unknown;
  }>,
): StrategyGenerationFailureCommand | null {
  const original = strategyGenerationRequestedEnvelopeSchema.safeParse(
    input.payload,
  );
  if (!original.success) return null;
  return Object.freeze({
    correlationId: original.data.correlationId,
    jobId: original.data.recordId,
    outboxEventId: original.data.outboxEventId,
    workflowRunId: input.failedMainWorkflowRunId,
  });
}

function inactiveResult(
  jobId: string,
  outcome: "already_terminal" | "not_found",
) {
  return Object.freeze({
    jobId,
    outcome,
    versionId: null,
  });
}

/** Strategy-only generator registered by the workflows composition root. */
export function createGenerateStrategy(
  inngest: Inngest,
  database: StrategyGenerationStore,
  generator: StrategyGenerator,
  dependencies: GenerateStrategyDependencies = productionDependencies,
  refinement: StrategyGenerationRefinementRuntime | null = null,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      id: "generate-strategy-v1",
      name: "Generate grounded sourcing Strategy",
      onFailure: async ({ event, step }) => {
        const command = parseStrategyGenerationFailureCommand({
          failedMainWorkflowRunId: event.data.run_id,
          payload: event.data.event.data,
        });
        if (command === null) {
          return Object.freeze({ outcome: "not_eligible" as const });
        }
        return step.run("dead-letter-strategy-generation", async () => {
          try {
            return await database.deadLetterStrategyGeneration(command);
          } catch {
            throw new Error("strategy_generation_dead_letter_failed");
          }
        });
      },
      retries: 5,
      triggers: [strategyGenerationRequestedEvent],
    },
    async ({ event, runId, step }) => {
      const registered = await step.run(
        "register-strategy-workflow-run",
        async () => {
          try {
            return await database.registerStrategyWorkflowRun({
              correlationId: event.data.correlationId,
              jobId: event.data.recordId,
              outboxEventId: event.data.outboxEventId,
              workflowRunId: runId,
            });
          } catch {
            // Inngest persists step errors. Database/driver detail stays inside
            // the step and only this controlled code crosses the boundary.
            throw new Error("strategy_generation_registration_failed");
          }
        },
      );
      if (
        registered.outcome !== "registered" &&
        registered.outcome !== "replayed"
      ) {
        return inactiveResult(
          event.data.recordId,
          registered.outcome === "not_found" ? "not_found" : "already_terminal",
        );
      }

      if (refinement === null) {
        return step.run("generate-and-persist-strategy", async () => {
          let result: Awaited<ReturnType<typeof runStrategyGeneration>>;
          try {
            result = await runStrategyGeneration(database, generator, {
              claimToken: dependencies.claimToken(),
              companyId: event.data.companyId,
              correlationId: event.data.correlationId,
              jobId: event.data.recordId,
              outboxEventId: event.data.outboxEventId,
              roleId: event.data.roleId,
              workflowRunId: runId,
            });
          } catch {
            throw new Error("strategy_generation_execution_failed");
          }
          if (
            result.outcome === "retryable_failure" ||
            result.outcome === "busy"
          ) {
            throw new Error("strategy_generation_retryable");
          }
          return result;
        });
      }

      const now = dependencies.now ?? (() => new Date());
      const jobId = event.data.recordId;
      // One token fences every step of this delivery's claim.
      const claimToken = await step.run("create-strategy-claim-token", () =>
        dependencies.claimToken(),
      );
      const probeCommand = (candidateId: string) =>
        Object.freeze({
          candidateId,
          claimToken,
          correlationId: event.data.correlationId,
          jobId,
        });
      const probePools = async (
        candidateId: string,
      ): Promise<StrategyCandidatePoolStepResult> => {
        try {
          return await probeStrategyCandidatePools(
            {
              newClaimToken: randomUUID,
              now,
              provider: refinement.provider,
              store: refinement.store,
            },
            probeCommand(candidateId),
          );
        } catch {
          throw new Error("strategy_generation_pool_probe_failed");
        }
      };

      let latestCandidateId: string | null = null;
      let previousRefusal: StrategyGenerationCandidateCommand["previousRefusal"] =
        null;
      for (
        let iteration = 0;
        iteration < strategyGenerationRefinementMaximumIterations;
        iteration += 1
      ) {
        const previousCandidateId: string | null = latestCandidateId;
        const refusal = previousRefusal;
        const generated = (await step.run(
          `generate-strategy-candidate-${iteration}`,
          async () => {
            let result: StrategyGenerationCandidateStepResult;
            try {
              result = await generateStrategyCandidate(
                { generator, now, store: refinement.store },
                {
                  claimToken,
                  companyId: event.data.companyId,
                  correlationId: event.data.correlationId,
                  iteration,
                  jobId,
                  outboxEventId: event.data.outboxEventId,
                  previousCandidateId,
                  previousRefusal: refusal,
                  roleId: event.data.roleId,
                  workflowRunId: runId,
                },
              );
            } catch {
              throw new Error("strategy_generation_execution_failed");
            }
            if (
              result.outcome === "retry_later" ||
              (result.outcome === "finished" &&
                (result.result.outcome === "retryable_failure" ||
                  result.result.outcome === "busy"))
            ) {
              throw new Error("strategy_generation_retryable");
            }
            return result;
          },
        )) as StrategyGenerationCandidateStepResult;
        if (generated.outcome === "finished") return generated.result;
        // A refused output is retried within the same three-call budget, with
        // its closed code when the step reported one; any other rejection
        // ends refinement.
        if (
          generated.outcome === "rejected" &&
          generated.reason === "invalid_output"
        ) {
          previousRefusal =
            generated.validationErrorCode === null
              ? null
              : Object.freeze({
                  iteration,
                  validationErrorCode: generated.validationErrorCode,
                });
          continue;
        }
        if (generated.outcome !== "candidate") break;
        previousRefusal = null;
        latestCandidateId = generated.candidateId;

        // Every candidate is counted, the last one too: completion freezes the
        // persisted candidate's per-route pool state from these probe rows.
        const candidateId = generated.candidateId;
        let pools = (await step.run(
          `probe-strategy-candidate-pools-${iteration}`,
          () => probePools(candidateId),
        )) as StrategyCandidatePoolStepResult;
        // Wait outside any step, each wait shorter than the two-minute
        // generation claim that every probe renews.
        const maximumWaits =
          strategyPoolProbeWaitsPerRoute * generated.routeCount;
        const maximumWaitSeconds =
          strategyPoolProbeWaitSecondsPerRoute * generated.routeCount;
        let waitedSeconds = 0;
        let consecutiveWaits = 0;
        let measured = measuredRouteCount(pools);
        for (
          let wait = 0;
          pools.outcome === "waiting" && wait < maximumWaits;
          wait += 1
        ) {
          const seconds = crustAdmissionWaitSeconds(
            consecutiveWaits,
            pools.retryAfterMs,
            strategyPoolProbeWaitMaximumSeconds,
          );
          if (waitedSeconds + seconds > maximumWaitSeconds) break;
          waitedSeconds += seconds;
          const retry = wait === 0 ? "" : `-${wait}`;
          await step.sleep(
            `wait-for-strategy-candidate-pool-permit-${iteration}${retry}`,
            `${seconds}s`,
          );
          pools = (await step.run(
            `probe-strategy-candidate-pools-${iteration}-retry${retry}`,
            () => probePools(candidateId),
          )) as StrategyCandidatePoolStepResult;
          const nowMeasured = measuredRouteCount(pools);
          consecutiveWaits = nowMeasured > measured ? 0 : consecutiveWaits + 1;
          measured = nowMeasured;
        }
        // A route still unmeasured does not hide a measured route outside the
        // target range: that alone asks for a regeneration while the
        // iteration cap allows one. Unmeasured routes are recorded at
        // completion instead of being accepted silently.
        // A company-cohort count is an upper bound before the Run resolves
        // its companies, so only a too-narrow cohort count is conclusive.
        const measuredOutOfRange = pools.routes.some(
          (route) =>
            route.totalCount !== null &&
            (route.band === "too_narrow" ||
              (route.band === "too_broad" && route.kind !== "company_cohort")),
        );
        if (
          iteration === strategyGenerationRefinementMaximumIterations - 1 ||
          pools.outcome === "stale" ||
          !measuredOutOfRange
        ) {
          break;
        }
      }

      const acceptedCandidateId = latestCandidateId;
      if (acceptedCandidateId === null) {
        // Every model call of the cycle was refused: the job fails with the
        // last refusal's closed codes instead of keeping no cause.
        return step.run("fail-strategy-generation-after-refusals", async () => {
          try {
            return await failStrategyGenerationAfterRefusals(refinement.store, {
              claimToken,
              jobId,
            });
          } catch {
            throw new Error("strategy_generation_refusal_failure_failed");
          }
        });
      }
      return step.run("complete-strategy-generation", async () => {
        try {
          return await completeStrategyGenerationCandidate(refinement.store, {
            candidateId: acceptedCandidateId,
            claimToken,
            companyId: event.data.companyId,
            jobId,
            now: now(),
            roleId: event.data.roleId,
          });
        } catch {
          throw new Error("strategy_generation_completion_failed");
        }
      });
    },
  );
}
