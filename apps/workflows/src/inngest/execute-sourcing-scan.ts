import { eventType, type Inngest } from "inngest";

import {
  runSourcingScanPage,
  sourcingChecklistScanPageCap,
  type SourcingRunExaScanPorts,
  type SourcingRunScanCompanyFactsPorts,
  type SourcingRunScanPort,
} from "@provena/application";
import type { SourcingRunSearchPort } from "@provena/application";
import { sourcingScanRequestedEnvelopeSchema } from "@provena/contracts";

export const sourcingScanRequestedEvent = eventType(
  "provena/sourcing-scan.requested.v1",
  { schema: sourcingScanRequestedEnvelopeSchema, version: "1" },
);

/** The gate may hold a page for at most this long before the run gives up
 * rather than calling the provider very late or out of turn. */
const maximumWaitHorizonMs = 10 * 60 * 1000;
/** At most this many waits per page before giving up. */
const maximumWaitsPerPage = 5;
/** `claim_sourcing_run_page` stops by the ordinal after the page cap (41), and
 * an Exa run stops by its variant cap (at most 25) well inside it. This is
 * only a defensive ceiling on the worker's own loop, a few pages above those
 * stops, and should never be reached. */
const maximumPageOrdinal = sourcingChecklistScanPageCap + 5;

export async function deadLetterSourcingScan(
  database: Pick<SourcingRunScanPort, "deadLetterSourcingScan">,
  eventData: unknown,
): Promise<
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "dead_lettered" | "not_found" | "replayed" }>
> {
  const original = sourcingScanRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return database.deadLetterSourcingScan(original.data.recordId);
}

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * A failure handler has one attempt. If its job still has a live claim, wait
 * through each authoritative lease before trying to terminalize it, exactly
 * as `settleSourcingRunFailure` does for the legacy single-shot run.
 */
export async function settleSourcingScanFailure(
  deadLetter: (attempt: number) => ReturnType<typeof deadLetterSourcingScan>,
  sleepUntil: (date: Date, attempt: number) => Promise<unknown>,
) {
  for (let attempt = 0; ; attempt += 1) {
    const result = await deadLetter(attempt);
    if (result.outcome !== "busy") return result;
    await sleepUntil(afterLease(result.retryAt), attempt);
  }
}

/**
 * S2 (PRO-301). One Role's checklist scan: one Inngest step per provider
 * page, so a crash between pages never re-issues a paid page. `retries: 3`
 * exists to recover a genuine crash mid-step -- memoization means a page
 * already settled is never re-billed on such a retry -- not to retry an
 * expected outcome, which `runSourcingScanPage` never throws for.
 *
 * A scan re-opened after judgement is a new job on the same run, so it starts
 * at ordinal 1 again: every page the earlier job persisted answers
 * `already_persisted` and is skipped without a provider call, and the first
 * fresh claim continues from the run's stored cursor.
 *
 * An Exa run takes the same loop: a page is one query variant, claimed and
 * paid for once, and the Exa gate's `waiting` answer sleeps and retries the
 * same ordinal exactly like the Crust one. The run's own claim decides which
 * provider a page is for, so a worker without Exa ports fails an Exa page
 * rather than calling anything.
 *
 * A `waiting` outcome (the shared account-wide token-rate gate is momentarily
 * held) sleeps until the gate's own reported `nextEligibleAt` and retries the
 * same page, up to five times and never past a ten-minute horizon; beyond
 * either bound the function gives up in its own step -- one direct
 * `dead_letter_sourcing_scan(jobId, "provider_rate_limited")` call, no
 * throw and no retry spent -- because this is what happened to the provider
 * (its rate gate never freed up in time), not a worker delivery failure;
 * `onFailure`'s `workflow_retries_exhausted` default remains for a genuine
 * crash that exhausts the three Inngest retries instead.
 */
export function createExecuteSourcingScan(
  inngest: Inngest,
  database: SourcingRunScanPort,
  search: SourcingRunSearchPort,
  companyFacts?: SourcingRunScanCompanyFactsPorts,
  exa?: SourcingRunExaScanPorts,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 2 }, { key: "event.data.roleId", limit: 1 }],
      id: "execute-sourcing-scan-v1",
      name: "Scan a Role's checklist sourcing run across provider pages",
      onFailure: async ({ event, step }) => {
        return settleSourcingScanFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(`dead-letter-sourcing-scan${suffix}`, () =>
              deadLetterSourcingScan(database, event.data.event.data),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-sourcing-scan-lease"
                : `wait-for-sourcing-scan-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 3,
      triggers: [sourcingScanRequestedEvent],
    },
    async ({ event, step }) => {
      const jobId = event.data.recordId;

      for (let ordinal = 1; ordinal <= maximumPageOrdinal; ordinal += 1) {
        let result = await step.run(`scan-page-${ordinal}`, () =>
          runSourcingScanPage(
            database,
            search,
            jobId,
            ordinal,
            { now: () => new Date() },
            undefined,
            companyFacts,
            exa,
          ),
        );

        let wait = 0;
        let horizonExceeded = false;
        while (result.outcome === "waiting" && wait < maximumWaitsPerPage) {
          const nextEligibleAt = new Date(result.nextEligibleAt);
          if (
            Number.isNaN(nextEligibleAt.getTime()) ||
            nextEligibleAt.getTime() - Date.now() > maximumWaitHorizonMs
          ) {
            horizonExceeded = true;
            break;
          }
          await step.sleepUntil(`wait-page-${ordinal}-${wait}`, nextEligibleAt);
          wait += 1;
          result = await step.run(`scan-page-${ordinal}-retry-${wait}`, () =>
            runSourcingScanPage(
              database,
              search,
              jobId,
              ordinal,
              { now: () => new Date() },
              undefined,
              companyFacts,
              exa,
            ),
          );
        }

        if (horizonExceeded || result.outcome === "waiting") {
          // The token-less dead-letter door answers `busy` while the job's
          // own lease is live -- the common case here, since the previous
          // page renewed it seconds ago and the horizon check needs no sleep
          // -- so the give-up waits the lease out exactly as onFailure does;
          // otherwise the run would be left `running` with no step to settle it.
          await settleSourcingScanFailure(
            (attempt) => {
              const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
              return step.run(`give-up-page-${ordinal}${suffix}`, () =>
                database.deadLetterSourcingScan(jobId, "provider_rate_limited"),
              );
            },
            (date, attempt) =>
              step.sleepUntil(`give-up-page-${ordinal}-wait-${attempt}`, date),
          );
          return { outcome: "failed" as const };
        }
        if (result.outcome === "continue") {
          continue;
        }
        return result;
      }

      throw new Error("sourcing_scan_page_ordinal_exceeded");
    },
  );
}
