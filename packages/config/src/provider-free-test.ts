import { WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES } from "./internal/runtime-env.ts";

export type ProviderFreeTestDisposition = "blank" | "preserve";

type WorkflowsRuntimeEnvironmentName =
  (typeof WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES)[number];

export const PROVIDER_FREE_TEST_ENVIRONMENT_POLICY = Object.freeze({
  APP_ENV: "preserve",
  APP_VERSION: "preserve",
  APP_ORIGIN: "preserve",
  WORKFLOWS_ORIGIN: "preserve",
  // The connector's OAuth routes are a local control, not a provider: only the
  // gate is blanked, so provider-free runs answer 404 and the origin and
  // allow-list keep validating.
  MCP_CONNECT_ENABLED: "blank",
  MCP_PUBLIC_ORIGIN: "preserve",
  MCP_OAUTH_REDIRECT_ALLOWLIST: "preserve",
  LOG_LEVEL: "preserve",
  OTEL_SERVICE_NAME: "preserve",
  WORKER_DATABASE_URL: "preserve",
  INNGEST_EVENT_KEY: "preserve",
  INNGEST_SIGNING_KEY: "preserve",
  INNGEST_SIGNING_KEY_FALLBACK: "preserve",
  OPENAI_API_KEY: "blank",
  SND06_INACTIVE_CAMPAIGN_ENABLED: "blank",
  SENDING_RELEASE_ENABLED: "blank",
  SENDING_AUTHORITY_POLICY: "blank",
  SENDING_SCOPED_GRANT_ID: "blank",
  TRIAGE_REPLY_DRILL_SEND_ID: "blank",
  TRIAGE_REPLY_DRILL_EXPIRES_AT: "blank",
  INSTANTLY_PROVIDER_EXECUTION_ENABLED: "blank",
  CONTACT_ENRICHMENT_ENABLED: "blank",
  TRIAGE_CLASSIFIER_ENABLED: "blank",
  TRIAGE_REPLY_SEND_ENABLED: "blank",
  AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED: "blank",
  HEALTHCHECK_TOKEN: "preserve",
  INTERNAL_SERVICE_TOKEN: "preserve",
  INSTANTLY_API_KEY: "blank",
  INSTANTLY_WEBHOOK_SECRET: "blank",
  CRUSTDATA_API_KEY: "blank",
  EXA_API_KEY: "blank",
  MARKET_REFRESH_ENABLED: "blank",
  TALENT_INTELLIGENCE_ENABLED: "blank",
  SLACK_CLIENT_APPROVAL_ENABLED: "blank",
  HEYREACH_WORKSPACE_ID: "blank",
  HEYREACH_API_KEY: "blank",
  HEYREACH_CONNECTION_ENABLED: "blank",
  HEYREACH_PREPARATION_ENABLED: "blank",
  HEYREACH_INBOX_ENABLED: "blank",
  HEYREACH_CONTROLS_ENABLED: "blank",
  HEYREACH_DELIVERY_ENABLED: "blank",
  HEYREACH_MANUAL_REPLY_ENABLED: "blank",
  SLACK_BOT_TOKEN: "blank",
  SLACK_CORE_MEMBER_USER_IDS: "blank",
  SLACK_INTERESTED_REPLY_CHANNEL_ID: "blank",
  SLACK_BOOKING_ALERT_CHANNEL_ID: "blank",
  SLACK_SEARCH_REQUEST_CHANNEL_ID: "blank",
  SLACK_SIGNING_SECRET: "blank",
  // A local-only key, not a provider credential: the fake cal.com path still
  // encrypts what a hiring manager pastes.
  CALCOM_TOKEN_ENCRYPTION_KEY: "preserve",
  CALCOM_OAUTH_CLIENT_ID: "blank",
  CALCOM_OAUTH_CLIENT_SECRET: "blank",
  // Not a provider credential either; without the blanked OAuth pair the key
  // opens nothing.
  CALENDLY_TOKEN_ENCRYPTION_KEY: "preserve",
  CALENDLY_OAUTH_CLIENT_ID: "blank",
  CALENDLY_OAUTH_CLIENT_SECRET: "blank",
  // Unlike cal.com there is no fake connect path to keep working, and a stored
  // Google access token stays usable until it expires, so the key is blanked too.
  GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY: "blank",
  GOOGLE_CALENDAR_OAUTH_CLIENT_ID: "blank",
  GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "blank",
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
  SND06_INACTIVE_CAMPAIGN_ENABLED: "",
  SENDING_RELEASE_ENABLED: "",
  SENDING_AUTHORITY_POLICY: "",
  SENDING_SCOPED_GRANT_ID: "",
  TRIAGE_REPLY_DRILL_SEND_ID: "",
  TRIAGE_REPLY_DRILL_EXPIRES_AT: "",
  INSTANTLY_PROVIDER_EXECUTION_ENABLED: "",
  CONTACT_ENRICHMENT_ENABLED: "",
  TRIAGE_CLASSIFIER_ENABLED: "",
  TRIAGE_REPLY_SEND_ENABLED: "",
  AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED: "",
  INSTANTLY_API_KEY: "",
  INSTANTLY_WEBHOOK_SECRET: "",
  CRUSTDATA_API_KEY: "",
  EXA_API_KEY: "",
  MARKET_REFRESH_ENABLED: "",
  TALENT_INTELLIGENCE_ENABLED: "",
  MCP_CONNECT_ENABLED: "",
  SLACK_CLIENT_APPROVAL_ENABLED: "",
  SLACK_SIGNING_SECRET: "",
  HEYREACH_WORKSPACE_ID: "",
  HEYREACH_API_KEY: "",
  HEYREACH_CONNECTION_ENABLED: "",
  HEYREACH_PREPARATION_ENABLED: "",
  HEYREACH_INBOX_ENABLED: "",
  HEYREACH_CONTROLS_ENABLED: "",
  HEYREACH_DELIVERY_ENABLED: "",
  HEYREACH_MANUAL_REPLY_ENABLED: "",
  SLACK_BOT_TOKEN: "",
  SLACK_CORE_MEMBER_USER_IDS: "",
  SLACK_INTERESTED_REPLY_CHANNEL_ID: "",
  SLACK_BOOKING_ALERT_CHANNEL_ID: "",
  SLACK_SEARCH_REQUEST_CHANNEL_ID: "",
  CALCOM_OAUTH_CLIENT_ID: "",
  CALCOM_OAUTH_CLIENT_SECRET: "",
  CALENDLY_OAUTH_CLIENT_ID: "",
  CALENDLY_OAUTH_CLIENT_SECRET: "",
  GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY: "",
  GOOGLE_CALENDAR_OAUTH_CLIENT_ID: "",
  GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "",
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

/** The default Supabase ports belong only to the disposable GitHub CI runner. */
export function providerFreeGithubCi(): boolean {
  return process.env.CI === "true" && process.env.GITHUB_ACTIONS === "true";
}
