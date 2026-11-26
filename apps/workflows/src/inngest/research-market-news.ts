import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  completeMarketNewsResearchStep,
  deadLetterMarketNewsResearch,
  recomputeMarketNewsCompanies,
  runMarketNewsCompanyConfirmationStep,
  runMarketNewsResearchStep,
  type MarketNewsResearchPort,
  type MarketNewsWorkerPort,
  type MarketSignalPort,
  type SourcingChatExaAdmission,
  type SourcingCompanyLookupPort,
} from "@provena/application";
import {
  marketNewsResearchRequestedEnvelopeSchema,
  marketNewsResearchRequestedEventName,
} from "@provena/contracts";

import { workflowsLogger } from "../observability";
import { settleAutonomousSourcingCycleFailure } from "./run-autonomous-sourcing-cycle";

export const marketNewsResearchRequestedEvent = eventType(
  marketNewsResearchRequestedEventName,
  {
    schema: marketNewsResearchRequestedEnvelopeSchema,
    version: "1",
  },
);

type MarketNewsResearchStore = MarketNewsWorkerPort &
  SourcingChatExaAdmission &
  MarketSignalPort;

/**
 * Each round is one step of at most about 200 seconds of lookups, three at a time, so the most a
 * task confirms (5) fits one round and a slow provider fits three. A task still unfinished after
 * the last round completes anyway: the candidates no lookup answered go unsent and their events
 * are dropped as unconfirmed.
 */
const maximumConfirmationRounds = 3;
/** The most the function waits out one provider rate limit. */
const maximumCooldownMilliseconds = 60_000;
const defaultCooldownMilliseconds = 5_000;

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * PRO-656. Researches one industry or one company's news for the day: the research model reads the
 * web, each event it names is grounded on its own and the ones a tracked company can keep become
 * sourced, dated signals; a strong event about an untracked company is confirmed with one Exa
 * lookup, paid from the market's daily cap, and tracks the company only when Exa returns it. The
 * companies the task changed are then evaluated, so a new signal scores the same day. A company
 * whose evaluation is skipped keeps its earlier score until the next day's daily evaluation, because
 * that evaluation runs at 03:37 UTC, before this function's 05:13 UTC run.
 *
 * Retries are 3 and cover crashes only. Both paid calls are fenced in PostgreSQL: the begin door
 * holds the research call's price under the day's cap and writes its AI run before the call, so
 * a re-run research step never calls the model again, and each lookup is written before it is
 * sent, so a re-run confirmation step never sends a company twice. A call a crash left behind is
 * charged its reserve by the next claim and never repeated. Two tasks run at once: the cap and the
 * shared Exa gate bound the spend and the call rate whatever the concurrency.
 *
 * The research step holds the untrusted text, so it is one `step.run`: Inngest persists step
 * inputs and outputs, and the claim token never leaves a step. Step outputs carry identifiers,
 * codes and counts. An industry label, a company's name, its domain, an address or anything the
 * model wrote is never in a step, an event or a log. Without `MARKET_REFRESH_ENABLED` and the
 * OpenAI key a task ends `configuration_unavailable` before any call, and a task already past
 * research begins no Exa lookup: its candidates go unsent when it completes.
 */
export function createResearchMarketNews(
  inngest: Inngest,
  database: MarketNewsResearchStore,
  research: MarketNewsResearchPort,
  companyLookup: SourcingCompanyLookupPort,
  available: boolean,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 2 }],
      id: "research-market-news-v1",
      name: "Research a market subject's news",
      // The same wait through a live lease as a cycle's: a claimant that finishes during the wait
      // wins, and an abandoned final claim becomes visible as retries exhausted instead of a task
      // that stays open.
      onFailure: async ({ event, step }) => {
        return settleAutonomousSourcingCycleFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(`dead-letter-market-news-research${suffix}`, () =>
              deadLetterMarketNewsResearch(database, event.data.event.data),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-market-news-research-lease"
                : `wait-for-market-news-research-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 3,
      triggers: [marketNewsResearchRequestedEvent],
    },
    async ({ event, step }) => {
      const jobRunId = event.data.recordId;

      const researched = await step.run("research-market-news", async () => {
        const result = await runMarketNewsResearchStep(
          { available, doors: database, research },
          { jobRunId },
        );
        if (result.outcome === "busy") {
          if (result.retryAt === null) {
            throw new Error("market_news_research_busy");
          }
          throw new RetryAfterError(
            "market_news_research_busy",
            afterLease(result.retryAt),
          );
        }
        workflowsLogger.info(
          {
            call_made: result.callMade,
            candidates_queued: result.candidatesQueued,
            drop_counts: result.dropCounts,
            duplicates: result.duplicates,
            events_returned: result.eventsReturned,
            job_run_id: jobRunId,
            listed_recorded: result.listedRecorded,
            outcome: result.outcome,
            result_code: result.resultCode,
            signals_inserted: result.signalsInserted,
            task_id: result.taskId,
          },
          "market_news_research_step",
        );
        return result;
      });
      // A task that ended, was interrupted or is gone has nothing left to do.
      if (researched.outcome !== "researched") {
        return {
          jobRunId,
          outcome: researched.outcome,
          resultCode: researched.resultCode,
        };
      }

      for (let round = 0; round < maximumConfirmationRounds; round += 1) {
        const confirmation = await step.run(
          `confirm-market-news-companies-${round}`,
          async () => {
            const result = await runMarketNewsCompanyConfirmationStep(
              {
                admission: database,
                available,
                doors: database,
                lookup: companyLookup,
              },
              { correlationId: event.data.correlationId, jobRunId },
            );
            if (result.outcome === "busy") {
              if (result.retryAt === null) {
                throw new Error("market_news_research_busy");
              }
              throw new RetryAfterError(
                "market_news_research_busy",
                afterLease(result.retryAt),
              );
            }
            workflowsLogger.info(
              {
                confirmed: result.confirmed,
                job_run_id: jobRunId,
                lookups_sent: result.lookupsSent,
                not_confirmed: result.notConfirmed,
                outcome: result.outcome,
                pending: result.pending,
                retry_after_ms: result.retryAfterMs,
                round,
                stop_reason: result.stopReason,
              },
              "market_news_confirmation_step",
            );
            return result;
          },
        );

        if (
          confirmation.outcome === "stale" ||
          confirmation.outcome === "not_found" ||
          confirmation.outcome === "interrupted"
        ) {
          return {
            jobRunId,
            outcome: confirmation.outcome,
            resultCode: null,
          };
        }
        // Only time or a provider rate limit is worth another round; the cap, an unavailable
        // provider or a refusal of the account would answer the same again.
        const waitsForProvider =
          confirmation.outcome === "stopped" &&
          confirmation.stopReason === "provider_rate_limited";
        if (confirmation.outcome !== "yielded" && !waitsForProvider) break;
        if (round + 1 >= maximumConfirmationRounds) break;
        if (waitsForProvider) {
          await step.sleep(
            `wait-for-market-news-confirmation-${round}`,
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

      const recomputed = await step.run(
        "recompute-market-news-companies",
        async () => {
          const result = await recomputeMarketNewsCompanies(
            { doors: database, signals: database },
            { jobRunId },
          );
          if (result.outcome === "busy") {
            if (result.retryAt === null) {
              throw new Error("market_news_research_busy");
            }
            throw new RetryAfterError(
              "market_news_research_busy",
              afterLease(result.retryAt),
            );
          }
          workflowsLogger.info(
            {
              applied: result.applied,
              companies: result.companies,
              job_run_id: jobRunId,
              outcome: result.outcome,
              refused: result.refused,
              skipped: result.skipped,
            },
            "market_news_companies_recomputed",
          );
          return result;
        },
      );
      if (
        recomputed.outcome === "stale" ||
        recomputed.outcome === "not_found" ||
        recomputed.outcome === "interrupted"
      ) {
        return { jobRunId, outcome: recomputed.outcome, resultCode: null };
      }

      const completion = await step.run(
        "complete-market-news-research",
        async () => {
          const result = await completeMarketNewsResearchStep(database, {
            jobRunId,
          });
          if (result.outcome === "busy") {
            throw new RetryAfterError(
              "market_news_research_busy",
              afterLease(result.retryAt),
            );
          }
          workflowsLogger.info(
            { job_run_id: jobRunId, outcome: result.outcome },
            "market_news_research_completed",
          );
          return result;
        },
      );
      return {
        companies: recomputed.companies,
        jobRunId,
        outcome: completion.outcome,
        resultCode: null,
      };
    },
  );
}
