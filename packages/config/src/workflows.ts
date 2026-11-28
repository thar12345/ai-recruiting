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
    CALCOM_TOKEN_ENCRYPTION_KEY: process.env.CALCOM_TOKEN_ENCRYPTION_KEY,
    CALCOM_OAUTH_CLIENT_ID: process.env.CALCOM_OAUTH_CLIENT_ID,
    CALCOM_OAUTH_CLIENT_SECRET: process.env.CALCOM_OAUTH_CLIENT_SECRET,
    SND06_INACTIVE_CAMPAIGN_ENABLED:
      process.env.SND06_INACTIVE_CAMPAIGN_ENABLED,
    SENDING_RELEASE_ENABLED: process.env.SENDING_RELEASE_ENABLED,
    SENDING_AUTHORITY_POLICY: process.env.SENDING_AUTHORITY_POLICY,
    SENDING_SCOPED_GRANT_ID: process.env.SENDING_SCOPED_GRANT_ID,
    TRIAGE_REPLY_DRILL_SEND_ID: process.env.TRIAGE_REPLY_DRILL_SEND_ID,
    TRIAGE_REPLY_DRILL_EXPIRES_AT: process.env.TRIAGE_REPLY_DRILL_EXPIRES_AT,
    INSTANTLY_PROVIDER_EXECUTION_ENABLED:
      process.env.INSTANTLY_PROVIDER_EXECUTION_ENABLED,
    CONTACT_ENRICHMENT_ENABLED: process.env.CONTACT_ENRICHMENT_ENABLED,
    TRIAGE_CLASSIFIER_ENABLED: process.env.TRIAGE_CLASSIFIER_ENABLED,
    TRIAGE_REPLY_SEND_ENABLED: process.env.TRIAGE_REPLY_SEND_ENABLED,
    HEALTHCHECK_TOKEN: process.env.HEALTHCHECK_TOKEN,
    INTERNAL_SERVICE_TOKEN: process.env.INTERNAL_SERVICE_TOKEN,
    INSTANTLY_API_KEY: process.env.INSTANTLY_API_KEY,
    INSTANTLY_WEBHOOK_SECRET: process.env.INSTANTLY_WEBHOOK_SECRET,
    CRUSTDATA_API_KEY: process.env.CRUSTDATA_API_KEY,
    EXA_API_KEY: process.env.EXA_API_KEY,
    MARKET_REFRESH_ENABLED: process.env.MARKET_REFRESH_ENABLED,
    SLACK_CLIENT_APPROVAL_ENABLED: process.env.SLACK_CLIENT_APPROVAL_ENABLED,
    HEYREACH_WORKSPACE_ID: process.env.HEYREACH_WORKSPACE_ID,
    HEYREACH_API_KEY: process.env.HEYREACH_API_KEY,
    HEYREACH_CONNECTION_ENABLED: process.env.HEYREACH_CONNECTION_ENABLED,
    HEYREACH_PREPARATION_ENABLED: process.env.HEYREACH_PREPARATION_ENABLED,
    HEYREACH_INBOX_ENABLED: process.env.HEYREACH_INBOX_ENABLED,
    HEYREACH_CONTROLS_ENABLED: process.env.HEYREACH_CONTROLS_ENABLED,
    SLACK_BOT_TOKEN: process.env.SLACK_BOT_TOKEN,
    SLACK_CORE_MEMBER_USER_IDS: process.env.SLACK_CORE_MEMBER_USER_IDS,
    SLACK_INTERESTED_REPLY_CHANNEL_ID:
      process.env.SLACK_INTERESTED_REPLY_CHANNEL_ID,
    SLACK_BOOKING_ALERT_CHANNEL_ID: process.env.SLACK_BOOKING_ALERT_CHANNEL_ID,
    SLACK_SIGNING_SECRET: process.env.SLACK_SIGNING_SECRET,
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
