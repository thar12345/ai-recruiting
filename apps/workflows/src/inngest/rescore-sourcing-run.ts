import { eventType, type Inngest } from "inngest";

import {
  runSourcingChecklistRescoreBatch,
  type SourcingChecklistRescorePort,
} from "@provena/application";
import { sourcingRunRescoreRequestedEnvelopeSchema } from "@provena/contracts";
import type { SourcingRunScanCompanyFactsPorts } from "@provena/application";

export const sourcingRunRescoreRequestedEvent = eventType(
  "provena/sourcing-run.rescore.requested.v1",
  { schema: sourcingRunRescoreRequestedEnvelopeSchema, version: "1" },
);

export async function deadLetterSourcingChecklistRescore(
  database: Pick<
    SourcingChecklistRescorePort,
    "deadLetterSourcingChecklistRescore"
  >,
  eventData: unknown,
): Promise<
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "dead_lettered" | "not_found" | "replayed" }>
> {
  const original =
    sourcingRunRescoreRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return database.deadLetterSourcingChecklistRescore(original.data.recordId);
}

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * A failure handler has one attempt. If its job still has a live claim, wait
 * through each authoritative lease before trying to terminalize it, exactly
 * as `settleSourcingScanFailure` does for the checklist scan worker.
 */
export async function settleSourcingChecklistRescoreFailure(
  deadLetter: (
    attempt: number,
  ) => ReturnType<typeof deadLetterSourcingChecklistRescore>,
  sleepUntil: (date: Date, attempt: number) => Promise<unknown>,
) {
  for (let attempt = 0; ; attempt += 1) {
    const result = await deadLetter(attempt);
    if (result.outcome !== "busy") return result;
    await sleepUntil(afterLease(result.retryAt), attempt);
  }
}

/** Today's UTC date, `YYYY-MM-DD` -- the fallback a pre-S5a rescore claim
 * (impossible in practice, since rescore is an S5a-only concept, but kept
 * for the same defensive reason `runSourcingScanPage` falls back for a
 * continuation) would compile against if the claim ever carried no pinned
 * `pool_as_of_date` of its own. In practice every rescore's `specJson` comes
 * from the exact version the tuning save pinned, and `pool_as_of_date` is
 * always the parent's own, so this path is not expected to run. */
function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * S5a (PRO-303). Re-scores a checklist scan's carried people against the
 * Role's current version at zero provider cost: `begin-rescore` claims the
 * run once (a single job-level claim token every batch step below reuses --
 * unlike the scan worker's per-page claims, since this claim is per-run, not
 * per-batch), then one `rescore-batch-${i}` step per hundred-row batch, then
 * `complete-rescore`. `retries: 3` is safe because every step here is
 * database-only (`runSourcingChecklistRescoreBatch` never calls a provider),
 * so a genuine crash mid-step can retry without spending anything twice --
 * `persist_sourcing_rescore_chunk` is idempotent per `(sourcing_run_id,
 * carried_from_result_id)` and per batch row.
 */
export function createRescoreSourcingRun(
  inngest: Inngest,
  database: SourcingChecklistRescorePort,
  companyFacts?: Pick<SourcingRunScanCompanyFactsPorts, "store">,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 2 }, { key: "event.data.roleId", limit: 1 }],
      id: "rescore-sourcing-run-v1",
      name: "Re-score a Role's scanned checklist run at zero provider cost",
      onFailure: async ({ event, step }) => {
        return settleSourcingChecklistRescoreFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(
              `dead-letter-sourcing-checklist-rescore${suffix}`,
              () =>
                deadLetterSourcingChecklistRescore(
                  database,
                  event.data.event.data,
                ),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-sourcing-checklist-rescore-lease"
                : `wait-for-sourcing-checklist-rescore-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 3,
      triggers: [sourcingRunRescoreRequestedEvent],
    },
    async ({ event, step }) => {
      const jobId = event.data.recordId;

      const claim = await step.run("begin-rescore", () =>
        database.claimSourcingChecklistRescore(jobId),
      );

      if (claim.outcome !== "claimed") {
        // already_settled: a replay after the job already finished.
        // not_found/role_inactive: nothing this worker can do -- the run
        // moved on (or the Role did) through another path.
        return Object.freeze({ outcome: claim.outcome });
      }

      const asOfDateUtc = claim.poolAsOfDate ?? todayUtc();

      for (let batchIndex = 0; batchIndex < claim.batchCount; batchIndex += 1) {
        const batchResult = await step.run(`rescore-batch-${batchIndex}`, () =>
          runSourcingChecklistRescoreBatch(
            database,
            companyFacts?.store === undefined
              ? undefined
              : { loadCompanyFacts: companyFacts.store.loadCompanyFacts },
            jobId,
            claim.claimToken,
            claim.specJson,
            batchIndex,
            { asOfDateUtc },
          ),
        );
        if (batchResult.outcome === "stale") {
          // The claim's lease lapsed mid-run: leave this to onFailure's
          // dead-letter or a later request's recovery rather than resume
          // here with a token that is no longer live.
          return Object.freeze({ outcome: "stale" as const });
        }
      }

      const complete = await step.run("complete-rescore", () =>
        database.completeSourcingChecklistRescore({
          claimToken: claim.claimToken,
          jobId,
        }),
      );
      return Object.freeze({ outcome: complete.outcome });
    },
  );
}
