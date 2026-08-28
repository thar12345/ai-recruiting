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

export const WEB_READINESS_ENVIRONMENT_NAMES = [
  "APP_ENV",
  "APP_VERSION",
  "DATABASE_URL",
  "HEALTHCHECK_TOKEN",
] as const;

const webReadinessSchema = z.object({
  APP_ENV: appEnvSchema,
  APP_VERSION: nonEmptyStringSchema,
  DATABASE_URL: nonEmptyStringSchema,
  HEALTHCHECK_TOKEN: nonEmptyStringSchema,
});

export interface WebReadinessConfig {
  readonly appEnv: AppEnv;
  readonly appVersion: string;
  readonly databaseUrl: string;
  readonly healthcheckToken: string;
}

export function parseWebReadinessEnv(
  environment: Environment,
): WebReadinessConfig {
  const scope = "web readiness";
  const result = webReadinessSchema.safeParse({
    APP_ENV: environment.APP_ENV,
    APP_VERSION: environment.APP_VERSION,
    DATABASE_URL: environment.DATABASE_URL,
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
      parsed.DATABASE_URL,
      parsed.APP_ENV,
      "web",
      "DATABASE_URL",
    ),
    validateHealthcheckToken(parsed.APP_ENV, parsed.HEALTHCHECK_TOKEN),
  ]) {
    if (issue !== undefined) issues.push(issue);
  }
  throwForIssues(scope, issues);

  return Object.freeze({
    appEnv: parsed.APP_ENV,
    appVersion: parsed.APP_VERSION,
    databaseUrl: parsed.DATABASE_URL,
    healthcheckToken: parsed.HEALTHCHECK_TOKEN,
  });
}
