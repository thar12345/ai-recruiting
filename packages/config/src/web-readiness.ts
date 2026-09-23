import "server-only";

import { assertWebDeploymentBoundary } from "./internal/environment-boundary.ts";
import { configuredEnvironmentNames } from "./internal/environment-inventory.ts";
import {
  parseWebReadinessEnv,
  type WebReadinessConfig,
} from "./internal/web-readiness-env.ts";

export type { WebReadinessConfig } from "./internal/web-readiness-env.ts";

function readEnvironment() {
  return {
    APP_ENV: process.env.APP_ENV,
    APP_VERSION: process.env.APP_VERSION,
    DATABASE_URL: process.env.DATABASE_URL,
    HEALTHCHECK_TOKEN: process.env.HEALTHCHECK_TOKEN,
    NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN,
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT:
      process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
    OTEL_EXPORTER_OTLP_HEADERS: process.env.OTEL_EXPORTER_OTLP_HEADERS,
    SENDING_RELEASE_ENABLED: process.env.SENDING_RELEASE_ENABLED,
    SLACK_CLIENT_APPROVAL_ENABLED: process.env.SLACK_CLIENT_APPROVAL_ENABLED,
    SENTRY_DSN: process.env.SENTRY_DSN,
  };
}

/** Load lazily so a route can map invalid runtime configuration safely. */
export function loadWebReadinessConfig(): WebReadinessConfig {
  const config = parseWebReadinessEnv(readEnvironment());
  assertWebDeploymentBoundary(config.appEnv, configuredEnvironmentNames());
  return config;
}
