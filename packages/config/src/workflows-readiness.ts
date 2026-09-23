import "server-only";

import { assertWorkflowsDeploymentBoundary } from "./internal/environment-boundary.ts";
import { configuredEnvironmentNames } from "./internal/environment-inventory.ts";
import {
  parseWorkflowsReadinessEnv,
  type WorkflowsReadinessConfig,
} from "./internal/workflows-readiness-env.ts";

export type { WorkflowsReadinessConfig } from "./internal/workflows-readiness-env.ts";

function readEnvironment() {
  return {
    APP_ENV: process.env.APP_ENV,
    APP_VERSION: process.env.APP_VERSION,
    WORKER_DATABASE_URL: process.env.WORKER_DATABASE_URL,
    HEALTHCHECK_TOKEN: process.env.HEALTHCHECK_TOKEN,
    SENDING_RELEASE_ENABLED: process.env.SENDING_RELEASE_ENABLED,
    SENDING_AUTHORITY_POLICY: process.env.SENDING_AUTHORITY_POLICY,
    SENDING_SCOPED_GRANT_ID: process.env.SENDING_SCOPED_GRANT_ID,
    TRIAGE_REPLY_DRILL_SEND_ID: process.env.TRIAGE_REPLY_DRILL_SEND_ID,
    TRIAGE_REPLY_DRILL_EXPIRES_AT: process.env.TRIAGE_REPLY_DRILL_EXPIRES_AT,
    INSTANTLY_PROVIDER_EXECUTION_ENABLED:
      process.env.INSTANTLY_PROVIDER_EXECUTION_ENABLED,
    CONTACT_ENRICHMENT_ENABLED: process.env.CONTACT_ENRICHMENT_ENABLED,
    SND06_INACTIVE_CAMPAIGN_ENABLED:
      process.env.SND06_INACTIVE_CAMPAIGN_ENABLED,
    SLACK_CLIENT_APPROVAL_ENABLED: process.env.SLACK_CLIENT_APPROVAL_ENABLED,
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT:
      process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
    OTEL_EXPORTER_OTLP_HEADERS: process.env.OTEL_EXPORTER_OTLP_HEADERS,
    SENTRY_DSN: process.env.SENTRY_DSN,
  };
}

/** Load lazily so a route can map invalid runtime configuration safely. */
export function loadWorkflowsReadinessConfig(): WorkflowsReadinessConfig {
  const config = parseWorkflowsReadinessEnv(readEnvironment());
  assertWorkflowsDeploymentBoundary(
    config.appEnv,
    configuredEnvironmentNames(),
  );
  return config;
}
