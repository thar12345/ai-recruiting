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
