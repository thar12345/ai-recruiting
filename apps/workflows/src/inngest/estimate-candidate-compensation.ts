import { eventType, type Inngest } from "inngest";

import {
  runCompensationEstimate,
  type CompensationJobPort,
  type CompensationModelPort,
} from "@provena/application";
import {
  candidateCompensationRequestedEnvelopeSchema,
  candidateCompensationRequestedEventName,
} from "@provena/contracts";

export const candidateCompensationRequestedEvent = eventType(
  candidateCompensationRequestedEventName,
  { schema: candidateCompensationRequestedEnvelopeSchema, version: "1" },
);

export async function deadLetterCandidateCompensation(
  store: Pick<CompensationJobPort, "deadLetterCompensation">,
  data: unknown,
) {
  const parsed = candidateCompensationRequestedEnvelopeSchema.safeParse(data);
  if (!parsed.success) return { outcome: "not_found" as const };
  return store.deadLetterCompensation(parsed.data.recordId);
}

/** Wait out a final claimant before terminalizing an abandoned admitted attempt. */
export async function settleCandidateCompensationFailure(
  deadLetter: (
    attempt: number,
  ) => ReturnType<typeof deadLetterCandidateCompensation>,
  sleepUntil: (date: Date, attempt: number) => Promise<unknown>,
) {
  for (let attempt = 0; ; attempt += 1) {
    const result = await deadLetter(attempt);
    if (result.outcome !== "busy") return result;
    await sleepUntil(new Date(Date.parse(result.retryAt) + 1_000), attempt);
  }
}

export async function awaitCandidateCompensationAdmission(
  run: (attempt: number) => ReturnType<typeof runCompensationEstimate>,
  sleepUntil: (date: Date, attempt: number) => Promise<unknown>,
) {
  for (let attempt = 0; ; attempt += 1) {
    const result = await run(attempt);
    if (typeof result !== "object") return result;
    await sleepUntil(new Date(Date.parse(result.retryAt) + 1_000), attempt);
  }
}

/**
 * Claim, inference and settlement share one sensitive step, whose result holds
 * only a status. Two total slots bound provider pressure. The database reserves
 * spend before each paid call and its lease makes a duplicate event harmless.
 * Durable sleeps wait for sourcing and competing leases; SDK retries cover crashes.
 * A recorded provider failure
 * settles unavailable and cannot start another paid inference implicitly.
 */
export function createEstimateCandidateCompensation(
  inngest: Inngest,
  store: CompensationJobPort,
  model: CompensationModelPort,
) {
  return inngest.createFunction(
    {
      id: "estimate-candidate-compensation-v1",
      name: "Estimate candidate compensation",
      // A role's next estimate waits for the previous reserve to reconcile.
      concurrency: [{ limit: 2 }, { key: "event.data.roleId", limit: 1 }],
      retries: 3,
      triggers: [candidateCompensationRequestedEvent],
      onFailure: async ({ event, step }) =>
        settleCandidateCompensationFailure(
          (attempt) =>
            step.run(`dead-letter-compensation-${attempt}`, () =>
              deadLetterCandidateCompensation(store, event.data.event.data),
            ),
          (date, attempt) =>
            step.sleepUntil(`wait-compensation-lease-${attempt}`, date),
        ),
    },
    async ({ event, step }) =>
      awaitCandidateCompensationAdmission(
        (attempt) =>
          step.run(`estimate-and-persist-${attempt}`, () =>
            runCompensationEstimate(store, model, event.data.recordId),
          ),
        (date, attempt) =>
          step.sleepUntil(`wait-compensation-admission-${attempt}`, date),
      ),
  );
}
