import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  deadLetterMarketCompanyRefresh,
  recomputeMarketCompanySignals,
  runMarketCompanyRefreshStep,
  type MarketCompanyRefreshWorkerPort,
  type MarketSignalPort,
  type SourcingChatExaAdmission,
  type SourcingCompanyLookupPort,
} from "@provena/application";
import {
  marketCompanyRefreshRequestedEnvelopeSchema,
  marketCompanyRefreshRequestedEventName,
} from "@provena/contracts";

import { workflowsLogger } from "../observability";
import { settleAutonomousSourcingCycleFailure } from "./run-autonomous-sourcing-cycle";

export const marketCompanyRefreshRequestedEvent = eventType(
  marketCompanyRefreshRequestedEventName,
  {
    schema: marketCompanyRefreshRequestedEnvelopeSchema,
    version: "1",
  },
);

type MarketCompanyRefreshStore = MarketCompanyRefreshWorkerPort &
  SourcingChatExaAdmission &
  MarketSignalPort;

/**
 * A company the provider rate-limits, or the shared gate keeps busy, is looked up
 * again after the wait, at most this many rounds in all. The last round ends the job
 * with the reason instead of handing it back, so a job is never left pending.
 */
const maximumRefreshRounds = 3;

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * PRO-654. Asks Exa about one tracked market company, once, and keeps the answer as
 * the company's snapshot for the UTC day. The daily door queued the job within the
 * day's cap, and the paid call is fenced in PostgreSQL: the begin door writes the
 * dispatching snapshot with the lookup's reservation before the call, so a re-run
 * step never sends a company twice, and a lookup a crash left behind is settled by
 * the next claim as interrupted, charged the reserve, and never repeated.
 *
 * Retries are 3 and cover crashes only. A 429 is not a crash: the shared cooldown is
 * recorded, the job is handed back, and the function sleeps for what Exa asked, from
 * 5 seconds to 15 minutes, and claims it again for up to two more rounds. Two runs
 * go at once, because the shared Exa gate spaces the calls whatever the concurrency.
 * Without `MARKET_REFRESH_ENABLED` and the Exa key a job ends
 * `configuration_unavailable` and sends nothing.
 *
 * PRO-655. After the job recorded an answer for the company, matched or a miss, one more step
 * evaluates the company's signals and openness score from what is now stored. It is a step of
 * its own, after the paid call's, so a retry of it never repeats the call, and it calls no
 * provider. An evaluation the database refuses as stale is left to the daily pass, which
 * picks the company up again until it is scored for the day.
 *
 * The claim token never leaves a step. Step outputs carry identifiers, codes and
 * counts: the company's name, website, Exa id and figures are read from PostgreSQL
 * and Exa inside the step and are never carried by a step, an event or a log.
 */
export function createRefreshMarketCompany(
  inngest: Inngest,
  database: MarketCompanyRefreshStore,
  companyLookup: SourcingCompanyLookupPort,
  available: boolean,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 2 }],
      id: "refresh-market-company-v1",
      name: "Refresh a market company",
      // The same wait through a live lease as a cycle's: a claimant that finishes
      // during the wait wins, and an abandoned final claim becomes visible as
      // retries exhausted instead of a job that stays pending.
      onFailure: async ({ event, step }) => {
        return settleAutonomousSourcingCycleFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(`dead-letter-market-company-refresh${suffix}`, () =>
              deadLetterMarketCompanyRefresh(database, event.data.event.data),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-market-company-refresh-lease"
                : `wait-for-market-company-refresh-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 3,
      triggers: [marketCompanyRefreshRequestedEvent],
    },
    async ({ event, step }) => {
      const jobRunId = event.data.recordId;

      for (let round = 0; ; round += 1) {
        const finalRound = round + 1 >= maximumRefreshRounds;
        const attempt = await step.run(
          `refresh-market-company-${round}`,
          async () => {
            const result = await runMarketCompanyRefreshStep(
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
                throw new Error("market_company_refresh_busy");
              }
              throw new RetryAfterError(
                "market_company_refresh_busy",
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
              "market_company_refresh_step",
            );
            return result;
          },
        );

        if (attempt.outcome !== "released" || finalRound) {
          const answered =
            attempt.outcome === "settled" &&
            (attempt.resultCode === "observed" ||
              attempt.resultCode === "not_matched");
          const marketCompanyId = attempt.marketCompanyId;
          const signals =
            answered && marketCompanyId !== null
              ? await step.run("recompute-market-company-signals", async () => {
                  const recomputed = await recomputeMarketCompanySignals(
                    database,
                    { marketCompanyId },
                  );
                  workflowsLogger.info(
                    {
                      job_run_id: jobRunId,
                      outcome: recomputed.outcome,
                    },
                    "market_company_signals_recomputed",
                  );
                  return recomputed;
                })
              : null;
          return {
            jobRunId,
            outcome: attempt.outcome,
            resultCode: attempt.resultCode,
            signals,
          };
        }
        await step.sleep(
          `wait-for-market-company-refresh-${round}`,
          attempt.retryAfterMs ?? 5_000,
        );
      }
    },
  );
}
