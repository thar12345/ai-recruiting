import "server-only";

import { assertWorkflowsDeploymentBoundary } from "./internal/environment-boundary.ts";
import { configuredEnvironmentNames } from "./internal/environment-inventory.ts";
import {
  parseWorkflowsEnv,
  type WorkflowsConfig,
} from "./internal/runtime-env.ts";

export type { WorkflowsConfig } from "./internal/runtime-env.ts";

function readEnvironment() {
  return {
    APP_ENV: process.env.APP_ENV,
    APP_VERSION: process.env.APP_VERSION,
    APP_ORIGIN: process.env.APP_ORIGIN,
    WORKFLOWS_ORIGIN: process.env.WORKFLOWS_ORIGIN,
    LOG_LEVEL: process.env.LOG_LEVEL,
    OTEL_SERVICE_NAME: process.env.OTEL_SERVICE_NAME,
    WORKER_DATABASE_URL: process.env.WORKER_DATABASE_URL,
    INNGEST_EVENT_KEY: process.env.INNGEST_EVENT_KEY,
    INNGEST_SIGNING_KEY: process.env.INNGEST_SIGNING_KEY,
    INNGEST_SIGNING_KEY_FALLBACK: process.env.INNGEST_SIGNING_KEY_FALLBACK,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    A4_STRATEGY_GENERATION_AI_ENABLED:
      process.env.A4_STRATEGY_GENERATION_AI_ENABLED,
    A4_STRATEGY_AGENT_AI_ENABLED: process.env.A4_STRATEGY_AGENT_AI_ENABLED,
    A4_STRATEGY_POOL_PROBE_ENABLED: process.env.A4_STRATEGY_POOL_PROBE_ENABLED,
    SND06_INACTIVE_CAMPAIGN_ENABLED:
      process.env.SND06_INACTIVE_CAMPAIGN_ENABLED,
    SENDING_RELEASE_ENABLED: process.env.SENDING_RELEASE_ENABLED,
    INSTANTLY_PROVIDER_EXECUTION_ENABLED:
      process.env.INSTANTLY_PROVIDER_EXECUTION_ENABLED,
    CONTACT_ENRICHMENT_ENABLED: process.env.CONTACT_ENRICHMENT_ENABLED,
    A5_SOURCING_SEARCH_ENABLED: process.env.A5_SOURCING_SEARCH_ENABLED,
    A5_CANDIDATE_SCORING_AI_ENABLED:
      process.env.A5_CANDIDATE_SCORING_AI_ENABLED,
    A5_STRATEGY_EXPANSION_AI_ENABLED:
      process.env.A5_STRATEGY_EXPANSION_AI_ENABLED,
    A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED:
      process.env.A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED,
    A5_EMPLOYER_FACTS_ENABLED: process.env.A5_EMPLOYER_FACTS_ENABLED,
    A5_COMPANY_EVENTS_FEED_ENABLED: process.env.A5_COMPANY_EVENTS_FEED_ENABLED,
    A5_COMPANY_EVENTS_FEED_URL: process.env.A5_COMPANY_EVENTS_FEED_URL,
    A5_SIGNAL_PROBE_ENABLED: process.env.A5_SIGNAL_PROBE_ENABLED,
    A5_PERSON_ENRICH_ENABLED: process.env.A5_PERSON_ENRICH_ENABLED,
    A5_GITHUB_ENRICH_ENABLED: process.env.A5_GITHUB_ENRICH_ENABLED,
    A5_RANKED_ROUTE_ENABLED: process.env.A5_RANKED_ROUTE_ENABLED,
    A5_COMPANY_COHORT_ROUTE_ENABLED:
      process.env.A5_COMPANY_COHORT_ROUTE_ENABLED,
    HEALTHCHECK_TOKEN: process.env.HEALTHCHECK_TOKEN,
    INTERNAL_SERVICE_TOKEN: process.env.INTERNAL_SERVICE_TOKEN,
    INSTANTLY_API_KEY: process.env.INSTANTLY_API_KEY,
    INSTANTLY_WEBHOOK_SECRET: process.env.INSTANTLY_WEBHOOK_SECRET,
    CRUSTDATA_API_KEY: process.env.CRUSTDATA_API_KEY,
    SENTRY_DSN: process.env.SENTRY_DSN,
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT:
      process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
    OTEL_EXPORTER_OTLP_HEADERS: process.env.OTEL_EXPORTER_OTLP_HEADERS,
    INNGEST_DEV: process.env.INNGEST_DEV,
    INNGEST_BASE_URL: process.env.INNGEST_BASE_URL,
  };
}

/** Validate the complete workflows runtime at its request composition root. */
export function loadWorkflowsConfig(): WorkflowsConfig {
  const config = parseWorkflowsEnv(readEnvironment());
  assertWorkflowsDeploymentBoundary(
    config.appEnv,
    configuredEnvironmentNames(),
  );
  return config;
}
