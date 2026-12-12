import "server-only";

import { assertWebDeploymentBoundary } from "./internal/environment-boundary.ts";
import { configuredEnvironmentNames } from "./internal/environment-inventory.ts";
import {
  parseWebServerEnv,
  type WebServerConfig,
} from "./internal/runtime-env.ts";

export type { WebServerConfig } from "./internal/runtime-env.ts";

function readEnvironment() {
  return {
    APP_ENV: process.env.APP_ENV,
    APP_VERSION: process.env.APP_VERSION,
    APP_ORIGIN: process.env.APP_ORIGIN,
    WORKFLOWS_ORIGIN: process.env.WORKFLOWS_ORIGIN,
    MCP_PUBLIC_ORIGIN: process.env.MCP_PUBLIC_ORIGIN,
    WORKFLOWS_INTERNAL_BASE_URL: process.env.WORKFLOWS_INTERNAL_BASE_URL,
    LOG_LEVEL: process.env.LOG_LEVEL,
    OTEL_SERVICE_NAME: process.env.OTEL_SERVICE_NAME,
    NEXT_PUBLIC_APP_ENV: process.env.NEXT_PUBLIC_APP_ENV,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN,
    DATABASE_URL: process.env.DATABASE_URL,
    INNGEST_EVENT_KEY: process.env.INNGEST_EVENT_KEY,
    HEALTHCHECK_TOKEN: process.env.HEALTHCHECK_TOKEN,
    INTERNAL_SERVICE_TOKEN: process.env.INTERNAL_SERVICE_TOKEN,
    SENDING_RELEASE_ENABLED: process.env.SENDING_RELEASE_ENABLED,
    EXA_SEARCH_AVAILABLE: process.env.EXA_SEARCH_AVAILABLE,
    TRIAGE_INBOX_ENABLED: process.env.TRIAGE_INBOX_ENABLED,
    TRIAGE_CLASSIFIER_ENABLED: process.env.TRIAGE_CLASSIFIER_ENABLED,
    TRIAGE_REPLY_SEND_ENABLED: process.env.TRIAGE_REPLY_SEND_ENABLED,
    AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED:
      process.env.AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED,
    SLACK_CLIENT_APPROVAL_ENABLED: process.env.SLACK_CLIENT_APPROVAL_ENABLED,
    SLACK_SIGNING_SECRET: process.env.SLACK_SIGNING_SECRET,
    HEYREACH_WORKSPACE_ID: process.env.HEYREACH_WORKSPACE_ID,
    HEYREACH_API_KEY: process.env.HEYREACH_API_KEY,
    HEYREACH_CONNECTION_ENABLED: process.env.HEYREACH_CONNECTION_ENABLED,
    HEYREACH_MANUAL_REPLY_ENABLED: process.env.HEYREACH_MANUAL_REPLY_ENABLED,
    SLACK_BOT_TOKEN: process.env.SLACK_BOT_TOKEN,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    CALCOM_TOKEN_ENCRYPTION_KEY: process.env.CALCOM_TOKEN_ENCRYPTION_KEY,
    CALCOM_OAUTH_CLIENT_ID: process.env.CALCOM_OAUTH_CLIENT_ID,
    CALCOM_OAUTH_CLIENT_SECRET: process.env.CALCOM_OAUTH_CLIENT_SECRET,
    CALENDLY_TOKEN_ENCRYPTION_KEY: process.env.CALENDLY_TOKEN_ENCRYPTION_KEY,
    CALENDLY_OAUTH_CLIENT_ID: process.env.CALENDLY_OAUTH_CLIENT_ID,
    CALENDLY_OAUTH_CLIENT_SECRET: process.env.CALENDLY_OAUTH_CLIENT_SECRET,
    GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY:
      process.env.GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY,
    GOOGLE_CALENDAR_OAUTH_CLIENT_ID:
      process.env.GOOGLE_CALENDAR_OAUTH_CLIENT_ID,
    GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET:
      process.env.GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET,
    SENTRY_DSN: process.env.SENTRY_DSN,
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT:
      process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
    OTEL_EXPORTER_OTLP_HEADERS: process.env.OTEL_EXPORTER_OTLP_HEADERS,
    INNGEST_DEV: process.env.INNGEST_DEV,
    INNGEST_BASE_URL: process.env.INNGEST_BASE_URL,
  };
}

/** Validate the complete web runtime at its request composition root. */
export function loadWebServerConfig(): WebServerConfig {
  const config = parseWebServerEnv(readEnvironment());
  assertWebDeploymentBoundary(config.appEnv, configuredEnvironmentNames());
  return config;
}
