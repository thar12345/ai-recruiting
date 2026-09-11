import { randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  ingestCompanyEventsFeed,
  type CompanyEventsFeedPort,
  type CompanyEventsIngestStore,
} from "@provena/application";

export interface IngestCompanyEventsDependencies {
  readonly correlationId: () => string;
  readonly now: () => Date;
}

const productionDependencies: IngestCompanyEventsDependencies = Object.freeze({
  correlationId: randomUUID,
  now: () => new Date(),
});

/**
 * Weekly, bounded read of the attributed public layoffs feed. The CSV never
 * crosses a step boundary; only counts and closed codes are returned. With no
 * configured feed the run is inert and touches neither network nor database.
 */
export function createIngestCompanyEvents(
  inngest: Inngest,
  store: CompanyEventsIngestStore,
  feed: CompanyEventsFeedPort | null,
  dependencies: IngestCompanyEventsDependencies = productionDependencies,
) {
  return inngest.createFunction(
    {
      concurrency: { limit: 1 },
      id: "ingest-company-events-v1",
      name: "Ingest attributed company events",
      retries: 3,
      triggers: [cron("41 6 * * 1")],
    },
    async ({ step }) => {
      if (feed === null)
        return Object.freeze({ outcome: "feed_unavailable" as const });
      return step.run("ingest-company-events-feed", async () => {
        const result = await ingestCompanyEventsFeed(
          { feed, store },
          { correlationId: dependencies.correlationId() },
          dependencies,
        );
        if (result.outcome === "unavailable")
          throw new Error("company_events_ingest_unavailable");
        return result;
      });
    },
  );
}
