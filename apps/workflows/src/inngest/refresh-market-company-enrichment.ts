import { randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  runMarketCompanyEnrichmentStep,
  type MarketCompanyEnrichmentProviderPort,
  type MarketCompanyEnrichmentStepCounts,
  type MarketCompanyEnrichmentWorkerPort,
} from "@provena/application";
import type { MarketCompanyEnrichmentStopReason } from "@provena/domain";

import { workflowsLogger } from "../observability";

export interface RefreshMarketCompanyEnrichmentDependencies {
  readonly correlationId: () => string;
  readonly now: () => Date;
}

const productionDependencies: RefreshMarketCompanyEnrichmentDependencies =
  Object.freeze({ correlationId: randomUUID, now: () => new Date() });

/**
 * Daily at 01:47 UTC, before the 03:37 company lookups and the 04:07 headcount backfill, which share the
 * account's one Crustdata pacing gate and the day's money. Enrichment's own share of the talent
 * intelligence cap is a policy setting, so it leaves room for them.
 */
export const marketCompanyEnrichmentSchedule = "CRON_TZ=UTC 47 1 * * *";

/**
 * A round is one step of at most five companies that ends without a pacing wait. Forty rounds are at most
 * two hundred companies, which is more than the daily share pays for, so a run that has not stopped by then
 * ends with `round_limit` and tomorrow picks up the rest.
 */
const maximumRounds = 40;

/**
 * Crustdata's pacing admits a paid call every four seconds, so most steps end in a wait for the next slot
 * after one call. A wait is not a round, or a run would make forty calls and no more. Waits have their own
 * bound, two for each of the two hundred companies (the free identify and the paid call), so a run is at
 * most 440 steps whatever the gate answers.
 */
const maximumWaits = 400;

const emptyCounts: MarketCompanyEnrichmentStepCounts = Object.freeze({
  ambiguous: 0,
  claimed: 0,
  failed: 0,
  fetched: 0,
  identified: 0,
  interrupted: 0,
  notFound: 0,
  refused: 0,
  rowsAdded: 0,
  unresolved: 0,
});

function add(
  total: MarketCompanyEnrichmentStepCounts,
  step: MarketCompanyEnrichmentStepCounts,
): MarketCompanyEnrichmentStepCounts {
  return Object.freeze({
    ambiguous: total.ambiguous + step.ambiguous,
    claimed: total.claimed + step.claimed,
    failed: total.failed + step.failed,
    fetched: total.fetched + step.fetched,
    identified: total.identified + step.identified,
    interrupted: total.interrupted + step.interrupted,
    notFound: total.notFound + step.notFound,
    refused: total.refused + step.refused,
    rowsAdded: total.rowsAdded + step.rowsAdded,
    unresolved: total.unresolved + step.unresolved,
  });
}

/**
 * PRO-754. Enriches each tracked market company from Crustdata about once a calendar month: its funding
 * rounds, its headcount by function and its open jobs, in one paid call that the database fences before it
 * is made. Companies on an active Role's target list come first, then companies never enriched, then the
 * rest, oldest attempt first. When the talent intelligence cap or the enrichment's daily share is reached,
 * the run stops and tomorrow's picks up.
 *
 * Without `TALENT_INTELLIGENCE_ENABLED` and `CRUSTDATA_API_KEY` the function answers
 * `configuration_unavailable` without calling a door: nothing is claimed, reserved or sent.
 *
 * One run at a time, because the account's Crustdata pacing admits one call after another and two runs
 * would only contend for it. Retries are 3 and cover a crash and a provider that is down. The paid call is
 * fenced in PostgreSQL: the fetch row is written with its reservation before the call, so a step that runs
 * again finds the company already fetched and sends nothing. A call a crash left behind is settled by the
 * next claim, 15 minutes later, as interrupted and charged its reserve, which is why there is no
 * `onFailure` to settle it. A step's output is ids, codes and counts: a company's name, domain, investors,
 * teams and figures are read inside the step and never leave it.
 */
export function createRefreshMarketCompanyEnrichment(
  inngest: Inngest,
  database: Pick<
    MarketCompanyEnrichmentWorkerPort,
    | "beginMarketCompanyEnrichment"
    | "claimMarketCompanyEnrichments"
    | "recordMarketCompanyEnrichment"
    | "recordMarketCompanyEnrichmentIdentity"
  >,
  provider: MarketCompanyEnrichmentProviderPort,
  available: boolean,
  dependencies: RefreshMarketCompanyEnrichmentDependencies = productionDependencies,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 1 }],
      id: "refresh-market-company-enrichment-v1",
      name: "Refresh the monthly market company enrichment",
      retries: 3,
      triggers: [cron(marketCompanyEnrichmentSchedule)],
    },
    async ({ step }) => {
      if (!available) {
        await step.run("market-company-enrichment-unavailable", () => {
          workflowsLogger.info(
            { outcome: "configuration_unavailable" },
            "market_company_enrichment_unavailable",
          );
          return { outcome: "configuration_unavailable" as const };
        });
        return {
          counts: emptyCounts,
          outcome: "configuration_unavailable" as const,
          rounds: 0,
          stopReason: "configuration_unavailable" as const,
          waits: 0,
        };
      }

      const correlationId = await step.run(
        "open-market-company-enrichment-run",
        () => dependencies.correlationId(),
      );
      let excluded: readonly string[] = [];
      let counts = emptyCounts;

      let rounds = 0;
      let waits = 0;
      while (rounds < maximumRounds && waits < maximumWaits) {
        const stepIndex = rounds + waits;
        const excludedNow = excluded;
        const batch = await step.run(
          `market-company-enrichment-batch-${stepIndex}`,
          async () => {
            const result = await runMarketCompanyEnrichmentStep(
              { doors: database, now: dependencies.now, provider },
              { correlationId, excludedMarketCompanyIds: excludedNow },
            );
            workflowsLogger.info(
              {
                ambiguous: result.counts.ambiguous,
                claimed: result.counts.claimed,
                failed: result.counts.failed,
                fetched: result.counts.fetched,
                identified: result.counts.identified,
                interrupted: result.counts.interrupted,
                not_found: result.counts.notFound,
                outcome: result.outcome,
                refused: result.counts.refused,
                round: stepIndex,
                rows_added: result.counts.rowsAdded,
                stop_reason: result.stopReason,
                unresolved: result.counts.unresolved,
              },
              "market_company_enrichment_step",
            );
            return result;
          },
        );
        excluded = batch.excluded;
        counts = add(counts, batch.counts);

        if (batch.outcome === "sleep") {
          waits += 1;
          if (batch.sleepUntil !== null) {
            await step.sleepUntil(
              `wait-for-crustdata-pacing-${stepIndex}`,
              new Date(batch.sleepUntil),
            );
          }
          continue;
        }
        rounds += 1;
        if (batch.outcome === "continue") continue;
        return {
          counts,
          outcome: batch.outcome,
          rounds,
          stopReason: batch.stopReason,
          waits,
        };
      }
      return {
        counts,
        outcome: "stopped" as const,
        rounds,
        stopReason:
          "round_limit" as const satisfies MarketCompanyEnrichmentStopReason,
        waits,
      };
    },
  );
}
