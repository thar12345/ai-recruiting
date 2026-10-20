import { eventType, type Inngest } from "inngest";

import {
  runLinkedInImportRow,
  type LinkedInImportRunPort,
  type LinkedInProfileEnrichPort,
  type SourcingRunScanCompanyFactsPorts,
} from "@provena/application";
import {
  linkedInImportMaximumRows,
  linkedinImportRequestedEnvelopeSchema,
} from "@provena/contracts";

export const linkedinImportRequestedEvent = eventType(
  "provena/linkedin-import.requested.v1",
  { schema: linkedinImportRequestedEnvelopeSchema, version: "1" },
);

/** The gate may hold a row for at most this long before the import gives up
 * rather than calling the provider very late or out of turn. */
const maximumWaitHorizonMs = 10 * 60 * 1000;
/** At most this many waits per row before giving up. */
const maximumWaitsPerRow = 5;
/** Every row, then the stop past the last one. */
const maximumRowOrdinal = linkedInImportMaximumRows + 1;

export async function deadLetterLinkedInImport(
  database: Pick<LinkedInImportRunPort, "deadLetterLinkedInImport">,
  eventData: unknown,
): Promise<
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "dead_lettered" | "not_found" | "replayed" }>
> {
  const original = linkedinImportRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return database.deadLetterLinkedInImport(original.data.recordId);
}

/**
 * `busy` is a settle or persist the database refused after the paid fetch (a
 * stale claim or a lapsed lease), and `failed` is a completion it refused.
 * Neither ends the import: the run is still in flight, so the step throws and
 * Inngest retries it. A retry claims the same row again, and a row left
 * processing settles from the profile that reached the database or as unknown,
 * never by a second paid call; once the retries run out, `onFailure`
 * dead-letters the import.
 */
export async function runLinkedInImportStep(
  run: () => ReturnType<typeof runLinkedInImportRow>,
) {
  const result = await run();
  if (result.outcome === "busy" || result.outcome === "failed") {
    throw new Error(`linkedin_import_step_${result.outcome}`);
  }
  return result;
}

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * A failure handler has one attempt. If its job still has a live claim, wait
 * through each authoritative lease before trying to terminalize it, exactly as
 * `settleSourcingScanFailure` does for a search.
 */
export async function settleLinkedInImportFailure(
  deadLetter: (attempt: number) => ReturnType<typeof deadLetterLinkedInImport>,
  sleepUntil: (date: Date, attempt: number) => Promise<unknown>,
) {
  for (let attempt = 0; ; attempt += 1) {
    const result = await deadLetter(attempt);
    if (result.outcome !== "busy") return result;
    await sleepUntil(afterLease(result.retryAt), attempt);
  }
}

/**
 * PRO-462. One Role's LinkedIn import: one Inngest step per URL, so a crash
 * between rows never fetches a paid profile twice. `retries: 3` exists to
 * recover a genuine crash mid-step -- memoization means a row already settled
 * is never re-billed on such a retry -- not to retry an expected outcome,
 * which `runLinkedInImportRow` never throws for: a profile that is not found,
 * a provider failure and a suppressed person each settle their own row and the
 * import continues with the next. Concurrency is one import per Role, plus the
 * same account-wide cap a search runs under; the database refuses a second
 * import while one is in flight, so the key is a backstop.
 *
 * A `waiting` outcome (the shared account-wide Crust token-rate gate is
 * momentarily held) sleeps until the gate's own `nextEligibleAt` and retries
 * the same row, up to five times and never past a ten-minute horizon; beyond
 * either bound the import gives up in its own step with one direct
 * `dead_letter_linkedin_import(jobId, "provider_rate_limited")` call, because
 * that is what happened to the provider, not a worker delivery failure.
 * `onFailure`'s `workflow_retries_exhausted` default remains for a crash that
 * exhausts the three Inngest retries.
 */
export function createImportLinkedInProfiles(
  inngest: Inngest,
  database: LinkedInImportRunPort,
  enrich: LinkedInProfileEnrichPort,
  companyFacts?: SourcingRunScanCompanyFactsPorts,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 2 }, { key: "event.data.roleId", limit: 1 }],
      id: "import-linkedin-profiles-v1",
      name: "Import a Role's LinkedIn profiles into its review queue",
      onFailure: async ({ event, step }) => {
        return settleLinkedInImportFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(`dead-letter-linkedin-import${suffix}`, () =>
              deadLetterLinkedInImport(database, event.data.event.data),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-linkedin-import-lease"
                : `wait-for-linkedin-import-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 3,
      triggers: [linkedinImportRequestedEvent],
    },
    async ({ event, step }) => {
      const jobId = event.data.recordId;

      for (let ordinal = 1; ordinal <= maximumRowOrdinal; ordinal += 1) {
        let result = await step.run(`import-row-${ordinal}`, () =>
          runLinkedInImportStep(() =>
            runLinkedInImportRow(
              database,
              enrich,
              jobId,
              ordinal,
              { now: () => new Date() },
              companyFacts,
            ),
          ),
        );

        let wait = 0;
        let horizonExceeded = false;
        while (result.outcome === "waiting" && wait < maximumWaitsPerRow) {
          const nextEligibleAt = new Date(result.nextEligibleAt);
          if (
            Number.isNaN(nextEligibleAt.getTime()) ||
            nextEligibleAt.getTime() - Date.now() > maximumWaitHorizonMs
          ) {
            horizonExceeded = true;
            break;
          }
          await step.sleepUntil(`wait-row-${ordinal}-${wait}`, nextEligibleAt);
          wait += 1;
          result = await step.run(`import-row-${ordinal}-retry-${wait}`, () =>
            runLinkedInImportStep(() =>
              runLinkedInImportRow(
                database,
                enrich,
                jobId,
                ordinal,
                { now: () => new Date() },
                companyFacts,
              ),
            ),
          );
        }

        if (horizonExceeded || result.outcome === "waiting") {
          // The token-less dead-letter door answers `busy` while the job's own
          // lease is live -- the common case, since the previous row renewed it
          // seconds ago -- so the give-up waits the lease out exactly as
          // onFailure does; otherwise the import would be left running with no
          // step to settle it.
          await settleLinkedInImportFailure(
            (attempt) => {
              const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
              return step.run(`give-up-row-${ordinal}${suffix}`, () =>
                database.deadLetterLinkedInImport(
                  jobId,
                  "provider_rate_limited",
                ),
              );
            },
            (date, attempt) =>
              step.sleepUntil(`give-up-row-${ordinal}-wait-${attempt}`, date),
          );
          return { outcome: "failed" as const };
        }
        if (result.outcome === "continue") {
          continue;
        }
        return result;
      }

      throw new Error("linkedin_import_row_ordinal_exceeded");
    },
  );
}
