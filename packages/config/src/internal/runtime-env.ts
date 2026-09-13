import { z } from "zod";

import {
  ConfigValidationError,
  configIssue,
  issuesFromZod,
  throwForIssues,
  type ConfigIssue,
} from "./errors.ts";
import {
  appEnvSchema,
  isHosted,
  nonEmptyStringSchema,
  optionalStringSchema,
  parseAbsoluteUrl,
  type AppEnv,
  type Environment,
} from "./base.ts";
import { parseWebPublicEnv } from "./web-public-env.ts";
import {
  logLevelSchema,
  rejectPlaceholder,
  validateHealthcheckToken,
  validateEnvironmentUrl,
  validateInternalServiceToken,
  validateLogLevel,
  validateRuntimeDatabaseUrl,
  validateTelemetry,
  validateVersion,
} from "./primitives.ts";

export const WEB_SERVER_RUNTIME_ENVIRONMENT_NAMES = [
  "APP_ENV",
  "APP_VERSION",
  "APP_ORIGIN",
  "WORKFLOWS_ORIGIN",
  "WORKFLOWS_INTERNAL_BASE_URL",
  "LOG_LEVEL",
  "OTEL_SERVICE_NAME",
  "DATABASE_URL",
  "INNGEST_EVENT_KEY",
  "HEALTHCHECK_TOKEN",
  "INTERNAL_SERVICE_TOKEN",
  "SENDING_RELEASE_ENABLED",
  "SENTRY_DSN",
  "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
  "OTEL_EXPORTER_OTLP_HEADERS",
  "INNGEST_DEV",
  "INNGEST_BASE_URL",
] as const;

export const WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES = [
  "APP_ENV",
  "APP_VERSION",
  "APP_ORIGIN",
  "WORKFLOWS_ORIGIN",
  "LOG_LEVEL",
  "OTEL_SERVICE_NAME",
  "WORKER_DATABASE_URL",
  "INNGEST_EVENT_KEY",
  "INNGEST_SIGNING_KEY",
  "INNGEST_SIGNING_KEY_FALLBACK",
  "OPENAI_API_KEY",
  "A4_STRATEGY_GENERATION_AI_ENABLED",
  "A4_STRATEGY_AGENT_AI_ENABLED",
  "A4_STRATEGY_POOL_PROBE_ENABLED",
  "SND06_INACTIVE_CAMPAIGN_ENABLED",
  "SENDING_RELEASE_ENABLED",
  "INSTANTLY_PROVIDER_EXECUTION_ENABLED",
  "CONTACT_ENRICHMENT_ENABLED",
  "A5_SOURCING_SEARCH_ENABLED",
  "A5_CANDIDATE_SCORING_AI_ENABLED",
  "A5_STRATEGY_EXPANSION_AI_ENABLED",
  "A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED",
  "A5_EMPLOYER_FACTS_ENABLED",
  "A5_COMPANY_EVENTS_FEED_ENABLED",
  "A5_COMPANY_EVENTS_FEED_URL",
  "A5_SIGNAL_PROBE_ENABLED",
  "A5_PERSON_ENRICH_ENABLED",
  "A5_GITHUB_ENRICH_ENABLED",
  "A5_RANKED_ROUTE_ENABLED",
  "A5_COMPANY_COHORT_ROUTE_ENABLED",
  "HEALTHCHECK_TOKEN",
  "INTERNAL_SERVICE_TOKEN",
  "INSTANTLY_API_KEY",
  "INSTANTLY_WEBHOOK_SECRET",
  "CRUSTDATA_API_KEY",
  "SENTRY_DSN",
  "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
  "OTEL_EXPORTER_OTLP_HEADERS",
  "INNGEST_DEV",
  "INNGEST_BASE_URL",
] as const;

const optionalEnabledSchema = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.literal("1").optional(),
);

const optionalHttpsUrlSchema = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z
    .string()
    .max(2000)
    .refine((value) => {
      try {
        const url = new URL(value);
        return (
          url.protocol === "https:" &&
          url.username === "" &&
          url.password === "" &&
          url.hash === ""
        );
      } catch {
        return false;
      }
    })
    .optional(),
);

const webServerSchema = z.object({
  APP_ENV: appEnvSchema,
  APP_VERSION: nonEmptyStringSchema,
  APP_ORIGIN: nonEmptyStringSchema,
  WORKFLOWS_ORIGIN: nonEmptyStringSchema,
  WORKFLOWS_INTERNAL_BASE_URL: nonEmptyStringSchema,
  LOG_LEVEL: logLevelSchema,
  OTEL_SERVICE_NAME: z.literal("provena-web"),
  DATABASE_URL: nonEmptyStringSchema,
  INNGEST_EVENT_KEY: nonEmptyStringSchema,
  HEALTHCHECK_TOKEN: nonEmptyStringSchema,
  INTERNAL_SERVICE_TOKEN: nonEmptyStringSchema,
  SENDING_RELEASE_ENABLED: optionalEnabledSchema,
  SENTRY_DSN: optionalStringSchema,
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: optionalStringSchema,
  OTEL_EXPORTER_OTLP_HEADERS: optionalStringSchema,
  INNGEST_DEV: z.literal("1").optional(),
  INNGEST_BASE_URL: optionalStringSchema,
});

const workflowsSchema = z.object({
  APP_ENV: appEnvSchema,
  APP_VERSION: nonEmptyStringSchema,
  APP_ORIGIN: nonEmptyStringSchema,
  WORKFLOWS_ORIGIN: optionalStringSchema,
  LOG_LEVEL: logLevelSchema,
  OTEL_SERVICE_NAME: z.literal("provena-workflows"),
  WORKER_DATABASE_URL: nonEmptyStringSchema,
  INNGEST_EVENT_KEY: nonEmptyStringSchema,
  INNGEST_SIGNING_KEY: nonEmptyStringSchema,
  INNGEST_SIGNING_KEY_FALLBACK: optionalStringSchema,
  OPENAI_API_KEY: optionalStringSchema,
  A4_STRATEGY_GENERATION_AI_ENABLED: optionalEnabledSchema,
  A4_STRATEGY_AGENT_AI_ENABLED: optionalEnabledSchema,
  A4_STRATEGY_POOL_PROBE_ENABLED: optionalEnabledSchema,
  SND06_INACTIVE_CAMPAIGN_ENABLED: optionalEnabledSchema,
  SENDING_RELEASE_ENABLED: optionalEnabledSchema,
  INSTANTLY_PROVIDER_EXECUTION_ENABLED: optionalEnabledSchema,
  CONTACT_ENRICHMENT_ENABLED: optionalEnabledSchema,
  A5_SOURCING_SEARCH_ENABLED: optionalEnabledSchema,
  A5_CANDIDATE_SCORING_AI_ENABLED: optionalEnabledSchema,
  A5_STRATEGY_EXPANSION_AI_ENABLED: optionalEnabledSchema,
  A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED: optionalEnabledSchema,
  A5_EMPLOYER_FACTS_ENABLED: optionalEnabledSchema,
  A5_COMPANY_EVENTS_FEED_ENABLED: optionalEnabledSchema,
  A5_COMPANY_EVENTS_FEED_URL: optionalHttpsUrlSchema,
  A5_SIGNAL_PROBE_ENABLED: optionalEnabledSchema,
  A5_PERSON_ENRICH_ENABLED: optionalEnabledSchema,
  A5_GITHUB_ENRICH_ENABLED: optionalEnabledSchema,
  A5_RANKED_ROUTE_ENABLED: optionalEnabledSchema,
  A5_COMPANY_COHORT_ROUTE_ENABLED: optionalEnabledSchema,
  HEALTHCHECK_TOKEN: nonEmptyStringSchema,
  INTERNAL_SERVICE_TOKEN: nonEmptyStringSchema,
  INSTANTLY_API_KEY: optionalStringSchema,
  INSTANTLY_WEBHOOK_SECRET: optionalStringSchema,
  CRUSTDATA_API_KEY: optionalStringSchema,
  SENTRY_DSN: optionalStringSchema,
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: optionalStringSchema,
  OTEL_EXPORTER_OTLP_HEADERS: optionalStringSchema,
  INNGEST_DEV: z.literal("1").optional(),
  INNGEST_BASE_URL: optionalStringSchema,
});

const browserTestAppOrigins = new Set([
  "http://127.0.0.1:3100",
  "http://127.0.0.1:3101",
  "http://127.0.0.1:3102",
]);

export interface WebServerConfig {
  readonly appEnv: AppEnv;
  readonly appVersion: string;
  readonly appOrigin: string;
  readonly workflowsOrigin: string;
  readonly workflowsInternalBaseUrl: string;
  readonly logLevel: "debug" | "info" | "warn";
  readonly otelServiceName: "provena-web";
  readonly supabaseUrl: string;
  readonly supabasePublishableKey: string;
  readonly browserSentryDsn?: string;
  readonly databaseUrl: string;
  readonly inngestEventKey: string;
  readonly healthcheckToken: string;
  readonly internalServiceToken: string;
  readonly sendingReleaseEnabled: boolean;
  readonly sentryDsn?: string;
  readonly otelExporterOtlpTracesEndpoint?: string;
  readonly otelExporterOtlpHeaders?: string;
  readonly inngestDev: boolean;
  readonly inngestBaseUrl?: string;
}

export interface WorkflowsConfig {
  readonly appEnv: AppEnv;
  readonly appVersion: string;
  readonly appOrigin: string;
  readonly workflowsOrigin?: string;
  readonly logLevel: "debug" | "info" | "warn";
  readonly otelServiceName: "provena-workflows";
  readonly workerDatabaseUrl: string;
  readonly inngestEventKey: string;
  readonly inngestSigningKey: string;
  readonly inngestSigningKeyFallback?: string;
  readonly openAiApiKey?: string;
  readonly a4StrategyGenerationAiEnabled: boolean;
  readonly a4StrategyAgentAiEnabled: boolean;
  readonly a4StrategyPoolProbeEnabled: boolean;
  readonly snd06InactiveCampaignEnabled: boolean;
  readonly sendingReleaseEnabled: boolean;
  readonly instantlyProviderExecutionEnabled: boolean;
  readonly contactEnrichmentEnabled: boolean;
  readonly a5SourcingSearchEnabled: boolean;
  readonly a5CandidateScoringAiEnabled: boolean;
  readonly a5StrategyExpansionAiEnabled: boolean;
  readonly a5StrategyFeedbackReviewAiEnabled: boolean;
  readonly a5EmployerFactsEnabled: boolean;
  readonly a5CompanyEventsFeedEnabled: boolean;
  readonly a5CompanyEventsFeedUrl?: string;
  readonly a5SignalProbeEnabled: boolean;
  readonly a5PersonEnrichEnabled: boolean;
  readonly a5GithubEnrichEnabled: boolean;
  readonly a5RankedRouteEnabled: boolean;
  readonly a5CompanyCohortRouteEnabled: boolean;
  readonly healthcheckToken: string;
  readonly internalServiceToken: string;
  readonly instantlyApiKey?: string;
  readonly instantlyWebhookSecret?: string;
  readonly crustDataApiKey?: string;
  readonly sentryDsn?: string;
  readonly otelExporterOtlpTracesEndpoint?: string;
  readonly otelExporterOtlpHeaders?: string;
  readonly inngestDev: boolean;
  readonly inngestBaseUrl?: string;
}

function parseSchema<T>(
  scope: string,
  schema: z.ZodType<T>,
  value: unknown,
): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ConfigValidationError(scope, issuesFromZod(result.error));
  }

  return result.data;
}

function pushIssue(
  issues: ConfigIssue[],
  issue: ConfigIssue | undefined,
): void {
  if (issue !== undefined) issues.push(issue);
}

function validateLocalInngest(
  appEnv: AppEnv,
  inngestDev: "1" | undefined,
  inngestBaseUrl: string | undefined,
  issues: ConfigIssue[],
): void {
  if (isHosted(appEnv)) {
    if (inngestDev !== undefined) {
      issues.push(configIssue("INNGEST_DEV", "is local-only"));
    }
    if (inngestBaseUrl !== undefined) {
      issues.push(configIssue("INNGEST_BASE_URL", "is local-only"));
    }
    return;
  }

  if (inngestDev !== "1") {
    issues.push(configIssue("INNGEST_DEV", "must be 1 in local and test"));
  }
  if (inngestBaseUrl === undefined) {
    issues.push(
      configIssue("INNGEST_BASE_URL", "is required in local and test"),
    );
    return;
  }

  pushIssue(
    issues,
    validateEnvironmentUrl(inngestBaseUrl, {
      path: "INNGEST_BASE_URL",
      appEnv,
      localPort: "8288",
      requireOriginShape: true,
    }),
  );
}

function validateCommonRuntime(
  appEnv: AppEnv,
  appVersion: string,
  appOrigin: string,
  logLevel: "debug" | "info" | "warn",
  sentryDsn: string | undefined,
  otlpEndpoint: string | undefined,
  otlpHeaders: string | undefined,
  issues: ConfigIssue[],
  allowBrowserTestOrigin = false,
): void {
  pushIssue(issues, validateVersion(appEnv, appVersion));
  pushIssue(issues, validateLogLevel(appEnv, logLevel));
  if (
    !allowBrowserTestOrigin ||
    isHosted(appEnv) ||
    !browserTestAppOrigins.has(appOrigin)
  ) {
    pushIssue(
      issues,
      validateEnvironmentUrl(appOrigin, {
        path: "APP_ORIGIN",
        appEnv,
        localPort: "3000",
        requireOriginShape: true,
      }),
    );
  }
  validateTelemetry(appEnv, sentryDsn, otlpEndpoint, otlpHeaders, issues);
}

export function parseWebServerEnv(environment: Environment): WebServerConfig {
  const scope = "web server";
  const publicConfig = parseWebPublicEnv(environment);
  const parsed = parseSchema(scope, webServerSchema, {
    APP_ENV: environment.APP_ENV,
    APP_VERSION: environment.APP_VERSION,
    APP_ORIGIN: environment.APP_ORIGIN,
    WORKFLOWS_ORIGIN: environment.WORKFLOWS_ORIGIN,
    WORKFLOWS_INTERNAL_BASE_URL: environment.WORKFLOWS_INTERNAL_BASE_URL,
    LOG_LEVEL: environment.LOG_LEVEL,
    OTEL_SERVICE_NAME: environment.OTEL_SERVICE_NAME,
    DATABASE_URL: environment.DATABASE_URL,
    INNGEST_EVENT_KEY: environment.INNGEST_EVENT_KEY,
    HEALTHCHECK_TOKEN: environment.HEALTHCHECK_TOKEN,
    INTERNAL_SERVICE_TOKEN: environment.INTERNAL_SERVICE_TOKEN,
    SENDING_RELEASE_ENABLED: environment.SENDING_RELEASE_ENABLED,
    SENTRY_DSN: environment.SENTRY_DSN,
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT:
      environment.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
    OTEL_EXPORTER_OTLP_HEADERS: environment.OTEL_EXPORTER_OTLP_HEADERS,
    INNGEST_DEV: environment.INNGEST_DEV,
    INNGEST_BASE_URL: environment.INNGEST_BASE_URL,
  });
  const issues: ConfigIssue[] = [];

  validateCommonRuntime(
    parsed.APP_ENV,
    parsed.APP_VERSION,
    parsed.APP_ORIGIN,
    parsed.LOG_LEVEL,
    parsed.SENTRY_DSN,
    parsed.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
    parsed.OTEL_EXPORTER_OTLP_HEADERS,
    issues,
    true,
  );
  pushIssue(
    issues,
    validateEnvironmentUrl(parsed.WORKFLOWS_ORIGIN, {
      path: "WORKFLOWS_ORIGIN",
      appEnv: parsed.APP_ENV,
      localPort: "3001",
      requireOriginShape: true,
    }),
  );

  pushIssue(
    issues,
    validateEnvironmentUrl(parsed.WORKFLOWS_INTERNAL_BASE_URL, {
      path: "WORKFLOWS_INTERNAL_BASE_URL",
      appEnv: parsed.APP_ENV,
      localPort: "3001",
      requireOriginShape: true,
    }),
  );

  const appOrigin = parseAbsoluteUrl(parsed.APP_ORIGIN)?.origin;
  const workflowsOrigin = parseAbsoluteUrl(parsed.WORKFLOWS_ORIGIN)?.origin;
  if (appOrigin !== undefined && appOrigin === workflowsOrigin) {
    issues.push(configIssue("WORKFLOWS_ORIGIN", "must differ from APP_ORIGIN"));
  }
  if (parsed.APP_ENV !== publicConfig.appEnv) {
    issues.push(
      configIssue("NEXT_PUBLIC_APP_ENV", "must equal APP_ENV for the web app"),
    );
  }
  pushIssue(
    issues,
    validateRuntimeDatabaseUrl(
      parsed.DATABASE_URL,
      parsed.APP_ENV,
      "web",
      "DATABASE_URL",
    ),
  );
  pushIssue(
    issues,
    rejectPlaceholder(
      parsed.APP_ENV,
      "INNGEST_EVENT_KEY",
      parsed.INNGEST_EVENT_KEY,
    ),
  );
  pushIssue(
    issues,
    validateHealthcheckToken(parsed.APP_ENV, parsed.HEALTHCHECK_TOKEN),
  );
  pushIssue(
    issues,
    validateInternalServiceToken(parsed.APP_ENV, parsed.INTERNAL_SERVICE_TOKEN),
  );
  validateLocalInngest(
    parsed.APP_ENV,
    parsed.INNGEST_DEV,
    parsed.INNGEST_BASE_URL,
    issues,
  );
  throwForIssues(scope, issues);

  return Object.freeze({
    appEnv: parsed.APP_ENV,
    appVersion: parsed.APP_VERSION,
    appOrigin: parsed.APP_ORIGIN,
    workflowsOrigin: parsed.WORKFLOWS_ORIGIN,
    workflowsInternalBaseUrl: parsed.WORKFLOWS_INTERNAL_BASE_URL,
    logLevel: parsed.LOG_LEVEL,
    otelServiceName: parsed.OTEL_SERVICE_NAME,
    supabaseUrl: publicConfig.supabaseUrl,
    supabasePublishableKey: publicConfig.supabasePublishableKey,
    ...(publicConfig.sentryDsn === undefined
      ? {}
      : { browserSentryDsn: publicConfig.sentryDsn }),
    databaseUrl: parsed.DATABASE_URL,
    inngestEventKey: parsed.INNGEST_EVENT_KEY,
    healthcheckToken: parsed.HEALTHCHECK_TOKEN,
    internalServiceToken: parsed.INTERNAL_SERVICE_TOKEN,
    sendingReleaseEnabled: parsed.SENDING_RELEASE_ENABLED === "1",
    ...(parsed.SENTRY_DSN === undefined
      ? {}
      : { sentryDsn: parsed.SENTRY_DSN }),
    ...(parsed.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT === undefined
      ? {}
      : {
          otelExporterOtlpTracesEndpoint:
            parsed.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
        }),
    ...(parsed.OTEL_EXPORTER_OTLP_HEADERS === undefined
      ? {}
      : { otelExporterOtlpHeaders: parsed.OTEL_EXPORTER_OTLP_HEADERS }),
    inngestDev: parsed.INNGEST_DEV === "1",
    ...(parsed.INNGEST_BASE_URL === undefined
      ? {}
      : { inngestBaseUrl: parsed.INNGEST_BASE_URL }),
  });
}

export function parseWorkflowsEnv(environment: Environment): WorkflowsConfig {
  const scope = "workflows";
  const parsed = parseSchema(scope, workflowsSchema, {
    APP_ENV: environment.APP_ENV,
    APP_VERSION: environment.APP_VERSION,
    APP_ORIGIN: environment.APP_ORIGIN,
    WORKFLOWS_ORIGIN: environment.WORKFLOWS_ORIGIN,
    LOG_LEVEL: environment.LOG_LEVEL,
    OTEL_SERVICE_NAME: environment.OTEL_SERVICE_NAME,
    WORKER_DATABASE_URL: environment.WORKER_DATABASE_URL,
    INNGEST_EVENT_KEY: environment.INNGEST_EVENT_KEY,
    INNGEST_SIGNING_KEY: environment.INNGEST_SIGNING_KEY,
    INNGEST_SIGNING_KEY_FALLBACK: environment.INNGEST_SIGNING_KEY_FALLBACK,
    OPENAI_API_KEY: environment.OPENAI_API_KEY,
    A4_STRATEGY_GENERATION_AI_ENABLED:
      environment.A4_STRATEGY_GENERATION_AI_ENABLED,
    A4_STRATEGY_AGENT_AI_ENABLED: environment.A4_STRATEGY_AGENT_AI_ENABLED,
    A4_STRATEGY_POOL_PROBE_ENABLED: environment.A4_STRATEGY_POOL_PROBE_ENABLED,
    SND06_INACTIVE_CAMPAIGN_ENABLED:
      environment.SND06_INACTIVE_CAMPAIGN_ENABLED,
    SENDING_RELEASE_ENABLED: environment.SENDING_RELEASE_ENABLED,
    INSTANTLY_PROVIDER_EXECUTION_ENABLED:
      environment.INSTANTLY_PROVIDER_EXECUTION_ENABLED,
    CONTACT_ENRICHMENT_ENABLED: environment.CONTACT_ENRICHMENT_ENABLED,
    A5_SOURCING_SEARCH_ENABLED: environment.A5_SOURCING_SEARCH_ENABLED,
    A5_CANDIDATE_SCORING_AI_ENABLED:
      environment.A5_CANDIDATE_SCORING_AI_ENABLED,
    A5_STRATEGY_EXPANSION_AI_ENABLED:
      environment.A5_STRATEGY_EXPANSION_AI_ENABLED,
    A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED:
      environment.A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED,
    A5_EMPLOYER_FACTS_ENABLED: environment.A5_EMPLOYER_FACTS_ENABLED,
    A5_COMPANY_EVENTS_FEED_ENABLED: environment.A5_COMPANY_EVENTS_FEED_ENABLED,
    A5_COMPANY_EVENTS_FEED_URL: environment.A5_COMPANY_EVENTS_FEED_URL,
    A5_SIGNAL_PROBE_ENABLED: environment.A5_SIGNAL_PROBE_ENABLED,
    A5_PERSON_ENRICH_ENABLED: environment.A5_PERSON_ENRICH_ENABLED,
    A5_GITHUB_ENRICH_ENABLED: environment.A5_GITHUB_ENRICH_ENABLED,
    A5_RANKED_ROUTE_ENABLED: environment.A5_RANKED_ROUTE_ENABLED,
    A5_COMPANY_COHORT_ROUTE_ENABLED:
      environment.A5_COMPANY_COHORT_ROUTE_ENABLED,
    HEALTHCHECK_TOKEN: environment.HEALTHCHECK_TOKEN,
    INTERNAL_SERVICE_TOKEN: environment.INTERNAL_SERVICE_TOKEN,
    INSTANTLY_API_KEY: environment.INSTANTLY_API_KEY,
    INSTANTLY_WEBHOOK_SECRET: environment.INSTANTLY_WEBHOOK_SECRET,
    CRUSTDATA_API_KEY: environment.CRUSTDATA_API_KEY,
    SENTRY_DSN: environment.SENTRY_DSN,
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT:
      environment.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
    OTEL_EXPORTER_OTLP_HEADERS: environment.OTEL_EXPORTER_OTLP_HEADERS,
    INNGEST_DEV: environment.INNGEST_DEV,
    INNGEST_BASE_URL: environment.INNGEST_BASE_URL,
  });
  const issues: ConfigIssue[] = [];

  validateCommonRuntime(
    parsed.APP_ENV,
    parsed.APP_VERSION,
    parsed.APP_ORIGIN,
    parsed.LOG_LEVEL,
    parsed.SENTRY_DSN,
    parsed.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
    parsed.OTEL_EXPORTER_OTLP_HEADERS,
    issues,
  );
  pushIssue(
    issues,
    validateRuntimeDatabaseUrl(
      parsed.WORKER_DATABASE_URL,
      parsed.APP_ENV,
      "worker",
      "WORKER_DATABASE_URL",
    ),
  );

  for (const [path, value] of [
    ["INNGEST_EVENT_KEY", parsed.INNGEST_EVENT_KEY],
    ["INNGEST_SIGNING_KEY", parsed.INNGEST_SIGNING_KEY],
  ] as const) {
    pushIssue(issues, rejectPlaceholder(parsed.APP_ENV, path, value));
  }
  pushIssue(
    issues,
    validateHealthcheckToken(parsed.APP_ENV, parsed.HEALTHCHECK_TOKEN),
  );
  pushIssue(
    issues,
    validateInternalServiceToken(parsed.APP_ENV, parsed.INTERNAL_SERVICE_TOKEN),
  );
  if (parsed.INNGEST_SIGNING_KEY_FALLBACK !== undefined) {
    pushIssue(
      issues,
      rejectPlaceholder(
        parsed.APP_ENV,
        "INNGEST_SIGNING_KEY_FALLBACK",
        parsed.INNGEST_SIGNING_KEY_FALLBACK,
      ),
    );
  }
  if (parsed.OPENAI_API_KEY !== undefined) {
    pushIssue(
      issues,
      rejectPlaceholder(
        parsed.APP_ENV,
        "OPENAI_API_KEY",
        parsed.OPENAI_API_KEY,
      ),
    );
  }
  if (parsed.INSTANTLY_API_KEY !== undefined) {
    pushIssue(
      issues,
      rejectPlaceholder(
        parsed.APP_ENV,
        "INSTANTLY_API_KEY",
        parsed.INSTANTLY_API_KEY,
      ),
    );
  }
  if (parsed.INSTANTLY_WEBHOOK_SECRET !== undefined) {
    if (
      parsed.INSTANTLY_WEBHOOK_SECRET.length < 16 ||
      parsed.INSTANTLY_WEBHOOK_SECRET.length > 512 ||
      !/^[A-Za-z0-9_.~-]+$/u.test(parsed.INSTANTLY_WEBHOOK_SECRET)
    ) {
      issues.push(
        configIssue(
          "INSTANTLY_WEBHOOK_SECRET",
          "must be a 16-512 character bearer-safe token",
        ),
      );
    }
    pushIssue(
      issues,
      rejectPlaceholder(
        parsed.APP_ENV,
        "INSTANTLY_WEBHOOK_SECRET",
        parsed.INSTANTLY_WEBHOOK_SECRET,
      ),
    );
  }
  if (
    (parsed.INSTANTLY_API_KEY === undefined) !==
    (parsed.INSTANTLY_WEBHOOK_SECRET === undefined)
  ) {
    issues.push(
      configIssue(
        "INSTANTLY_WEBHOOK_SECRET",
        "must be configured exactly when INSTANTLY_API_KEY is configured",
      ),
    );
  }
  if (parsed.INSTANTLY_WEBHOOK_SECRET !== undefined) {
    if (parsed.WORKFLOWS_ORIGIN === undefined) {
      issues.push(
        configIssue(
          "WORKFLOWS_ORIGIN",
          "is required with INSTANTLY_WEBHOOK_SECRET",
        ),
      );
    } else {
      pushIssue(
        issues,
        validateEnvironmentUrl(parsed.WORKFLOWS_ORIGIN, {
          appEnv: parsed.APP_ENV,
          localPort: "3001",
          path: "WORKFLOWS_ORIGIN",
          requireOriginShape: true,
        }),
      );
    }
  }
  if (parsed.CRUSTDATA_API_KEY !== undefined) {
    pushIssue(
      issues,
      rejectPlaceholder(
        parsed.APP_ENV,
        "CRUSTDATA_API_KEY",
        parsed.CRUSTDATA_API_KEY,
      ),
    );
  }

  validateLocalInngest(
    parsed.APP_ENV,
    parsed.INNGEST_DEV,
    parsed.INNGEST_BASE_URL,
    issues,
  );
  throwForIssues(scope, issues);

  return Object.freeze({
    appEnv: parsed.APP_ENV,
    appVersion: parsed.APP_VERSION,
    appOrigin: parsed.APP_ORIGIN,
    ...(parsed.WORKFLOWS_ORIGIN === undefined
      ? {}
      : { workflowsOrigin: parsed.WORKFLOWS_ORIGIN }),
    logLevel: parsed.LOG_LEVEL,
    otelServiceName: parsed.OTEL_SERVICE_NAME,
    workerDatabaseUrl: parsed.WORKER_DATABASE_URL,
    inngestEventKey: parsed.INNGEST_EVENT_KEY,
    inngestSigningKey: parsed.INNGEST_SIGNING_KEY,
    ...(parsed.INNGEST_SIGNING_KEY_FALLBACK === undefined
      ? {}
      : { inngestSigningKeyFallback: parsed.INNGEST_SIGNING_KEY_FALLBACK }),
    ...(parsed.OPENAI_API_KEY === undefined
      ? {}
      : { openAiApiKey: parsed.OPENAI_API_KEY }),
    a4StrategyGenerationAiEnabled:
      parsed.A4_STRATEGY_GENERATION_AI_ENABLED === "1",
    a4StrategyAgentAiEnabled: parsed.A4_STRATEGY_AGENT_AI_ENABLED === "1",
    a4StrategyPoolProbeEnabled: parsed.A4_STRATEGY_POOL_PROBE_ENABLED === "1",
    snd06InactiveCampaignEnabled:
      parsed.SND06_INACTIVE_CAMPAIGN_ENABLED === "1",
    sendingReleaseEnabled: parsed.SENDING_RELEASE_ENABLED === "1",
    instantlyProviderExecutionEnabled:
      parsed.INSTANTLY_PROVIDER_EXECUTION_ENABLED === "1",
    contactEnrichmentEnabled: parsed.CONTACT_ENRICHMENT_ENABLED === "1",
    a5SourcingSearchEnabled: parsed.A5_SOURCING_SEARCH_ENABLED === "1",
    a5CandidateScoringAiEnabled: parsed.A5_CANDIDATE_SCORING_AI_ENABLED === "1",
    a5StrategyExpansionAiEnabled:
      parsed.A5_STRATEGY_EXPANSION_AI_ENABLED === "1",
    a5StrategyFeedbackReviewAiEnabled:
      parsed.A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED === "1",
    a5EmployerFactsEnabled: parsed.A5_EMPLOYER_FACTS_ENABLED === "1",
    a5CompanyEventsFeedEnabled: parsed.A5_COMPANY_EVENTS_FEED_ENABLED === "1",
    ...(parsed.A5_COMPANY_EVENTS_FEED_URL === undefined
      ? {}
      : { a5CompanyEventsFeedUrl: parsed.A5_COMPANY_EVENTS_FEED_URL }),
    a5SignalProbeEnabled: parsed.A5_SIGNAL_PROBE_ENABLED === "1",
    a5PersonEnrichEnabled: parsed.A5_PERSON_ENRICH_ENABLED === "1",
    a5GithubEnrichEnabled: parsed.A5_GITHUB_ENRICH_ENABLED === "1",
    a5RankedRouteEnabled: parsed.A5_RANKED_ROUTE_ENABLED === "1",
    a5CompanyCohortRouteEnabled: parsed.A5_COMPANY_COHORT_ROUTE_ENABLED === "1",
    healthcheckToken: parsed.HEALTHCHECK_TOKEN,
    internalServiceToken: parsed.INTERNAL_SERVICE_TOKEN,
    ...(parsed.INSTANTLY_API_KEY === undefined
      ? {}
      : { instantlyApiKey: parsed.INSTANTLY_API_KEY }),
    ...(parsed.INSTANTLY_WEBHOOK_SECRET === undefined
      ? {}
      : { instantlyWebhookSecret: parsed.INSTANTLY_WEBHOOK_SECRET }),
    ...(parsed.CRUSTDATA_API_KEY === undefined
      ? {}
      : { crustDataApiKey: parsed.CRUSTDATA_API_KEY }),
    ...(parsed.SENTRY_DSN === undefined
      ? {}
      : { sentryDsn: parsed.SENTRY_DSN }),
    ...(parsed.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT === undefined
      ? {}
      : {
          otelExporterOtlpTracesEndpoint:
            parsed.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
        }),
    ...(parsed.OTEL_EXPORTER_OTLP_HEADERS === undefined
      ? {}
      : { otelExporterOtlpHeaders: parsed.OTEL_EXPORTER_OTLP_HEADERS }),
    inngestDev: parsed.INNGEST_DEV === "1",
    ...(parsed.INNGEST_BASE_URL === undefined
      ? {}
      : { inngestBaseUrl: parsed.INNGEST_BASE_URL }),
  });
}
