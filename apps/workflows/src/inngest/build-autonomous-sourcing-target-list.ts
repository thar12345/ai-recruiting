import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  completeAutonomousSourcingTargetListBuildStep,
  deadLetterAutonomousSourcingTargetListBuild,
  runAutonomousSourcingProposalConfirmationStep,
  runAutonomousSourcingTargetListResearchStep,
  type AutonomousSourcingStageFactsPort,
  type AutonomousSourcingTargetListBuildWorkerPort,
  type AutonomousTargetCompanyAgentPort,
  type SourcingChatExaAdmission,
  type SourcingCompanyLookupPort,
} from "@provena/application";
import {
  autonomousSourcingTargetListBuildRequestedEnvelopeSchema,
  autonomousSourcingTargetListBuildRequestedEventName,
} from "@provena/contracts";

import { workflowsLogger } from "../observability";
import { settleAutonomousSourcingCycleFailure } from "./run-autonomous-sourcing-cycle";

export const autonomousSourcingTargetListBuildRequestedEvent = eventType(
  autonomousSourcingTargetListBuildRequestedEventName,
  {
    schema: autonomousSourcingTargetListBuildRequestedEnvelopeSchema,
    version: "1",
  },
);

type AutonomousSourcingTargetListBuildStore =
  AutonomousSourcingTargetListBuildWorkerPort &
    AutonomousSourcingStageFactsPort &
    SourcingChatExaAdmission;

/**
 * Each round is one step of at most about 200 seconds of lookups, three at a
 * time, so the most one build confirms (40) fits one round and a slow provider
 * fits three. A build still unfinished after the last round completes anyway: the
 * names no lookup answered are recorded as not checked, and Refresh asks again.
 */
const maximumConfirmationRounds = 3;
/** The most the function waits out one provider rate limit. */
const maximumCooldownMilliseconds = 60_000;
const defaultCooldownMilliseconds = 5_000;

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * PRO-644. Builds a Role's target list: the target company agent proposes
 * companies, each recommended one is confirmed with one Exa lookup, and the
 * confirmed ones are merged into the list beside the companies the Role Brain
 * names. The first cycle opens when the build ends, whether or not it succeeded.
 *
 * Retries are 3 and cover crashes only. Both paid calls are fenced in
 * PostgreSQL: the agent's run is written before the call, so a re-run research
 * step never calls the agent again, and each lookup is written before it is sent,
 * so a re-run confirmation step never sends a company twice. A call a crash left
 * behind is charged its reserve or the standard price by the next claim, and
 * never repeated. One build per Role runs at a time.
 *
 * The research step holds the Brain text and the agent's answer, so it is one
 * `step.run`: Inngest persists step inputs and outputs, and the claim token never
 * leaves a step. Step outputs carry identifiers, codes and counts. A company
 * name, a reason or Brain text is never in a step, an event or a log.
 */
export function createBuildAutonomousSourcingTargetList(
  inngest: Inngest,
  database: AutonomousSourcingTargetListBuildStore,
  agent: AutonomousTargetCompanyAgentPort,
  companyLookup: SourcingCompanyLookupPort,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      id: "build-autonomous-sourcing-target-list-v1",
      name: "Build a Role's target list",
      // The same wait through a live lease as a cycle's: a claimant that finishes
      // during the wait wins, and an abandoned final claim becomes visible as
      // retries exhausted instead of a build that stays running.
      onFailure: async ({ event, step }) => {
        return settleAutonomousSourcingCycleFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(
              `dead-letter-autonomous-sourcing-target-list-build${suffix}`,
              () =>
                deadLetterAutonomousSourcingTargetListBuild(
                  database,
                  event.data.event.data,
                ),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-autonomous-sourcing-target-list-build-lease"
                : `wait-for-autonomous-sourcing-target-list-build-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 3,
      triggers: [autonomousSourcingTargetListBuildRequestedEvent],
    },
    async ({ event, step }) => {
      const buildId = event.data.recordId;

      const research = await step.run("research-target-companies", async () => {
        const result = await runAutonomousSourcingTargetListResearchStep(
          { agent, doors: database },
          { buildId },
        );
        if (result.outcome === "busy") {
          if (result.retryAt === null) {
            throw new Error("autonomous_sourcing_target_list_build_busy");
          }
          throw new RetryAfterError(
            "autonomous_sourcing_target_list_build_busy",
            afterLease(result.retryAt),
          );
        }
        workflowsLogger.info(
          {
            agent_called: result.agentCalled,
            answer_drops: result.answerDetail?.drops ?? null,
            answer_issues: result.answerDetail?.issues ?? null,
            answer_kept: result.answerDetail?.kept ?? null,
            answer_received: result.answerDetail?.received ?? null,
            answer_result: result.answerDetail?.result ?? null,
            build_id: buildId,
            error_code: result.errorCode,
            exclusions_added: result.exclusionsAdded,
            exclusions_skipped: result.exclusionsSkipped,
            outcome: result.outcome,
            recommended: result.recommended,
          },
          "autonomous_sourcing_target_list_research_step",
        );
        return result;
      });
      // A failed research step ended the build, and a stale or missing one has
      // nothing left to do.
      if (research.outcome !== "researched") {
        return {
          buildId,
          errorCode: research.errorCode,
          outcome: research.outcome,
        };
      }

      for (let round = 0; round < maximumConfirmationRounds; round += 1) {
        const confirmation = await step.run(
          `confirm-proposals-${round}`,
          async () => {
            const result = await runAutonomousSourcingProposalConfirmationStep(
              {
                admission: database,
                doors: database,
                lookup: companyLookup,
                stage: database,
              },
              { buildId, correlationId: event.data.correlationId },
            );
            if (result.outcome === "busy") {
              if (result.retryAt === null) {
                throw new Error("autonomous_sourcing_target_list_build_busy");
              }
              throw new RetryAfterError(
                "autonomous_sourcing_target_list_build_busy",
                afterLease(result.retryAt),
              );
            }
            workflowsLogger.info(
              {
                build_id: buildId,
                confirmed: result.confirmed,
                lookups_sent: result.lookupsSent,
                not_confirmed: result.notConfirmed,
                outcome: result.outcome,
                pending: result.pending,
                retry_after_ms: result.retryAfterMs,
                round,
                stop_reason: result.stopReason,
              },
              "autonomous_sourcing_proposal_confirmation_step",
            );
            return result;
          },
        );

        if (
          confirmation.outcome === "stale" ||
          confirmation.outcome === "not_found"
        ) {
          return { buildId, errorCode: null, outcome: confirmation.outcome };
        }
        // Only time or a provider rate limit is worth another round; a cap, the
        // switch, an unavailable provider or a refusal of the engine itself
        // would answer the same again.
        const waitsForProvider =
          confirmation.outcome === "stopped" &&
          confirmation.stopReason === "provider_rate_limited";
        if (confirmation.outcome !== "yielded" && !waitsForProvider) break;
        if (round + 1 >= maximumConfirmationRounds) break;
        if (waitsForProvider) {
          await step.sleep(
            `wait-for-proposal-confirmation-${round}`,
            Math.min(
              Math.max(
                confirmation.retryAfterMs ?? defaultCooldownMilliseconds,
                0,
              ),
              maximumCooldownMilliseconds,
            ),
          );
        }
      }

      const completion = await step.run(
        "complete-target-list-build",
        async () => {
          const result = await completeAutonomousSourcingTargetListBuildStep(
            database,
            { buildId },
          );
          if (result.outcome === "busy") {
            throw new RetryAfterError(
              "autonomous_sourcing_target_list_build_busy",
              afterLease(result.retryAt),
            );
          }
          workflowsLogger.info(
            {
              added: "addedCount" in result ? result.addedCount : null,
              build_id: buildId,
              cycle_start_outcome:
                "cycleStartOutcome" in result ? result.cycleStartOutcome : null,
              merged: "mergedCount" in result ? result.mergedCount : null,
              not_checked:
                "notCheckedCount" in result ? result.notCheckedCount : null,
              not_confirmed:
                "notConfirmedCount" in result ? result.notConfirmedCount : null,
              outcome: result.outcome,
            },
            "autonomous_sourcing_target_list_build_completed",
          );
          return result;
        },
      );
      return {
        buildId,
        cycleStartOutcome:
          "cycleStartOutcome" in completion
            ? completion.cycleStartOutcome
            : null,
        errorCode: null,
        outcome: completion.outcome,
      };
    },
  );
}
