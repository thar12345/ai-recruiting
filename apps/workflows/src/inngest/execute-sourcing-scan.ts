import { eventType, type Inngest } from "inngest";

import {
  runSourcingScanPage,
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
/** Ten pages is the SQL door's own backstop; this is only a defensive
 * ceiling on the worker's own loop, which should never be reached because
 * `claim_sourcing_run_page` always stops by ordinal 11. */
const maximumPageOrdinal = 25;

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
 * A `waiting` outcome (the shared account-wide token-rate gate is momentarily
 * held) sleeps until the gate's own reported `nextEligibleAt` and retries the
 * same page, up to five times and never past a ten-minute horizon; beyond
 * either bound the step throws, which onFailure's `dead_letter_sourcing_scan`
 * settles the run terminally (as `workflow_retries_exhausted`) rather than
 * risking a very late or out-of-turn provider call.
 */
export function createExecuteSourcingScan(
  inngest: Inngest,
  database: SourcingRunScanPort,
  search: SourcingRunSearchPort,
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
          runSourcingScanPage(database, search, jobId, ordinal, {
            now: () => new Date(),
          }),
        );

        let wait = 0;
        while (result.outcome === "waiting" && wait < maximumWaitsPerPage) {
          const nextEligibleAt = new Date(result.nextEligibleAt);
          if (
            Number.isNaN(nextEligibleAt.getTime()) ||
            nextEligibleAt.getTime() - Date.now() > maximumWaitHorizonMs
          ) {
            throw new Error("sourcing_scan_rate_limit_horizon_exceeded");
          }
          await step.sleepUntil(`wait-page-${ordinal}-${wait}`, nextEligibleAt);
          wait += 1;
          result = await step.run(`scan-page-${ordinal}-retry-${wait}`, () =>
            runSourcingScanPage(database, search, jobId, ordinal, {
              now: () => new Date(),
            }),
          );
        }

        if (result.outcome === "waiting") {
          throw new Error("sourcing_scan_rate_limit_retries_exhausted");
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
