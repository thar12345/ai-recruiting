import { randomUUID } from "node:crypto";
import { cron, type Inngest } from "inngest";

import {
  processEnrollmentControl,
  type EnrollmentControlStore,
  type SendingCampaignPort,
} from "@provena/application";

export function createRecoverEnrollmentControls(
  inngest: Inngest,
  database: EnrollmentControlStore,
  provider: SendingCampaignPort | null,
  dependencies: Readonly<{ now: () => Date; uuid: () => string }> = {
    now: () => new Date(),
    uuid: randomUUID,
  },
) {
  return inngest.createFunction(
    {
      concurrency: 1,
      id: "recover-enrollment-controls-v1",
      name: "Recover enrollment controls",
      retries: 2,
      triggers: [cron("* * * * *")],
    },
    async ({ step }) => {
      const candidates = await step.run("list-open-controls", () =>
        database.listEnrollmentControlRecovery(25),
      );
      let operatorRequired = 0;
      let processed = 0;
      for (const candidate of candidates) {
        if (candidate.recoveryKind === "operator_required") {
          operatorRequired += 1;
          continue;
        }
        const result = await step.run(`recover-${candidate.transitionId}`, () =>
          processEnrollmentControl(
            { clock: { now: dependencies.now }, provider, store: database },
            {
              claimToken: dependencies.uuid(),
              effectToken: dependencies.uuid(),
              now: dependencies.now(),
              transitionId: candidate.transitionId,
              workerId: "recover-enrollment-controls-v1",
            },
          ),
        );
        if (result.outcome === "settled") processed += 1;
      }
      return { candidateCount: candidates.length, operatorRequired, processed };
    },
  );
}
