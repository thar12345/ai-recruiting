import "server-only";

import type { CompanyEventsFeedPort } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createLayoffsCompanyEventsFeed } from "@provena/integrations/company-events/layoffs-feed";

/** Null keeps the weekly ingest inert: it reads no feed and writes nothing. */
export function createCompanyEventsFeedProvider(
  config: Pick<
    WorkflowsConfig,
    "a5CompanyEventsFeedEnabled" | "a5CompanyEventsFeedUrl"
  >,
  dependencies: Readonly<{ fetchApi: typeof fetch }>,
): CompanyEventsFeedPort | null {
  return config.a5CompanyEventsFeedEnabled &&
    config.a5CompanyEventsFeedUrl !== undefined
    ? createLayoffsCompanyEventsFeed({
        fetchApi: dependencies.fetchApi,
        url: config.a5CompanyEventsFeedUrl,
      })
    : null;
}
