import { z } from "zod";

import {
  appEnvSchema,
  isHosted,
  nonEmptyStringSchema,
  optionalStringSchema,
  type AppEnv,
  type Environment,
} from "./base.ts";
import {
  ConfigValidationError,
  configIssue,
  issuesFromZod,
  throwForIssues,
  type ConfigIssue,
} from "./errors.ts";
import {
  validateHealthcheckToken,
  validateRuntimeDatabaseUrl,
  validateSentryDsn,
  validateTelemetry,
  validateVersion,
} from "./primitives.ts";

export const WEB_READINESS_ENVIRONMENT_NAMES = [
  "APP_ENV",
  "APP_VERSION",
  "DATABASE_URL",
  "HEALTHCHECK_TOKEN",
  "NEXT_PUBLIC_SENTRY_DSN",
  "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
  "OTEL_EXPORTER_OTLP_HEADERS",
  "SENDING_RELEASE_ENABLED",
  "SLACK_CLIENT_APPROVAL_ENABLED",
  "SENTRY_DSN",
] as const;

const webReadinessSchema = z.object({
  APP_ENV: appEnvSchema,
  APP_VERSION: nonEmptyStringSchema,
  DATABASE_URL: nonEmptyStringSchema,
  HEALTHCHECK_TOKEN: nonEmptyStringSchema,
  NEXT_PUBLIC_SENTRY_DSN: optionalStringSchema,
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: optionalStringSchema,
  OTEL_EXPORTER_OTLP_HEADERS: optionalStringSchema,
  SENDING_RELEASE_ENABLED: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.literal("1").optional(),
  ),
  SLACK_CLIENT_APPROVAL_ENABLED: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.literal("1").optional(),
  ),
  SENTRY_DSN: optionalStringSchema,
});

export interface WebReadinessConfig {
  readonly appEnv: AppEnv;
  readonly appVersion: string;
  readonly databaseUrl: string;
  readonly healthcheckToken: string;
  readonly sendingReleaseEnabled: boolean;
  readonly slackClientApprovalEnabled: boolean;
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
    NEXT_PUBLIC_SENTRY_DSN: environment.NEXT_PUBLIC_SENTRY_DSN,
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT:
      environment.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
    OTEL_EXPORTER_OTLP_HEADERS: environment.OTEL_EXPORTER_OTLP_HEADERS,
    SENDING_RELEASE_ENABLED: environment.SENDING_RELEASE_ENABLED,
    SLACK_CLIENT_APPROVAL_ENABLED: environment.SLACK_CLIENT_APPROVAL_ENABLED,
    SENTRY_DSN: environment.SENTRY_DSN,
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
  if (parsed.NEXT_PUBLIC_SENTRY_DSN === undefined) {
    if (isHosted(parsed.APP_ENV)) {
      issues.push(
        configIssue("NEXT_PUBLIC_SENTRY_DSN", "is required when hosted"),
      );
    }
  } else {
    const issue = validateSentryDsn(
      parsed.NEXT_PUBLIC_SENTRY_DSN,
      parsed.APP_ENV,
      "NEXT_PUBLIC_SENTRY_DSN",
    );
    if (issue !== undefined) issues.push(issue);
  }
  validateTelemetry(
    parsed.APP_ENV,
    parsed.SENTRY_DSN,
    parsed.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
    parsed.OTEL_EXPORTER_OTLP_HEADERS,
    issues,
  );
  throwForIssues(scope, issues);

  return Object.freeze({
    appEnv: parsed.APP_ENV,
    appVersion: parsed.APP_VERSION,
    databaseUrl: parsed.DATABASE_URL,
    healthcheckToken: parsed.HEALTHCHECK_TOKEN,
    sendingReleaseEnabled: parsed.SENDING_RELEASE_ENABLED === "1",
    slackClientApprovalEnabled: parsed.SLACK_CLIENT_APPROVAL_ENABLED === "1",
  });
}
