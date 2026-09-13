import { randomUUID } from "node:crypto";

import { cron, RetryAfterError, type Inngest } from "inngest";

import {
  runSendingReleaseSweep,
  type SendingCampaignPort,
  type SendingReleaseEffectAdmissionPort,
  type SendingReleaseStore,
  type SendingReleaseSummary,
} from "@provena/application";

import { workflowsLogger } from "../observability";
import {
  bindSendingReleaseEffectAdmission,
  unavailableSendingReleaseEffectAdmission,
} from "../lib/sending-release-admission";

/**
 * The only worker that pushes new leads.
 *
 * It runs inside the stored sending window on weekdays and, at each opening,
 * recovers every unfinished batch before considering fresh demand. Recovery is
 * not conditional on there being anything new to send: a batch the provider may
 * already hold is an outstanding liability, and a run that admitted new work
 * while one was open would spend allowance on top of an obligation nobody had
 * accounted for.
 *
 * Concurrency is one per environment and the retry budget is three. Neither is
 * what makes the push safe — the ordered control lane and the fenced effect are,
 * and they hold across processes where a function-local limit does not.
 *
 * Without both a configured provider key and the independent release gate the
 * composition selects no adapter. The run discovers recovery liabilities but
 * admits no fresh batch and requests no day transition.
 */

const runBudgetMilliseconds = 200_000;
const batchLimit = 50;
const campaignLimit = 50;
const memberLimit = 100;
const leaseSeconds = 120;
const retryAfter = `${leaseSeconds}s`;

export interface ReleaseSendsDependencies {
  readonly correlationId: () => string;
  readonly now: () => Date;
}

const productionDependencies: ReleaseSendsDependencies = Object.freeze({
  correlationId: randomUUID,
  now: () => new Date(),
});

export function createReleaseSends(
  inngest: Inngest,
  database: Omit<SendingReleaseStore, "admit">,
  provider: SendingCampaignPort | null,
  dependencies: ReleaseSendsDependencies = productionDependencies,
  releaseAdmission: SendingReleaseEffectAdmissionPort = unavailableSendingReleaseEffectAdmission,
) {
  const applicationStore = bindSendingReleaseEffectAdmission(
    database,
    releaseAdmission,
  );
  return inngest.createFunction(
    {
      concurrency: 1,
      id: "release-sends-v1",
      name: "Release sends",
      retries: 3,
      // The stored policy window is the authority; this only decides when the
      // worker wakes. Every send-time operand is re-proved in the database.
      triggers: [cron("TZ=America/Chicago */30 8-15 * * 1-5")],
    },
    async ({ step }) => {
      const correlationId = await step.run(
        "checkpoint-release-correlation",
        async () => dependencies.correlationId(),
      );

      const summary = await step.run(
        "recover-and-release",
        async (): Promise<SendingReleaseSummary> => {
          let result: SendingReleaseSummary;
          try {
            const applicationPorts = {
              store: applicationStore,
              provider,
            };
            result = await runSendingReleaseSweep(
              applicationPorts,
              {
                correlationId,
                deadlineMs: runBudgetMilliseconds,
                batchLimit,
                campaignLimit,
                memberLimit,
                leaseSeconds,
              },
              {
                // Fresh per unit of work. Inngest memoizes this step's result,
                // so a transport retry of the step replays the summary rather
                // than minting new tokens and claiming a second lane position.
                ownerToken: dependencies.correlationId,
                effectToken: dependencies.correlationId,
                runId: dependencies.correlationId,
              },
              { now: dependencies.now },
            );
          } catch (cause) {
            // The cause can carry driver detail and Inngest persists a thrown
            // message, so the wrapper stays opaque while the cause stays on the
            // object for the process-local logger.
            throw new Error("release_sends_failed", { cause });
          }
          if (result.retryableFailures > 0)
            throw new RetryAfterError("release_sends_retry", retryAfter);
          return result;
        },
      );

      await step.run("record-release-summary", () => {
        workflowsLogger.info(
          {
            batches_recovered: summary.batchesRecovered,
            batches_released: summary.batchesReleased,
            campaigns_considered: summary.campaignsConsidered,
            days_renewed: summary.daysRenewed,
            added_count: summary.added,
            ambiguous_count: summary.ambiguous,
            refused_count: summary.refused,
            retryable_failure_count: summary.retryableFailures,
            composition_inactive_count: summary.compositionInactive,
            cancellation_owed_count: summary.cancellationsOwed,
            unavailable_count: summary.unavailable,
          },
          "release_sends_completed",
        );
        return null;
      });
      return summary;
    },
  );
}
