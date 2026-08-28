import { z } from "zod";

import {
  appEnvSchema,
  nonEmptyStringSchema,
  type AppEnv,
  type Environment,
} from "./base.ts";
import {
  ConfigValidationError,
  issuesFromZod,
  throwForIssues,
  type ConfigIssue,
} from "./errors.ts";
import {
  validateHealthcheckToken,
  validateRuntimeDatabaseUrl,
  validateVersion,
} from "./primitives.ts";

export const WORKFLOWS_READINESS_ENVIRONMENT_NAMES = [
  "APP_ENV",
  "APP_VERSION",
  "WORKER_DATABASE_URL",
  "HEALTHCHECK_TOKEN",
] as const;

const workflowsReadinessSchema = z.object({
  APP_ENV: appEnvSchema,
  APP_VERSION: nonEmptyStringSchema,
  WORKER_DATABASE_URL: nonEmptyStringSchema,
  HEALTHCHECK_TOKEN: nonEmptyStringSchema,
});

export interface WorkflowsReadinessConfig {
  readonly appEnv: AppEnv;
  readonly appVersion: string;
  readonly databaseUrl: string;
  readonly healthcheckToken: string;
}

export function parseWorkflowsReadinessEnv(
  environment: Environment,
): WorkflowsReadinessConfig {
  const scope = "workflows readiness";
  const result = workflowsReadinessSchema.safeParse({
    APP_ENV: environment.APP_ENV,
    APP_VERSION: environment.APP_VERSION,
    WORKER_DATABASE_URL: environment.WORKER_DATABASE_URL,
    HEALTHCHECK_TOKEN: environment.HEALTHCHECK_TOKEN,
  });
  if (!result.success) {
    throw new ConfigValidationError(scope, issuesFromZod(result.error));
  }

  const parsed = result.data;
  const issues: ConfigIssue[] = [];
  for (const issue of [
    validateVersion(parsed.APP_ENV, parsed.APP_VERSION),
    validateRuntimeDatabaseUrl(
      parsed.WORKER_DATABASE_URL,
      parsed.APP_ENV,
      "worker",
      "WORKER_DATABASE_URL",
    ),
    validateHealthcheckToken(parsed.APP_ENV, parsed.HEALTHCHECK_TOKEN),
  ]) {
    if (issue !== undefined) issues.push(issue);
  }
  throwForIssues(scope, issues);

  return Object.freeze({
    appEnv: parsed.APP_ENV,
    appVersion: parsed.APP_VERSION,
    databaseUrl: parsed.WORKER_DATABASE_URL,
    healthcheckToken: parsed.HEALTHCHECK_TOKEN,
  });
}
