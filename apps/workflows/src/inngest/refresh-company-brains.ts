import { randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  enqueueDueCompanyBrainRefreshes,
  type CompanyBrainRefreshPort,
} from "@provena/application";

export interface RefreshCompanyBrainsDependencies {
  readonly correlationId: () => string;
}

const productionDependencies: RefreshCompanyBrainsDependencies = Object.freeze({
  correlationId: randomUUID,
});

/** Daily bounded intent producer. The existing outbox path owns every provider call. */
export function createRefreshCompanyBrains(
  inngest: Inngest,
  database: Pick<CompanyBrainRefreshPort, "enqueueDueCompanyBrainRefreshes">,
  dependencies: RefreshCompanyBrainsDependencies = productionDependencies,
) {
  return inngest.createFunction(
    {
      concurrency: { limit: 1 },
      id: "enqueue-due-company-brain-refreshes-v1",
      name: "Enqueue due Company Brain refreshes",
      retries: 5,
      triggers: [cron("17 2 * * *")],
    },
    async ({ step }) =>
      step.run("enqueue-due-company-brain-refreshes", async () => {
        const result = await enqueueDueCompanyBrainRefreshes(database, {
          batchSize: 25,
          correlationId: dependencies.correlationId(),
        });
        return Object.freeze({ enqueued_count: result.enqueued.length });
      }),
  );
}
