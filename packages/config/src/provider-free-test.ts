import { WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES } from "./internal/runtime-env.ts";

export type ProviderFreeTestDisposition = "blank" | "preserve";

type WorkflowsRuntimeEnvironmentName =
  (typeof WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES)[number];

export const PROVIDER_FREE_TEST_ENVIRONMENT_POLICY = Object.freeze({
  APP_ENV: "preserve",
  APP_VERSION: "preserve",
  APP_ORIGIN: "preserve",
  WORKFLOWS_ORIGIN: "preserve",
  LOG_LEVEL: "preserve",
  OTEL_SERVICE_NAME: "preserve",
  WORKER_DATABASE_URL: "preserve",
  INNGEST_EVENT_KEY: "preserve",
  INNGEST_SIGNING_KEY: "preserve",
  INNGEST_SIGNING_KEY_FALLBACK: "preserve",
  OPENAI_API_KEY: "blank",
  A4_STRATEGY_GENERATION_AI_ENABLED: "blank",
  A4_STRATEGY_AGENT_AI_ENABLED: "blank",
  A4_STRATEGY_POOL_PROBE_ENABLED: "blank",
  SND06_INACTIVE_CAMPAIGN_ENABLED: "blank",
  SENDING_RELEASE_ENABLED: "blank",
  INSTANTLY_PROVIDER_EXECUTION_ENABLED: "blank",
  CONTACT_ENRICHMENT_ENABLED: "blank",
  A5_SOURCING_SEARCH_ENABLED: "blank",
  A5_CANDIDATE_SCORING_AI_ENABLED: "blank",
  A5_STRATEGY_EXPANSION_AI_ENABLED: "blank",
  A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED: "blank",
  A5_EMPLOYER_FACTS_ENABLED: "blank",
  A5_COMPANY_EVENTS_FEED_ENABLED: "blank",
  A5_COMPANY_EVENTS_FEED_URL: "blank",
  A5_SIGNAL_PROBE_ENABLED: "blank",
  A5_PERSON_ENRICH_ENABLED: "blank",
  A5_GITHUB_ENRICH_ENABLED: "blank",
  A5_RANKED_ROUTE_ENABLED: "blank",
  A5_COMPANY_COHORT_ROUTE_ENABLED: "blank",
  HEALTHCHECK_TOKEN: "preserve",
  INTERNAL_SERVICE_TOKEN: "preserve",
  INSTANTLY_API_KEY: "blank",
  INSTANTLY_WEBHOOK_SECRET: "blank",
  CRUSTDATA_API_KEY: "blank",
  SENTRY_DSN: "preserve",
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "preserve",
  OTEL_EXPORTER_OTLP_HEADERS: "preserve",
  INNGEST_DEV: "preserve",
  INNGEST_BASE_URL: "preserve",
} as const satisfies Record<
  WorkflowsRuntimeEnvironmentName,
  ProviderFreeTestDisposition
>);

export const PROVIDER_FREE_TEST_OVERRIDES = Object.freeze({
  OPENAI_API_KEY: "",
  A4_STRATEGY_GENERATION_AI_ENABLED: "",
  A4_STRATEGY_AGENT_AI_ENABLED: "",
  A4_STRATEGY_POOL_PROBE_ENABLED: "",
  SND06_INACTIVE_CAMPAIGN_ENABLED: "",
  SENDING_RELEASE_ENABLED: "",
  INSTANTLY_PROVIDER_EXECUTION_ENABLED: "",
  CONTACT_ENRICHMENT_ENABLED: "",
  A5_SOURCING_SEARCH_ENABLED: "",
  A5_CANDIDATE_SCORING_AI_ENABLED: "",
  A5_STRATEGY_EXPANSION_AI_ENABLED: "",
  A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED: "",
  A5_EMPLOYER_FACTS_ENABLED: "",
  A5_COMPANY_EVENTS_FEED_ENABLED: "",
  A5_COMPANY_EVENTS_FEED_URL: "",
  A5_SIGNAL_PROBE_ENABLED: "",
  A5_PERSON_ENRICH_ENABLED: "",
  A5_GITHUB_ENRICH_ENABLED: "",
  A5_RANKED_ROUTE_ENABLED: "",
  A5_COMPANY_COHORT_ROUTE_ENABLED: "",
  INSTANTLY_API_KEY: "",
  INSTANTLY_WEBHOOK_SECRET: "",
  CRUSTDATA_API_KEY: "",
} as const);

export function providerFreeTestPolicyCovers(
  environmentNames: readonly string[],
  policy: Readonly<Record<string, ProviderFreeTestDisposition>>,
): boolean {
  const expected = [...environmentNames].sort();
  const classified = Object.keys(policy).sort();
  return (
    new Set(expected).size === expected.length &&
    expected.length === classified.length &&
    expected.every((name, index) => name === classified[index])
  );
}

if (
  !providerFreeTestPolicyCovers(
    WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES,
    PROVIDER_FREE_TEST_ENVIRONMENT_POLICY,
  )
) {
  throw new Error("Provider-free test environment policy is incomplete.");
}

export function providerFreeTestEnvironment(
  inheritedEnvironment: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  return {
    ...inheritedEnvironment,
    ...PROVIDER_FREE_TEST_OVERRIDES,
  };
}
