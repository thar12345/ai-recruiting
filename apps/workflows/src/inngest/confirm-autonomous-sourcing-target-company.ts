import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  deadLetterAutonomousSourcingTargetConfirmation,
  runAutonomousSourcingTargetConfirmationStep,
  type AutonomousSourcingStageFactsPort,
  type AutonomousSourcingTargetConfirmationWorkerPort,
  type SourcingChatExaAdmission,
  type SourcingCompanyLookupPort,
} from "@provena/application";
import {
  autonomousSourcingTargetCompanyConfirmRequestedEnvelopeSchema,
  autonomousSourcingTargetCompanyConfirmRequestedEventName,
} from "@provena/contracts";

import { workflowsLogger } from "../observability";
import { settleAutonomousSourcingCycleFailure } from "./run-autonomous-sourcing-cycle";

export const autonomousSourcingTargetCompanyConfirmRequestedEvent = eventType(
  autonomousSourcingTargetCompanyConfirmRequestedEventName,
  {
    schema: autonomousSourcingTargetCompanyConfirmRequestedEnvelopeSchema,
    version: "1",
  },
);

type AutonomousSourcingTargetConfirmationStore =
  AutonomousSourcingTargetConfirmationWorkerPort &
    AutonomousSourcingStageFactsPort &
    SourcingChatExaAdmission;

/**
 * A company the provider rate-limits is checked again after its cooldown, at
 * most this many rounds in all. The last round ends the job with the reason
 * instead of handing it back, so a Member's company is never left pending.
 */
const maximumConfirmationRounds = 3;

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * PRO-642. Confirms one company a Member added with exactly one Exa lookup, and
 * settles the job with what it found. The company is written pending by the add
 * door, and only a company confirmed here is ever planned or searched. Exa has no
 * exact company lookup, so the answer is accepted by a code rule (the website, or
 * the name read both ways), never by the model.
 *
 * Retries are 3 and cover crashes only. The paid lookup is fenced in PostgreSQL:
 * the intent is written before the provider is called, so a re-run step never
 * sends the company twice, and a lookup a crash left behind is settled as
 * interrupted by the next claim, charged the standard price, and the company is
 * marked uncertain instead of being sent again. A 429 is not a crash: the shared
 * cooldown is recorded, the job is handed back, and the function sleeps and
 * claims it again for up to two more rounds.
 *
 * Each run holds a slot of the shared Exa gate only briefly, so two checks run at
 * once overall; one per Role keeps the Role's monthly cap check tight.
 *
 * The claim token never leaves a step. Step outputs carry ids, codes and counts:
 * the company's name and website are reloaded from PostgreSQL inside the claim and
 * never carried by a step or an event.
 */
export function createConfirmAutonomousSourcingTargetCompany(
  inngest: Inngest,
  database: AutonomousSourcingTargetConfirmationStore,
  companyLookup: SourcingCompanyLookupPort,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 2 }, { key: "event.data.roleId", limit: 1 }],
      id: "confirm-autonomous-sourcing-target-company-v1",
      name: "Confirm a company a Member added",
      // The same wait through a live lease as a cycle's: a claimant that finishes
      // during the wait wins, and an abandoned final claim becomes visible as
      // retries exhausted instead of a company that stays pending.
      onFailure: async ({ event, step }) => {
        return settleAutonomousSourcingCycleFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(
              `dead-letter-autonomous-sourcing-target-confirmation${suffix}`,
              () =>
                deadLetterAutonomousSourcingTargetConfirmation(
                  database,
                  event.data.event.data,
                ),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-autonomous-sourcing-target-confirmation-lease"
                : `wait-for-autonomous-sourcing-target-confirmation-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 3,
      triggers: [autonomousSourcingTargetCompanyConfirmRequestedEvent],
    },
    async ({ event, step }) => {
      const jobRunId = event.data.recordId;

      for (let round = 0; ; round += 1) {
        const finalRound = round + 1 >= maximumConfirmationRounds;
        const attempt = await step.run(
          `confirm-target-company-${round}`,
          async () => {
            const result = await runAutonomousSourcingTargetConfirmationStep(
              {
                admission: database,
                doors: database,
                lookup: companyLookup,
                stage: database,
              },
              {
                correlationId: event.data.correlationId,
                finalRound,
                jobRunId,
              },
            );
            if (result.outcome === "busy") {
              if (result.retryAt === null) {
                throw new Error("autonomous_sourcing_target_confirmation_busy");
              }
              throw new RetryAfterError(
                "autonomous_sourcing_target_confirmation_busy",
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
              "autonomous_sourcing_target_confirmation_step",
            );
            return result;
          },
        );

        if (attempt.outcome !== "released" || finalRound) {
          return {
            jobRunId,
            outcome: attempt.outcome,
            resultCode: attempt.resultCode,
          };
        }
        await step.sleep(
          `wait-for-target-confirmation-${round}`,
          attempt.retryAfterMs ?? 5_000,
        );
      }
    },
  );
}
