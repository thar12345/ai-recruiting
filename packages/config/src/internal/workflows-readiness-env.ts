import {
  parseTriageReplyDrill,
  type TriageReplyDrillConfig,
} from "./triage-reply-drill.ts";
import {
  parseScopedSendingRuntime,
  type ScopedSendingRuntimeConfig,
} from "./scoped-sending.ts";
import { z } from "zod";

import {
  appEnvSchema,
  nonEmptyStringSchema,
  optionalStringSchema,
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
  validateTelemetry,
  validateVersion,
} from "./primitives.ts";

export const WORKFLOWS_READINESS_ENVIRONMENT_NAMES = [
  "APP_ENV",
  "APP_VERSION",
  "WORKER_DATABASE_URL",
  "HEALTHCHECK_TOKEN",
  "SENDING_RELEASE_ENABLED",
  "SENDING_AUTHORITY_POLICY",
  "SENDING_SCOPED_GRANT_ID",
  "TRIAGE_REPLY_DRILL_SEND_ID",
  "TRIAGE_REPLY_DRILL_EXPIRES_AT",
  "INSTANTLY_PROVIDER_EXECUTION_ENABLED",
  "CONTACT_ENRICHMENT_ENABLED",
  "SND06_INACTIVE_CAMPAIGN_ENABLED",
  "SLACK_CLIENT_APPROVAL_ENABLED",
  "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
  "OTEL_EXPORTER_OTLP_HEADERS",
  "SENTRY_DSN",
] as const;

const workflowsReadinessSchema = z.object({
  APP_ENV: appEnvSchema,
  APP_VERSION: nonEmptyStringSchema,
  WORKER_DATABASE_URL: nonEmptyStringSchema,
  HEALTHCHECK_TOKEN: nonEmptyStringSchema,
  SENDING_RELEASE_ENABLED: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.literal("1").optional(),
  ),
  INSTANTLY_PROVIDER_EXECUTION_ENABLED: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.literal("1").optional(),
  ),
  CONTACT_ENRICHMENT_ENABLED: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.literal("1").optional(),
  ),
  SND06_INACTIVE_CAMPAIGN_ENABLED: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.literal("1").optional(),
  ),
  SLACK_CLIENT_APPROVAL_ENABLED: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.literal("1").optional(),
  ),
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: optionalStringSchema,
  OTEL_EXPORTER_OTLP_HEADERS: optionalStringSchema,
  SENTRY_DSN: optionalStringSchema,
});

export interface WorkflowsReadinessConfig
  extends ScopedSendingRuntimeConfig, TriageReplyDrillConfig {
  readonly appEnv: AppEnv;
  readonly appVersion: string;
  readonly databaseUrl: string;
  readonly healthcheckToken: string;
  readonly sendingReleaseEnabled: boolean;
  readonly instantlyProviderExecutionEnabled: boolean;
  readonly contactEnrichmentEnabled: boolean;
  readonly snd06InactiveCampaignEnabled: boolean;
  readonly slackClientApprovalEnabled: boolean;
}

export function parseWorkflowsReadinessEnv(
  environment: Environment,
): WorkflowsReadinessConfig {
  const scope = "workflows readiness";
  const scopedSending = parseScopedSendingRuntime(environment);
  const triageReplyDrill = parseTriageReplyDrill(environment);
  const result = workflowsReadinessSchema.safeParse({
    APP_ENV: environment.APP_ENV,
    APP_VERSION: environment.APP_VERSION,
    WORKER_DATABASE_URL: environment.WORKER_DATABASE_URL,
    HEALTHCHECK_TOKEN: environment.HEALTHCHECK_TOKEN,
    SENDING_RELEASE_ENABLED: environment.SENDING_RELEASE_ENABLED,
    INSTANTLY_PROVIDER_EXECUTION_ENABLED:
      environment.INSTANTLY_PROVIDER_EXECUTION_ENABLED,
    CONTACT_ENRICHMENT_ENABLED: environment.CONTACT_ENRICHMENT_ENABLED,
    SND06_INACTIVE_CAMPAIGN_ENABLED:
      environment.SND06_INACTIVE_CAMPAIGN_ENABLED,
    SLACK_CLIENT_APPROVAL_ENABLED: environment.SLACK_CLIENT_APPROVAL_ENABLED,
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT:
      environment.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
    OTEL_EXPORTER_OTLP_HEADERS: environment.OTEL_EXPORTER_OTLP_HEADERS,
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
      parsed.WORKER_DATABASE_URL,
      parsed.APP_ENV,
      "worker",
      "WORKER_DATABASE_URL",
    ),
    validateHealthcheckToken(parsed.APP_ENV, parsed.HEALTHCHECK_TOKEN),
  ]) {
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
    ...scopedSending,
    ...triageReplyDrill,
    appEnv: parsed.APP_ENV,
    appVersion: parsed.APP_VERSION,
    databaseUrl: parsed.WORKER_DATABASE_URL,
    healthcheckToken: parsed.HEALTHCHECK_TOKEN,
    sendingReleaseEnabled: parsed.SENDING_RELEASE_ENABLED === "1",
    instantlyProviderExecutionEnabled:
      parsed.INSTANTLY_PROVIDER_EXECUTION_ENABLED === "1",
    contactEnrichmentEnabled: parsed.CONTACT_ENRICHMENT_ENABLED === "1",
    snd06InactiveCampaignEnabled:
      parsed.SND06_INACTIVE_CAMPAIGN_ENABLED === "1",
    slackClientApprovalEnabled: parsed.SLACK_CLIENT_APPROVAL_ENABLED === "1",
  });
}
