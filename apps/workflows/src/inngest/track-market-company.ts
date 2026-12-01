import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  deadLetterMarketTrackingRequest,
  runMarketTrackingRequestStep,
  type MarketCompanyTrackingWorkerPort,
  type SourcingChatExaAdmission,
  type SourcingCompanyLookupPort,
} from "@provena/application";
import {
  marketCompanyTrackRequestedEnvelopeSchema,
  marketCompanyTrackRequestedEventName,
} from "@provena/contracts";
import { marketTrackingMaximumRounds } from "@provena/domain";

import { workflowsLogger } from "../observability";
import { settleAutonomousSourcingCycleFailure } from "./run-autonomous-sourcing-cycle";

export const marketCompanyTrackRequestedEvent = eventType(
  marketCompanyTrackRequestedEventName,
  {
    schema: marketCompanyTrackRequestedEnvelopeSchema,
    version: "1",
  },
);

type MarketCompanyTrackingStore = MarketCompanyTrackingWorkerPort &
  SourcingChatExaAdmission;

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * PRO-752. Asks Exa about one company a Member or a job asked to track, once, and tracks it when the
 * rule confirms it. The request queued the job, so a Member's own click or a role study's peer is
 * served at once and never waits for a daily door. The paid call is fenced in PostgreSQL: the begin
 * door writes the dispatching state with the lookup's reservation from the talent intelligence cap
 * before the call, so a re-run step never sends a company twice, and a lookup a crash left behind is
 * settled by the next claim as interrupted, charged the reserve, and never repeated.
 *
 * Retries are 3 and cover crashes only. A 429 or a busy shared gate is not a crash: the job is handed
 * back and the function sleeps for what Exa asked, from 5 seconds to 15 minutes, and claims it again
 * for up to two more rounds. Two runs go at once, because the shared Exa gate spaces the calls
 * whatever the concurrency. Without `TALENT_INTELLIGENCE_ENABLED` and the Exa key a job ends
 * `configuration_unavailable` and reserves and sends nothing.
 *
 * The claim token never leaves a step. Step outputs, logs and events carry identifiers, codes and
 * counts: the company's name, website, Exa id and a peer's Crustdata id are read from PostgreSQL and
 * Exa inside the step and are never carried by a step, an event or a log.
 */
export function createTrackMarketCompany(
  inngest: Inngest,
  database: MarketCompanyTrackingStore,
  companyLookup: SourcingCompanyLookupPort,
  available: boolean,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 2 }],
      id: "track-market-company-v1",
      name: "Track a company a Member or a job asked for",
      // The same wait through a live lease as a cycle's: a claimant that finishes during the wait
      // wins, and an abandoned final claim becomes visible as retries exhausted instead of a job
      // that stays pending.
      onFailure: async ({ event, step }) => {
        return settleAutonomousSourcingCycleFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(
              `dead-letter-market-tracking-request${suffix}`,
              () =>
                deadLetterMarketTrackingRequest(
                  database,
                  event.data.event.data,
                ),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-market-tracking-lease"
                : `wait-for-market-tracking-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 3,
      triggers: [marketCompanyTrackRequestedEvent],
    },
    async ({ event, step }) => {
      const jobRunId = event.data.recordId;

      for (let round = 0; ; round += 1) {
        const finalRound = round + 1 >= marketTrackingMaximumRounds;
        const attempt = await step.run(
          `track-market-company-${round}`,
          async () => {
            const result = await runMarketTrackingRequestStep(
              {
                admission: database,
                available,
                doors: database,
                lookup: companyLookup,
              },
              {
                correlationId: event.data.correlationId,
                finalRound,
                jobRunId,
              },
            );
            if (result.outcome === "busy") {
              if (result.retryAt === null) {
                throw new Error("market_tracking_busy");
              }
              throw new RetryAfterError(
                "market_tracking_busy",
                afterLease(result.retryAt),
              );
            }
            workflowsLogger.info(
              {
                job_run_id: jobRunId,
                lookup_sent: result.lookupSent,
                outcome: result.outcome,
                result_code: result.resultCode,
                retry_after_ms: result.retryAfterMs,
                round,
              },
              "market_tracking_step",
            );
            return result;
          },
        );

        if (attempt.outcome !== "released" || finalRound) {
          return {
            jobRunId,
            marketCompanyId: attempt.marketCompanyId,
            outcome: attempt.outcome,
            resultCode: attempt.resultCode,
          };
        }
        await step.sleep(
          `wait-for-market-tracking-${round}`,
          attempt.retryAfterMs ?? 5_000,
        );
      }
    },
  );
}
