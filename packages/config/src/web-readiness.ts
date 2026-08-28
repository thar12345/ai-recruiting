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
  };
}

/** Load lazily so a route can map invalid runtime configuration safely. */
export function loadWebReadinessConfig(): WebReadinessConfig {
  const config = parseWebReadinessEnv(readEnvironment());
  assertWebDeploymentBoundary(config.appEnv, configuredEnvironmentNames());
  return config;
}
